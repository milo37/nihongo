import type { SchemaCatalog } from '../schemaCatalog.js'

/**
 * The only differences the single baseline (#504 P8-1) may have from the
 * schema the 76 migrations up to 20261122090000_trusted_execution_drop built
 * (schema76.catalog.json, captured from a fresh TEST schema before the
 * migrations were replaced).
 */

/** The legacy issuer, V1 activation/retirement and approved tag commands. */
const EXCLUDED_FUNCTIONS = [
  'phase7_activate_v1_issuer',
  'phase7_retire_v1_sessions',
  'phase7_revoke_legacy_database_connect',
  'guard_phase7_legacy_auth_write',
  'protect_phase7_auth_issuer_activation',
  'phase7_register_database_capability',
  'apply_phase7_approved308_tags',
  'apply_phase7_approved_reading_tags',
  'apply_phase7_approved_n3_reading_tags',
  'apply_phase7_approved_n4_n2_reading_tags',
  'apply_phase7_approved_n4_reading_batch7_tags',
  'register_phase7_approved308_tag_rows',
  'register_phase7_approved_reading_tag_rows',
  'register_phase7_approved_n3_reading_tag_rows',
  'register_phase7_approved_n4_n2_reading_tag_rows',
  'register_phase7_approved_n4_reading_batch7_tag_rows',
  'protect_phase7_approved308_tag_registration',
  'protect_phase7_approved_reading_tag_registration',
  'protect_phase7_approved_n3_reading_tag_registration',
  'protect_phase7_approved_n4_n2_reading_tag_registration',
  'protect_phase7_approved_n4_reading_batch7_tag_registration',
  // Functions no caller used.
  'phase7_active_authorization_session',
  'phase7_create_sso_transaction',
  'phase7_consume_sso_transaction',
  'phase7_credential_account_exists',
  'phase7_question_version_audit_snapshot',
  'phase7_question_version_changed_fields',
  'validate_active_admin_creator',
  'validate_current_published_version'
] as const

const EXCLUDED_TABLES = [
  'AuthIssuerActivation',
  'Phase7Approved308TagRegistration',
  'Phase7ApprovedReadingTagRegistration',
  'Phase7ApprovedN3ReadingTagRegistration',
  'Phase7ApprovedN4N2ReadingTagRegistration',
  'Phase7ApprovedN4ReadingBatch7TagRegistration'
] as const

/** Roles the baseline grants nothing: the former runtime and legacy logins. */
const REMOVED_ROLES = [
  'nihongo_auth_gateway',
  'nihongo_erasure_worker',
  'nihongo_test_legacy_app_login',
  'nihongo_development_legacy_app_login'
] as const

/**
 * Functions whose bodies change beyond the renames: the legacy issuer and
 * V1 activation branches are gone, and require_runtime_ready accepts
 * nihongo_app only.
 */
const LEGACY_BRANCH_FUNCTIONS = [
  'phase7_require_runtime_ready',
  'phase7_bootstrap_first_google_admin',
  'protect_phase7_account',
  'validate_phase7_credential_totality',
  'validate_phase7_session_write',
  'validate_phase7_verification_write'
] as const

/** Only the phase7 token of an identifier goes (the name map of #504 P8-1). */
const renameBaselineIdentifier = (value: string): string =>
  value
    .replace(/Phase7(?=[A-Z])/gu, '')
    .replace(/_phase7_/gu, '_')
    .replace(/\bphase7_/gu, '')
    .replace(
      'nihongo-phase7-tag-assignment-scope-v1',
      'nihongo-tag-assignment-scope-v1'
    )

const removedAcl = new RegExp(
  `(?:^|,)"?(?:${REMOVED_ROLES.join('|')})"?=[^,}]*`,
  'gu'
)

const transformAcl = (value: unknown): unknown =>
  typeof value === 'string'
    ? renameBaselineIdentifier(value.replace(removedAcl, '')).replace('{,', '{')
    : value

const transformValue = (key: string, value: unknown): unknown => {
  if (key === 'acl') return transformAcl(value)
  if (typeof value === 'string') return renameBaselineIdentifier(value)
  if (Array.isArray(value))
    return value.map((item) =>
      typeof item === 'string' ? renameBaselineIdentifier(item) : item
    )
  return value
}

const transformRow = (row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, transformValue(key, value)])
  )

const excludedTables = new Set<string>(EXCLUDED_TABLES)
const excludedFunctions = new Set<string>(EXCLUDED_FUNCTIONS)
const legacyBranchFunctions = new Set<string>(
  LEGACY_BRANCH_FUNCTIONS.map(renameBaselineIdentifier)
)

