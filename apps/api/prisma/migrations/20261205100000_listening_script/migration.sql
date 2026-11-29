-- #1368 listening, step 2 (operator approval pending): a listening version
-- carries its dialogue in "listeningScript" instead of a reading passage.
-- 1. The script column and its shape. 2. Subject and type rules: listening has
-- no passage and has a script; quick response (N1-N5, three options, may have
-- no question text), point and summary (N1-N3), task and integrated (N1-N2).
-- 3. The fingerprint reads the script, only for a listening version; every
-- existing fingerprint is checked unchanged before the commit. 4. A listening
-- study session belongs to a member.
-- No existing row is rewritten. Rollback: while no listening row exists, a new
-- migration restores the previous rules and drops the column (an app-only
-- rollback is also fine). After listening rows exist, roll forward only.
BEGIN;
SELECT pg_catalog.set_config('app.target_schema', pg_catalog.current_schema(), true);
SELECT pg_catalog.set_config('search_path', 'pg_catalog, pg_temp', true);
DO $preflight$
DECLARE
  target_schema NAME := pg_catalog.current_setting('app.target_schema', false)::NAME;
  expected_wrapper TEXT := CASE
    WHEN pg_catalog.current_database() ~ '_test$' THEN 'nihongo_test_migration_login'
    WHEN pg_catalog.current_database() ~ '_dev$' THEN 'nihongo_development_migration_login'
    WHEN pg_catalog.current_database() = 'nihongo' THEN 'nihongo_production_migration_login'
    ELSE NULL END;
BEGIN
  IF expected_wrapper IS NULL OR SESSION_USER <> expected_wrapper
    OR CURRENT_USER <> 'nihongo_migration'
    OR pg_catalog.current_setting('session_replication_role') <> 'origin'
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace n
      JOIN pg_catalog.pg_roles r ON r.oid = n.nspowner
      WHERE n.nspname = target_schema AND r.rolname = 'nihongo_owner'
    ) THEN
    RAISE EXCEPTION 'Migration principal is not canonical.' USING ERRCODE = '42501';
  END IF;
END;
$preflight$;
SELECT pg_catalog.set_config('search_path',
  pg_catalog.quote_ident(pg_catalog.current_setting('app.target_schema', false)) ||
  ', pg_temp', true);
SET LOCAL check_function_bodies = false;
SET LOCAL ROLE "nihongo_owner";

-- 1. The script: 1 to 80 lines, each {"speaker": "M"|"F"|"N", "text": nonblank}
-- and nothing else. Builtins only, so the path is pinned to pg_catalog.
CREATE FUNCTION listening_script_valid(script jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO pg_catalog, pg_temp
    AS $$
  SELECT jsonb_typeof(script) = 'array'
    AND jsonb_array_length(script) BETWEEN 1 AND 80
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(script) AS line
      WHERE jsonb_typeof(line) <> 'object'
        OR (SELECT count(*) FROM jsonb_object_keys(line)) <> 2
        OR NOT (line ? 'speaker' AND line ? 'text')
        OR jsonb_typeof(line -> 'text') <> 'string'
        OR (line ->> 'speaker') NOT IN ('M', 'F', 'N')
        OR btrim(line ->> 'text') = ''
        OR length(line ->> 'text') > 2000
    )
$$;

ALTER TABLE "QuestionVersion" ADD COLUMN "listeningScript" JSONB;
ALTER TABLE "QuestionVersion"
  ADD CONSTRAINT "QuestionVersion_listening_script_check"
    CHECK ((("subject" = 'LISTENING'::"QuestionSubject") = ("listeningScript" IS NOT NULL))
      AND ("listeningScript" IS NULL OR listening_script_valid("listeningScript")));

