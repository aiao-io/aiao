import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, Records } from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { rewriteAsLegacyMerge } from './legacy-shape-fixture.js';
import { applyMigrations, migrationsDirectory, readMigrations } from './migrate.js';
import { installRealtime } from './realtime-fixture.js';
import { CollaborationRepository } from './repository.js';

/**
 * 主干位置序号与按序号增量下发（ADMIN-US-248 AC#2、AC#3）在真实 PostgreSQL 上的证据：
 * - AC#2：两份种子主干分别有 5 万与 1000 个版本，云端都比本机多 3 个版本；按序号下发恰好是这 3 个，返回字节数相同，5 万那份的读取块数
 *   （`EXPLAIN (ANALYZE, BUFFERS)` 的共享块命中加读入）不超过 1000 那份的 1.2 倍；首次载入的「共 m 个版本」（remaining）与分支的落后数
 *   和沿第一父链逐个计数的结果相等。
 * - AC#3：升级前已有版本（含升级前形状的双父合并版本与压缩合并版本）的工作台，把序号列清空模拟升级前，连续执行两次迁移：主干上每个版本
 *   都有连续的序号，第二次不产生变更；停在升级前主干头的成员拉取、新设备首次载入（各种页大小），与升级前的下发函数（202612030239 的写法，
 *   以别名装进库里作参照）逐个相同。
 * 下发函数以登录成员的身份读（`SET LOCAL ROLE authenticated` 加 `request.jwt.claims`，同 PostgREST）。
 */
const run = promisify(execFile);
const container = `admin-mainline-${randomUUID()}`;
let pool: pg.Pool;
let repository: CollaborationRepository;
let started = false;

const admin: Identity = { id: randomUUID(), email: 'mainline-admin@example.test', verified: true };
const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
type Workspace = { teamId: string; appId: string };
const scoped = (space: Workspace) => [space.teamId, space.appId];

/** 以登录成员的身份在一个事务里执行（只读，结束时回滚）。 */
async function asMember<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: admin.id, role: 'authenticated', aud: 'authenticated' }), admin.id]
    );
    return await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
type Exchange = { head: string; more: boolean; remaining: number; commits: { commitId: string }[] };
/** 调用下发函数（现行或参照的写法）。 */
const exchange = (fn: string, space: Workspace, ref: string, known: readonly string[], limit: number) =>
  asMember(async client => {
    const { rows } = await client.query<{ page: Exchange }>(`SELECT public.${fn}($1, $2, $3, $4, $5) AS page`, [
      ...scoped(space),
      ref,
      known,
      limit
    ]);
    return rows[0].page;
  });