/** The 76-migration catalog with exactly the baseline exclusions and renames. */
export const expectedBaselineCatalog = (
  snapshot: SchemaCatalog
): SchemaCatalog => ({
  types: snapshot.types.map(transformRow),
  tables: snapshot.tables
    .filter((row) => !excludedTables.has(String(row.name)))
    .map(transformRow),
  columns: snapshot.columns
    .filter((row) => !excludedTables.has(String(row.table)))
    .map(transformRow),
  constraints: snapshot.constraints
    .filter((row) => !excludedTables.has(String(row.table)))
    .map(transformRow)
    // The catalog strips whitespace, so a CHECK's function name has no word
    // boundary before its phase7 token.
    .map((row) => ({
      ...row,
      definition: String(row.definition).replace(/phase7_/gu, '')
    })),
  indexes: snapshot.indexes
    .filter((row) => !excludedTables.has(String(row.table)))
    .map(transformRow),
  functions: snapshot.functions
    .filter((row) => !excludedFunctions.has(String(row.name)))
    .map(transformRow),
  triggers: snapshot.triggers
    .filter(
      (row) =>
        !excludedTables.has(String(row.table)) &&
        ![...excludedFunctions].some((name) =>
          new RegExp(
            `EXECUTE FUNCTION (?:\\$SCHEMA\\.)?"?${name}"?\\(`,
            'u'
          ).test(String(row.definition))
        )
    )
    .map(transformRow),
  schemaAcl: transformAcl(snapshot.schemaAcl) as string | null
})

// A CHECK re-read from pg_dump text prints an ANY(ARRAY[...]) text cast on
// each element instead of on the array; both forms compare the same values.
const comparableCheck = (definition: unknown): string =>
  String(definition)
    .replace(/::charactervarying::text/gu, '::charactervarying')
    .replace(/\]::text\[\]/gu, ']')

const sorted = (
  rows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> =>
  rows
    .map((row) => [JSON.stringify(row), row] as const)
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([, row]) => row)

/**
 * Compares bodies except the functions whose legacy branches are removed,
 * CHECKs modulo their deparse form, and rows regardless of name order (the
 * renames change it).
 */
export const withoutLegacyBranchSources = (
  catalog: SchemaCatalog
): SchemaCatalog => ({
  types: sorted(catalog.types),
  tables: sorted(catalog.tables),
  columns: sorted(catalog.columns),
  constraints: sorted(
    catalog.constraints.map((row) => ({
      ...row,
      definition: comparableCheck(row.definition)
    }))
  ),
  indexes: sorted(catalog.indexes),
  functions: sorted(
    catalog.functions.map((row) =>
      legacyBranchFunctions.has(String(row.name))
        ? { ...row, source: '(legacy branches removed)' }
        : row
    )
  ),
  triggers: sorted(catalog.triggers),
  schemaAcl: catalog.schemaAcl
})

/**
 * The forward migrations 20261106090000_remove_phase_names (#504 P8-2) and
 * 20261107090000_first_admin_production (JLP-725): the functions they replace
 * and the only strings their bodies may change.
 */
const FORWARD_FUNCTIONS = [
  'bootstrap_first_google_admin',
  'limit_operation_intent_delete',
  'classify_admin_authority',
  'consume_sso_transaction_v2',
  'create_sso_transaction_v2',
  'record_authority_revocation',
  'require_caller_role',
  'require_database_capability',
  'require_runtime_ready',
  'resolve_sso_identity',
  'protect_evidence_history',
  'reject_unfinished_operation',
  'validate_question_version_content',
  'validate_session_write',
  // #1220: the fingerprint reads the passage row's text.
  'question_version_fingerprint'
] as const

