import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { runBackup } from '@/lib/backup/run-backup'
import { sendPushToAccount } from '@/lib/push/send'

export const maxDuration = 300

/**
 * PontuAll: cópia de segurança diária, chamada pelo cron da Hostinger com
 * o cabeçalho x-cron-secret = AUTOMATION_CRON_SECRET. A resposta traz só
 * o resumo; os dados nunca saem por aqui.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const exp = Buffer.from(expected)
  if (supplied.length !== exp.length || !timingSafeEqual(supplied, exp)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = supabaseAdmin()
  try {
    const result = await runBackup(db)
    console.info('[backup] ok:', JSON.stringify(result))
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[backup] falhou:', message)
    // Uma cópia que para em silêncio é igual a não ter cópia.
    const { data } = await db.from('accounts').select('id')
    for (const account of data ?? []) {
      await sendPushToAccount(db, account.id, {
        kind: 'handoff',
        title: '⚠️ A cópia de segurança do CRM falhou',
        body: 'A cópia de hoje não foi feita. Peça para o Claude conferir.',
        url: '/dashboard',
        tag: 'backup-falhou',
      })
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
