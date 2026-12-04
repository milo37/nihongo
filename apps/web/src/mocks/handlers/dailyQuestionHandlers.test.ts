import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockDatabase } from '@mocks/repository/mockDatabase'

const DAY_MS = 24 * 60 * 60 * 1000
const levels = ['N5', 'N4', 'N3', 'N2', 'N1'] as const

// Like the server (JLP-815) the daily question is vocabulary or grammar only.
// Every day of a full turn through the candidates is checked, so the result
// does not depend on the date the test runs on.
describe('daily question mock', () => {
  afterEach(() => vi.restoreAllMocks())

  it.each(levels)(
    '%s: every day gives a vocabulary or grammar question',
    async (level) => {
      const days = mockDatabase.listCanonicalPublicQuestionRecords({
        level
      }).length
      const start = Date.UTC(2026, 11, 5)
      for (let day = 0; day < days; day += 1) {
        vi.spyOn(Date, 'now').mockReturnValue(start + day * DAY_MS)
        const response = await fetch(
          `http://localhost/api/v1/daily-question?level=${level}`
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
          question: { subject: string }
        }
        expect(['VOCABULARY', 'GRAMMAR']).toContain(body.question.subject)
      }
    }
  )
})
