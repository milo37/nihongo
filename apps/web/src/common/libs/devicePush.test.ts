import { putPushSubscription } from '@api/push'
import { getCurrentUser } from '@nihongo/browser/api/auth/getCurrentUser/index'
import {
  resendDevicePush,
  turnOffDevicePush,
  turnOnDevicePush
} from '@common/libs/devicePush'
// The worker as served, read as text (public/ is not a module).
import swSource from '/public/sw.js?raw'

vi.mock('@api/push', () => ({
  putPushSubscription: vi.fn(() => Promise.resolve()),
  deletePushSubscription: vi.fn(() => Promise.resolve())
}))
vi.mock('@nihongo/browser/api/auth/getCurrentUser/index', () => ({
  getCurrentUser: vi.fn()
}))

const put = vi.mocked(putPushSubscription)
const me = vi.mocked(getCurrentUser)
const member = (id: string) =>
  ({ id, name: 'm', role: 'USER', targetLevel: null }) as Awaited<
    ReturnType<typeof getCurrentUser>
  >

// A Cache Storage of one in-memory map, enough for the owner entry.
const store = new Map<string, Map<string, Response>>()
const fakeCaches = {
  open: (name: string) => {
    const cache = store.get(name) ?? new Map<string, Response>()
    store.set(name, cache)
    return Promise.resolve({
      put: (key: string, response: Response) => {
        cache.set(key, response)
        return Promise.resolve()
      },
      match: (key: string) => Promise.resolve(cache.get(key)?.clone())
    })
  },
  delete: (name: string) => Promise.resolve(store.delete(name))
}

const subscription = {
  endpoint: 'https://push.example/1',
  toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }),
  unsubscribe: vi.fn(() => Promise.resolve(true))
}
let subscribed: typeof subscription | null = subscription
const registration = {
  pushManager: {
    getSubscription: () => Promise.resolve(subscribed),
    subscribe: () => Promise.resolve(subscription)
  }
}

beforeEach(() => {
  store.clear()
  subscribed = subscription
  vi.stubGlobal('caches', fakeCaches)
  vi.stubGlobal('PushManager', {})
  vi.stubGlobal('Notification', { permission: 'granted' })
  vi.stubGlobal('navigator', {
    ...navigator,
    serviceWorker: {
      getRegistration: () => Promise.resolve(registration),
      ready: Promise.resolve(registration)
    }
  })
  me.mockResolvedValue(member('u1'))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const sent = {
  endpoint: 'https://push.example/1',
  keys: { p256dh: 'p', auth: 'a' },
  locale: 'ja'
}

describe('resendDevicePush (#1515)', () => {
  it('sends the subscription again for the member who turned it on, once a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 17, 9))
    await turnOnDevicePush('key', 'ja', 'u1')
    expect(put).toHaveBeenCalledTimes(1)

    await resendDevicePush()
    expect(put).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date(2026, 11, 18, 9))
    await resendDevicePush()
    await resendDevicePush()
    expect(put).toHaveBeenCalledTimes(2)
    expect(put).toHaveBeenLastCalledWith(sent)
  })

  it('keeps the member on Safari 16, which has no Response.json()', async () => {
    vi.spyOn(Response, 'json').mockImplementation(() => {
      throw new TypeError('Response.json is not a function')
    })
    put.mockClear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 17, 9))
    await turnOnDevicePush('key', 'ja', 'u1')
    vi.setSystemTime(new Date(2026, 11, 18, 9))
    await resendDevicePush()
    expect(put).toHaveBeenCalledTimes(2)
    vi.mocked(Response.json).mockRestore()
  })

  it('sends nothing for another member, signed out, no permission, no subscription or never turned on', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 17, 9))
    await resendDevicePush()
    await turnOnDevicePush('key', 'ja', 'u1')
    vi.setSystemTime(new Date(2026, 11, 18, 9))
    put.mockClear()

    me.mockResolvedValue(member('u2'))
    await resendDevicePush()
    me.mockResolvedValue(null)
    await resendDevicePush()
    me.mockRejectedValue(new Error('offline'))
    await resendDevicePush()
    me.mockResolvedValue(member('u1'))

    vi.stubGlobal('Notification', { permission: 'default' })
    await resendDevicePush()
    vi.stubGlobal('Notification', { permission: 'granted' })

    subscribed = null
    await resendDevicePush()
    expect(put).not.toHaveBeenCalled()
  })

  it('forgets the member when push is turned off (logout too)', async () => {
    await turnOnDevicePush('key', 'ko', 'u1')
    await turnOffDevicePush()
    put.mockClear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2099, 0, 1))
    await resendDevicePush()
    expect(put).not.toHaveBeenCalled()
    expect(store.get('push-owner')?.size ?? 0).toBe(0)
  })
})

describe('sw.js pushsubscriptionchange (#1515)', () => {
  const run = async (
    owner: object | null,
    meId: string | null,
    newSubscription: object | null
  ) => {
    store.clear()
    if (owner) {
      await (
        await fakeCaches.open('push-owner')
      ).put('/push-owner', Response.json(owner))
    }
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchStub = (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const body =
        url === '/api/v1/me'
          ? meId
            ? { kind: 'USER', user: { id: meId } }
            : { kind: 'GUEST' }
          : { publicKey: 'server-key' }
      return Promise.resolve(Response.json(body))
    }
    const listeners: Record<string, (event: unknown) => void> = {}
    const subscribe = vi.fn(() =>
      Promise.resolve({
        toJSON: () => ({
          endpoint: 'https://push.example/again',
          keys: { p256dh: 'p2', auth: 'a2' }
        })
      })
    )
    const self = {
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners[type] = listener
      },
      registration: { pushManager: { subscribe } },
      location: { origin: 'https://app.example' }
    }
    new Function('self', 'caches', 'fetch', swSource)(
      self,
      fakeCaches,
      fetchStub
    )
    let done: Promise<unknown> = Promise.resolve()
    listeners.pushsubscriptionchange?.({
      newSubscription,
      waitUntil: (promise: Promise<unknown>) => {
        done = promise
      }
    })
    await done
    return { calls, subscribe }
  }

  const fresh = {
    toJSON: () => ({
      endpoint: 'https://push.example/new',
      keys: { p256dh: 'p1', auth: 'a1' }
    })
  }

  it('puts the new subscription in the saved language for the same member', async () => {
    const { calls } = await run({ userId: 'u1', locale: 'ja' }, 'u1', fresh)
    const putCall = calls.find((call) => call.init?.method === 'PUT')
    expect(putCall?.url).toBe('/api/v1/push/subscription')
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      endpoint: 'https://push.example/new',
      keys: { p256dh: 'p1', auth: 'a1' },
      locale: 'ja'
    })
  })

  it('subscribes again with the server key when the browser gives none', async () => {
    const { calls, subscribe } = await run(
      { userId: 'u1', locale: 'ko' },
      'u1',
      null
    )
    expect(subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: 'server-key'
    })
    const putCall = calls.find((call) => call.init?.method === 'PUT')
    expect(JSON.parse(String(putCall?.init?.body)).endpoint).toBe(
      'https://push.example/again'
    )
  })

  it('puts nothing for another member, a guest or a device never turned on', async () => {
    for (const [owner, meId] of [
      [{ userId: 'u1', locale: 'ko' }, 'u2'],
      [{ userId: 'u1', locale: 'ko' }, null],
      [null, 'u1']
    ] as const) {
      const { calls } = await run(owner, meId, fresh)
      expect(calls.some((call) => call.init?.method === 'PUT')).toBe(false)
    }
  })
})
