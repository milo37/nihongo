-- JLP-1018 reading round 4 (operator-approved 2026-12-04): the reading types
-- each level may use, widened to the official test layout. Only the READING
-- branch of "QuestionVersion_content_type_check" changes; vocabulary, grammar
-- and listening are copied unchanged.
--   N5, N4: + MEDIUM_READING
--   N3:     + LONG_READING
--   N2, N1: + SHORT_READING, INTEGRATED_COMPREHENSION (the listening label is
--           reused; its two texts A and B sit inside the one passage)
-- Widening only: every existing row still passes. No row, column, enum or
-- privilege changes.
-- Rollback: while no version uses a new level/type pair, a new migration
-- restores the previous check (an app-only rollback is also fine). After such
-- a version exists (any status, the check reads every row), roll forward only.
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
SET LOCAL ROLE "nihongo_owner";

ALTER TABLE "QuestionVersion"
  DROP CONSTRAINT "QuestionVersion_content_type_check",
  ADD CONSTRAINT "QuestionVersion_content_type_check" CHECK ((((subject = 'VOCABULARY'::"QuestionSubject") AND ("questionType" = ANY (ARRAY['KANJI_READING'::"QuestionType", 'ORTHOGRAPHY'::"QuestionType", 'CONTEXT_VOCABULARY'::"QuestionType", 'PARAPHRASE'::"QuestionType", 'WORD_USAGE'::"QuestionType"])) AND ("passageId" IS NULL)) OR ((subject = 'GRAMMAR'::"QuestionSubject") AND ("questionType" = ANY (ARRAY['GRAMMAR_SELECT'::"QuestionType", 'SENTENCE_ORDER'::"QuestionType", 'TEXT_GRAMMAR'::"QuestionType"])) AND (("questionType" = 'TEXT_GRAMMAR'::"QuestionType") OR ("passageId" IS NULL))) OR ((subject = 'READING'::"QuestionSubject") AND ("passageId" IS NOT NULL) AND (((level = ANY (ARRAY['N5'::"JlptLevel", 'N4'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['SHORT_READING'::"QuestionType", 'MEDIUM_READING'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"]))) OR ((level = 'N3'::"JlptLevel") AND ("questionType" = ANY (ARRAY['SHORT_READING'::"QuestionType", 'MEDIUM_READING'::"QuestionType", 'LONG_READING'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"]))) OR ((level = ANY (ARRAY['N2'::"JlptLevel", 'N1'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['SHORT_READING'::"QuestionType", 'MEDIUM_READING'::"QuestionType", 'LONG_READING'::"QuestionType", 'INTEGRATED_COMPREHENSION'::"QuestionType", 'INFO_RETRIEVAL'::"QuestionType"]))))) OR ((subject = 'LISTENING'::"QuestionSubject") AND ("passageId" IS NULL) AND ("listeningScript" IS NOT NULL) AND (("questionType" = 'QUICK_RESPONSE'::"QuestionType") OR ((level = ANY (ARRAY['N3'::"JlptLevel", 'N2'::"JlptLevel", 'N1'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['POINT_COMPREHENSION'::"QuestionType", 'SUMMARY_COMPREHENSION'::"QuestionType"]))) OR ((level = ANY (ARRAY['N2'::"JlptLevel", 'N1'::"JlptLevel"])) AND ("questionType" = ANY (ARRAY['TASK_COMPREHENSION'::"QuestionType", 'INTEGRATED_COMPREHENSION'::"QuestionType"])))))));

SET LOCAL ROLE "nihongo_migration";
COMMIT;
