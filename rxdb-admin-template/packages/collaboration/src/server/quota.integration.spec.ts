import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity, type QuotaSettings } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { applyMigrations } from './migrate.js';
import { defaultQuota } from './quota.js';
import { installRealtime } from './realtime-fixture.js';
import { CollaborationRepository } from './repository.js';

/**
 * 工作台的配额与用量（ADMIN-US-248）在真实 PostgreSQL 上的证据：迁移加上的用量列由命令事务累加（版本行的存储、成员行的分支用量），命令路径
 * 读得到它们并按配额拒绝（云端零残留）；同一成员两条并发上传同时越过本人份额时只有一条成功；部署命令设置配额覆盖值、以部署身份写审计并推进
 * 修订号，之后的判定按新值；投影 `admin_workspaces` 带出用量与覆盖值。
 */
const run = promisify(execFile);
const container = `admin-quota-${randomUUID()}`;
let pool: pg.Pool;
let started = false;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const scoped = (space: { teamId: string; appId: string }) => [space.teamId, space.appId];

/** 一个新工作台，按给定的部署级配额：管理员加一名编辑者。 */
async function workbench(quota: Partial<QuotaSettings>) {
  const repository = new CollaborationRepository(pool, { quota: { ...defaultQuota, ...quota } });
  const admin = person('quota-admin');
  const editor = person('quota-editor');
  const space = { teamId: randomUUID(), appId: 'assets' };
  await repository.initialize({ ...space, name: 'Quota', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  const op = (who: Identity, data: Record<string, unknown>) =>
    repository.operation(who, space.teamId, space.appId, { operationId: randomUUID(), ...data } as Command);
  await op(admin, {
    type: 'invite',
    id: 'invite',
    email: editor.email,
    permissions: rolePresets.editor,
    tokenHash: 'hash',
    expiresAt: Date.now() + 3_600_000,
    expectedVersion: 0
  });
  await op(editor, { type: 'accept_invite', id: 'invite', tokenHash: 'hash' });
  return { repository, space, op, admin, editor };
}
type Bench = Awaited<ReturnType<typeof workbench>>;

const mainHead = async (space: Bench['space']) =>
  (
    await pool.query<{ head: string }>(
      "SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
      scoped(space)
    )
  ).rows[0].head;
const usage = async (space: Bench['space']) =>
  (
    await pool.query<{ mainline_versions: string; storage_bytes: string; revision: number }>(
      'SELECT mainline_versions, storage_bytes, revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      scoped(space)
    )
  ).rows[0];
const memberUsage = async (space: Bench['space'], userId: string) =>
  (
    await pool.query<{ branch_versions: string; branch_bytes: string }>(
      'SELECT branch_versions, branch_bytes FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
      [...scoped(space), userId]
    )
  ).rows[0];
const tasks = async (space: Bench['space']) =>
  Number(
    (
      await pool.query<{ count: string }>(
        'SELECT count(*) FROM admin_private.tasks WHERE team_id = $1 AND app_id = $2',
        scoped(space)
      )
    ).rows[0].count
  );
/** 一个新增分类的版本。 */
const version = (author: Identity, parent: string) =>
  taskCommit({
    id: randomUUID(),
    parent,
    authorId: author.id,
    message: 'v',
    changes: diffAssets({}, { [randomUUID()]: { entity: 'AssetCategory', fields: { name: randomUUID() } } })
  });
/** 首次推送一条新分支（登记与上传在同一条命令里）。 */
async function pushNew(bench: Bench, who: Identity, count = 1) {
  const base = await mainHead(bench.space);
  const commits = [];
  let parent = base;
  for (let index = 0; index < count; index++) {
    const commit = version(who, parent);
    commits.push(commit);
    parent = commit.commitId;
  }
  return bench.op(who, {
    type: 'upload',
    register: { name: randomUUID(), base },
    taskId: randomUUID(),
    expectedHead: base,
    commits
  });
}
const rejection = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (failure: unknown) => failure
  );
  expect(error).toBeInstanceOf(CollaborationError);
  return error as CollaborationError;
};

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
  pool = new pg.Pool({ ...connection, user: 'postgres', max: 6 });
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
}, 120_000);

afterAll(async () => {
  await pool?.end();
  if (started) await run('docker', ['rm', '-f', container]);
});

