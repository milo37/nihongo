-- JLP-1019 (operator-approved 2026-12-04): readings for a listening
-- question's dialogue, shown after the answer. One row per question version
-- with the new target LISTENING_SCRIPT, keyed by the version like the
-- question text and the explanations. The row is made for the dialogue text:
-- the "text" of every line in order, joined with a line break; its segments
-- count in that joined text. The audio is keyed by the lines' speaker and
-- text only, so a reading never changes it.
-- Rows are still written by the operator load command only; the app only
-- reads. No row, column or privilege changes.
-- The check compares target as text: a value added in this transaction cannot
-- be used as an enum value before it commits.
-- Rollback: delete the LISTENING_SCRIPT rows, then restore the previous check
-- (20261206090000_furigana_question_texts). PostgreSQL cannot drop an enum
-- value; an unused value changes nothing.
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

ALTER TYPE "FuriganaTarget" ADD VALUE 'LISTENING_SCRIPT';

ALTER TABLE "Furigana" DROP CONSTRAINT "Furigana_target_check";
-- Exactly the one key that matches the target.
ALTER TABLE "Furigana" ADD CONSTRAINT "Furigana_target_check"
  CHECK (("target"::text = 'PASSAGE') = ("passageId" IS NOT NULL)
    AND ("target"::text IN ('QUESTION_TEXT', 'EXPLANATION_JA', 'EXPLANATION_KO',
      'LISTENING_SCRIPT')) = ("questionVersionId" IS NOT NULL)
    AND ("target"::text = 'OPTION') = ("questionOptionId" IS NOT NULL));

SET LOCAL ROLE "nihongo_migration";
COMMIT;
