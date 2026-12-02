import { describe, expect, it } from 'vitest'
import {
  createListeningAudioLookup,
  listeningAudioKey
} from '../content/listeningAudio.js'
import { listeningVersionIdsWithAudio } from './listeningAudioCandidates.js'

const voices = { M: 'Takumi', F: 'Kazuha', N: 'Tomoko' }
const script = [{ speaker: 'F' as const, text: 'これは だれの かさですか。' }]
const made = {
  questionVersionId: 'with-audio',
  questionType: 'QUICK_RESPONSE' as const,
  listeningScript: script,
  optionTexts: ['あおい かさです。', 'きのう かいました。', 'わたしのです。']
}

describe('listening session candidates (#1368)', () => {
  it('keeps only listening questions whose audio this release lists', () => {
    const lookup = createListeningAudioLookup({
      schemaVersion: 1,
      engine: 'polly-neural',
      voices,
      items: [
        {
          key: listeningAudioKey({
            ...made,
            script,
            engine: 'polly-neural',
            voices
          }),
          durationMs: 3000
        }
      ]
    })
    const candidates = [
      made,
      // Same script, other answers: another file, not made.
      {
        ...made,
        questionVersionId: 'no-audio',
        optionTexts: ['はい。', 'いいえ。', 'どうも。']
      },
      { ...made, questionVersionId: 'bad-script', listeningScript: null }
    ]
    expect([...listeningVersionIdsWithAudio(candidates, lookup)]).toEqual([
      'with-audio'
    ])
    // An empty list (or none) means no listening question at all.
    expect(
      listeningVersionIdsWithAudio(candidates, createListeningAudioLookup(null))
        .size
    ).toBe(0)
  })
})
