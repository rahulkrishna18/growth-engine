// The one place that calls Claude. From the Growth Engine's server/claude.js:
// the key never reaches the UI; every call is logged (ai_usage); limits per
// person per hour and for the whole app per day; refusals and over-long
// answers come back as readable errors. The request follows the current API:
// adaptive thinking with an explicit effort, structured JSON output, and the
// stable system prompt (house rules + project) cached between calls.
import Anthropic from '@anthropic-ai/sdk'
import type { PublicUser } from '@shared/types'
import { db } from '../../db'
import { callsSince, insertUsage, type Tokens } from '../../db/repos/ai'
import { logError } from '../logger'
import { aiModel, apiKey, isFakeAi } from './config'
import { fakeAnswer } from './fake'

const PER_USER_HOUR = 100
const PER_DAY = 800
const HOUR = 60 * 60 * 1000

// Models where Anthropic's server-side refusal fallback is available.
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5'])

export class AiError extends Error { constructor(message: string, readonly code = 'AI_ERROR') { super(message) } }

let client: { key: string; sdk: Anthropic } | null = null
function sdk(key: string): Anthropic {
  if (!client || client.key !== key) client = { key, sdk: new Anthropic({ apiKey: key, maxRetries: 2, timeout: 180_000 }) }
  return client.sdk
}

export interface AiCall {
  kind: string
  user: PublicUser
  projectId: string | null
  system: string                       // stable: cached per project
  prompt: string
  schema: Record<string, unknown>
  effort?: 'low' | 'medium' | 'high'
}
export interface AiResult<T> { data: T; tokens: Tokens; model: string }

export async function runAi<T>(call: AiCall): Promise<AiResult<T>> {
  const fake = isFakeAi()
  const key = fake ? 'test' : apiKey()
  if (!key) throw new AiError('AI is not set up yet. An administrator can add the API key in Settings → AI.', 'AI_NOT_CONFIGURED')
  if (callsSince(db(), Date.now() - HOUR, call.user.id) >= PER_USER_HOUR) throw new AiError(`That is ${PER_USER_HOUR} AI requests in an hour, which is the limit. Try again later.`, 'AI_LIMIT')
  if (callsSince(db(), Date.now() - 24 * HOUR) >= PER_DAY) throw new AiError('The team has reached today\'s AI limit. It opens again tomorrow.', 'AI_LIMIT')
  const model = fake ? 'test' : aiModel()
  const noTokens: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const usage = (tokens: Tokens, ok: boolean, note?: string): void => insertUsage(db(), { userId: call.user.id, projectId: call.projectId, kind: call.kind, model, tokens, ok, note })

  if (fake) {
    const data = fakeAnswer(call.kind, call.prompt) as T
    usage(noTokens, true, 'test mode')
    return { data, tokens: noTokens, model }
  }

  const request = {
    model,
    max_tokens: 16000,
    thinking: { type: 'adaptive' as const },
    output_config: { effort: call.effort || 'medium', format: { type: 'json_schema' as const, schema: call.schema } },
    system: [{ type: 'text' as const, text: call.system, cache_control: { type: 'ephemeral' as const } }],
    messages: [{ role: 'user' as const, content: call.prompt }],
  }
  let res: Anthropic.Message
  try {
    res = FALLBACK_MODELS.has(model)
      // A refusal is retried server-side on the model Anthropic recommends.
      ? await sdk(key).beta.messages.create({ ...request, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as never) as unknown as Anthropic.Message
      : await sdk(key).messages.create(request as Anthropic.MessageCreateParamsNonStreaming)
  } catch (e) {
    const err = readable(e)
    usage(noTokens, false, err.code)
    throw err
  }
  const tokens: Tokens = {
    input: res.usage.input_tokens || 0, output: res.usage.output_tokens || 0,
    cacheRead: res.usage.cache_read_input_tokens || 0, cacheWrite: res.usage.cache_creation_input_tokens || 0,
  }
  // A refusal is a normal response: check it before reading the content.
  if (res.stop_reason === 'refusal') { usage(tokens, false, 'refused'); throw new AiError('The AI would not answer that one. Try another post or reword the request.', 'AI_REFUSED') }
  if (res.stop_reason === 'max_tokens') { usage(tokens, false, 'too long'); throw new AiError('The AI answer ran too long to finish. Try again.', 'AI_TOO_LONG') }
  const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('').trim()
  try {
    const data = JSON.parse(text) as T
    usage(tokens, true)
    return { data, tokens, model }
  } catch {
    usage(tokens, false, 'unreadable')
    throw new AiError('The AI sent back something the app could not read. Try again.', 'AI_UNREADABLE')
  }
}

// SDK errors as sentences a person can act on (raw messages carry request ids).
function readable(e: unknown): AiError {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new AiError('The AI key was not accepted. An administrator can replace it in Settings → AI.', 'AI_KEY')
  if (e instanceof Anthropic.NotFoundError) return new AiError(`The AI model "${aiModel()}" is not available to this key. Choose another in Settings → AI.`, 'AI_MODEL')
  if (e instanceof Anthropic.RateLimitError) return new AiError('The AI service is busy. Wait a moment and try again.', 'AI_BUSY')
  if (e instanceof Anthropic.BadRequestError) { logError(`[ai] request refused: ${e.message}`); return new AiError('The AI service refused the request. Try again, or a shorter post.', 'AI_BAD_REQUEST') }
  if (e instanceof Anthropic.APIConnectionError) return new AiError('Could not reach the AI service. Check the internet connection.', 'AI_OFFLINE')
  if (e instanceof Anthropic.APIError) return new AiError('The AI service is having trouble. Try again in a minute.', 'AI_UNAVAILABLE')
  return new AiError(`The AI request failed: ${(e as Error)?.message || e}`)
}

// Administrators: check the key and model with a tiny request.
export async function testAi(): Promise<{ ok: boolean; message: string }> {
  if (isFakeAi()) return { ok: true, message: 'Test mode: canned answers, no AI service is called.' }
  const key = apiKey()
  if (!key) return { ok: false, message: 'No API key yet.' }
  try {
    await sdk(key).messages.create({ model: aiModel(), max_tokens: 16, messages: [{ role: 'user', content: 'Reply with OK.' }] })
    return { ok: true, message: `Connected. ${aiModel()} answered.` }
  } catch (e) {
    return { ok: false, message: readable(e).message }
  }
}
