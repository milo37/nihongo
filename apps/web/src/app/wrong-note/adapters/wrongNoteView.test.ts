import { submitStudyAnswers } from '@/test/studySubmission'
import { createStudySessionV2 } from '@api/study/createStudySessionV2'
import { getWrongNoteV1 } from '@api/wrong-note/getWrongNoteV1'
import { toCanonicalStudySessionView } from '@app/practice/adapters/studySessionView'
import { toGradedFurigana } from '@app/practice/adapters/studyResultView'
import { toCanonicalWrongNoteDetailView } from '@app/wrong-note/adapters/wrongNoteView'
import { mockDatabase } from '@mocks/repository/mockDatabase'

// #1413: the wrong-note adapter writes out toGradedFurigana (studyResultView)
// to keep the bundle's file count; these cases fail if the two copies drift.
const wrongNotePayload = async () => {
  mockDatabase.loginAs('USER')
  const { data: session } = await createStudySessionV2({
    level: 'N5',
    subject: 'VOCABULARY',
    mode: 'RANDOM',
    count: 1
  })
  const question = toCanonicalStudySessionView(session).questions[0]
  if (!question?.sessionQuestionId) {
    throw new Error('A canonical session-question fixture is required.')
  }
  await submitStudyAnswers(
    session.session.id,
    [
      {
        studySessionQuestionId: question.sessionQuestionId,
        selectedOptionId: null,
        elapsedSec: 2
      }
    ],
    2
  )
  return getWrongNoteV1(question.id)
}

describe('toCanonicalWrongNoteDetailView furigana (#1413)', () => {
  it('keys the API readings like the result adapter', async () => {
    const payload = await wrongNotePayload()
    const reading = [{ start: 0, length: 1, reading: 'かわ' }]
    const [first, second, ...rest] = payload.question.options
    if (!first || !second) throw new Error('Two options are required.')
    const response = {
      ...payload,
      question: {
        ...payload.question,
        questionTextFurigana: reading,
        options: [
          { ...first, textFurigana: reading },
          { ...second, textFurigana: [] },
          ...rest.map((option) => ({ ...option, textFurigana: null }))
        ],
        explanationJaFurigana: null,
        explanationKoFurigana: reading
      }
    }
    const { furigana } = toCanonicalWrongNoteDetailView(response).question
    expect(furigana).toEqual({
      question: reading,
      options: { [first.id]: reading },
      explanationJa: null,
      explanationKo: reading
    })
    expect(furigana).toEqual(toGradedFurigana(response.question))
  })

  it('reads a response without readings as no readings', async () => {
    const payload = await wrongNotePayload()
    const response = {
      ...payload,
      question: {
        ...payload.question,
        questionTextFurigana: null,
        options: payload.question.options.map((option) => ({
          ...option,
          textFurigana: null
        })),
        explanationJaFurigana: null,
        explanationKoFurigana: null
      }
    }
    const { furigana } = toCanonicalWrongNoteDetailView(response).question
    expect(furigana).toEqual({
      question: null,
      options: {},
      explanationJa: null,
      explanationKo: null
    })
    expect(furigana).toEqual(toGradedFurigana(response.question))
  })
})

describe('toCanonicalWrongNoteDetailView dialogue readings (JLP-1019)', () => {
  it('passes the dialogue readings on, and none when absent', async () => {
    const payload = await wrongNotePayload()
    const lines = [[{ start: 0, length: 1, reading: 'おとこ' }]]
    const withReadings = toCanonicalWrongNoteDetailView({
      ...payload,
      question: {
        ...payload.question,
        listeningScript: [{ speaker: 'M', text: '男です。' }],
        listeningScriptFurigana: lines
      }
    })
    expect(withReadings.question.listeningScriptFurigana).toEqual(lines)
    const { listeningScriptFurigana, ...without } = payload.question
    expect(
      toCanonicalWrongNoteDetailView({ ...payload, question: without }).question
        .listeningScriptFurigana
    ).toBeNull()
    expect(listeningScriptFurigana ?? null).toBeNull()
  })
})
