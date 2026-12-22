import { describe, it, expect } from 'vitest'
import {
  AutomationOptOutError,
  contactOptedOut,
  isAutomationOptOutError,
  phoneMatchesOptOut,
} from './automation-opt-out'

describe('contactOptedOut', () => {
  it('is true only when the column is true', () => {
    expect(contactOptedOut({ automations_opt_out: true })).toBe(true)
    expect(contactOptedOut({ automations_opt_out: false })).toBe(false)
    expect(contactOptedOut({})).toBe(false)
    expect(contactOptedOut(null)).toBe(false)
  })
})

describe('phoneMatchesOptOut', () => {
  const set = new Set(['5551999998888'])
  it('matches the same number with or without +55 and the extra 9', () => {
    expect(phoneMatchesOptOut('+55 51 99999-8888', set)).toBe(true)
    expect(phoneMatchesOptOut('51999998888', set)).toBe(true)
    expect(phoneMatchesOptOut('555199998888', set)).toBe(true)
  })
  it('does not match a different number', () => {
    expect(phoneMatchesOptOut('5551999997777', set)).toBe(false)
    expect(phoneMatchesOptOut('5511999998888', set)).toBe(false)
    expect(phoneMatchesOptOut('5551999998888', new Set())).toBe(false)
  })
})

describe('AutomationOptOutError', () => {
  it('is recognised by isAutomationOptOutError', () => {
    expect(isAutomationOptOutError(new AutomationOptOutError('c1'))).toBe(true)
    expect(isAutomationOptOutError(new Error('x'))).toBe(false)
  })
})
