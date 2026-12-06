import { describe, expect, it, vi } from 'vitest'
import {
  buildBusinessMessagingPayload,
  ensureWabaDataset,
  extractDatasetId,
} from './conversions'

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response

describe('extractDatasetId', () => {
  it('reads id, data[0].dataset_id and data[0].id', () => {
    expect(extractDatasetId({ id: '1' })).toBe('1')
    expect(extractDatasetId({ data: [{ dataset_id: '2' }] })).toBe('2')
    expect(extractDatasetId({ data: [{ id: '3' }] })).toBe('3')
    expect(extractDatasetId({ data: [] })).toBeNull()
  })
})

describe('ensureWabaDataset', () => {
  it('returns the existing dataset without creating one', async () => {
    const f = vi.fn().mockResolvedValueOnce(ok({ data: [{ dataset_id: '99' }] }))
    await expect(ensureWabaDataset({ wabaId: 'w', accessToken: 't' }, f)).resolves.toEqual({
      datasetId: '99',
      created: false,
    })
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('creates the dataset when none exists', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(ok({ data: [] }))
      .mockResolvedValueOnce(ok({ id: '77' }))
    await expect(ensureWabaDataset({ wabaId: 'w', accessToken: 't' }, f)).resolves.toEqual({
      datasetId: '77',
      created: true,
    })
    expect(f.mock.calls[1][1].method).toBe('POST')
  })

  it('surfaces Meta errors', async () => {
    const f = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'Missing permission', code: 200 } }),
    })
    await expect(ensureWabaDataset({ wabaId: 'w', accessToken: 't' }, f)).rejects.toThrow('Missing permission')
  })
})

describe('buildBusinessMessagingPayload', () => {
  it('builds a Purchase with value in BRL', () => {
    const p = buildBusinessMessagingPayload({
      eventName: 'Purchase',
      ctwaClid: 'clid',
      wabaId: 'waba',
      eventTime: new Date('2026-12-06T12:00:00Z'),
      value: 15900,
    })
    expect(p.data[0]).toMatchObject({
      event_name: 'Purchase',
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: 'waba', ctwa_clid: 'clid' },
      custom_data: { currency: 'BRL', value: 15900 },
    })
  })

  it('omits custom_data without a value and adds test code', () => {
    const p = buildBusinessMessagingPayload({
      eventName: 'LeadSubmitted',
      ctwaClid: 'c',
      wabaId: 'w',
      testEventCode: 'TEST1',
    })
    expect(p.data[0]).not.toHaveProperty('custom_data')
    expect(p.test_event_code).toBe('TEST1')
  })
})

import { processPendingConversionEvents } from './conversions'

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (s: string) => `dec(${s})` }))

function fakeDb(rows: unknown[], cfg: unknown) {
  const updates: Array<{ id: unknown; patch: Record<string, unknown> }> = []
  const db = {
    from(table: string) {
      const q: Record<string, unknown> = {}
      let patch: Record<string, unknown> | null = null
      const chain = {
        select: () => chain,
        eq: (col: string, v: unknown) => {
          if (patch && col === 'id') updates.push({ id: v, patch })
          return chain
        },
        order: () => chain,
        limit: async () => ({ data: rows, error: null }),
        maybeSingle: async () => ({ data: cfg, error: null }),
        update: (p: Record<string, unknown>) => {
          patch = p
          return chain
        },
      }
      void q
      void table
      return chain
    },
  }
  return { db, updates }
}

describe('processPendingConversionEvents', () => {
  const cfg = { waba_id: 'waba', capi_dataset_id: 'ds', access_token: 'enc' }

  it('sends a Purchase and marks it sent', async () => {
    const rows = [{ id: 'e1', account_id: 'a', event_name: 'Purchase', value: '15900.00', currency: 'BRL', created_at: '2026-12-06T12:00:00Z', ad_referrals: { ctwa_clid: 'clid' } }]
    const { db, updates } = fakeDb(rows, cfg)
    const f = vi.fn().mockResolvedValue(ok({ events_received: 1 }))
    const r = await processPendingConversionEvents(db as never, { fetchImpl: f })
    expect(r).toEqual({ sent: 1, failed: 0, skipped: 0 })
    const [url, init] = f.mock.calls[0]
    expect(url).toContain('/ds/events')
    expect(init.headers.Authorization).toBe('Bearer dec(enc)')
    const body = JSON.parse(init.body)
    expect(body.data[0].custom_data).toEqual({ currency: 'BRL', value: 15900 })
    expect(updates[0].patch.status).toBe('sent')
  })

  it('skips when there is no ctwa_clid', async () => {
    const rows = [{ id: 'e2', account_id: 'a', event_name: 'LeadSubmitted', value: null, currency: 'BRL', created_at: '2026-12-06T12:00:00Z', ad_referrals: { ctwa_clid: null } }]
    const { db, updates } = fakeDb(rows, cfg)
    const f = vi.fn()
    const r = await processPendingConversionEvents(db as never, { fetchImpl: f })
    expect(r.skipped).toBe(1)
    expect(f).not.toHaveBeenCalled()
    expect(updates[0].patch.status).toBe('skipped')
  })

  it('marks failed on Meta error without retrying', async () => {
    const rows = [{ id: 'e3', account_id: 'a', event_name: 'QualifiedLead', value: null, currency: 'BRL', created_at: '2026-12-06T12:00:00Z', ad_referrals: { ctwa_clid: 'c' } }]
    const { db, updates } = fakeDb(rows, cfg)
    const f = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: 'Invalid' } }) })
    const r = await processPendingConversionEvents(db as never, { fetchImpl: f })
    expect(r.failed).toBe(1)
    expect(updates[0].patch).toMatchObject({ status: 'failed', error: 'Invalid' })
  })
})