const FORWARD_SOURCE_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  [
    'version_row."passage"',
    `(SELECT passage."text" FROM "ReadingPassage" AS passage
        WHERE passage."id" = version_row."passageId")`
  ],
  [
    "'Phase 7 operation intent belongs to another transaction.'",
    "'Operation intent belongs to another transaction.'"
  ],
  [
    "'Phase 7 operation was not verified and consumed.'",
    "'Operation was not verified and consumed.'"
  ],
  ["'Phase 7 evidence is append-only.'", "'Evidence is append-only.'"],
  [
    "'Phase 7 evidence delete is forbidden.'",
    "'Evidence delete is forbidden.'"
  ],
  [
    "'Caller role % is not a Phase 7 runtime role.'",
    "'Caller role % is not a runtime role.'"
  ],
  [
    "'Phase 7 runtime requires session_replication_role=origin.'",
    "'Runtime requires session_replication_role=origin.'"
  ],
  [
    "'Phase 7 database capability is absent or stale.'",
    "'Database capability is absent or stale.'"
  ],
  [
    "'Phase 7 facades require session_replication_role=origin.'",
    "'Facades require session_replication_role=origin.'"
  ],
  [
    "'PHASE7_V1 Session requires the owned issuer.'",
    "'OWNED_V1 Session requires the owned issuer.'"
  ],
  ["'PHASE7_V1'", "'OWNED_V1'"],
  [
    `PERFORM "require_caller_role"('nihongo_auth_gateway');`,
    `PERFORM "require_caller_role"('nihongo_app');`
  ],
  [
    `  IF effective_caller IS DISTINCT FROM required_role
    AND NOT (
      effective_caller = 'nihongo_app'
      AND required_role IN ('nihongo_auth_gateway', 'nihongo_erasure_worker')
    ) THEN`,
    '  IF effective_caller IS DISTINCT FROM required_role THEN'
  ],
  [
    `    WHEN environment_value = 'DEVELOPMENT' AND current_database() ~ '_dev$'
      THEN 'nihongo_development_migration_login'
`,
    `    WHEN environment_value = 'DEVELOPMENT' AND current_database() ~ '_dev$'
      THEN 'nihongo_development_migration_login'
    WHEN environment_value = 'PRODUCTION' AND current_database() = 'nihongo'
      THEN 'nihongo_production_migration_login'
`
  ],
  // JLP-733: the applicability lookup is the only part of
  // validate_question_version_content the forward migration removes.
  [
    `    ) OR EXISTS (
      SELECT 1 FROM "QuestionVersionTag" AS assignment
      WHERE assignment."questionVersionId" = target_version_id
        AND NOT EXISTS (
          SELECT 1 FROM "TagApplicability" AS applicability
          WHERE applicability."tagId" = assignment."tagId"
            AND applicability."level" = version_row."level"
            AND applicability."subject" = version_row."subject"
            AND applicability."questionType" = version_row."questionType"
        )
    ) OR expected_fingerprint IS NULL`,
    '    ) OR expected_fingerprint IS NULL'
  ],
  // #1368: a quick response question has three options.
  [
    '  expected_fingerprint TEXT;\n',
    '  expected_fingerprint TEXT;\n  expected_option_count INTEGER;\n'
  ],
  [
    '  expected_fingerprint := "question_version_fingerprint"(target_version_id);\n',
    `  expected_fingerprint := "question_version_fingerprint"(target_version_id);
  -- #1368: a quick response question has three options; every other type four.
  expected_option_count := CASE WHEN version_row."questionType" = 'QUICK_RESPONSE'
    THEN 3 ELSE 4 END;
`
  ],
  [
    'option_count <> 4 OR normalized_option_count <> 4',
    `option_count <> expected_option_count
    OR normalized_option_count <> expected_option_count`
  ],
  // #1368: the fingerprint reads the script of a listening version only.
  [
    `    ',"questionType":' || to_json(version_row."questionType"::TEXT)::TEXT ||
`,
    `    ',"questionType":' || to_json(version_row."questionType"::TEXT)::TEXT ||
    -- #1368: only a listening version has a script; every other version's
    -- identity text stays byte for byte what it was.
    CASE WHEN version_row."listeningScript" IS NULL THEN '' ELSE
      ',"script":' || (
        SELECT '[' || string_agg(
          to_json((line ->> 'speaker') || ':' ||
            "normalize_duplicate_text"(line ->> 'text'))::TEXT,
          ',' ORDER BY position) || ']'
        FROM jsonb_array_elements(version_row."listeningScript")
          WITH ORDINALITY AS script(line, position))
    END ||
`
  ]
]

const forwardFunctions = new Set<string>(FORWARD_FUNCTIONS)

/** JLP-733: the tag applicability table and the tag snapshot machinery. */
const DROPPED_TABLE = 'TagApplicability'
const DROPPED_SNAPSHOT_COLUMNS = new Set([
  'labelSnapshot',
  'normalizedNameSnapshot'
])
const DROPPED_FUNCTIONS = new Set([
  'copy_tag_snapshots',
  'lock_tag_assignment_scope',
  'protect_tag_applicability',
  'validate_inserted_tag_snapshots'
])
const DROPPED_TRIGGERS = new Set([
  'QuestionVersionTag_copy_snapshots',
  'QuestionVersionTag_lock_assignment_scope',
  'QuestionVersionTag_validate_inserted_snapshots',
  'Tag_lock_assignment_scope'
])
const isDroppedTagSnapshot = (row: Record<string, unknown>): boolean =>
  row.table === DROPPED_TABLE ||
  (row.table === 'QuestionVersionTag' && /[Ss]napshot/u.test(String(row.name)))

