import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, Records } from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { entryCommands } from './entry-commands.testing.js';
import type { CommandExecutor } from './local-commands.js';
import { adminTrunk, CollaborationRepository } from './repository.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 主干位置序号与按序号增量下发（ADMIN-US-248 AC#2、AC#3）在真实 PostgreSQL 上的证据。ADMIN-US-290 阶段 C 起版本、主干序号与引用存在平台的
 * `rx_team.commits`、`rx_team.trunk_commits` 与 `rx_team.refs`；阶段 E2 起下发走平台的 `rx_team_commit_page()`（团队 SQL 06、07，主干按主干序号取）：
 * - AC#2：两份种子主干分别有 5 万与 1000 个版本，云端都比本机多 3 个版本；按序号下发恰好是这 3 个，返回字节数相同，5 万那份的读取块数
 *   （`EXPLAIN (ANALYZE, BUFFERS)` 的共享块命中加读入）不超过 1000 那份的 1.2 倍；首次载入的「共 m 个版本」（remaining）与分支的落后数
 *   和沿第一父链逐个计数的结果相等。种子直接写进平台的表（与平台合并写下的形状相同：主干版本各有主干序号）。
 * - AC#3：经命令入口以压缩合并写下的主干（平台的合并命令编号）：主干上每个版本有连续的序号，压缩进去的分支版本记在合并的序号下、不随
 *   主干下发；各种页大小的首次载入、停在任一旧主干头的成员拉取与读分支，都与沿第一父链独立算出的结果相同。升级前的形状与补号迁移
 *   （`202612070249_mainline_seq.sql`）随阶段 C 删掉：产品没有存量部署（D-31），预演栈从零重建（D-42 第 4 项）。
 * 分页函数以登录成员的身份读（`SET LOCAL ROLE authenticated` 加 `request.jwt.claims`，同 PostgREST）。
 */
let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;
let commands: CommandExecutor;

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
/** 平台的分页：分支 `ref` 上 `after` 之后（空为从根开始）的一页。 */
const exchange = (space: Workspace, ref: string, after: string | null, limit: number) =>
  asMember(async client => {
    const { rows } = await client.query<{ page: Exchange }>(
      'SELECT public.rx_team_commit_page($1, $2, $3, $4, $5) AS page',
      [...scoped(space), ref, after, limit]
    );
    return rows[0].page;
  });

