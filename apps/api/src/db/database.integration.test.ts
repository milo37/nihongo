import { afterAll, describe, expect, it } from 'vitest'
import { createApiApp } from '../app/createApp.js'
import { parseApiEnvironment } from '../config/env.js'
import { createJsonLogger } from '../observability/logger.js'
import { createDatabaseRuntime } from './database.js'
import { assertSafeTestDatabase } from './databaseTargetGuard.js'

const environment = parseApiEnvironment(process.env)
assertSafeTestDatabase({
  nodeEnvironment: environment.NODE_ENV,
  databaseUrl: environment.DATABASE_URL,
  productionDatabaseUrl: process.env.PRODUCTION_DATABASE_URL
})

const database = createDatabaseRuntime(
  environment.DATABASE_URL,
  process.env.API_INTEGRATION_CURRENT_SOURCE === '1'
    ? { migrationProfile: 'current', startupRole: 'nihongo_app' }
    : {}
)
const app = createApiApp({
  checkReadiness: database.checkReadiness,
  logger: createJsonLogger('silent')
})

afterAll(async () => {
  await database.disconnect()
})

const quotedSchema = async (): Promise<string> => {
  const rows = await database.client.$queryRaw<{ schema: string }[]>`
    SELECT quote_ident(current_schema()) AS schema`
  const schema = rows[0]?.schema
  if (schema === undefined) throw new Error('Current schema is absent.')
  return schema
}

describe('database readiness', () => {
  it('PostgreSQL 연결과 baseline migration 적용을 확인한다', async () => {
    await expect(database.checkReadiness()).resolves.toBeUndefined()
  })

  it('application pool의 PostgreSQL session timezone을 UTC로 고정한다', async () => {
    const rows = await database.client.$queryRaw<{ timezone: string }[]>`
      SELECT current_setting('TimeZone') AS timezone`

    expect(rows).toEqual([{ timezone: 'UTC' }])
  })

  // #1013: every SECURITY DEFINER function pins search_path, so a schema
  // object planted later cannot shadow the names its body resolves.
  it('SECURITY DEFINER 함수는 모두 search_path를 고정한다', async () => {
    const rows = await database.client.$queryRaw<
      { name: string; pinned: boolean }[]
    >`
      SELECT p.proname AS name,
        COALESCE(p.proconfig::text[] && ARRAY[
          'search_path=pg_catalog, ' || quote_ident(n.nspname) || ', pg_temp'
        ], false) AS pinned
      FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = current_schema() AND p.prosecdef
      ORDER BY p.proname`

    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((row) => !row.pinned).map((row) => row.name)).toEqual([])
  })

  // JLP-715: the functions CHECK constraints call pin search_path too, so a
  // restore (pg_restore runs COPY with an empty search_path) can evaluate them.
  it('CHECK가 부르는 함수 3개는 search_path를 고정한다', async () => {
    const rows = await database.client.$queryRaw<
      { name: string; config: string[] | null }[]
    >`
      SELECT p.proname AS name, p.proconfig::text[] AS config
      FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = current_schema()
        AND p.proname IN (
          'account_snapshot_valid', 'audit_metadata_valid', 'evidence_actor_valid'
        )
      ORDER BY p.proname`
    const schema = await quotedSchema()
    const pinned = [`search_path=pg_catalog, ${schema}, pg_temp`]

    expect(rows).toEqual([
      { name: 'account_snapshot_valid', config: pinned },
      { name: 'audit_metadata_valid', config: pinned },
      { name: 'evidence_actor_valid', config: pinned }
    ])
  })

  it('빈 search_path(복원과 같은 조건)에서도 CHECK 함수 결과가 같다', async () => {
    const schema = await quotedSchema()
    const results = await database.client.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT set_config('search_path', '', true)`
      return await transaction.$queryRawUnsafe<Record<string, boolean>[]>(
        `SELECT
          ${schema}.evidence_actor_valid(
            'ACCOUNT'::${schema}."EvidenceActorKind",
            '00000000-0000-4000-8000-000000000001'::uuid,
            '00000000-0000-4000-8000-000000000001'::uuid,
            'ADMIN'::${schema}."EvidenceActorRole",
            'ACTIVE_ADMIN'::${schema}."AccountActorLabel",
            NULL::${schema}."SystemActorLabel"
          ) AS "activeAdmin",
          ${schema}.evidence_actor_valid(
            'ACCOUNT'::${schema}."EvidenceActorKind",
            '00000000-0000-4000-8000-000000000002'::uuid,
            '00000000-0000-4000-8000-000000000001'::uuid,
            'ADMIN'::${schema}."EvidenceActorRole",
            'ACTIVE_ADMIN'::${schema}."AccountActorLabel",
            NULL::${schema}."SystemActorLabel"
          ) AS "otherUser",
          ${schema}.audit_metadata_valid('{"kind":"NONE_V1"}'::jsonb)
            AS "noneMetadata",
          ${schema}.audit_metadata_valid('{"kind":"NONE_V1","extra":1}'::jsonb)
            AS "extraKey"`
      )
    })

    expect(results).toEqual([
      {
        activeAdmin: true,
        otherUser: false,
        noneMetadata: true,
        extraKey: false
      }
    ])
  })

  it('non-UTC local session에서도 UTC 자정 경계 bucket을 바꾸지 않는다', async () => {
    const buckets = await database.client.$transaction(async (transaction) => {
      await transaction.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tokyo'`
      return await transaction.$queryRaw<{ bucket: string }[]>`
        SELECT TO_CHAR(boundary.value AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS bucket
        FROM (
          VALUES
            (TIMESTAMPTZ '2026-08-10 23:59:59.999+00'),
            (TIMESTAMPTZ '2026-08-11 00:00:00.000+00')
        ) AS boundary(value)
        ORDER BY boundary.value`
    })

    expect(buckets).toEqual([
      { bucket: '2026-08-10' },
      { bucket: '2026-08-11' }
    ])
  })

  it('실제 PostgreSQL을 사용하는 ready route가 200을 반환한다', async () => {
    const response = await app.request('/health/ready')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ready' })
  })
})