/**
 * JLP-733: the tag list fields the second forward migration adds; #976 adds
 * the Japanese name and its check.
 */
const ADDED_TYPE = 'TagStatus'
const ADDED_TAG_COLUMNS = new Set(['key', 'subject', 'status', 'labelJa'])
const ADDED_TAG_OBJECTS = new Set([
  'Tag_key_format_check',
  'Tag_list_fields_check',
  'Tag_key_key',
  'Tag_label_ja_check'
])
const isAddedTagObject = (row: Record<string, unknown>): boolean =>
  row.table === 'Tag' && ADDED_TAG_OBJECTS.has(String(row.name))

/** #683: the ADMIN_FRESH proof bound moves from 7 to 32 minutes. */
const WIDENED_CHECK = 'SsoAdminFreshProof_check1'
const withBaselineProofBound = (
  row: Record<string, unknown>
): Record<string, unknown> =>
  row.table === 'SsoAdminFreshProof' && row.name === WIDENED_CHECK
    ? {
        ...row,
        definition: String(row.definition).replace(
          "'00:32:00'::interval",
          "'00:07:00'::interval"
        )
      }
    : row

/**
 * JLP-815: nihongo_app also updates "User"."targetLevel"; #1096: and
 * "User"."name" (the nickname).
 */
const UPDATED_USER_COLUMNS = new Set(['targetLevel', 'name'])
const withBaselineTargetLevelAcl = (
  row: Record<string, unknown>
): Record<string, unknown> =>
  row.table === 'User' && UPDATED_USER_COLUMNS.has(String(row.name))
    ? {
        ...row,
        acl: String(row.acl).replace('nihongo_app=rw/', 'nihongo_app=r/')
      }
    : row

/** JLP-842: the administrator access record table and its trigger. */
const ADDED_TABLE = 'AdminAccessLog'
const ADDED_FUNCTION = 'protect_admin_access_log'

/** #702: the re-applied erasure keeps its original request time. */
const ADDED_REAPPLY_FUNCTION = 'backdate_reapplied_sso_erasure_request'

/** JLP-852: the last sign-in table. */
const ADDED_SIGN_IN_TABLE = 'UserSignIn'
const isAddedSignIn = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_SIGN_IN_TABLE

/** #1042: the daily return count table. */
const ADDED_RETENTION_TABLE = 'RetentionCohort'
const isAddedRetention = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_RETENTION_TABLE

/** #1085: the sign-up consent table. */
const ADDED_CONSENT_TABLE = 'UserConsent'
const isAddedConsent = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_CONSENT_TABLE

/** #1090: the member study goal table. */
const ADDED_STUDY_GOAL_TABLE = 'UserStudyGoal'
const isAddedStudyGoal = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_STUDY_GOAL_TABLE

/** #1094: the stamp ledger. */
const ADDED_STAMP_TABLE = 'StampLedger'
const isAddedStamp = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_STAMP_TABLE

/** #1043: the rush best score table. */
const ADDED_RUSH_BEST_TABLE = 'RushBest'
const isAddedRushBest = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_RUSH_BEST_TABLE

/** #1043: the rush kanji word table. */
const ADDED_RUSH_KANJI_WORD_TABLE = 'RushKanjiWord'
const isAddedRushKanjiWord = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_RUSH_KANJI_WORD_TABLE

/**
 * #986: the reading passage table, the version's link to it and the trigger
 * that keeps the link.
 */
const ADDED_READING_PASSAGE_TABLE = 'ReadingPassage'
const ADDED_PASSAGE_LINK_COLUMNS = new Set(['passageId', 'passageOrder'])
const ADDED_PASSAGE_LINK_OBJECTS = new Set([
  'QuestionVersion_passageId_fkey',
  'QuestionVersion_passage_link_check',
  'QuestionVersion_passageId_passageOrder_idx',
  // #1196: a constraint trigger is also a pg_constraint row.
  'QuestionVersion_passage_group_publication'
])
const ADDED_PASSAGE_LINK_TRIGGER = 'QuestionVersion_link_passage'
/** #1196: the commit check that a shared passage group publishes together. */
const ADDED_PASSAGE_GROUP_TRIGGER = 'QuestionVersion_passage_group_publication'
const ADDED_PASSAGE_GROUP_FUNCTION = 'validate_passage_group_publication'
const ADDED_PASSAGE_LINK_FUNCTION = 'link_question_version_passage'
/**
 * #1220: the copied passage text column goes; writers resolve the passage
 * row with the added function, and the fingerprint trigger watches the link.
 */
