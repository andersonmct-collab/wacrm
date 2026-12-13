import { describe, expect, it, vi } from 'vitest'

vi.mock('./admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: vi.fn() }))

import { greetingHint, isFollowUpHours, nextFollowUpStage, type Msg } from './followup'

const H = 3_600_000
const T0 = new Date('2026-12-07T20:14:42Z').getTime() // cliente 17:14 (BRT)
const at = (h: number) => new Date(T0 + h * H).toISOString()
const m = (sender: Msg['sender_type'], h: number, ai = sender === 'bot'): Msg => ({
  id: `${sender}-${h}`,
  sender_type: sender,
  ai_generated: ai,
  created_at: at(h),
})
// `after` vem do mais novo para o mais antigo
const newestFirst = (...list: Msg[]) => [...list].reverse()

describe('nextFollowUpStage', () => {
  it('bot answered → follow-up 1', () => {
    expect(nextFollowUpStage(newestFirst(m('bot', 0.01)), T0)).toBe(1)
  })
  it('person answered by hand → follow-up 1 (caso da Jozi)', () => {
    expect(nextFollowUpStage(newestFirst(m('bot', 0.01), m('agent', 1.1, false)), T0)).toBe(1)
  })
  it('bot reply with kit images counts as one reply', () => {
    expect(
      nextFollowUpStage(newestFirst(m('bot', 0.01), m('bot', 0.02), m('bot', 0.03)), T0),
    ).toBe(1)
  })
  it('after follow-up 1 → follow-up 2', () => {
    expect(nextFollowUpStage(newestFirst(m('bot', 0.01), m('agent', 1.1, false), m('bot', 4.2)), T0)).toBe(2)
  })
  it('after two follow-ups → follow-up 3', () => {
    expect(nextFollowUpStage(newestFirst(m('bot', 0.01), m('bot', 1.1), m('bot', 4.2)), T0)).toBe(3)
  })
  it('after three follow-ups → follow-up 4', () => {
    expect(
      nextFollowUpStage(newestFirst(m('bot', 0.01), m('bot', 1.1), m('bot', 4.2), m('bot', 14.8)), T0),
    ).toBe(4)
  })
  it('after four follow-ups → nothing', () => {
    expect(
      nextFollowUpStage(
        newestFirst(m('bot', 0.01), m('bot', 1.1), m('bot', 4.2), m('bot', 14.8), m('bot', 18.9)),
        T0,
      ),
    ).toBeNull()
  })
  it('nothing after the customer → nothing', () => {
    expect(nextFollowUpStage([], T0)).toBeNull()
  })
})

describe('isFollowUpHours (8h–20h Brasília)', () => {
  it('allows 8h', () => expect(isFollowUpHours(new Date('2026-12-08T11:00:00Z'))).toBe(true))
  it('allows 19h59', () => expect(isFollowUpHours(new Date('2026-12-08T22:59:00Z'))).toBe(true))
  it('blocks 20h', () => expect(isFollowUpHours(new Date('2026-12-08T23:00:00Z'))).toBe(false))
  it('blocks 7h59', () => expect(isFollowUpHours(new Date('2026-12-08T10:59:00Z'))).toBe(false))
  it('blocks midnight', () => expect(isFollowUpHours(new Date('2026-12-08T03:00:00Z'))).toBe(false))
})

describe('greetingHint (Brasília)', () => {
  it('bom dia às 8h', () => expect(greetingHint(new Date('2026-12-08T11:00:00Z'))).toContain('bom dia'))
  it('boa tarde às 15h', () => expect(greetingHint(new Date('2026-12-08T18:00:00Z'))).toContain('boa tarde'))
  it('boa noite às 19h', () => expect(greetingHint(new Date('2026-12-08T22:00:00Z'))).toContain('boa noite'))
})
