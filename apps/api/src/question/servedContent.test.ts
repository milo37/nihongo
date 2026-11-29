import { describe, expect, it } from 'vitest'
import {
  servedQuestionType,
  servedSubject,
  UnservedContentError
} from './servedContent.js'

describe('served content (#1368)', () => {
  it('passes the subjects and types the learner contracts name', () => {
    expect(servedSubject('READING')).toBe('READING')
    expect(servedQuestionType('SHORT_READING')).toBe('SHORT_READING')
  })

  it('refuses listening until the contracts serve it', () => {
    expect(() => servedSubject('LISTENING')).toThrow(UnservedContentError)
    expect(() => servedQuestionType('QUICK_RESPONSE')).toThrow(
      UnservedContentError
    )
  })
})
