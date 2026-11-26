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
import { blockedSites } from '../match-text'

const PER_USER_HOUR = 100
const PER_DAY = 250
const HOUR = 60 * 60 * 1000

// Models where Anthropic's server-side refusal fallback is available.
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5'])

// blocked: sites Anthropic's web search cannot reach (e.g. reddit.com blocks its crawler).
export class AiError extends Error { constructor(message: string, readonly code = 'AI_ERROR', readonly blocked: string[] = []) { super(message) } }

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
  // Anthropic's web search tool (T02), limited to these sites and this many searches.
  webSearch?: { domains: string[]; maxUses: number }
}
// seen: what the web searches returned (raw), so links in the answer can be checked against it;
// searchLog: each search the AI ran and how many results it got.
export interface AiSearch { query: string; results: number }
export interface AiResult<T> { data: T; tokens: Tokens; model: string; searches?: number; seen?: string; searchLog?: AiSearch[] }

// Web search with dynamic filtering needs Opus/Sonnet 4.6 or later; other models get the basic tool.
export const webSearchTool = (model: string): string => (/^claude-(opus|sonnet)-(4-[6-9]|[5-9])/.test(model) ? 'web_search_20260209' : 'web_search_20250305')
const MAX_CONTINUES = 4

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
    const { __seen, __searches, ...data } = fakeAnswer(call.kind, call.prompt) as { __seen?: string[]; __searches?: AiSearch[] }
    usage(noTokens, true, 'test mode')
    return { data: data as T, tokens: noTokens, model, ...(call.webSearch ? { searches: __searches?.length ?? 1, seen: JSON.stringify(__seen || []), searchLog: __searches || [] } : {}) }
  }

  const request = {
    model,
    max_tokens: 16000,
    thinking: { type: 'adaptive' as const },
    output_config: { effort: call.effort || 'medium', format: { type: 'json_schema' as const, schema: call.schema } },
    system: [{ type: 'text' as const, text: call.system, cache_control: { type: 'ephemeral' as const } }],
    ...(call.webSearch ? { tools: [{ type: webSearchTool(model), name: 'web_search', max_uses: call.webSearch.maxUses, allowed_domains: call.webSearch.domains }] } : {}),
  }
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: call.prompt }]
  const tokens: Tokens = { ...noTokens }
  let searches = 0
  const seen: string[] = []
  const queries = new Map<string, AiSearch>()
  let res: Anthropic.Message
  // A turn with server-side searches can pause; it is sent back as it is and the server carries on.
  for (let turn = 0; ; turn += 1) {
    try {
      res = FALLBACK_MODELS.has(model)
        // A refusal is retried server-side on the model Anthropic recommends.
        ? await sdk(key).beta.messages.create({ ...request, messages, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as never) as unknown as Anthropic.Message
        : await sdk(key).messages.create({ ...request, messages } as Anthropic.MessageCreateParamsNonStreaming)
    } catch (e) {
      const err = readable(e)
      usage(tokens, false, err.code)
      throw err
    }
    tokens.input += res.usage.input_tokens || 0; tokens.output += res.usage.output_tokens || 0
    tokens.cacheRead += res.usage.cache_read_input_tokens || 0; tokens.cacheWrite += res.usage.cache_creation_input_tokens || 0
    searches += (res.usage as { server_tool_use?: { web_search_requests?: number } | null }).server_tool_use?.web_search_requests || 0
    for (const b of res.content) {
      if (b.type === 'text' || b.type === 'thinking' || b.type === 'redacted_thinking') continue
      seen.push(JSON.stringify(b))
      const block = b as { type: string; id?: string; name?: string; input?: { query?: unknown }; tool_use_id?: string; content?: unknown }
      if (block.type === 'server_tool_use' && block.name === 'web_search' && block.id) queries.set(block.id, { query: String(block.input?.query ?? ''), results: 0 })
      if (block.type === 'web_search_tool_result' && block.tool_use_id && queries.has(block.tool_use_id)) queries.get(block.tool_use_id)!.results = Array.isArray(block.content) ? block.content.length : 0
    }
    if (res.stop_reason !== 'pause_turn') break
    if (turn >= MAX_CONTINUES) { usage(tokens, false, 'paused'); throw new AiError('The web search took too long to finish. Try again later.', 'AI_TOO_LONG') }
    messages.push({ role: 'assistant', content: res.content })
  }
  // A refusal is a normal response: check it before reading the content.
  if (res.stop_reason === 'refusal') { usage(tokens, false, 'refused'); throw new AiError('The AI would not answer that one. Try another post or reword the request.', 'AI_REFUSED') }
  if (res.stop_reason === 'max_tokens') { usage(tokens, false, 'too long'); throw new AiError('The AI answer ran too long to finish. Try again.', 'AI_TOO_LONG') }
  const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('').trim()
  try {
    const data = JSON.parse(text) as T
    usage(tokens, true, call.webSearch ? `${searches} web searches` : undefined)
    return { data, tokens, model, ...(call.webSearch ? { searches, seen: seen.join('\n'), searchLog: [...queries.values()] } : {}) }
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
  const sites = e instanceof Anthropic.BadRequestError ? blockedSites(e.message) : []
  if (sites.length) {
    return new AiError(`Web search can't reach ${sites.join(', ')}: the site blocks Anthropic's search.`, 'AI_BLOCKED_SITE', sites)
  }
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
