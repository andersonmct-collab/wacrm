import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendBusinessMessagingEvent, MetaCapiError } from '@/lib/meta/conversions'

/**
 * PontuAll — POST /api/meta/capi/test  { testEventCode: "TEST123" }
 * Manda um evento LeadSubmitted de TESTE (aparece só em "Eventos de
 * teste" no Gerenciador de Eventos; não conta nos resultados).
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
  const body = (await request.json().catch(() => ({}))) as { testEventCode?: string }
  const code = (body.testEventCode ?? '').trim()
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(code)) {
    return NextResponse.json({ error: 'Informe o código de teste do Gerenciador de Eventos' }, { status: 400 })
  }
  const { data: profile } = await supabase.from('profiles').select('account_id').eq('user_id', user.id).maybeSingle()
  if (!profile?.account_id) return NextResponse.json({ error: 'Perfil sem conta' }, { status: 400 })

  const db = supabaseAdmin()
  const { data: cfg } = await db
    .from('whatsapp_config')
    .select('waba_id, capi_dataset_id, access_token')
    .eq('account_id', profile.account_id)
    .maybeSingle()
  if (!cfg?.waba_id || !cfg.capi_dataset_id || !cfg.access_token) {
    return NextResponse.json({ error: 'API de Conversões não conectada' }, { status: 400 })
  }
  try {
    const resp = await sendBusinessMessagingEvent({
      datasetId: cfg.capi_dataset_id,
      accessToken: decrypt(cfg.access_token),
      wabaId: cfg.waba_id,
      eventName: 'LeadSubmitted',
      ctwaClid: 'TESTE-PONTUALL-CRM',
      testEventCode: code,
    })
    return NextResponse.json({ ok: true, meta: resp })
  } catch (e) {
    const err = e instanceof MetaCapiError ? e : new MetaCapiError(String(e))
    return NextResponse.json({ ok: false, error: err.message, code: err.code ?? null, details: err.details ?? null }, { status: 502 })
  }
}
