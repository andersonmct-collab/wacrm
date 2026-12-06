import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { processPendingConversionEvents } from '@/lib/meta/conversions'

/**
 * PontuAll — envia para a Meta os eventos da API de Conversões que
 * ficaram 'pending' (negócio mudou de etapa no pipeline). Chamado pelo
 * cron da Hostinger com o cabeçalho x-cron-secret = AUTOMATION_CRON_SECRET.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const exp = Buffer.from(expected)
  if (supplied.length !== exp.length || !timingSafeEqual(supplied, exp)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const res = await processPendingConversionEvents(supabaseAdmin())
  return NextResponse.json(res)
}
