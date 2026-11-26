// New passwords: 8+ characters with a letter, a number and a special character (D15).
import { describe, expect, it } from 'vitest'
import { missingPasswordRules } from '../../src/shared/password'
import { passwordProblem } from '../../src/main/services/auth'

describe('password rule (D15)', () => {
  it('lists what a password still needs', () => {
    expect(missingPasswordRules('')).toEqual(['8 or more characters', 'a letter', 'a number', 'a special character, like ! @ # $'])
    expect(missingPasswordRules('admin pass 123')).toEqual(['a special character, like ! @ # $']) // a space is not special
    expect(missingPasswordRules('abcdefg!')).toEqual(['a number'])
    expect(missingPasswordRules('12345678#')).toEqual(['a letter'])
    expect(missingPasswordRules('Pässwort 1€')).toEqual([])
  })
  it('the main process refuses a new password that misses a rule, and says what is missing', () => {
    expect(passwordProblem('short1!')).toMatch(/at least 8 characters/)
    expect(passwordProblem('longpassword')).toBe('The password also needs a number and a special character, like ! @ # $.')
    expect(passwordProblem('long password 1!')).toBeNull()
    expect(passwordProblem('a1!' + 'x'.repeat(80))).toMatch(/at most 72 bytes/)
  })
})
