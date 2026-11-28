-- JLP-715 (operator approval 2026-11-28): pins search_path on the functions the
-- CHECK constraints call, like the SECURITY DEFINER functions already are
-- (#1013). pg_restore runs COPY with an empty search_path, and these bodies
-- name types and functions without a schema, so restoring AdminAuditLog and
-- ContentReview failed. Results are unchanged; no table or row changes.
-- A later CREATE OR REPLACE of these functions drops the setting; pin again.
-- Rollback: the app does not depend on it (an app-only rollback is fine); to
-- undo the setting itself, a new migration runs ALTER FUNCTION ... RESET.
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
SET LOCAL ROLE "nihongo_owner";

DO $fixed_path$
DECLARE
  target_schema TEXT := pg_catalog.current_setting('app.target_schema', false);
  function_oid OID;
  pinned INTEGER := 0;
BEGIN
  FOR function_oid IN
    SELECT procedure_record.oid
    FROM pg_catalog.pg_proc AS procedure_record
    JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = procedure_record.pronamespace
    WHERE namespace.nspname = target_schema
      AND procedure_record.proname = ANY(ARRAY[
        'account_snapshot_valid',
        'audit_metadata_valid',
        'evidence_actor_valid'
      ]::NAME[])
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER FUNCTION %s SET search_path TO pg_catalog, %I, pg_temp',
      function_oid::REGPROCEDURE, target_schema
    );
    pinned := pinned + 1;
  END LOOP;
  -- One signature each; anything else means the schema is not the expected one.
  IF pinned <> 3 THEN
    RAISE EXCEPTION 'Expected 3 CHECK functions, found %.', pinned USING ERRCODE = '55000';
  END IF;
END;
$fixed_path$;

SET LOCAL ROLE "nihongo_migration";
COMMIT;
