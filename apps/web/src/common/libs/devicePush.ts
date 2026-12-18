import type { PushLocale } from '@nihongo/contracts/notification/web-push'
import { deletePushSubscription, putPushSubscription } from '@api/push'
import { getCurrentUser } from '@nihongo/browser/api/auth/getCurrentUser/index'

/**
 * #1046: this device's daily goal push. A subscription belongs to the
 * browser, so the switch shows this device only.
 * - hidden: the browser cannot take push (no switch at all)
 * - ios: iPhone/iPad before the site is added to the home screen
 * - denied: the browser blocked notifications; only its settings undo that
 * - off / on: this device has no subscription / has one
 */
export type DevicePushState = 'hidden' | 'ios' | 'denied' | 'off' | 'on'

const IOS_DEVICE = /iPhone|iPad|iPod/u

const isIosDevice = (): boolean =>
  IOS_DEVICE.test(navigator.userAgent) ||
  // iPadOS reports itself as a Mac with a touch screen.
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

const canPush = (): boolean =>
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window

const currentSubscription = async (): Promise<PushSubscription | null> => {
  if (!canPush()) return null
  const registration = await navigator.serviceWorker.getRegistration('/')
  return (await registration?.pushManager.getSubscription()) ?? null
}

export const readDevicePush = async (): Promise<DevicePushState> => {
  // iOS gives web push only to a site opened from the home screen.
  if (!canPush()) return isIosDevice() ? 'ios' : 'hidden'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted') return 'off'
  return (await currentSubscription()) ? 'on' : 'off'
}

/** Must run inside the tap that turns the switch on. */
export const askPushPermission = (): Promise<NotificationPermission> =>
  Notification.requestPermission()

// The server key is base64url; subscribe() wants its bytes.
const keyBytes = (key: string): Uint8Array<ArrayBuffer> => {
  const base64 = key.replaceAll('-', '+').replaceAll('_', '/')
  const text = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
  return Uint8Array.from(text, (char) => char.charCodeAt(0))
}

/**
 * #1515: who turned push on here, in which language, and the day it was last
 * sent. Cache Storage, so public/sw.js reads the same entry on
 * pushsubscriptionchange and puts the browser's new subscription in that
 * language. Only that member's visits (and only while that member is signed
 * in, for the worker) send it again: on a shared device another member must
 * not take over the first one's push. Failures stay quiet; the next visit
 * sends it again.
 */
interface PushOwner {
  userId: string
  locale: PushLocale
  sentOn?: string
}

const OWNER_CACHE = 'push-owner'
const OWNER_KEY = '/push-owner'

const saveOwner = async (owner: PushOwner): Promise<void> => {
  const cache = await caches.open(OWNER_CACHE)
  // Not Response.json(): Safari only has it from 17, and push works from iOS 16.4.
  await cache.put(
    OWNER_KEY,
    new Response(JSON.stringify(owner), {
      headers: { 'Content-Type': 'application/json' }
    })
  )
}

const readOwner = async (): Promise<PushOwner | null> => {
  const saved = await (await caches.open(OWNER_CACHE)).match(OWNER_KEY)
  return saved ? ((await saved.json()) as PushOwner) : null
}

const sendSubscription = (
  subscription: PushSubscription,
  locale: PushLocale
): Promise<void> => {
  const { keys } = subscription.toJSON()
  return putPushSubscription({
    endpoint: subscription.endpoint,
    keys: { p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' },
    locale
  })
}

const today = (): string => new Date().toDateString()

/** Subscribes this device (or keeps its subscription) and tells the server. */
export const turnOnDevicePush = async (
  publicKey: string,
  locale: PushLocale,
  userId: string
): Promise<void> => {
  // `ready` never settles on a page whose worker was not registered (the
  // app skips a failed registration quietly), so fail fast instead.
  if (!(await navigator.serviceWorker.getRegistration('/'))) {
    throw new Error('No service worker for push')
  }
  const registration = await navigator.serviceWorker.ready
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey)
    }))
  await sendSubscription(subscription, locale)
  await saveOwner({ userId, locale, sentOn: today() }).catch(() => undefined)
}

/**
 * #1515: sends this device's subscription again, at most once a day, so a
 * server row lost on the way comes back (the server upserts by endpoint).
 * Only for the member who turned it on, with permission and a subscription.
 * Never fails: the next day's visit tries again.
 */
export const resendDevicePush = async (): Promise<void> => {
  try {
    if (!canPush() || Notification.permission !== 'granted') return
    const owner = await readOwner()
    if (!owner || owner.sentOn === today()) return
    const subscription = await currentSubscription()
    if (!subscription || (await getCurrentUser())?.id !== owner.userId) return
    await sendSubscription(subscription, owner.locale)
    await saveOwner({ ...owner, sentOn: today() })
  } catch {
    // Signed out, offline or no Cache Storage: nothing to do now.
  }
}

/**
 * Turns this device off. Never fails: the browser drops its subscription even
 * when the server cannot be told, and the push service then answers the
 * server's next send with 'gone', which deletes it there too.
 */
export const turnOffDevicePush = async (): Promise<void> => {
  try {
    await caches.delete(OWNER_CACHE)
  } catch {
    // No Cache Storage here: nothing was saved.
  }
  try {
    const subscription = await currentSubscription()
    if (!subscription) return
    await deletePushSubscription({ endpoint: subscription.endpoint }).catch(
      () => undefined
    )
    await subscription.unsubscribe()
  } catch {
    // Nothing left to undo on this device.
  }
}
