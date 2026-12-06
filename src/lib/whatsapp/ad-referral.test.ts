import { describe, expect, it } from 'vitest'
import { buildAdReferralRow } from './ad-referral'

describe('buildAdReferralRow', () => {
  const base = {
    accountId: 'acc',
    conversationId: 'conv',
    contactId: 'ct',
    waMessageId: 'wamid.1',
  }

  it('maps a Click-to-WhatsApp referral', () => {
    const row = buildAdReferralRow({
      ...base,
      referral: {
        source_id: '120250480456900003',
        source_type: 'ad',
        source_url: 'https://fb.me/x',
        headline: 'Converse conosco',
        body: 'Energia solar',
        media_type: 'image',
        ctwa_clid: 'Afc3nYt4',
      },
    })
    expect(row).toMatchObject({
      account_id: 'acc',
      conversation_id: 'conv',
      contact_id: 'ct',
      wa_message_id: 'wamid.1',
      source_id: '120250480456900003',
      source_type: 'ad',
      headline: 'Converse conosco',
      ctwa_clid: 'Afc3nYt4',
    })
  })

  it('keeps nulls for missing fields (WhatsApp Status ads have no ctwa_clid)', () => {
    const row = buildAdReferralRow({ ...base, referral: { source_id: '1', headline: '  ' } })
    expect(row.ctwa_clid).toBeNull()
    expect(row.headline).toBeNull()
    expect(row.raw).toEqual({ source_id: '1', headline: '  ' })
  })
})
