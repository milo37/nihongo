import { GUEST_DAILY_SESSION_LIMIT_PER_IP } from '@nihongo/contracts/study/guest-limits'
import { describe, expect, it, vi } from 'vitest'
import { ApplicationError } from '../errors/applicationError.js'
import type { PrismaClient } from '../generated/prisma/client.js'
import type { ApplicationRateLimiter } from '../middleware/applicationRateLimiter.js'
import { createJsonLogger } from '../observability/logger.js'
import {
  DAILY_SESSIONS_ALERT_FLOOR,
  createDailySessionsAlert,
  dailySessionsThreshold,
  medianOf,
  type DailySessionsSource
} from './dailySessionsAlert.js'
import { createGuestIpDailyCounter } from './guestIpDailyCounter.js'

// JLP-1020: alerts for unusual use. Nothing here refuses more than before.

const IP = '198.51.100.23'
const KEY_SECRET = 'abuse-alert-unit-fixture-only'
/** 2026-12-09 23:59 and 2026-12-10 00:00 in Korea time. */
const BEFORE_MIDNIGHT = new Date('2026-12-09T14:59:00.000Z')
const AFTER_MIDNIGHT = new Date('2026-12-09T15:00:00.000Z')

/** The real limiter's rule in memory: counts per key, refused at max. */
const memoryLimiter = (): ApplicationRateLimiter => {
  const counts = new Map<string, number>()
  return {
    consume: async ({ clientIp, operation, max }) => {
      const key = `${operation}|${clientIp}`
      const count = counts.get(key) ?? 0
      if (count >= max) {
        throw new ApplicationError({
          code: 'RATE_LIMITED',
          message: 'limited',
          retryable: true,
          retryAfterSeconds: 1
        })
      }
      counts.set(key, count + 1)
      return count + 1
    }
  }
}

const jsonLines = () => {
  const lines: string[] = []
  const logger = createJsonLogger('warn', (line) => lines.push(line))
  return { lines, logger }
}

