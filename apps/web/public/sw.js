// #1045 home screen, #1046 push. No fetch handler on purpose (see
// src/common/libs/homeScreenWorker.ts).
/* global self, URL, caches, fetch */
self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

// #1046: { kind, title?, body, url }
self.addEventListener('push', (event) => {
  let message = null
  try {
    message = event.data ? event.data.json() : null
  } catch {
    message = null
  }
  if (!message || typeof message.body !== 'string') return
  event.waitUntil(
    self.registration.showNotification(
      typeof message.title === 'string' ? message.title : '하루마루',
      {
        body: message.body,
        icon: '/icons/icon-192.png',
        data: { url: typeof message.url === 'string' ? message.url : '/' }
      }
    )
  )
})

// Tapping it opens the page in this site's window if one is open.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin)
  if (url.origin !== self.location.origin) return
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windows) => {
        const open = windows.find((client) => 'navigate' in client)
        if (!open) return self.clients.openWindow(url.href)
        // navigate() rejects for a tab this worker does not control.
        return open
          .focus()
          .then((client) => client.navigate(url.href))
          .catch(() => self.clients.openWindow(url.href))
      })
  )
})

// #1515: a new subscription from the browser (see devicePush.ts).
const json = (url) => fetch(url).then((response) => response.json())
const resubscribe = async (event) => {
  const saved = await (await caches.open('push-owner')).match('/push-owner')
  const owner = await saved?.json()
  if (!owner || (await json('/api/v1/me')).user?.id !== owner.userId) return
  const { endpoint, keys } = (
    event.newSubscription ??
    (await self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: (await json('/api/v1/push/config')).publicKey
    }))
  ).toJSON()
  await fetch('/api/v1/push/subscription', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint, keys, locale: owner.locale })
  })
}
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(resubscribe(event).catch(() => undefined))
})
