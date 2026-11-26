// Password rule for new passwords (D15, Rahul 23 Nov 2026): at least 8
// characters with a letter, a number and a special character. Checked in the
// main process; the sign-up and Settings forms show the same list as you type.
// Existing passwords keep working: the rule applies only when one is set.
export const PASSWORD_RULES = [
  { key: 'length', label: '8 or more characters', ok: (p: string) => p.length >= 8 },
  { key: 'letter', label: 'a letter', ok: (p: string) => /\p{L}/u.test(p) },
  { key: 'number', label: 'a number', ok: (p: string) => /\p{N}/u.test(p) },
  { key: 'special', label: 'a special character, like ! @ # $', ok: (p: string) => /[^\p{L}\p{N}\s]/u.test(p) },
] as const

// The rules a password does not meet yet (empty when it is fine).
export function missingPasswordRules(password: string): string[] {
  return PASSWORD_RULES.filter((r) => !r.ok(String(password ?? ''))).map((r) => r.label)
}