const DROPPED_PASSAGE_COLUMN = 'passage'
const ADDED_PASSAGE_RESOLVE_FUNCTION = 'resolve_reading_passage'
const FINGERPRINT_TRIGGER = 'QuestionVersion_refresh_fingerprint'
const isDroppedPassageColumn = (row: Record<string, unknown>): boolean =>
  row.table === 'QuestionVersion' && row.name === DROPPED_PASSAGE_COLUMN
// The two content checks read "passageId"; the text's own blank check moved
// to "ReadingPassage_text_check". Only these exact definitions map back.
const CONTENT_TYPE_CHECK = 'QuestionVersion_content_type_check'
const NONBLANK_CHECK = 'QuestionVersion_nonblank_content_check'
const PASSAGE_FREE_NONBLANK_CHECK = `CHECKbtrim"questionText"<>''::textANDbtrim"explanationKo"<>''::textAND"explanationJa"ISNULLORbtrim"explanationJa"<>''::text`
const withBaselinePassageChecks = (
  row: Record<string, unknown>
): Record<string, unknown> => {
  if (row.table !== 'QuestionVersion') return row
  const definition = String(row.definition)
  if (row.name === CONTENT_TYPE_CHECK) {
    return {
      ...row,
      definition: definition
        .replaceAll('"passageId"ISNOTNULL', 'passageISNOTNULL')
        .replaceAll('"passageId"ISNULL', 'passageISNULL')
    }
  }
  return row.name === NONBLANK_CHECK &&
    definition === PASSAGE_FREE_NONBLANK_CHECK
    ? {
        ...row,
        definition: `${definition}ANDpassageISNULLORbtrimpassage<>''::text`
      }
    : row
}
/** Column places close up over the dropped column on both sides alike. */
const withQuestionVersionColumnRanks = (
  rows: SchemaCatalog['columns']
): SchemaCatalog['columns'] => {
  const ranks = new Map(
    rows
      .filter((row) => row.table === 'QuestionVersion')
      .sort((left, right) => Number(left.position) - Number(right.position))
      .map((row, index) => [row.name, index + 1])
  )
  return rows.map((row) =>
    row.table === 'QuestionVersion'
      ? { ...row, position: ranks.get(row.name) }
      : row
  )
}
const withBaselineFingerprintTrigger = (
  row: Record<string, unknown>
): Record<string, unknown> =>
  row.name === FINGERPRINT_TRIGGER && typeof row.definition === 'string'
    ? {
        ...row,
        definition: row.definition.replace('"passageId"', 'passage')
      }
    : row
/**
 * JLP-715: the functions the CHECK constraints call now pin search_path (the
 * baseline left them unset). Only that exact setting maps back.
 */
const PINNED_CHECK_FUNCTIONS = new Set([
  'account_snapshot_valid',
  'audit_metadata_valid',
  'evidence_actor_valid'
])
const PINNED_CHECK_PATH = /^search_path=pg_catalog, [^,]+, pg_temp$/u
const withBaselineCheckFunctionPath = (
  row: Record<string, unknown>
): Record<string, unknown> =>
  PINNED_CHECK_FUNCTIONS.has(String(row.name)) &&
  Array.isArray(row.config) &&
  row.config.length === 1 &&
  PINNED_CHECK_PATH.test(String(row.config[0]))
    ? { ...row, config: null }
    : row
const isAddedReadingPassage = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_READING_PASSAGE_TABLE ||
  (row.table === 'QuestionVersion' &&
    (ADDED_PASSAGE_LINK_COLUMNS.has(String(row.name)) ||
      ADDED_PASSAGE_LINK_OBJECTS.has(String(row.name))))

/** #1182: the furigana table and its two enums. */
const ADDED_FURIGANA_TABLE = 'Furigana'
const ADDED_FURIGANA_TYPES = new Set(['FuriganaTarget', 'FuriganaOrigin'])
const isAddedFurigana = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_FURIGANA_TABLE

/**
 * #1368: listening. The subject and type labels, the script column with its
 * check and shape function, the member-only session check, the listening
 * branch of the content type check, quick response's optional question text
 * and the fingerprint trigger watching the script. Only these exact
 * definitions map back.
 */
const ADDED_LISTENING_LABELS = new Set([
  'LISTENING',
  'QUICK_RESPONSE',
  'POINT_COMPREHENSION',
  'SUMMARY_COMPREHENSION',
  'TASK_COMPREHENSION',
  'INTEGRATED_COMPREHENSION'
])
const ADDED_LISTENING_FUNCTION = 'listening_script_valid'
const ADDED_LISTENING_CHECKS = new Set([
  'QuestionVersion_listening_script_check',
  'StudySession_listening_member_check'
])
const isAddedListening = (row: Record<string, unknown>): boolean =>
  (row.table === 'QuestionVersion' && row.name === 'listeningScript') ||
  ADDED_LISTENING_CHECKS.has(String(row.name))
