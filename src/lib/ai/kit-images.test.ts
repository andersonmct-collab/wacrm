import { describe, expect, it } from 'vitest'
import { extractKitMarkers, kitImageUrl } from './kit-images'

describe('extractKitMarkers', () => {
  it('returns text untouched when there is no marker', () => {
    expect(extractKitMarkers('Oi! Tudo bem?')).toEqual({ text: 'Oi! Tudo bem?', kits: [] })
  })

  it('strips a single marker and returns the kit', () => {
    const r = extractKitMarkers('Pra sua conta, o ideal é algo assim 👇 [[KIT:600]]')
    expect(r.kits).toEqual([600])
    expect(r.text).toBe('Pra sua conta, o ideal é algo assim 👇')
  })

  it('accepts dotted thousands, lists and dedupes', () => {
    const r = extractKitMarkers('Veja:\n[[KIT:1.000]]\n[[KITS: 400, 1000, 10000]]\nAlguma dúvida?')
    expect(r.kits).toEqual([1000, 400, 10000])
    expect(r.text).toBe('Veja:\n\nAlguma dúvida?')
  })

  it('ignores unknown sizes', () => {
    const r = extractKitMarkers('[[KIT:750]] ok')
    expect(r.kits).toEqual([])
    expect(r.text).toBe('ok')
  })

  it('builds the public image url', () => {
    expect(kitImageUrl(2000)).toBe('https://pontuall.com.br/kits/kit_2000.jpg')
  })
})
