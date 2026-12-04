import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runAiFollowUps } from '@/lib/ai/followup'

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
  if (process.env.AI_FOLLOWUP_ENABLED === 'false') {
    return NextResponse.json({ disabled: true })
  }
  const result = await runAiFollowUps()
  return NextResponse.json(result)
}