const LISTENING_CONTENT_BRANCH = `ORsubject='LISTENING'::"QuestionSubject"AND"passageId"ISNULLAND"listeningScript"ISNOTNULLAND"questionType"='QUICK_RESPONSE'::"QuestionType"ORlevel=ANYARRAY['N3'::"JlptLevel",'N2'::"JlptLevel",'N1'::"JlptLevel"]AND"questionType"=ANYARRAY['POINT_COMPREHENSION'::"QuestionType",'SUMMARY_COMPREHENSION'::"QuestionType"]ORlevel=ANYARRAY['N2'::"JlptLevel",'N1'::"JlptLevel"]AND"questionType"=ANYARRAY['TASK_COMPREHENSION'::"QuestionType",'INTEGRATED_COMPREHENSION'::"QuestionType"]`
const LISTENING_NONBLANK_CHECK = `CHECKbtrim"questionText"<>''::textOR"questionType"='QUICK_RESPONSE'::"QuestionType"ANDbtrim"explanationKo"<>''::textAND"explanationJa"ISNULLORbtrim"explanationJa"<>''::text`
const withoutListeningChecks = (
  row: Record<string, unknown>
): Record<string, unknown> => {
  if (row.table !== 'QuestionVersion') return row
  const definition = String(row.definition)
  if (
    row.name === CONTENT_TYPE_CHECK &&
    definition.endsWith(LISTENING_CONTENT_BRANCH)
  ) {
    return {
      ...row,
      definition: definition.slice(0, -LISTENING_CONTENT_BRANCH.length)
    }
  }
  return row.name === NONBLANK_CHECK && definition === LISTENING_NONBLANK_CHECK
    ? { ...row, definition: PASSAGE_FREE_NONBLANK_CHECK }
    : row
}
/**
 * JLP-1018: reading round 4 widens the READING branch of the content type
 * check. Only this exact branch maps back to the one before it.
 */
const READING_ROUND3_BRANCH = `level=ANYARRAY['N5'::"JlptLevel",'N4'::"JlptLevel"]AND"questionType"=ANYARRAY['SHORT_READING'::"QuestionType",'INFO_RETRIEVAL'::"QuestionType"]ORlevel='N3'::"JlptLevel"AND"questionType"=ANYARRAY['SHORT_READING'::"QuestionType",'MEDIUM_READING'::"QuestionType",'INFO_RETRIEVAL'::"QuestionType"]ORlevel=ANYARRAY['N2'::"JlptLevel",'N1'::"JlptLevel"]AND"questionType"=ANYARRAY['MEDIUM_READING'::"QuestionType",'LONG_READING'::"QuestionType",'INFO_RETRIEVAL'::"QuestionType"]`
const READING_ROUND4_BRANCH = `level=ANYARRAY['N5'::"JlptLevel",'N4'::"JlptLevel"]AND"questionType"=ANYARRAY['SHORT_READING'::"QuestionType",'MEDIUM_READING'::"QuestionType",'INFO_RETRIEVAL'::"QuestionType"]ORlevel='N3'::"JlptLevel"AND"questionType"=ANYARRAY['SHORT_READING'::"QuestionType",'MEDIUM_READING'::"QuestionType",'LONG_READING'::"QuestionType",'INFO_RETRIEVAL'::"QuestionType"]ORlevel=ANYARRAY['N2'::"JlptLevel",'N1'::"JlptLevel"]AND"questionType"=ANYARRAY['SHORT_READING'::"QuestionType",'MEDIUM_READING'::"QuestionType",'LONG_READING'::"QuestionType",'INTEGRATED_COMPREHENSION'::"QuestionType",'INFO_RETRIEVAL'::"QuestionType"]`
const withoutReadingRound4 = (
  row: Record<string, unknown>
): Record<string, unknown> =>
  row.table === 'QuestionVersion' &&
  row.name === CONTENT_TYPE_CHECK &&
  String(row.definition).includes(READING_ROUND4_BRANCH)
    ? {
        ...row,
        definition: String(row.definition).replace(
          READING_ROUND4_BRANCH,
          READING_ROUND3_BRANCH
        )
      }
    : row
const withoutListeningTrigger = (
  row: Record<string, unknown>
): Record<string, unknown> =>
  row.name === FINGERPRINT_TRIGGER && typeof row.definition === 'string'
    ? { ...row, definition: row.definition.replace('"listeningScript", ', '') }
    : row

