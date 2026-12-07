import { describe, expect, it } from 'vitest'
import { pickReengageStage, isSendingHours, type ReengageMsg } from './reengage'

const DAY = 86_400_000
const NOW = new Date('2026-12-07T15:00:00Z').getTime()
const ago = (d: number) => new Date(NOW - d * DAY).toISOString()
const m = (sender: ReengageMsg['sender_type'], d: number, extra: Partial<ReengageMsg> = {}): ReengageMsg => ({
  sender_type: sender, content_text: 'ok', template_name: null, created_at: ago(d), ...extra,
})

describe('pickReengageStage', () => {
  it('sends 7d after 7 days of silence', () => {
    expect(pickReengageStage([m('bot', 8), m('customer', 8.1)], NOW)).toBe('7d')
  })
  it('waits before 7 days', () => {
    expect(pickReengageStage([m('bot', 5), m('customer', 5.1)], NOW)).toBeNull()
  })
  it('skips old conversations (14+ days) without the first follow-up', () => {
    expect(pickReengageStage([m('bot', 20), m('customer', 20)], NOW)).toBeNull()
  })
  it('sends 30d 23 days after the 7d template', () => {
    const msgs = [m('bot', 23, { template_name: 'retomada_7_dias' }), m('bot', 30), m('customer', 30.1)]
    expect(pickReengageStage(msgs, NOW)).toBe('30d')
  })
  it('does not repeat after 30d', () => {
    const msgs = [m('bot', 1, { template_name: 'retomada_30_dias' }), m('bot', 24, { template_name: 'retomada_7_dias' }), m('customer', 31)]
    expect(pickReengageStage(msgs, NOW)).toBeNull()
  })
  it('respects opt-out', () => {
    expect(pickReengageStage([m('bot', 8), m('customer', 8.1, { content_text: 'agora não, obrigado' })], NOW)).toBeNull()
  })
  it('skips if a human wrote after the 7d template', () => {
    const msgs = [m('agent', 10), m('bot', 24, { template_name: 'retomada_7_dias' }), m('customer', 31)]
    expect(pickReengageStage(msgs, NOW)).toBeNull()
  })
})

describe('isSendingHours', () => {
  it('Monday 12:00 BRT is allowed', () => {
    expect(isSendingHours(new Date('2026-12-07T15:00:00Z'))).toBe(true)
  })
  it('Monday 22:00 BRT is not', () => {
    expect(isSendingHours(new Date('2026-12-08T01:00:00Z'))).toBe(false)
  })
  it('Sunday is not', () => {
    expect(isSendingHours(new Date('2026-12-06T15:00:00Z'))).toBe(false)
  })
})
