import { describe, expect, it, vi } from 'vitest'
import { ApplicationError } from '../errors/applicationError.js'
import type {
  CreateStudyOwner,
  StudySessionRepository
} from './studySessionRepository.js'
import { createStudySessionService } from './studySessionService.js'

const member: CreateStudyOwner = {
  kind: 'USER',
  userId: '22222222-2222-4222-8222-222222222222'
}
const guests: readonly CreateStudyOwner[] = [
  { kind: 'NEW_GUEST' } as CreateStudyOwner,
  {
    kind: 'GUEST_OR_NEW',
    guestPrincipalId: '33333333-3333-4333-8333-333333333333'
  } as CreateStudyOwner
]
const listening = {
  level: 'N5',
  subject: 'LISTENING',
  mode: 'RANDOM',
  count: 5
} as const

const serviceWith = (create = vi.fn()) =>
  createStudySessionService(
    { create, findOwnedById: vi.fn() } as unknown as StudySessionRepository,
    () => new Date('2026-11-29T03:00:00.000Z')
  )

const rejection = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  )
  expect(error).toBeInstanceOf(ApplicationError)
  return error as ApplicationError
}

describe('listening sessions are for members (#1368)', () => {
  it.each(guests)(
    'asks a guest ($kind) to sign in, writing nothing',
    async (guest) => {
      const create = vi.fn()
      const error = await rejection(
        serviceWith(create).create(listening, guest)
      )
      expect(error.code).toBe('AUTHENTICATION_REQUIRED')
      expect(create).not.toHaveBeenCalled()
    }
  )

  it('caps a random listening set at five for a member', async () => {
    const create = vi.fn()
    const error = await rejection(
      serviceWith(create).create({ ...listening, count: 10 }, member)
    )
    expect(error.code).toBe('VALIDATION_ERROR')
    expect(create).not.toHaveBeenCalled()
  })
})
