import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { sendPushToUser } from '@/lib/push/send'

/** POST /api/push/test — manda uma notificação de teste para os aparelhos do usuário. */
export async function POST() {
  try {
    const { userId } = await getCurrentAccount()
    const sent = await sendPushToUser(supabaseAdmin(), userId, {
      kind: 'test',
      title: 'PontuAll CRM',
      body: 'Notificações funcionando! É assim que vão chegar as mensagens dos clientes.',
      url: '/inbox',
      tag: 'pontuall-teste',
    })
    return NextResponse.json({ sent })
  } catch (err) {
    return toErrorResponse(err)
  }
}
