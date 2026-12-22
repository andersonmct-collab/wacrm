import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

type Params = { params: Promise<{ id: string }> }

/**
 * POST /api/contacts/[id]/automations  (agent+)
 *
 * PontuAll: botão "Não receber automações" / "Reativar automações".
 *
 * Body: { opted_out: boolean }
 *   - true  → o contato sai de tudo que é automático: resposta da IA,
 *             acompanhamentos, retomadas, fluxos, automações e disparos.
 *   - false → volta a receber normalmente.
 *
 * A equipe continua podendo responder à mão em qualquer caso. A escrita
 * passa pelo cliente com RLS, então um contato de outra conta não é
 * encontrado (404).
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`contact-opt-out:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id: contactId } = await params
    const body = (await request.json().catch(() => null)) as { opted_out?: unknown } | null
    if (!body || typeof body.opted_out !== 'boolean') {
      return NextResponse.json(
        { error: 'Informe opted_out (true ou false).' },
        { status: 400 },
      )
    }
    const optedOut = body.opted_out

    const { data, error } = await supabase
      .from('contacts')
      .update({
        automations_opt_out: optedOut,
        automations_opt_out_at: optedOut ? new Date().toISOString() : null,
      })
      .eq('id', contactId)
      .eq('account_id', accountId)
      .select('id, automations_opt_out, automations_opt_out_at')
      .maybeSingle()

    if (error) {
      console.error('[contacts/automations] update error:', error)
      return NextResponse.json(
        { error: 'Não foi possível atualizar o contato.' },
        { status: 500 },
      )
    }
    if (!data) {
      return NextResponse.json({ error: 'Contato não encontrado.' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      automations_opt_out: data.automations_opt_out,
      automations_opt_out_at: data.automations_opt_out_at,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