/** #1046: the web push subscription table. */
const ADDED_PUSH_SUBSCRIPTION_TABLE = 'PushSubscription'
const isAddedPushSubscription = (row: Record<string, unknown>): boolean =>
  row.table === ADDED_PUSH_SUBSCRIPTION_TABLE

/** #675: the retired email Verification table, its enum and its guard. */
const RETIRED_VERIFICATION_TABLE = 'Verification'
const RETIRED_VERIFICATION_TYPE = 'AuthVerificationPurpose'
const RETIRED_VERIFICATION_FUNCTION = 'validate_verification_write'
const isRetiredVerification = (row: Record<string, unknown>): boolean =>
  row.table === RETIRED_VERIFICATION_TABLE

/**
 * JLP-845: the grace-period restore replaces two trigger function bodies,
 * allows CANCELLED and adds one check on SsoAccountErasureRequest.
 */
const GRACE_FUNCTIONS = new Set([
  'limit_sso_account_erasure_request_update',
  'validate_user_change'
])
const GRACE_ADDED_CHECK = 'SsoAccountErasureRequest_cancelled_unlinked_check'
const BASELINE_STATUS_CHECK = `CHECK"appStatus"::text=ANYARRAY['DELETION_PENDING'::charactervarying,'DELETED'::charactervarying]`
const GRACE_STATUS_CHECK = `CHECK"appStatus"::text=ANYARRAY['DELETION_PENDING'::charactervarying,'DELETED'::charactervarying,'CANCELLED'::charactervarying]`
const withBaselineErasureStatus = (
  row: Record<string, unknown>
): Record<string, unknown> =>
  row.table === 'SsoAccountErasureRequest' &&
  row.name === 'SsoAccountErasureRequest_appStatus_check'
    ? {
        ...row,
        // Compared in deparse-neutral form; only the exact JLP-845
        // definition maps back to the baseline one.
        definition:
          comparableCheck(row.definition) === GRACE_STATUS_CHECK
            ? BASELINE_STATUS_CHECK
            : row.definition
      }
    : row

/**
 * Undoes the forward migrations' catalog changes the baseline comparison
 * cannot see: the renamed enum label, the replaced function bodies (checked
 * exactly by forwardFunctionSources against the baseline file), the objects
 * JLP-733 drops or adds, removed from both sides, the #683 proof bound,
 * the JLP-815 target level grant, the JLP-845 restore objects, the JLP-842
 * access record table, the JLP-852 last sign-in table, the #1042 return
 * count table, the #1085 consent table, the #1090 study goal table, the
 * #1094 stamp ledger, the #1043 rush best table, the #986 reading passage
 * objects, the #1182 furigana table, the #1046 push subscription table,
 * the #702 re-apply function, the JLP-715 CHECK function search_path and
 * the #1368 listening objects and the JLP-1018 reading round 4 branch.
 */
