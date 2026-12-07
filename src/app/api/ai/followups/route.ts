import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runAiFollowUps } from '@/lib/ai/followup'
import { runReengagement } from '@/lib/ai/reengage'

/**
 * PontuAll: AI follow-ups for customers who went quiet. Hit on a
 * schedule (e.g. every 15 minutes) with the same `x-cron-secret`
 * header as /api/automations/cron (`AUTOMATION_CRON_SECRET`).
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const expectedBuf = Buffer.from(expected)
  if (supplied.length !== expectedBuf.length || !timingSafeEqual(supplied, expectedBuf)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const followups =
    process.env.AI_FOLLOWUP_ENABLED === 'false'
      ? { disabled: true }
      : await runAiFollowUps()
  // PontuAll: retomada com modelo aprovado (7 e 30 dias sem resposta).
  const reengage = await runReengagement()
  return NextResponse.json({ ...followups, reengage })
}