-- 2. Subject and type rules. The three earlier subjects are unchanged.
ALTER TABLE "QuestionVersion"
  DROP CONSTRAINT "QuestionVersion_content_type_check",
  ADD CONSTRAINT "QuestionVersion_content_type_check" CHECK ((((subject = 'VOCABULARY'::"QuestionSubject") AND ("questionType" = ANY (ARRAY['KANJI_READING'::"QuestionType", 'ORTHOGRAPHY'::"QuestionType", 'CONTEXT_VOCABULARY'::"QuestionType", 'PARAPHRASE'::"QuestionType", 'WORD_USAGE'::"QuestionType"])) AND ("passageId" IS NULL)) OR ((subject = 'GRAMMAR'::"QuestionSubject") AND ("questionType" = ANY (ARRAY['GRAMMAR_SELECT'::"QuestionType", 'SENTENCE_ORDER'::"QuestionType", 'TEXT_GRAMMAR'::"QuestionType"])) AND (("questionType" = 'TEXT_GRAMMAR'::"QuestionType") OR ("passageId" IS NULL))) OR ((subject = 'READING'::"QuestionSubject") AND ("passageId" IS NOT NULL) AND (((level = ANY (ARRAY['N5'::"JlptLevel", 'N4'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['SHORT_READING'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"]))) OR ((level = 'N3'::"JlptLevel") AND ("questionType" = ANY (ARRAY['SHORT_READING'::"QuestionType", 'MEDIUM_READING'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"]))) OR ((level = ANY (ARRAY['N2'::"JlptLevel", 'N1'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['MEDIUM_READING'::"QuestionType", 'LONG_READING'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"]))))) OR ((subject = 'LISTENING'::"QuestionSubject") AND ("passageId" IS NULL) AND ("listeningScript" IS NOT NULL) AND (("questionType" = 'QUICK_RESPONSE'::"QuestionType") OR ((level = ANY (ARRAY['N3'::"JlptLevel", 'N2'::"JlptLevel", 'N1'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['POINT_COMPREHENSION'::"QuestionType", 'SUMMARY_COMPREHENSION'::"QuestionType"]))) OR ((level = ANY (ARRAY['N2'::"JlptLevel", 'N1'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['TASK_COMPREHENSION'::"QuestionType", 'INTEGRATED_COMPREHENSION'::"QuestionType"]))))))),
  DROP CONSTRAINT "QuestionVersion_nonblank_content_check",
  ADD CONSTRAINT "QuestionVersion_nonblank_content_check" CHECK ((((btrim("questionText") <> ''::text) OR ("questionType" = 'QUICK_RESPONSE'::"QuestionType")) AND (btrim("explanationKo") <> ''::text) AND (("explanationJa" IS NULL) OR (btrim("explanationJa") <> ''::text))));

-- Option count: three for a quick response question, four for every other.
CREATE OR REPLACE FUNCTION validate_question_version_content() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  target_version_id UUID;
  changed_row JSONB;
  version_row "QuestionVersion"%ROWTYPE;
  option_count INTEGER;
  normalized_option_count INTEGER;
  tag_count INTEGER;
  expected_fingerprint TEXT;
  expected_option_count INTEGER;
BEGIN
  IF current_setting('transaction_isolation') NOT IN (
    'read committed', 'serializable'
  ) THEN
    RAISE EXCEPTION 'Question content mutation requires READ COMMITTED or SERIALIZABLE isolation.'
      USING ERRCODE = '25001';
  END IF;
  changed_row := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  target_version_id := CASE WHEN TG_TABLE_NAME = 'QuestionVersion'
    THEN (changed_row ->> 'id')::UUID
    ELSE (changed_row ->> 'questionVersionId')::UUID
  END;
  SELECT * INTO version_row FROM "QuestionVersion" WHERE "id" = target_version_id;
  IF version_row."id" IS NULL THEN RETURN NULL; END IF;

  SELECT COUNT(*), COUNT(DISTINCT "normalize_option_comparison"("text"))
  INTO option_count, normalized_option_count
  FROM "QuestionOption" WHERE "questionVersionId" = target_version_id;
  SELECT COUNT(*) INTO tag_count
  FROM "QuestionVersionTag" WHERE "questionVersionId" = target_version_id;
  expected_fingerprint := "question_version_fingerprint"(target_version_id);
  -- #1368: a quick response question has three options; every other type four.
  expected_option_count := CASE WHEN version_row."questionType" = 'QUICK_RESPONSE'
    THEN 3 ELSE 4 END;

  IF option_count <> expected_option_count
    OR normalized_option_count <> expected_option_count
    OR tag_count NOT BETWEEN 1 AND 12
    OR NOT EXISTS (
      SELECT 1 FROM "QuestionOption"
      WHERE "questionVersionId" = target_version_id
        AND "id" = version_row."correctOptionId"
    ) OR expected_fingerprint IS NULL
      OR version_row."contentFingerprint" IS DISTINCT FROM expected_fingerprint THEN
    RAISE EXCEPTION 'QuestionVersion must commit complete canonical content.'
      USING ERRCODE = '23514';
  END IF;

  -- READ COMMITTED lifecycle-only paths need an explicit per-fingerprint
  -- winner lock. In a SERIALIZABLE content mutation, the indexed predicate is
  -- to PostgreSQL SSI so an invisible concurrent conflict aborts exactly one
  -- transaction instead of being mistaken for an already-visible duplicate.
  IF current_setting('transaction_isolation') = 'read committed' THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended(version_row."contentFingerprint", 0)
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM "QuestionVersion" AS duplicate
    WHERE duplicate."contentFingerprint" = version_row."contentFingerprint"
      AND duplicate."questionId" <> version_row."questionId"
  ) THEN
    RAISE EXCEPTION 'Cross-question canonical duplicate is forbidden.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

-- 3. The fingerprint reads the script of a listening version.
CREATE OR REPLACE FUNCTION question_version_fingerprint(target_version_id uuid) RETURNS character varying
    LANGUAGE plpgsql STABLE STRICT
    AS $$
DECLARE
  version_row "QuestionVersion"%ROWTYPE;
  option_array TEXT;
  correct_text TEXT;
  canonical_identity TEXT;
BEGIN
  SELECT * INTO version_row
  FROM "QuestionVersion"
  WHERE "id" = target_version_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    '[' || string_agg(
      to_json("normalize_duplicate_text"(option."text"))::TEXT,
      ',' ORDER BY "normalize_duplicate_text"(option."text") COLLATE "C"
    ) || ']'
  INTO option_array
  FROM "QuestionOption" AS option
  WHERE option."questionVersionId" = target_version_id;

  SELECT "normalize_duplicate_text"(option."text")
  INTO correct_text
  FROM "QuestionOption" AS option
  WHERE option."questionVersionId" = target_version_id
    AND option."id" = version_row."correctOptionId";

  IF option_array IS NULL OR correct_text IS NULL THEN
    RETURN NULL;
  END IF;

  canonical_identity :=
    '{"correctOptionText":' || to_json(correct_text)::TEXT ||
    ',"optionTexts":' || option_array ||
    ',"passage":' || COALESCE(
      to_json("normalize_duplicate_text"((SELECT passage."text" FROM "ReadingPassage" AS passage
        WHERE passage."id" = version_row."passageId")))::TEXT,
      'null'
    ) ||
    ',"questionText":' ||
      to_json("normalize_duplicate_text"(version_row."questionText"))::TEXT ||
    ',"questionType":' || to_json(version_row."questionType"::TEXT)::TEXT ||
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
    ',"subject":' || to_json(version_row."subject"::TEXT)::TEXT || '}';

  RETURN encode(
    public.digest(
      convert_to(canonical_identity, 'UTF8'),
      'sha256'::TEXT
    ),
    'hex'
  );
END;
$$;

DROP TRIGGER "QuestionVersion_refresh_fingerprint" ON "QuestionVersion";
CREATE TRIGGER "QuestionVersion_refresh_fingerprint"
  AFTER INSERT OR UPDATE OF "level", "subject", "questionType", "passageId",
    "listeningScript", "questionText", "correctOptionId"
  ON "QuestionVersion"
  FOR EACH ROW EXECUTE FUNCTION refresh_question_version_fingerprint();

DO $fingerprints_unchanged$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "QuestionVersion" AS version
    WHERE version."contentFingerprint"
      IS DISTINCT FROM question_version_fingerprint(version."id")
  ) THEN
    RAISE EXCEPTION 'A stored fingerprint differs from the listening-aware one.'
      USING ERRCODE = '23514';
  END IF;
END;
$fingerprints_unchanged$;

-- 4. Listening is for members: a guest session never has that subject.
ALTER TABLE "StudySession"
  ADD CONSTRAINT "StudySession_listening_member_check"
    CHECK (("subject" <> 'LISTENING'::"QuestionSubject") OR ("userId" IS NOT NULL));

SET LOCAL ROLE "nihongo_migration";
COMMIT;
