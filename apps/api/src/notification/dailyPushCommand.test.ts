import { afterEach, describe, expect, it, vi } from 'vitest'
import webPush from 'web-push'
import {
  createWebPushSender,
  DAILY_PUSH_TTL_SECONDS
} from './dailyPushCommand.js'

const subscription = {
  id: 'subscription-1',
  endpoint: 'https://web.push.apple.com/test-endpoint',
  p256dh: 'p256dh-key',
  auth: 'auth-key',
  locale: 'ko' as const,
  dailyGoal: 30
}

const vapidDetails = {
  subject: 'https://example.test',
  publicKey: 'public-key',
  privateKey: 'private-key'
}

describe('web push sender (#1046)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends with high urgency and keeps the TTL and encoding', async () => {
    const send = vi
      .spyOn(webPush, 'sendNotification')
      .mockResolvedValue({ statusCode: 201, body: '', headers: {} })

    await expect(
      createWebPushSender(vapidDetails)(subscription, '{"body":"hi"}')
    ).resolves.toBe(201)

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.[2]).toEqual({
      vapidDetails,
      TTL: DAILY_PUSH_TTL_SECONDS,
      urgency: 'high',
      contentEncoding: 'aes128gcm',
      timeout: 10_000
    })
  })

  it('puts the Urgency header on the request', () => {
    const { publicKey, privateKey } = webPush.generateVAPIDKeys()
    const sender = webPush.generateRequestDetails(
      {
        endpoint: subscription.endpoint,
        keys: {
          // A valid P-256 point and auth secret so the payload encrypts.
          p256dh:
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg'
        }
      },
      '{"body":"hi"}',
      {
        vapidDetails: { subject: vapidDetails.subject, publicKey, privateKey },
        TTL: DAILY_PUSH_TTL_SECONDS,
        urgency: 'high',
        contentEncoding: 'aes128gcm'
      }
    )
    expect(sender.headers).toMatchObject({
      TTL: DAILY_PUSH_TTL_SECONDS,
      Urgency: 'high'
    })
  })
})
