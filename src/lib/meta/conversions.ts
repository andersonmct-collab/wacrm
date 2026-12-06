/**
 * PontuAll: API de Conversões da Meta para conversas do WhatsApp
 * ("Conversions API for Business Messaging").
 *
 * Fluxo:
 *   1. `ensureWabaDataset` — pede à Meta o conjunto de dados ligado à
 *      conta do WhatsApp (GET /{waba_id}/dataset; se não existir,
 *      POST cria). O ID fica em whatsapp_config.capi_dataset_id.
 *   2. `sendBusinessMessagingEvent` — POST /{dataset_id}/events com
 *      action_source = business_messaging, messaging_channel = whatsapp
 *      e o ctwa_clid do clique no anúncio.
 *
 * Usa o mesmo token do WhatsApp que o CRM já guarda (usuário do sistema).
 * Ele precisa da permissão `whatsapp_business_manage_events`.
 */

const META_API_VERSION = 'v21.0'
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`

/** Eventos que a Meta aceita em business_messaging. */
export const BUSINESS_MESSAGING_EVENTS = [
  'LeadSubmitted',
  'QualifiedLead',
  'Purchase',
] as const
export type BusinessMessagingEvent = (typeof BUSINESS_MESSAGING_EVENTS)[number]

export class MetaCapiError extends Error {
  constructor(
    message: string,
    public readonly code?: number,
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'MetaCapiError'
  }
}

type FetchLike = typeof fetch

async function graph(
  fetchImpl: FetchLike,
  method: 'GET' | 'POST',
  path: string,
  accessToken: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  const res = await fetchImpl(`${META_API_BASE}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || json.error) {
    const err = (json.error ?? {}) as { message?: string; code?: number }
    throw new MetaCapiError(
      err.message || `Meta respondeu ${res.status}`,
      err.code,
      json.error,
    )
  }
  return json
}

/** Lê o ID de dataset das várias formas que a Meta devolve. */
export function extractDatasetId(json: Record<string, unknown>): string | null {
  if (typeof json.id === 'string' && json.id) return json.id
  const data = json.data
  if (Array.isArray(data) && data.length > 0) {
    const first = data[0] as { dataset_id?: string; id?: string }
    return first.dataset_id || first.id || null
  }
  return null
}

/**
 * Devolve o dataset ligado à conta do WhatsApp, criando se preciso.
 */
export async function ensureWabaDataset(
  args: { wabaId: string; accessToken: string },
  fetchImpl: FetchLike = fetch,
): Promise<{ datasetId: string; created: boolean }> {
  const existing = await graph(fetchImpl, 'GET', `${args.wabaId}/dataset`, args.accessToken)
  const found = extractDatasetId(existing)
  if (found) return { datasetId: found, created: false }

  const created = await graph(fetchImpl, 'POST', `${args.wabaId}/dataset`, args.accessToken)
  const id = extractDatasetId(created)
  if (!id) throw new MetaCapiError('A Meta não devolveu o ID do conjunto de dados.')
  return { datasetId: id, created: true }
}

/** Monta o corpo do evento (puro — testável). */
export function buildBusinessMessagingPayload(args: {
  eventName: BusinessMessagingEvent
  ctwaClid: string
  wabaId: string
  eventTime?: Date
  value?: number | null
  currency?: string | null
  testEventCode?: string | null
}) {
  const event: Record<string, unknown> = {
    event_name: args.eventName,
    event_time: Math.floor((args.eventTime ?? new Date()).getTime() / 1000),
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: {
      whatsapp_business_account_id: args.wabaId,
      ctwa_clid: args.ctwaClid,
    },
  }
  if (args.value != null && Number.isFinite(args.value)) {
    event.custom_data = {
      currency: (args.currency || 'BRL').toUpperCase(),
      value: Math.round(args.value * 100) / 100,
    }
  }
  return {
    data: [event],
    ...(args.testEventCode ? { test_event_code: args.testEventCode } : {}),
  }
}

export async function sendBusinessMessagingEvent(
  args: Parameters<typeof buildBusinessMessagingPayload>[0] & {
    datasetId: string
    accessToken: string
  },
  fetchImpl: FetchLike = fetch,
): Promise<Record<string, unknown>> {
  const { datasetId, accessToken, ...rest } = args
  return graph(
    fetchImpl,
    'POST',
    `${datasetId}/events`,
    accessToken,
    buildBusinessMessagingPayload(rest),
  )
}
