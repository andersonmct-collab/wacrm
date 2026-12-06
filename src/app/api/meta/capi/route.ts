import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { ensureWabaDataset, MetaCapiError } from '@/lib/meta/conversions'

/**
 * PontuAll — API de Conversões da Meta (conversas do WhatsApp).
 *
 * GET  /api/meta/capi  → estado: dataset ligado? quantas conversas de
 *                        anúncio e quantos eventos já foram enviados.
 * POST /api/meta/capi  → liga (ou confirma) o conjunto de dados da conta
 *                        do WhatsApp na Meta e guarda o ID.
 */
async function resolveAccount() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) }

  const limit = checkRateLimit(`whatsapp-admin:${user.id}`, RATE_LIMITS.whatsappAdmin)
  if (!limit.success) return { error: rateLimitResponse(limit) }

  const { data: profile } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('user_id', user.id)
    .maybeSingle()
  const accountId = profile?.account_id as string | undefined
  if (!accountId) {
    return { error: NextResponse.json({ error: 'Perfil sem conta vinculada' }, { status: 400 }) }
  }
  return { accountId }
}

export async function GET() {
  const r = await resolveAccount()
  if ('error' in r) return r.error
  const db = supabaseAdmin()
  const [{ data: config }, refs, evs] = await Promise.all([
    db.from('whatsapp_config').select('waba_id, capi_dataset_id').eq('account_id', r.accountId).maybeSingle(),
    db.from('ad_referrals').select('id', { count: 'exact', head: true }).eq('account_id', r.accountId),
    db.from('conversion_events').select('id', { count: 'exact', head: true }).eq('account_id', r.accountId).eq('status', 'sent'),
  ])
  return NextResponse.json({
    connected: !!config?.capi_dataset_id,
    datasetId: config?.capi_dataset_id ?? null,
    wabaId: config?.waba_id ?? null,
    adConversations: refs.count ?? 0,
    eventsSent: evs.count ?? 0,
  })
}

export async function POST() {
  const r = await resolveAccount()
  if ('error' in r) return r.error
  const db = supabaseAdmin()
  const { data: config } = await db
    .from('whatsapp_config')
    .select('waba_id, access_token')
    .eq('account_id', r.accountId)
    .maybeSingle()
  if (!config?.waba_id || !config.access_token) {
    return NextResponse.json({ ok: false, error: 'WhatsApp não configurado (sem WABA ou token).' }, { status: 400 })
  }

  let accessToken: string
  try {
    accessToken = decrypt(config.access_token)
  } catch {
    return NextResponse.json({ ok: false, error: 'Não foi possível ler o token salvo do WhatsApp.' }, { status: 500 })
  }

  try {
    const { datasetId, created } = await ensureWabaDataset({ wabaId: config.waba_id, accessToken })
    const { error } = await db
      .from('whatsapp_config')
      .update({ capi_dataset_id: datasetId })
      .eq('account_id', r.accountId)
    if (error) {
      return NextResponse.json({ ok: false, error: `Dataset ${datasetId} obtido, mas não foi salvo: ${error.message}` }, { status: 500 })
    }
    return NextResponse.json({ ok: true, datasetId, created })
  } catch (e) {
    const err = e instanceof MetaCapiError ? e : new MetaCapiError(String(e))
    return NextResponse.json(
      { ok: false, error: err.message, code: err.code ?? null },
      { status: 502 },
    )
  }
}
