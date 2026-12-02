import { describe, expect, it } from 'vitest'
import type { Prisma } from '../generated/prisma/client.js'
import {
  type CreateStudySessionInput,
  selectStudyQuestions
} from './studySessionRepository.js'

// #1368: a listening question whose audio is not in this release's list
// never comes in a session. These rows have scripts no list has a key for.
const rows = [1, 2, 3].map((n) => ({
  questionId: `question-${n}`,
  questionVersionId: `version-${n}`,
  passageId: null,
  passageOrder: null,
  lastSeenAt: null
}))

const fakeTransaction = {
  $queryRaw: async () => rows,
  questionVersion: {
    findMany: async () =>
      rows.map(({ questionVersionId }) => ({
        id: questionVersionId,
        questionType: 'TASK_COMPREHENSION',
        listeningScript: [
          { speaker: 'N', text: `音声のない問題 ${questionVersionId}` }
        ]
      }))
  },
  questionOption: {
    findMany: async () =>
      rows.flatMap(({ questionVersionId }) =>
        ['一', '二', '三', '四'].map((text) => ({ questionVersionId, text }))
      )
  }
} as unknown as Prisma.TransactionClient

const input = (
  subject: CreateStudySessionInput['subject']
): CreateStudySessionInput => ({
  expiresAt: new Date('2026-11-30T00:00:00Z'),
  level: 'N5',
  mode: 'RANDOM',
  owner: { kind: 'GUEST', guestPrincipalId: 'guest-1' } as never,
  requestedCount: 3,
  startedAt: new Date('2026-11-29T00:00:00Z'),
  subject
})

describe('selectStudyQuestions listening audio filter (#1368)', () => {
  it('leaves out listening questions without audio', async () => {
    await expect(
      selectStudyQuestions(fakeTransaction, input('LISTENING'), null, () => 0)
    ).resolves.toEqual([])
  })

  it('keeps the same rows for a subject without audio', async () => {
    const selected = await selectStudyQuestions(
      fakeTransaction,
      input('VOCABULARY'),
      null,
      () => 0
    )
    expect(selected.map(({ questionId }) => questionId).sort()).toEqual([
      'question-1',
      'question-2',
      'question-3'
    ])
  })
})
