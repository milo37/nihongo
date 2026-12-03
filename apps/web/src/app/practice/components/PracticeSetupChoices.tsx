import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactElement, ReactNode } from 'react'
import { ChoiceRadioGroup } from '@common/components/ChoiceRadioGroup'
import { Badge } from '@nihongo/browser/common/components/Badge'
import { Select } from '@nihongo/browser/common/components/Select'
import type { PracticeSetupFormProps } from '@app/practice/components/PracticeSetupForm'
import { ListeningMemberDialog } from '@app/practice/components/ListeningMemberDialog'

/** One kanji per subject in a square (B4 §4); the name follows in text. */
const subjectGlyphs = {
  VOCABULARY: '字',
  GRAMMAR: '文',
  READING: '読',
  LISTENING: '聴'
} as const

/** Subject picker with an icon per subject. */
export const SubjectChoice = ({
  subject,
  subjects,
  disabled,
  isGuest,
  isListeningUpcoming,
  listeningLoginHref,
  onSubjectChange
}: Pick<
  PracticeSetupFormProps,
  | 'subject'
  | 'subjects'
  | 'isGuest'
  | 'isListeningUpcoming'
  | 'listeningLoginHref'
  | 'onSubjectChange'
> & {
  disabled: boolean
}): ReactElement => {
  const { t } = useTranslation('practice')
  const { t: commonT } = useTranslation('common')
  const { t: homeT } = useTranslation('home')
  const [isGateOpen, setGateOpen] = useState(false)
  const lockedRef = useRef<HTMLButtonElement>(null)
  // #1368 v7: a guest sees listening locked; a tap opens the member note.
  // JLP-1001: with no listening questions yet it is locked for everyone as
  // 「공개 예정」, and a tap does nothing (no note, no toast).
  const isLocked = (value: (typeof subjects)[number]): boolean =>
    (isGuest || isListeningUpcoming) && value === 'LISTENING'
  const subjectLabel = (value: (typeof subjects)[number]): ReactNode => (
    <>
      <span className="subject-glyph" lang="ja" aria-hidden="true">
        {subjectGlyphs[value]}
      </span>
      <span className="subject-text">
        <span>
          {value === 'VOCABULARY'
            ? homeT('approved.vocabulary')
            : commonT(`taxonomy.subjects.${value}`)}
        </span>
        <span className="subject-description">
          {homeT(subjectDescriptionKeys[value])}
        </span>
      </span>
    </>
  )
  return (
    <>
      <ChoiceRadioGroup
        className="choice-subjects"
        appearance="segmented"
        name="practice-subject"
        legend={t('setup.steps.subject')}
        value={subject}
        disabled={disabled}
        options={subjects
          .filter((value) => !isLocked(value))
          .map((value) => ({ value, label: subjectLabel(value) }))}
        trailing={subjects.filter(isLocked).map((value) => (
          // Not a radio: arrow keys move between the choices only, and a
          // tap still opens the note (aria-disabled, not disabled).
          <button
            key={value}
            ref={lockedRef}
            type="button"
            className={
              isListeningUpcoming
                ? 'choice-option is-locked is-upcoming'
                : 'choice-option is-locked'
            }
            aria-disabled="true"
            disabled={disabled}
            onClick={isListeningUpcoming ? undefined : () => setGateOpen(true)}
          >
            <span className="choice-surface">
              {/* The name is the visible text plus 「전용」 for screen
                  readers: 「청해 회원 전용」 (axe label-content-name). */}
              <span className="choice-label">{subjectLabel(value)}</span>{' '}
              {isListeningUpcoming ? (
                <Badge className="subject-lock-badge">
                  {t('setup.listeningUpcoming')}
                </Badge>
              ) : (
                <>
                  <Badge className="subject-lock-badge">
                    {t('setup.listeningGate.badge')}
                  </Badge>{' '}
                  <span className="sr-only">
                    {t('setup.listeningGate.only')}
                  </span>
                </>
              )}
            </span>
          </button>
        ))}
        onValueChange={onSubjectChange}
      />
      <ListeningMemberDialog
        open={isGateOpen}
        loginHref={listeningLoginHref}
        returnFocusRef={lockedRef}
        onClose={() => setGateOpen(false)}
        onSelectReading={() => {
          setGateOpen(false)
          onSubjectChange('READING')
        }}
      />
    </>
  )
}

// One line under each subject (plan-notes §5).
const subjectDescriptionKeys = {
  VOCABULARY: 'subjects.vocabulary.description',
  GRAMMAR: 'subjects.grammar.description',
  READING: 'subjects.reading.description',
  LISTENING: 'subjects.listening.description'
} as const

/**
 * Collapsible mode picker, members only: every mode but RANDOM reads the
 * member's wrong notes, so a guest has nothing to pick (JLP-823, no locks).
 */
export const ModeOptions = ({
  mode,
  modes,
  isReady,
  isCreating,
  onModeChange
}: Pick<
  PracticeSetupFormProps,
  'mode' | 'modes' | 'isReady' | 'isCreating' | 'onModeChange'
>): ReactElement => {
  const { t } = useTranslation('practice')
  return (
    <details
      className="practice-mode-options"
      open={mode !== 'RANDOM' || undefined}
    >
      <summary>{t('setup.modeSummary')}</summary>
      <div className="practice-mode-field">
        <Select
          className="practice-mode-select"
          name="practice-mode"
          label={t('setup.steps.mode')}
          value={mode}
          disabled={!isReady || isCreating}
          aria-describedby="practice-mode-description"
          onChange={(event) => {
            const option = modes.find(
              (item) => item === event.currentTarget.value
            )
            if (option) onModeChange(option)
          }}
        >
          {modes.map((value) => (
            <option key={value} value={value}>
              {t(`setup.modes.${value}.label`)}
            </option>
          ))}
        </Select>
        <p className="practice-field-detail" id="practice-mode-description">
          {t(`setup.modes.${mode}.description`)}
        </p>
      </div>
    </details>
  )
}
