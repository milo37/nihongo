-- #1368 listening, step 1 (operator approval pending): the new subject and
-- question types. Only enum values are added; no table or row changes. A new
-- enum value cannot be used in the transaction that adds it, so the rules
-- that use these values are the next migration.
-- Rollback: PostgreSQL cannot drop an enum value. Unused values change nothing
-- for the app, so an app-only rollback is fine while no row uses them.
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

ALTER TYPE "QuestionSubject" ADD VALUE 'LISTENING';
ALTER TYPE "QuestionType" ADD VALUE 'QUICK_RESPONSE';
ALTER TYPE "QuestionType" ADD VALUE 'POINT_COMPREHENSION';
ALTER TYPE "QuestionType" ADD VALUE 'SUMMARY_COMPREHENSION';
ALTER TYPE "QuestionType" ADD VALUE 'TASK_COMPREHENSION';
ALTER TYPE "QuestionType" ADD VALUE 'INTEGRATED_COMPREHENSION';

SET LOCAL ROLE "nihongo_migration";
COMMIT;