describe('配额与用量在 PostgreSQL 上（ADMIN-US-248）', () => {
  it('推送累加存储与写入者的分支用量；超过本人份额时整笔被拒、云端零残留；同一成员两条并发上传同时越线时只有一条成功', async () => {
    // 主干版本数配额 10、份额 20%：每人至多 2 个分支版本
    const bench = await workbench({ versions: 10, share: 20 });
    await pushNew(bench, bench.editor);
    expect(Number((await memberUsage(bench.space, bench.editor.id)).branch_versions)).toBe(1);
    expect(Number((await usage(bench.space)).storage_bytes)).toBeGreaterThan(0);
    const before = await tasks(bench.space);
    const refused = await rejection(pushNew(bench, bench.editor, 2));
    expect(refused).toMatchObject({ code: 'limit', details: { item: 'member-versions', used: 1, quota: 2 } });
    expect(await tasks(bench.space)).toBe(before);
    // 并发：还剩 1 个名额，两条各 1 个版本的上传同时提交
    const results = await Promise.allSettled([pushNew(bench, bench.editor), pushNew(bench, bench.editor)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(Number((await memberUsage(bench.space, bench.editor.id)).branch_versions)).toBe(2);
    expect(await tasks(bench.space)).toBe(before + 1);
  });

  it('越过 80% 按版本行累加语句带回的前后值判定（AC#4）：两条并发上传一起越线时持有 manage 的成员只收到一条「用量接近上限」，写明越线之后的用量与配额', async () => {
    // 份额 100%：只看工作台的存储
    const bench = await workbench({ share: 100 });
    await pushNew(bench, bench.editor);
    const once = Number((await usage(bench.space)).storage_bytes);
    await pushNew(bench, bench.editor);
    await pushNew(bench, bench.admin);
    // 每个版本的字节数相同（once）：存储此刻 3 份，80% 的线在 4.5 份。两条并发上传各加 1 份，各自按事务内读到的 3 份算都越不了线；
    // 按提交顺序累加，后提交的那条从 4 份到 5 份越线
    const quota = Math.floor((once * 4.5) / 0.8);
    await bench.repository.setQuota({ ...bench.space, quota: { versions: null, storage: quota }, runId: 'near-limit' });
    const results = await Promise.allSettled([pushNew(bench, bench.editor), pushNew(bench, bench.admin)]);
    expect(results.map(result => (result.status === 'rejected' ? String(result.reason) : 'ok'))).toEqual(['ok', 'ok']);
    const notices = (
      await pool.query<{
        user_id: string;
        pr_id: string | null;
        details: { item: string; used: number; quota: number };
      }>(
        "SELECT user_id, pr_id, details FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND kind = 'quota-near-limit'",
        scoped(bench.space)
      )
    ).rows;
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ user_id: bench.admin.id, pr_id: null, details: { item: 'storage', quota } });
    expect(notices[0].details.used).toBeGreaterThanOrEqual(quota * 0.8);
    expect(notices[0].details.used).toBeLessThanOrEqual(Number((await usage(bench.space)).storage_bytes));
  });

  it('部署命令调低配额使某一项越过 80% 时同样给持有 manage 的成员写「用量接近上限」；提高配额不发（AC#4）', async () => {
    const bench = await workbench({ share: 100 });
    await pushNew(bench, bench.editor);
    const storage = Number((await usage(bench.space)).storage_bytes);
    const near = async () =>
      (
        await pool.query<{ user_id: string; details: { item: string; used: number; quota: number } }>(
          "SELECT user_id, details FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND kind = 'quota-near-limit'",
          scoped(bench.space)
        )
      ).rows;
    // 调到用量的 1.1 倍：存储从远低于 80% 越到 80% 以上
    const lowered = Math.ceil(storage * 1.1);
    await bench.repository.setQuota({ ...bench.space, quota: { versions: null, storage: lowered }, runId: 'lower' });
    expect(await near()).toEqual([
      { user_id: bench.admin.id, details: { item: 'storage', used: storage, quota: lowered } }
    ]);
    await bench.repository.setQuota({
      ...bench.space,
      quota: { versions: null, storage: lowered * 10 },
      runId: 'raise'
    });
    expect(await near()).toHaveLength(1);
  });

  it('部署命令设置配额覆盖值：以部署身份写审计、修订号加一，之后的判定按新值；投影带出用量与覆盖值', async () => {
    const bench = await workbench({});
    await pushNew(bench, bench.editor);
    const revision = Number((await usage(bench.space)).revision);
    const storage = Number((await usage(bench.space)).storage_bytes);
    const result = await bench.repository.setQuota({
      ...bench.space,
      quota: { versions: null, storage: storage + 1 },
      runId: 'release-1'
    });
    expect(result).toEqual({
      before: { versions: null, storage: null },
      after: { versions: null, storage: storage + 1 }
    });
    expect(Number((await usage(bench.space)).revision)).toBe(revision + 1);
    const [audit] = (
      await pool.query<{ actor_id: string; action: string }>(
        "SELECT actor_id, action FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action = 'set_quota'",
        scoped(bench.space)
      )
    ).rows;
    expect(audit).toEqual({ actor_id: 'deploy:release-1', action: 'set_quota' });
    const refused = await rejection(pushNew(bench, bench.editor));
    expect(refused).toMatchObject({ code: 'limit', details: { item: 'storage', quota: storage + 1 } });
    // 投影：以登录成员的身份读
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: bench.editor.id, role: 'authenticated', aud: 'authenticated' }), bench.editor.id]
      );
      const { rows } = await client.query<{ storage_bytes: string; quota_storage: string; quota_versions: null }>(
        'SELECT storage_bytes, quota_storage, quota_versions FROM public.admin_workspaces WHERE team_id = $1 AND app_id = $2',
        scoped(bench.space)
      );
      expect(rows.map(row => [Number(row.storage_bytes), Number(row.quota_storage), row.quota_versions])).toEqual([
        [storage, storage + 1, null]
      ]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
