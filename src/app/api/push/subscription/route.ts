import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { getVapidKeys } from '@/lib/push/send'

/**
 * PontuAll: inscrição deste aparelho nas notificações push.
 *
 *   GET    → chave pública VAPID + preferência do aparelho (se ?endpoint=)
 *   POST   → salva/atualiza a inscrição { subscription, notifyAll }
 *   PATCH  → muda só a preferência { endpoint, notifyAll }
 *   DELETE → remove a inscrição { endpoint }
 *
 * Escreve pelo service role (o endpoint é único entre usuários: se o
 * mesmo navegador trocar de login, a inscrição passa para quem está
 * logado agora), mas sempre com o user_id/account_id da sessão.
 */

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

export async function GET(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const keys = await getVapidKeys(db)
    const endpoint = new URL(request.url).searchParams.get('endpoint')
    let subscribed = false
    let notifyAll = true
    if (endpoint) {
      const { data } = await db
        .from('push_subscriptions')
        .select('notify_all')
        .eq('endpoint', endpoint)
        .eq('user_id', userId)
        .maybeSingle()
      if (data) {
        subscribed = true
        notifyAll = data.notify_all
      }
    }
    return NextResponse.json({ publicKey: keys.publicKey, subscribed, notifyAll })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { userId, accountId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as {
      subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
      notifyAll?: unknown
    } | null
    const sub = body?.subscription
    if (!sub || !isHttpsUrl(sub.endpoint)) return bad('Inscrição inválida')
    const p256dh = sub.keys?.p256dh
    const auth = sub.keys?.auth
    if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) {
      return bad('Inscrição inválida')
    }
    const notifyAll = body?.notifyAll === undefined ? true : body.notifyAll === true

    const { error } = await supabaseAdmin()
      .from('push_subscriptions')
      .upsert(
        {
          endpoint: sub.endpoint,
          p256dh,
          auth,
          user_id: userId,
          account_id: accountId,
          notify_all: notifyAll,
          user_agent: (request.headers.get('user-agent') ?? '').slice(0, 300),
        },
        { onConflict: 'endpoint' },
      )
    if (error) {
      console.error('[push/subscription POST]', error)
      return NextResponse.json({ error: 'Não foi possível salvar' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, notifyAll })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as {
      endpoint?: unknown
      notifyAll?: unknown
    } | null
    if (!isHttpsUrl(body?.endpoint) || typeof body?.notifyAll !== 'boolean') {
      return bad('Dados inválidos')
    }
    const { error } = await supabaseAdmin()
      .from('push_subscriptions')
      .update({ notify_all: body.notifyAll })
      .eq('endpoint', body.endpoint)
      .eq('user_id', userId)
    if (error) return NextResponse.json({ error: 'Não foi possível salvar' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null
    if (!isHttpsUrl(body?.endpoint)) return bad('Dados inválidos')
    await supabaseAdmin()
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', body.endpoint)
      .eq('user_id', userId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