/** 新工作台（无需审核，管理员直接合并）。 */
async function workbench(): Promise<Workspace & { root: string }> {
  const space = { teamId: randomUUID(), appId: 'assets' };
  await repository.initialize({ ...space, name: 'Mainline', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  await commands.operation(
    admin,
    space.teamId,
    space.appId,
    command({ type: 'policy', stages: [], expectedVersion: 1 })
  );
  const { rows } = await pool.query<{ id: string }>(
    "SELECT commit_id AS id FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'",
    scoped(space)
  );
  return { ...space, root: rows[0].id };
}

/**
 * 规模种子（AC#2）：经迁移所有者连接一次写下根之后的 `size` 个主干版本（每个改 5 条记录，主干序号随写随编，与平台合并写下的形状相同），
 * 再写 3 个内容固定的版本作为「云端比本机多出的 3 个」；本机停在第 `size` 个版本上。版本标识从本机主干头往回编（`seed-0` 是本机主干头，
 * `seed-k` 在它之前 k 个），两份种子里多出的 3 个版本与它们的父因此逐字节相同。主干引用直接指到最后一个。
 */
async function seeded(size: number) {
  const space = await workbench();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO rx_team.commits(team_id, app_id, commit_id, parent_ids, kind, author_id, message, created_at,
         content_fingerprint, uploaded_by)
       SELECT $1, $2, 'seed-' || ($5::int - i), ARRAY[CASE WHEN i = 1 THEN $3 ELSE 'seed-' || ($5::int - i + 1) END],
         'normal', $4, '合并：第 ' || i || ' 个', timestamptz '2026-12-01T00:00:00Z' + i * interval '1 second',
         encode(sha256(convert_to('seed-' || i, 'UTF8')), 'hex'), $4
       FROM generate_series(1, $5::int) AS i ORDER BY i`,
      [...scoped(space), space.root, admin.id, size]
    );
    await client.query(
      `INSERT INTO rx_team.commits(team_id, app_id, commit_id, parent_ids, kind, author_id, message, created_at,
         content_fingerprint, uploaded_by)
       SELECT $1, $2, 'tail-' || i, ARRAY[CASE WHEN i = 1 THEN 'seed-0' ELSE 'tail-' || (i - 1) END], 'normal', $3,
         '合并：新的第 ' || i || ' 个', timestamptz '2026-12-06T00:00:00Z' + i * interval '1 second',
         encode(sha256(convert_to('tail-' || i, 'UTF8')), 'hex'), $3
       FROM generate_series(1, 3) AS i ORDER BY i`,
      [...scoped(space), admin.id]
    );
    await client.query(
      `INSERT INTO rx_team.trunk_commits(team_id, app_id, commit_id, mainline_seq)
       SELECT $1, $2, 'seed-' || ($3::int - i), i FROM generate_series(1, $3::int) AS i
       UNION ALL
       SELECT $1, $2, 'tail-' || i, $3::int + i FROM generate_series(1, 3) AS i`,
      [...scoped(space), size]
    );
    await client.query(
      `INSERT INTO rx_team.commit_changes(team_id, app_id, commit_id, sequence, unit_id, transaction_id, namespace,
         entity, entity_id, operation, patch, inverse_patch, origin)
       SELECT $1, $2, c.commit_id, u, c.commit_id || '-' || u, NULL, 'assets', 'AssetCategory',
         'record-' || (abs(hashtext(c.commit_id || '-' || u)) % 10000),
         'update', jsonb_build_object('name', c.commit_id || '-' || u), jsonb_build_object('name', 'before'), 'local'
       FROM rx_team.commits c CROSS JOIN generate_series(0, 4) AS u
       WHERE c.team_id = $1 AND c.app_id = $2 AND c.kind = 'normal'`,
      scoped(space)
    );
    await client.query(
      `UPDATE rx_team.refs SET head = 'tail-3', revision = revision + 1, updated_by = $3
       WHERE team_id = $1 AND app_id = $2 AND ref = $4`,
      [...scoped(space), admin.id, adminTrunk]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  await pool.query('VACUUM ANALYZE rx_team.commits');
  await pool.query('VACUUM ANALYZE rx_team.commit_changes');
  await pool.query('VACUUM ANALYZE rx_team.trunk_commits');
  return { ...space, local: 'seed-0' };
}

/** 沿第一父链从 `from` 走到根的版本数（含两端）。 */
const chainLength = async (space: Workspace, from: string) =>
  Number(
    (
      await pool.query<{ count: string }>(
        `WITH RECURSIVE chain AS (
           SELECT commit_id, first_parent FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND commit_id = $3
           UNION ALL
           SELECT c.commit_id, c.first_parent FROM chain
           JOIN rx_team.commits c ON c.team_id = $1 AND c.app_id = $2 AND c.commit_id = chain.first_parent
         ) SELECT count(*) FROM chain`,
        [...scoped(space), from]
      )
    ).rows[0].count
  );

/** 分页函数这一次调用的读取块数（共享块命中加读入；先热一次缓存，命中与读入合计与缓存状态无关）与返回的字节数。 */
async function measured(space: Workspace, known: string) {
  return asMember(async client => {
    const args = [...scoped(space), 'shared', known, 100];
    await client.query('SELECT public.rx_team_commit_page($1, $2, $3, $4, $5)', args);
    const { rows } = await client.query<{ 'QUERY PLAN': [{ Plan: Record<string, number> }] }>(
      'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT public.rx_team_commit_page($1, $2, $3, $4, $5)',
      args
    );
    const plan = rows[0]['QUERY PLAN'][0].Plan;
    const result = await client.query<{ page: Exchange; bytes: number }>(
      'SELECT public.rx_team_commit_page($1, $2, $3, $4, $5) AS page, octet_length(public.rx_team_commit_page($1, $2, $3, $4, $5)::text) AS bytes',
      args
    );
    return {
      blocks: plan['Shared Hit Blocks'] + plan['Shared Read Blocks'],
      bytes: Number(result.rows[0].bytes),
      page: result.rows[0].page
    };
  });
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-mainline' });
  pool = db.pool;
  // 读取判定要求调用者邮箱已验证（ADMIN-US-280）：临时库没有 GoTrue，以之读取的管理员登记为已验证
  await registerUsers(db, [admin]);
  repository = new CollaborationRepository(pool);
  commands = entryCommands(pool);
}, 120_000);

afterAll(async () => {
  await db?.stop();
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
    const first = await exchange(large, 'shared', null, 100);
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
        "INSERT INTO rx_team.refs(team_id, app_id, ref, head, revision, updated_by) VALUES ($1, $2, 'tasks/' || $3, $4, 1, $5)",
        [...scoped(large), task, base, admin.id]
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

  it('AC#3：经命令入口以压缩合并写下的主干——主干每个版本有连续序号，压缩进去的分支版本记在合并的序号下、不随主干下发；首次载入（各种页大小）、停在旧主干头的成员拉取与读分支都与沿第一父链独立算出的结果相同', async () => {
    // 任务 a、b、c 依次一键合并（压缩合并，分支上 3、2、1 个版本），d 停在分支上未合并
    const space = await workbench();
    const op = (data: Record<string, unknown>) => commands.operation(admin, space.teamId, space.appId, command(data));
    const trunkHead = async () =>
      (
        await pool.query<{ head: string }>(
          'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
          [...scoped(space), adminTrunk]
        )
      ).rows[0].head;
    let head = space.root;
    let records: Records = {};
    const mainHeads: string[] = [head];
    const branches: Record<string, string[]> = {};
    for (const [task, size, merge] of [
      ['a', 3, true],
      ['b', 2, true],
      ['c', 1, true],
      ['d', 2, false]
    ] as const) {
      await op({ type: 'task', id: task, name: task, expectedHead: head });
      let parent = head;
      branches[task] = [];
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
        branches[task].push(next.commitId);
      }
      if (!merge) continue;
      await op({ type: 'merge_branch', taskId: task, title: task, description: '', expectedSource: parent });
      head = await trunkHead();
      mainHeads.push(head);
    }
    // 主干上每个版本都有连续的序号：根为 0（不在 trunk_commits 里），沿第一父链每次合并加一；主干头沿第一父链正好走过这几个版本
    const numbering = (
      await pool.query<{ commit_id: string; mainline_seq: string | null; merge_seq: string | null; squashed: boolean }>(
        'SELECT commit_id, mainline_seq, merge_seq, squashed FROM rx_team.trunk_commits WHERE team_id = $1 AND app_id = $2',
        scoped(space)
      )
    ).rows;
    const row = (id: string) => numbering.find(item => item.commit_id === id);
    expect(mainHeads.slice(1).map(id => Number(row(id)!.mainline_seq))).toEqual([1, 2, 3]);
    expect(await chainLength(space, head)).toBe(mainHeads.length);
    // 压缩进去的分支版本记在合并的序号下（squashed），未合并分支上的版本不在 trunk_commits 里
    expect([...branches.a, ...branches.b, ...branches.c].map(id => [row(id)?.merge_seq, row(id)?.squashed])).toEqual([
      ['1', true],
      ['1', true],
      ['1', true],
      ['2', true],
      ['2', true],
      ['3', true]
    ]);
    expect(branches.d.map(id => row(id))).toEqual([undefined, undefined]);
    // 首次载入：各种页大小逐页读完，得到根与三个合并版本，父先于子；第一页的 remaining 是这 4 个
    for (const limit of [1, 2, 3, 4, 100]) {
      const known: string[] = [];
      const remaining: number[] = [];
      for (let more = true; more;) {
        const page = await exchange(space, adminTrunk, known.at(-1) ?? null, limit);
        known.push(...page.commits.map(commit => commit.commitId));
        remaining.push(page.remaining);
        more = page.more;
      }
      expect(known).toEqual(mainHeads);
      expect(remaining[0]).toBe(mainHeads.length);
    }
    // 停在任一旧主干头的成员拉取：恰好它之后的合并版本
    for (const [index, old] of mainHeads.entries()) {
      const page = await exchange(space, adminTrunk, old, 100);
      expect(page.commits.map(commit => commit.commitId)).toEqual(mainHeads.slice(index + 1));
      expect(page).toMatchObject({ head, more: false, remaining: mainHeads.length - index - 1 });
    }
    // 读未合并的分支 d：起点（第三个合并版本）之前的主干，再接分支自己的版本；已知第一个合并版本时从它之后读
    const branchD = await exchange(space, 'tasks/d', null, 100);
    expect(branchD.commits.map(commit => commit.commitId)).toEqual([...mainHeads, ...branches.d]);
    const fromFirst = await exchange(space, 'tasks/d', mainHeads[1], 100);
    expect(fromFirst.commits.map(commit => commit.commitId)).toEqual([...mainHeads.slice(2), ...branches.d]);
  });
});
