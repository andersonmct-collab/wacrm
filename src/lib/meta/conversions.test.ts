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
