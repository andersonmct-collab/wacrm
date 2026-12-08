/*
 * PontuAll CRM — service worker.
 *
 * Só cuida das notificações push: mostra o aviso quando o servidor manda
 * um push (mensagem nova de cliente ou a IA chamando o Anderson) e abre a
 * conversa certa quando a notificação é tocada. Não faz cache de páginas:
 * o CRM precisa estar sempre com os dados ao vivo.
 */

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch (_e) {
    data = { body: event.data ? event.data.text() : '' }
  }

  const isHandoff = data.kind === 'handoff'
  const title = data.title || 'PontuAll CRM'
  const options = {
    body: data.body || '',
    icon: '/icon-192-v2.png',
    badge: '/badge-96.png',
    // Uma notificação por conversa: mensagens seguidas do mesmo cliente
    // substituem a anterior em vez de empilhar.
    tag: data.tag || 'pontuall',
    renotify: true,
    // Quando a IA chama o Anderson, o aviso fica na tela até ele tocar.
    requireInteraction: isHandoff,
    vibrate: isHandoff ? [300, 120, 300, 120, 300] : [150],
    timestamp: Date.now(),
    data: { url: data.url || '/inbox' },
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(
    (event.notification.data && event.notification.data.url) || '/inbox',
    self.location.origin,
  ).href

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus()
          if ('navigate' in client) {
            try {
              await client.navigate(target)
              return
            } catch (_e) {
              // Cliente não controlado por este SW: cai no openWindow.
            }
          }
        }
      }
      await self.clients.openWindow(target)
    })(),
  )
})
