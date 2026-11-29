import { describe, expect, it, vi } from 'vitest'
import { ApplicationError } from '../errors/applicationError.js'
import {
  type CreateStudyOwner,
  type StudySessionRepository,
  toSessionOptions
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

describe('listening session options (#1368)', () => {
  const options = [
    { id: 'a', label: '1', text: 'はい、どうぞ。' },
    { id: 'b', label: '2', text: 'いいえ、すわりません。' },
    { id: 'c', label: '3', text: 'はい、すわって います。' }
  ]

  it('sends spoken options as numbers only while solving', () => {
    for (const questionType of [
      'QUICK_RESPONSE',
      'SUMMARY_COMPREHENSION'
    ] as const) {
      expect(toSessionOptions(questionType, options)).toEqual([
        { id: 'a', label: '1', text: '1' },
        { id: 'b', label: '2', text: '2' },
        { id: 'c', label: '3', text: '3' }
      ])
    }
  })

  it('keeps the text of options shown on screen', () => {
    for (const questionType of [
      'POINT_COMPREHENSION',
      'TASK_COMPREHENSION',
      'INTEGRATED_COMPREHENSION',
      'SHORT_READING'
    ] as const) {
      expect(toSessionOptions(questionType, options)).toEqual(options)
    }
  })
})
