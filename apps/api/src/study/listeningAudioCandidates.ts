import type { QuestionType } from '@nihongo/contracts/common/enum'
import { listeningScriptSchema } from '@nihongo/contracts/question/listening'
import type { ListeningAudioLookup } from '../content/listeningAudio.js'
import type { Prisma } from '../generated/prisma/client.js'

/**
 * #1368: a listening question goes into a session only when this release
 * has its audio, so no member gets a silent listening question even if the
 * questions are published before the audio list ships.
 */
export type ListeningAudioCandidate = {
  readonly questionVersionId: string
  readonly questionType: QuestionType
  readonly listeningScript: unknown
  /** In ordinal order, like the session sends them. */
  readonly optionTexts: readonly string[]
}

export const listeningVersionIdsWithAudio = (
  candidates: readonly ListeningAudioCandidate[],
  lookup: ListeningAudioLookup
): Set<string> => {
  const kept = new Set<string>()
  for (const candidate of candidates) {
    const script = listeningScriptSchema.safeParse(candidate.listeningScript)
    if (!script.success) continue
    const ref = lookup.refFor({
      questionType: candidate.questionType,
      script: script.data,
      optionTexts: candidate.optionTexts
    })
    if (ref) kept.add(candidate.questionVersionId)
  }
  return kept
}

export const loadListeningVersionIdsWithAudio = async (
  transaction: Prisma.TransactionClient,
  questionVersionIds: readonly string[],
  lookup: ListeningAudioLookup
): Promise<Set<string>> => {
  if (questionVersionIds.length === 0) return new Set()
  const [versions, options] = await Promise.all([
    transaction.questionVersion.findMany({
      where: { id: { in: [...questionVersionIds] } },
      select: { id: true, questionType: true, listeningScript: true }
    }),
    transaction.questionOption.findMany({
      where: { questionVersionId: { in: [...questionVersionIds] } },
      orderBy: [{ questionVersionId: 'asc' }, { ordinal: 'asc' }],
      select: { questionVersionId: true, text: true }
    })
  ])
  const textsByVersion = new Map<string, string[]>()
  for (const option of options) {
    const texts = textsByVersion.get(option.questionVersionId) ?? []
    texts.push(option.text)
    textsByVersion.set(option.questionVersionId, texts)
  }
  return listeningVersionIdsWithAudio(
    versions.map((version) => ({
      questionVersionId: version.id,
      questionType: version.questionType,
      listeningScript: version.listeningScript,
      optionTexts: textsByVersion.get(version.id) ?? []
    })),
    lookup
  )
}
