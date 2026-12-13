import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Identity, Records } from '../model.js';
import { planningSchema, uniqueFormsSchema } from '../planning.testing.js';
import { canonical } from '../records.js';
import { recordKeys } from '../schema.js';
import { applyMigrations, readMigrations } from './migrate.js';
import { installRealtime } from './realtime-fixture.js';
import { CollaborationRepository } from './repository.js';

/**
 * 迁移 `202612010001_normalize_unique_keys.sql` 按协作包 `uniqueValue()` 的同一规则改写已有的唯一键：
 * 旧版按落库原始形态记键（布尔的 0 / 1、日期的各种 ISO 写法），新版写入归一后的键；两边不一致时新写入的 `1` 记成 `true`，
 * 与旧记录的 `1` 对不上，重复取值反而漏检。这里把一批取值按旧版的形态直接写进键索引，跑迁移，逐条比对它与 `recordKeys()` 的结果。
 */
const run = promisify(execFile);
const container = `admin-unique-keys-${randomUUID()}`;
const migrationName = '202612010001_normalize_unique_keys.sql';
let pool: pg.Pool;
let started = false;

const admin: Identity = { id: randomUUID(), email: 'keys-admin@example.test', verified: true };
const slots = { teamId: randomUUID(), appId: 'slots' };
const planning = { teamId: randomUUID(), appId: 'planning' };

/** 日期取值：有确定时刻的各种写法，加上时刻不确定、应原样保留的写法 */
const dates = [
  '2026-03-01',
  '2026-03-01T00:00:00.000Z',
  '2026-03-01T08:00:00+08:00',
  '2026-03-01T00:00Z',
  '2026-03-01T08:30:00Z',
  '2026-12-31T23:30:00-01:00',
  '2026-03-01T24:00:00Z',
  '0050-01-01T23:59:59.999-00:30',
  '9999-12-31T23:59:59.999Z',
  '2026-03-01T08:00:00',
  '2026-03-01 08:00:00Z',
  '2026-03-01T08:00:00.5Z'
];
const booleans = [0, 1, true, false];
const slotRecords: Records = Object.fromEntries(
  dates.map((startsAt, index) => [
    `s${index}`,
    { entity: 'Slot', fields: { startsAt, pinned: booleans[index % booleans.length] } }
  ])
);
/** 唯一的文本字段与关联键不受影响 */
const planningRecords: Records = {
  p1: { entity: 'Project', fields: { title: '2026-03-01', code: '1' } },
  m1: { entity: 'Milestone', fields: { name: 'M1', dueOn: '2026-03-01', projectId: 'p1', done: 1 } }
};

/** 旧版记键：唯一字段的原始取值直接 canonical 化，不归一 */
const legacyValue = (records: Records, recordId: string, field: string) => canonical(records[recordId].fields[field]);

async function seed(workspace: { teamId: string; appId: string }, records: Records, schema = uniqueFormsSchema) {
  for (const [recordId, row] of Object.entries(records)) {
    await pool.query(
      'INSERT INTO public.shared_records (team_id, app_id, record_id, entity, fields) VALUES ($1, $2, $3, $4, $5)',
      [workspace.teamId, workspace.appId, recordId, row.entity, JSON.stringify(row.fields)]
    );
    for (const key of recordKeys(schema, row)) {
      const value = key.kind === 'unique' ? legacyValue(records, recordId, key.field) : key.value;
      await pool.query(
        `INSERT INTO admin_private.record_keys (team_id, app_id, record_id, kind, entity, field, value)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [workspace.teamId, workspace.appId, recordId, key.kind, key.entity, key.field, value]
      );
    }
  }
}

async function indexOf(workspace: { teamId: string; appId: string }) {
  const { rows } = await pool.query<{ record_id: string; kind: string; field: string; value: string }>(
    `SELECT record_id, kind, field, value FROM admin_private.record_keys
     WHERE team_id = $1 AND app_id = $2`,
    [workspace.teamId, workspace.appId]
  );
  return rows.map(row => `${row.record_id}:${row.kind}:${row.field}=${row.value}`).sort();
}

/** 按 `recordKeys()` 应有的键索引，排序与 {@link indexOf} 相同 */
const expectedIndex = (records: Records, schema = uniqueFormsSchema) =>
  Object.entries(records)
    .flatMap(([recordId, row]) =>
      recordKeys(schema, row).map(key => `${recordId}:${key.kind}:${key.field}=${key.value}`)
    )
    .sort();

beforeAll(async () => {
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    container,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    'supabase/postgres:17.6.1.136'
  ]);
  started = true;
  const { stdout } = await run('docker', ['port', container, '5432']);
  const connection = {
    host: '127.0.0.1',
    port: Number(stdout.trim().split(':').at(-1)),
    password,
    database: 'postgres',
    connectionTimeoutMillis: 2000
  };
  pool = new pg.Pool({ ...connection, user: 'postgres', max: 4 });
  await vi.waitFor(
    async () => {
      await pool.query('SELECT 1');
    },
    { timeout: 45000, interval: 500 }
  );
  const superuser = new pg.Client({ ...connection, user: 'supabase_admin' });
  await superuser.connect();
  try {
    await installRealtime(superuser);
  } finally {
    await superuser.end();
  }
  await applyMigrations(pool);
  const repository = new CollaborationRepository(pool);
  await repository.initialize({
    ...slots,
    name: 'Slots',
    bootstrapKey: randomUUID(),
    admin,
    schema: uniqueFormsSchema
  });
  await repository.initialize({
    ...planning,
    name: 'Planning',
    bootstrapKey: randomUUID(),
    admin,
    schema: planningSchema
  });
  await seed(slots, slotRecords);
  await seed(planning, planningRecords, planningSchema);
}, 120000);

afterAll(async () => {
  await pool?.end();
  if (started) await run('docker', ['rm', '-f', container]);
});

describe('唯一键归一迁移', () => {
  it('按当前清单改写唯一的布尔与日期键，结果与 recordKeys() 逐条相同；文本唯一键与关联键不动；可重复执行', async () => {
    const migration = (await readMigrations()).find(item => item.name === migrationName);
    expect(migration, migrationName).toBeDefined();
    // 种子确实是旧版的形态：至少布尔与带时区的日期和新版不同
    expect(await indexOf(slots)).not.toEqual(expectedIndex(slotRecords));
    const planningBefore = await indexOf(planning);
    await pool.query(migration!.sql);
    expect(await indexOf(slots)).toEqual(expectedIndex(slotRecords));
    expect(await indexOf(planning)).toEqual(planningBefore);
    await pool.query(migration!.sql);
    expect(await indexOf(slots)).toEqual(expectedIndex(slotRecords));
    expect(await pool.query("SELECT 1 FROM pg_proc WHERE proname = 'normalized_unique_value'")).toMatchObject({
      rowCount: 0
    });
  });
});