/** 新工作台（无需审核，管理员直接合并）。 */
async function workbench(): Promise<Workspace & { root: string }> {
  const space = { teamId: randomUUID(), appId: 'assets' };
  await repository.initialize({ ...space, name: 'Mainline', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  await repository.operation(
    admin,
    space.teamId,
    space.appId,
    command({ type: 'policy', stages: [], expectedVersion: 1 })
  );
  const { rows } = await pool.query<{ id: string }>(
    "SELECT id FROM admin_private.commits WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'",
    scoped(space)
  );
  return { ...space, root: rows[0].id };
}

/**
 * 规模种子（AC#2）：经迁移所有者连接一次写下根之后的 `size` 个主干版本（每个改 5 条记录、序号随写随编），再写 3 个内容固定的版本作为
 * 「云端比本机多出的 3 个」；本机停在第 `size` 个版本上。版本标识从本机主干头往回编（`seed-0` 是本机主干头，`seed-k` 在它之前 k 个），
 * 两份种子里多出的 3 个版本与它们的父因此逐字节相同。共享头直接指到最后一个（触发器认可已编好序号的新头）。
 */
async function seeded(size: number) {
  const space = await workbench();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO admin_private.commits(team_id, app_id, id, parent_ids, kind, author_id, message, created_at,
         content_fingerprint, mainline_seq)
       SELECT $1, $2, 'seed-' || ($5::int - i), ARRAY[CASE WHEN i = 1 THEN $3 ELSE 'seed-' || ($5::int - i + 1) END],
         'normal', $4, '合并：第 ' || i || ' 个', timestamptz '2026-12-01T00:00:00Z' + i * interval '1 second',
         encode(sha256(convert_to('seed-' || i, 'UTF8')), 'hex'), i
       FROM generate_series(1, $5::int) AS i ORDER BY i`,
      [...scoped(space), space.root, admin.id, size]
    );
    await client.query(
      `INSERT INTO admin_private.commits(team_id, app_id, id, parent_ids, kind, author_id, message, created_at,
         content_fingerprint, mainline_seq)
       SELECT $1, $2, 'tail-' || i, ARRAY[CASE WHEN i = 1 THEN 'seed-0' ELSE 'tail-' || (i - 1) END], 'normal', $3,
         '合并：新的第 ' || i || ' 个', timestamptz '2026-12-06T00:00:00Z' + i * interval '1 second', encode(sha256(convert_to('tail-' || i, 'UTF8')), 'hex'),
         $4::int + i
       FROM generate_series(1, 3) AS i ORDER BY i`,
      [...scoped(space), admin.id, size]
    );
    await client.query(
      `INSERT INTO admin_private.commit_changes(team_id, app_id, commit_id, sequence, unit_id, transaction_id, namespace,
         entity, entity_id, operation, patch, inverse_patch, origin)
       SELECT $1, $2, c.id, u, c.id || '-' || u, NULL, 'assets', 'AssetCategory', 'record-' || (abs(hashtext(c.id || '-' || u)) % 10000),
         'update', jsonb_build_object('name', c.id || '-' || u), jsonb_build_object('name', 'before'), 'local'
       FROM admin_private.commits c CROSS JOIN generate_series(0, 4) AS u
       WHERE c.team_id = $1 AND c.app_id = $2 AND c.kind = 'normal'`,
      scoped(space)
    );
    await client.query(
      "UPDATE admin_private.refs SET head = 'tail-3', revision = revision + 1 WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
      scoped(space)
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  await pool.query('VACUUM ANALYZE admin_private.commits');
  await pool.query('VACUUM ANALYZE admin_private.commit_changes');
  return { ...space, local: 'seed-0' };
}

/** 下发函数这一次调用的读取块数（共享块命中加读入；先热一次缓存，命中与读入合计与缓存状态无关）与返回的字节数。 */
async function measured(space: Workspace, known: string) {
  return asMember(async client => {
    const args = [...scoped(space), 'shared', [known], 100];
    await client.query('SELECT public.admin_commit_exchange($1, $2, $3, $4, $5)', args);
    const { rows } = await client.query<{ 'QUERY PLAN': [{ Plan: Record<string, number> }] }>(
      'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT public.admin_commit_exchange($1, $2, $3, $4, $5)',
      args
    );
    const plan = rows[0]['QUERY PLAN'][0].Plan;
    const result = await client.query<{ page: Exchange; bytes: number }>(
      'SELECT public.admin_commit_exchange($1, $2, $3, $4, $5) AS page, octet_length(public.admin_commit_exchange($1, $2, $3, $4, $5)::text) AS bytes',
      args
    );
    return {
      blocks: plan['Shared Hit Blocks'] + plan['Shared Read Blocks'],
      bytes: Number(result.rows[0].bytes),
      page: result.rows[0].page
    };
  });
}

/** 把 202612030239 的下发函数以别名装进库里，作为升级前的参照。 */
async function installReference() {
  const sql = await readFile(path.join(await migrationsDirectory(), '202612030239_exchange_remaining.sql'), 'utf8');
  await pool.query(
    sql
      .replaceAll('public.admin_commit_exchange(', 'public.admin_commit_exchange_reference(')
      .replace("NOTIFY pgrst, 'reload schema';", '')
  );
}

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
  await installReference();
  repository = new CollaborationRepository(pool);
}, 120_000);

afterAll(async () => {
  await pool?.end();
  if (started) await run('docker', ['rm', '-f', container]);
});

describe('主干位置序号与按序号增量下发（ADMIN-US-248）', () => {
  it('AC#2：5 万与 1000 个版本的两份种子各比本机多 3 个版本——下发恰好这 3 个，返回字节数相同，5 万那份的读取块数不超过 1000 那份的 1.2 倍；remaining 与分支落后数等于沿父链逐个计数', async () => {
    const small = await seeded(1000);
    const large = await seeded(50_000);
    const smallRead = await measured(small, small.local);
    const largeRead = await measured(large, large.local);
    for (const read of [smallRead, largeRead]) {
      expect(read.page.commits.map(commit => commit.commitId)).toEqual(['tail-1', 'tail-2', 'tail-3']);
      expect(read.page).toMatchObject({ head: 'tail-3', more: false, remaining: 3 });
    }
    expect(largeRead.bytes).toBe(smallRead.bytes);
    expect(largeRead.blocks).toBeLessThanOrEqual(smallRead.blocks * 1.2);
    // 首次载入的「共 m 个版本」：从零下发时 remaining 就是根到头的版本数，等于沿第一父链逐个计数
    const chainLength = async (space: Workspace, from: string) =>
      Number(
        (
          await pool.query<{ count: string }>(
            `WITH RECURSIVE chain AS (
               SELECT id, first_parent FROM admin_private.commits WHERE team_id = $1 AND app_id = $2 AND id = $3
               UNION ALL
               SELECT c.id, c.first_parent FROM chain
               JOIN admin_private.commits c ON c.team_id = $1 AND c.app_id = $2 AND c.id = chain.first_parent
             ) SELECT count(*) FROM chain`,
            [...scoped(space), from]
          )
        ).rows[0].count
      );
    const first = await exchange('admin_commit_exchange', large, 'shared', [], 100);
    expect(first.remaining).toBe(await chainLength(large, 'tail-3'));
    expect(first.remaining).toBe(50_004);
    expect(first.commits).toHaveLength(100);
    // 分支的落后数：起点落后主干 2 个与 150 个版本（封顶 101），与沿第一父链逐个计数相等
    for (const [task, base, expected] of [
      ['two-behind', 'tail-1', 2],
      ['far-behind', 'seed-147', 101]
    ] as const) {
      await pool.query(
        'INSERT INTO admin_private.tasks(team_id, app_id, id, name, owner_id, base) VALUES ($1, $2, $3, $3, $4, $5)',
        [...scoped(large), task, admin.id, base]
      );
      await pool.query(
        "INSERT INTO admin_private.refs(team_id, app_id, ref, head) VALUES ($1, $2, 'tasks/' || $3, $4)",
        [...scoped(large), task, base]
      );
      const overview = await asMember(async client => {
        const { rows } = await client.query<{ overview: Record<string, { behind: number }> }>(
          'SELECT public.admin_branch_overview($1, $2, $3) AS overview',
          [...scoped(large), [task]]
        );
        return rows[0].overview[task];
      });
      expect(overview.behind).toBe(expected);
      expect(overview.behind).toBe(
        Math.min((await chainLength(large, 'tail-3')) - (await chainLength(large, base)), 101)
      );
    }
  }, 300_000);

  it('AC#3：升级前的工作台连续执行两次迁移——主干每个版本有连续序号、第二次不产生变更；停在升级前主干头的成员拉取与新设备首次载入，与升级前的下发结果逐个相同', async () => {
    // 升级前的历史：任务 a、b 以升级前形状的双父合并版本进主干（侧枝 3、2 个版本），c 以压缩合并进主干，d 停在分支上未合并
    const space = await workbench();
    const op = (data: Record<string, unknown>) => repository.operation(admin, space.teamId, space.appId, command(data));
    let head = space.root;
    let records: Records = {};
    const mainHeads: string[] = [head];
    for (const [task, size, legacy] of [
      ['a', 3, true],
      ['b', 2, true],
      ['c', 1, false],
      ['d', 2, null]
    ] as const) {
      await op({ type: 'task', id: task, name: task, expectedHead: head });
      let parent = head;
      for (let index = 1; index <= size; index++) {
        const after: Records = {
          ...records,
          [`${task}${index}`]: { entity: 'AssetCategory', fields: { name: `${task} ${index}` } }
        };
        const next = taskCommit({
          id: `${task}${index}`,
          parent,
          authorId: admin.id,
          message: `${task}${index}`,
          changes: diffAssets(records, after)
        });
        await op({ type: 'upload', register: null, taskId: task, expectedHead: parent, commits: [next] });
        records = after;
        parent = next.commitId;
      }
      if (legacy === null) continue;
      await op({ type: 'merge_branch', taskId: task, title: task, description: '', expectedSource: parent });
      head = (
        await pool.query<{ head: string }>(
          "SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
          scoped(space)
        )
      ).rows[0].head;
      if (legacy) await rewriteAsLegacyMerge(pool, space, head, parent);
      mainHeads.push(head);
    }
    const reads = async (fn: string) => {
      const pages: Exchange[] = [];
      for (const limit of [1, 2, 3, 4, 100]) {
        const known: string[] = [];
        for (let more = true; more;) {
          const page = await exchange(fn, space, 'shared', known, limit);
          pages.push(page);
          known.push(...page.commits.map(commit => commit.commitId));
          more = page.more;
        }
      }
      for (const old of mainHeads) pages.push(await exchange(fn, space, 'shared', [old], 100));
      for (const task of ['a', 'd']) {
        pages.push(await exchange(fn, space, `tasks/${task}`, [], 100));
        pages.push(await exchange(fn, space, `tasks/${task}`, [mainHeads[1]], 100));
      }
      return pages;
    };
    const before = await reads('admin_commit_exchange_reference');
    // 模拟升级前：序号与归组三列清空
    await pool.query(
      'UPDATE admin_private.commits SET mainline_seq = NULL, merged_seq = NULL, side_rank = NULL WHERE team_id = $1 AND app_id = $2',
      scoped(space)
    );
    const numbering = async () =>
      (
        await pool.query<{
          id: string;
          mainline_seq: string | null;
          merged_seq: string | null;
          side_rank: number | null;
        }>(
          `SELECT id, mainline_seq, merged_seq, side_rank FROM admin_private.commits WHERE team_id = $1 AND app_id = $2
           ORDER BY seq`,
          scoped(space)
        )
      ).rows;
    const migration = (await readMigrations()).find(item => item.name === '202612070249_mainline_seq.sql')!;
    await pool.query(migration.sql);
    const once = await numbering();
    await pool.query(migration.sql);
    expect(await numbering()).toEqual(once);
    // 主干上每个版本都有连续的序号：根为 0，沿第一父链每次合并加一
    expect(mainHeads.map(id => Number(once.find(row => row.id === id)!.mainline_seq))).toEqual(
      mainHeads.map((_, index) => index)
    );
    // 侧枝版本归到把它带进主干的那个旧合并版本；压缩合并与未合并分支上的版本不归组
    const groupOf = (id: string) => once.find(row => row.id === id)!.merged_seq;
    expect(['a1', 'a2', 'a3', 'b1', 'b2', 'c1', 'd1'].map(id => groupOf(id))).toEqual([
      '1',
      '1',
      '1',
      '2',
      '2',
      null,
      null
    ]);
    expect(await reads('admin_commit_exchange')).toEqual(before);
  });
});