describe('guest IP reaching its daily limit (JLP-1020)', () => {
  const counterWith = (logger: ReturnType<typeof jsonLines>['logger']) =>
    createGuestIpDailyCounter({
      client: {} as PrismaClient,
      keySecret: KEY_SECRET,
      rateLimiter: memoryLimiter(),
      logger
    })

  it('logs once at the 60th set, not after, and again the next Korea day', async () => {
    const { lines, logger } = jsonLines()
    const counter = counterWith(logger)
    for (let set = 1; set < GUEST_DAILY_SESSION_LIMIT_PER_IP; set += 1) {
      await counter.record(IP, BEFORE_MIDNIGHT)
    }
    expect(lines).toEqual([])

    await counter.record(IP, BEFORE_MIDNIGHT)
    expect(lines).toHaveLength(1)
    const logged = JSON.parse(lines[0]!) as Record<string, unknown>
    expect(logged).toMatchObject({
      level: 'warn',
      event: 'study.guest_ip_daily_limit_reached',
      sessionsToday: GUEST_DAILY_SESSION_LIMIT_PER_IP,
      day: '2026-12-09'
    })
    expect(logged.ipKey).toMatch(/^[0-9a-f]{16}$/u)
    // Never the IP, nor any part of it.
    expect(lines[0]).not.toContain(IP)
    expect(lines[0]).not.toContain('198.51')

    // Later sets are refused by the limit; the counter adds no more lines.
    await counter.record(IP, BEFORE_MIDNIGHT)
    await counter.record(IP, BEFORE_MIDNIGHT)
    expect(lines).toHaveLength(1)

    for (let set = 1; set <= GUEST_DAILY_SESSION_LIMIT_PER_IP; set += 1) {
      await counter.record(IP, AFTER_MIDNIGHT)
    }
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[1]!)).toMatchObject({ day: '2026-12-10' })
    expect(lines[1]).not.toContain(IP)
  })

  it('logs once across servers that share the stored count', async () => {
    const { lines, logger } = jsonLines()
    const shared = memoryLimiter()
    const servers = [1, 2, 3].map(() =>
      createGuestIpDailyCounter({
        client: {} as PrismaClient,
        keySecret: KEY_SECRET,
        rateLimiter: shared,
        logger
      })
    )
    for (let set = 0; set < GUEST_DAILY_SESSION_LIMIT_PER_IP + 6; set += 1) {
      await servers[set % 3]!.record(IP, BEFORE_MIDNIGHT)
    }
    expect(lines).toHaveLength(1)
  })

  it('logs nothing when the limiter gives no count', async () => {
    const warn = vi.fn()
    const counter = createGuestIpDailyCounter({
      client: {} as PrismaClient,
      keySecret: KEY_SECRET,
      rateLimiter: { consume: async () => undefined },
      logger: { warn }
    })
    await counter.record(IP, BEFORE_MIDNIGHT)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('a day with far more sets than usual (JLP-1020)', () => {
  const sourceWith = (usualDays: number[], today: { value: number }) => {
    const source: DailySessionsSource = {
      count: vi.fn(async () => today.value),
      countPerDay: vi.fn(async () => usualDays)
    }
    return source
  }

  const alertWith = (
    usualDays: number[],
    at: { value: Date } = { value: BEFORE_MIDNIGHT }
  ) => {
    const today = { value: 0 }
    const { lines, logger } = jsonLines()
    const source = sourceWith(usualDays, today)
    const alert = createDailySessionsAlert({
      source,
      logger,
      now: () => at.value,
      checkIntervalMs: 0
    })
    const setsToday = async (value: number) => {
      today.value = value
      await alert.check()
    }
    return { lines, source, setsToday, at }
  }

  it('takes the median of the usual days, not the mean', () => {
    expect(medianOf([])).toBeNull()
    expect(medianOf([40, 10, 900])).toBe(40)
    expect(medianOf([30, 50])).toBe(40)
    expect(dailySessionsThreshold(null)).toBe(DAILY_SESSIONS_ALERT_FLOOR)
    expect(dailySessionsThreshold(40)).toBe(150)
    expect(dailySessionsThreshold(80)).toBe(240)
  })

  it('uses the floor 150 for a usual day of 40: 149 no, 150 once, 300 no more', async () => {
    const f = alertWith([40, 35, 41, 900, 38, 44, 40])
    await f.setsToday(149)
    expect(f.lines).toEqual([])
    await f.setsToday(150)
    await f.setsToday(300)
    expect(f.lines).toHaveLength(1)
    expect(JSON.parse(f.lines[0]!)).toMatchObject({
      level: 'warn',
      event: 'study.daily_sessions_high',
      sessionsToday: 150,
      usualSessions: 40,
      threshold: 150,
      day: '2026-12-09'
    })
    // The usual value is read once a day, not on every set.
    expect(f.source.countPerDay).toHaveBeenCalledTimes(1)
  })

  it('logs at 240 for a usual day of 80', async () => {
    const f = alertWith([80, 80, 80, 80, 80, 80, 80])
    await f.setsToday(239)
    expect(f.lines).toEqual([])
    await f.setsToday(240)
    expect(JSON.parse(f.lines[0]!)).toMatchObject({
      sessionsToday: 240,
      usualSessions: 80,
      threshold: 240
    })
  })

  it('uses the floor when there is no earlier day', async () => {
    const f = alertWith([])
    await f.setsToday(149)
    expect(f.lines).toEqual([])
    await f.setsToday(150)
    expect(JSON.parse(f.lines[0]!)).toMatchObject({
      usualSessions: 0,
      threshold: 150
    })
  })

  it('starts again at midnight Korea time and reads the 7 days before it', async () => {
    const f = alertWith([40])
    await f.setsToday(150)
    expect(f.lines).toHaveLength(1)

    f.at.value = AFTER_MIDNIGHT
    await f.setsToday(150)
    expect(f.lines).toHaveLength(2)
    expect(JSON.parse(f.lines[1]!)).toMatchObject({ day: '2026-12-10' })
    expect(f.source.countPerDay).toHaveBeenLastCalledWith(
      new Date('2026-12-02T15:00:00.000Z'),
      AFTER_MIDNIGHT
    )
    expect(f.source.count).toHaveBeenLastCalledWith(
      AFTER_MIDNIGHT,
      new Date('2026-12-10T15:00:00.000Z')
    )
  })

  it('logs at most once a day on each server, even when checks overlap', async () => {
    const today = { value: 500 }
    const { lines, logger } = jsonLines()
    const servers = [1, 2].map(() =>
      createDailySessionsAlert({
        source: sourceWith([40], today),
        logger,
        now: () => BEFORE_MIDNIGHT,
        checkIntervalMs: 0
      })
    )
    await Promise.all(
      servers.flatMap((server) => [server.check(), server.check()])
    )
    await servers[0]!.check()
    expect(lines).toHaveLength(2)
  })

  it('reads today at most once a minute on a server', async () => {
    const at = { value: BEFORE_MIDNIGHT }
    const today = { value: 10 }
    const source = sourceWith([40], today)
    const { logger } = jsonLines()
    const alert = createDailySessionsAlert({
      source,
      logger,
      now: () => at.value
    })
    await alert.check()
    await alert.check()
    expect(source.count).toHaveBeenCalledTimes(1)
    at.value = new Date(BEFORE_MIDNIGHT.getTime() + 59_999)
    await alert.check()
    expect(source.count).toHaveBeenCalledTimes(1)
    at.value = new Date(BEFORE_MIDNIGHT.getTime() + 60_000)
    await alert.check()
    expect(source.count).toHaveBeenCalledTimes(2)
  })

  it('never throws and tries the usual value again after a failure', async () => {
    const today = { value: 150 }
    const source: DailySessionsSource = {
      count: vi.fn(async () => today.value),
      countPerDay: vi
        .fn<DailySessionsSource['countPerDay']>()
        .mockRejectedValueOnce(new Error('database unavailable'))
        .mockResolvedValue([40])
    }
    const { lines, logger } = jsonLines()
    const alert = createDailySessionsAlert({
      source,
      logger,
      now: () => BEFORE_MIDNIGHT,
      checkIntervalMs: 0
    })
    await expect(alert.check()).resolves.toBeUndefined()
    expect(lines).toEqual([])
    await alert.check()
    expect(lines).toHaveLength(1)
  })
})