export const withoutForwardChanges = (
  catalog: SchemaCatalog
): SchemaCatalog => ({
  ...catalog,
  types: catalog.types
    .filter(
      ({ name }) =>
        name !== ADDED_TYPE &&
        name !== RETIRED_VERIFICATION_TYPE &&
        !ADDED_FURIGANA_TYPES.has(String(name))
    )
    .map((row) =>
      Array.isArray(row.labels)
        ? {
            ...row,
            labels: row.labels
              .filter((label) => !ADDED_LISTENING_LABELS.has(String(label)))
              .map((label) => (label === 'OWNED_V1' ? 'PHASE7_V1' : label))
          }
        : row
    ),
  tables: catalog.tables.filter(
    ({ name }) =>
      name !== DROPPED_TABLE &&
      name !== ADDED_TABLE &&
      name !== ADDED_SIGN_IN_TABLE &&
      name !== ADDED_RETENTION_TABLE &&
      name !== ADDED_CONSENT_TABLE &&
      name !== ADDED_STUDY_GOAL_TABLE &&
      name !== ADDED_STAMP_TABLE &&
      name !== ADDED_RUSH_BEST_TABLE &&
      name !== ADDED_RUSH_KANJI_WORD_TABLE &&
      name !== ADDED_READING_PASSAGE_TABLE &&
      name !== ADDED_FURIGANA_TABLE &&
      name !== ADDED_PUSH_SUBSCRIPTION_TABLE &&
      name !== RETIRED_VERIFICATION_TABLE
  ),
  columns: withQuestionVersionColumnRanks(
    catalog.columns
      .filter(
        (row) =>
          row.table !== DROPPED_TABLE &&
          row.table !== ADDED_TABLE &&
          !(
            row.table === 'QuestionVersionTag' &&
            DROPPED_SNAPSHOT_COLUMNS.has(String(row.name))
          ) &&
          !(row.table === 'Tag' && ADDED_TAG_COLUMNS.has(String(row.name))) &&
          !isAddedSignIn(row) &&
          !isAddedRetention(row) &&
          !isAddedConsent(row) &&
          !isAddedStudyGoal(row) &&
          !isAddedStamp(row) &&
          !isAddedRushBest(row) &&
          !isAddedRushKanjiWord(row) &&
          !isAddedReadingPassage(row) &&
          !isDroppedPassageColumn(row) &&
          !isAddedFurigana(row) &&
          !isAddedPushSubscription(row) &&
          !isAddedListening(row) &&
          !isRetiredVerification(row)
      )
      .map(withBaselineTargetLevelAcl)
  ),
  constraints: catalog.constraints
    .filter(
      (row) =>
        !isDroppedTagSnapshot(row) &&
        !isAddedTagObject(row) &&
        row.name !== GRACE_ADDED_CHECK &&
        row.table !== ADDED_TABLE &&
        !isAddedSignIn(row) &&
        !isAddedRetention(row) &&
        !isAddedConsent(row) &&
        !isAddedStudyGoal(row) &&
        !isAddedStamp(row) &&
        !isAddedRushBest(row) &&
        !isAddedRushKanjiWord(row) &&
        !isAddedReadingPassage(row) &&
        !isAddedFurigana(row) &&
        !isAddedPushSubscription(row) &&
        !isAddedListening(row) &&
        !isRetiredVerification(row)
    )
    .map(withBaselineProofBound)
    .map(withBaselineErasureStatus)
    .map(withoutReadingRound4)
    .map(withoutListeningChecks)
    .map(withBaselinePassageChecks),
  indexes: catalog.indexes.filter(
    (row) =>
      !isDroppedTagSnapshot(row) &&
      !isAddedTagObject(row) &&
      row.table !== ADDED_TABLE &&
      !isAddedSignIn(row) &&
      !isAddedRetention(row) &&
      !isAddedConsent(row) &&
      !isAddedStudyGoal(row) &&
      !isAddedStamp(row) &&
      !isAddedRushBest(row) &&
      !isAddedRushKanjiWord(row) &&
      !isAddedReadingPassage(row) &&
      !isAddedFurigana(row) &&
      !isAddedPushSubscription(row) &&
      !isRetiredVerification(row)
  ),
  triggers: catalog.triggers
    .filter(
      (row) =>
        row.table !== DROPPED_TABLE &&
        row.table !== ADDED_TABLE &&
        !isRetiredVerification(row) &&
        row.name !== ADDED_PASSAGE_LINK_TRIGGER &&
        row.name !== ADDED_PASSAGE_GROUP_TRIGGER &&
        !DROPPED_TRIGGERS.has(String(row.name))
    )
    .map(withoutListeningTrigger)
    .map(withBaselineFingerprintTrigger),
  functions: catalog.functions
    .filter(
      ({ name }) =>
        !DROPPED_FUNCTIONS.has(String(name)) &&
        name !== ADDED_FUNCTION &&
        name !== ADDED_REAPPLY_FUNCTION &&
        name !== ADDED_PASSAGE_LINK_FUNCTION &&
        name !== ADDED_PASSAGE_GROUP_FUNCTION &&
        name !== ADDED_PASSAGE_RESOLVE_FUNCTION &&
        name !== ADDED_LISTENING_FUNCTION &&
        name !== RETIRED_VERIFICATION_FUNCTION
    )
    .map((row) =>
      forwardFunctions.has(String(row.name)) ||
      GRACE_FUNCTIONS.has(String(row.name))
        ? { ...row, source: '(replaced by the forward migration)' }
        : row
    )
    .map(withBaselineCheckFunctionPath)
})

/** Each replaced body: the baseline body with exactly the forward strings. */
export const forwardFunctionSources = (
  baselineSql: string
): Record<string, string> =>
  Object.fromEntries(
    FORWARD_FUNCTIONS.map((name) => {
      const match = new RegExp(
        `^CREATE FUNCTION ${name}\\([^\\n]*\\n(?:[^\\n]*\\n)*?    AS \\$([a-z_]*)\\$\\n([\\s\\S]*?)\\$\\1\\$;$`,
        'mu'
      ).exec(baselineSql)
      if (!match?.[2]) throw new Error(`Baseline function ${name} is absent.`)
      return [
        name,
        FORWARD_SOURCE_REPLACEMENTS.reduce(
          // A replacer function keeps `$'` in a replacement literal.
          (source, [from, to]) => source.replaceAll(from, () => to),
          `\n${match[2]}`
        )
      ]
    })
  )
