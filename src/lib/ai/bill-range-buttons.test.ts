import { describe, it, expect } from 'vitest'
import { BILL_RANGE_BUTTONS, extractBillRangeMarker, isBillRangeReply } from './bill-range-buttons'

describe('extractBillRangeMarker', () => {
  it('tira o marcador e liga os botões', () => {
    expect(extractBillRangeMarker('Oi! Quanto vem a tua conta?\n\n[[FAIXAS]]')).toEqual({
      text: 'Oi! Quanto vem a tua conta?',
      showButtons: true,
    })
  })
  it('sem marcador, texto igual e sem botões', () => {
    expect(extractBillRangeMarker('Oi!')).toEqual({ text: 'Oi!', showButtons: false })
  })
  it('só o marcador ou texto longo demais não vira botão', () => {
    expect(extractBillRangeMarker('[[FAIXAS]]').showButtons).toBe(false)
    expect(extractBillRangeMarker('a'.repeat(1100) + '[[FAIXAS]]').showButtons).toBe(false)
  })
})

describe('botões', () => {
  it('respeitam o limite de 20 caracteres e têm id próprio', () => {
    for (const b of BILL_RANGE_BUTTONS) {
      expect(b.title.length).toBeLessThanOrEqual(20)
      expect(isBillRangeReply(b.id)).toBe(true)
    }
    expect(isBillRangeReply('outro')).toBe(false)
    expect(isBillRangeReply(null)).toBe(false)
  })
})
