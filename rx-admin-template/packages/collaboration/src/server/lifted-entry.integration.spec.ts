import { pgTeamStore, type TeamCommitPartition } from '@aiao/rx-plugin-team/server';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { receiptRetentionMs, type Commit, type Records } from '../model.js';
import {
  changesOf,
  goldenContext,
  of,
  recordId,
  send,
  Session,
  version,
  workbench,
  type GoldenContext
} from './command-golden.testing.js';
import { PgWorkspaceLoader } from './pg-workspace.js';
import { RoutedRepository } from './platform-route.testing.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 上移命令经平台命令入口执行的几条约定（ADMIN-US-290 构建计划 S5 的 T21～T24，阶段 E2 起经客户端的映射与平台的命令入口，
 * `platform-route.testing.ts`），金样（`lifted-commands.integration.spec.ts`）之外单独核对：
 * - [G2] 推送超配额与版本链的毛病在写入任何东西之前被拒：Admin 的守卫预检照扩展的写法先判，平台那一步一条语句都不发（没有 SAVEPOINT、没有 INSERT）；
 * - 组合命令全有或全无（构建计划 §4.3）：原地送审草稿的最后一步（生成预览）失败时，前两步（改标题说明、转为待审核）一并回滚；
 * - 同状态的改状态（D-50 第 2 项）：平台以 `state` 拒绝，不加修订号；
 * - AC#6：合并经平台写单父版本，说明是 `Merge <标题>`，带候选引用，分支上的版本不进主干的祖先链。
 * 阶段 C 的 [G6]（平台按它的回执重放、Admin 却没有回执）随命令入口的包装一起删了：平台命令入口上两边的回执在同一个事务里写，不会各有各的。
 */
let db: TestDatabase;
let context: GoldenContext;

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-lifted-entry' });
  context = goldenContext(db, new RoutedRepository(db.pool));
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

/** 一条分类记录（确定的记录标识）。 */
function category(s: Session, name: string): Records {
  return { [recordId(s.bench, name)]: { entity: 'AssetCategory', fields: { name } } };
}

/** 建分支并推送一个版本（不录），交回分支标识与头。 */
async function branch(s: Session, who: string, name: string) {
  const taskId = s.id(name);
  const parent = await s.shared();
  await s.silent(who, { type: 'task', id: taskId, name, expectedHead: parent });
  const commit = version(s.bench, `${name}-1`, parent, of(s.bench, who), changesOf(s.bench, {}, category(s, name)));
  await s.silent(who, { type: 'upload', register: null, taskId, expectedHead: parent, commits: [commit] });
  return { taskId, head: commit.commitId };
}

/** 记下发出的每条语句的连接池（包在一次性库的连接池外面）。 */
function recordingPool(statements: string[]): pg.Pool {
  const recorded =
    (target: { query: (...values: unknown[]) => unknown }) =>
    (...args: unknown[]) => {
      if (typeof args[0] === 'string') statements.push(args[0]);
      return target.query(...args);
    };
  return {
    connect: async () => {
      const client = await db.pool.connect();
      return new Proxy(client, {
        get(target, property) {
          if (property === 'query') return recorded(target as never);
          const value: unknown = Reflect.get(target, property);
          return typeof value === 'function' ? (value as (...values: unknown[]) => unknown).bind(target) : value;
        }
      });
    },
    query: recorded(db.pool as never)
  } as unknown as pg.Pool;
}

/** 等到有一条语句停在 `table` 相关的锁上（最多 30 秒）。 */
async function blockedOn(table: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const { rowCount } = await db.pool.query(
      "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE $1 AND pid <> pg_backend_pid()",
      [`%${table}%`]
    );
    if (rowCount) return;
    if (Date.now() > deadline) throw new Error(`nothing waited on a lock of ${table}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

/** 工作台此刻的修订号、审计条数与回执条数。 */
async function counters(s: Session) {
  const { rows } = await db.pool.query<{ revision: string; audit: string; receipts: string }>(
    `SELECT (SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2) AS revision,
       (SELECT count(*) FROM public.admin_audit WHERE team_id = $1 AND app_id = $2) AS audit,
       (SELECT count(*) FROM admin_private.operations WHERE team_id = $1 AND app_id = $2) AS receipts`,
    [s.bench.teamId, s.bench.appId]
  );
  return rows[0];
}

describe('阶段 C 的命令入口（ADMIN-US-290 构建计划 S5）', () => {
  it('[G2] 推送的版本链毛病与超配额在平台那一步之前被拒：一条 SAVEPOINT、INSERT 都不发', async () => {
    const bench = await workbench(context, { slug: 'entry-g2', people: [['editor', 'editor']] });
    const s = new Session(context, bench);
    const { taskId, head } = await branch(s, 'editor', 'a');
    const statements: string[] = [];
    const recording = new RoutedRepository(recordingPool(statements), undefined, db.pool);
    const editor = of(bench, 'editor');
    const send = (commits: Commit[]) =>
      recording
        .operation(editor, bench.teamId, bench.appId, {
          type: 'upload',
          operationId: s.operation(),
          taskId,
          expectedHead: head,
          register: null,
          commits
        })
        .catch((error: unknown) => error);
    // 父不是分支头的版本
    const orphan = version(bench, 'orphan', `${bench.slug}-missing`, editor, changesOf(bench, {}, category(s, 'x')));
    expect(await send([orphan])).toMatchObject({ code: 'ancestry' });
    // 别人写的版本
    const admin = of(bench, 'admin');
    expect(await send([version(bench, 'theirs', head, admin, changesOf(bench, {}, category(s, 'y')))])).toMatchObject({
      code: 'forbidden'
    });
    // 超出成员份额（部署命令把版本数配额调到 1：成员份额是 1，分支上已经有一个版本）
    await context.repository.setQuota({
      teamId: bench.teamId,
      appId: bench.appId,
      quota: { versions: 1, storage: null },
      runId: 'entry-g2'
    });
    expect(await send([version(bench, 'more', head, editor, changesOf(bench, {}, category(s, 'z')))])).toMatchObject({
      code: 'limit',
      details: { item: 'member-versions' }
    });
    expect(statements.filter(sql => /\bSAVEPOINT\b/i.test(sql))).toEqual([]);
    expect(statements.filter(sql => /^\s*INSERT\b/i.test(sql))).toEqual([]);
  });

  it('§7 两边回执的保留期边界相同：推送在同一个事务里以同一个时刻写下 Admin 与平台的回执，整整 30 天那一刻两边都有效、再晚 1 毫秒两边都过期', async () => {
    const bench = await workbench(context, { slug: 'entry-retention', people: [['editor', 'editor']] });
    const s = new Session(context, bench);
    const { taskId, head } = await branch(s, 'editor', 'a');
    const editor = of(bench, 'editor');
    const next = version(bench, 'next', head, editor, changesOf(bench, {}, category(s, 'next')));
    const operationId = s.operation();
    await context.repository.operation(editor, bench.teamId, bench.appId, {
      type: 'upload',
      operationId,
      taskId,
      expectedHead: head,
      register: null,
      commits: [next]
    });
    const partition: TeamCommitPartition = { teamId: bench.teamId, appId: bench.appId };
    const [admin] = (
      await db.pool.query<{ at: string }>(
        'SELECT at FROM admin_private.operations WHERE team_id = $1 AND app_id = $2 AND operation_id = $3',
        [bench.teamId, bench.appId, operationId]
      )
    ).rows;
    const [platform] = (
      await db.pool.query<{ at: string }>(
        `SELECT (extract(epoch FROM created_at) * 1000)::bigint AS at FROM rx_team.commit_operations
         WHERE team_id = $1 AND app_id = $2 AND operation_id = $3`,
        [bench.teamId, bench.appId, operationId]
      )
    ).rows;
    const at = Number(admin.at);
    expect(Number(platform.at)).toBe(at);
    const client = await db.pool.connect();
    try {
      const both = async (now: number) => ({
        admin: await new PgWorkspaceLoader(client, bench.teamId, bench.appId).receipt(operationId, now),
        platform:
          (await pgTeamStore(client).readReceipt(partition, operationId, new Date(now - receiptRetentionMs))) !== null
      });
      expect(await both(at + receiptRetentionMs - 1)).toEqual({ admin: true, platform: true });
      expect(await both(at + receiptRetentionMs)).toEqual({ admin: true, platform: true });
      expect(await both(at + receiptRetentionMs + 1)).toEqual({ admin: false, platform: false });
    } finally {
      client.release();
    }
  });

  it('复核（D-50 第 2 项）：同状态的改状态（草稿再转为草稿、关闭已关闭的）平台以 state 拒绝，不加修订号，也不是两边回执不一致的内部错误', async () => {
    const bench = await workbench(context, { slug: 'entry-same-state', people: [['editor', 'editor']] });
    const s = new Session(context, bench);
    const { taskId } = await branch(s, 'editor', 'a');
    const prId = s.id('pr');
    await s.silent('editor', { type: 'pr', id: prId, taskId, title: '草稿', description: '', target: 'shared' });
    const editor = of(bench, 'editor');
    const change = async (status: 'draft' | 'closed') =>
      send(context, bench, editor, {
        type: 'pr_state',
        operationId: s.operation(),
        prId,
        status,
        expectedRevision: (await s.pr(prId)).revision
      });
    const before = await s.pr(prId);
    expect((await change('draft')).body).toMatchObject({ error: 'state' });
    expect(await s.pr(prId)).toEqual(before);
    expect((await change('closed')).status).toBe(200);
    const closed = await s.pr(prId);
    expect(closed).toMatchObject({ status: 'closed', revision: before.revision + 1 });
    expect((await change('closed')).body).toMatchObject({ error: 'state' });
    expect(await s.pr(prId)).toEqual(closed);
  });

  // 构建计划 C6：推送在平台那一步之后写 `pull_meta` 之前，先锁它的行，等并发的订阅提交、按新的订阅者写回（命令扩展的 afterCommand 取锁）。
  it('复核：推送与订阅同时改 pull_meta：推送等订阅提交、按新的订阅者写回，订阅者不丢', async () => {
    const bench = await workbench(context, {
      slug: 'entry-subscribe',
      people: [
        ['editor', 'editor'],
        ['reviewer', 'reviewer']
      ]
    });
    const s = new Session(context, bench);
    const { taskId, head } = await branch(s, 'editor', 'a');
    const prId = s.id('pr');
    await s.silent('editor', {
      type: 'submit',
      id: prId,
      taskId,
      title: '送审',
      description: '',
      expectedSource: head
    });
    const reviewer = of(bench, 'reviewer');
    // 另一个事务替审核者订阅：锁住 pull_meta 行、加上订阅者，先不提交
    const holder = await db.pool.connect();
    await holder.query('BEGIN');
    await holder.query(
      `UPDATE admin_private.pull_meta SET subscribers = array_append(subscribers, $4)
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3`,
      [bench.teamId, bench.appId, prId, reviewer.id]
    );
    const editor = of(bench, 'editor');
    const next = version(
      bench,
      'next',
      head,
      editor,
      changesOf(bench, category(s, 'a'), { ...category(s, 'a'), ...category(s, 'b') })
    );
    const pending = context.repository.operation(editor, bench.teamId, bench.appId, {
      type: 'upload',
      operationId: s.operation(),
      taskId,
      expectedHead: head,
      register: null,
      commits: [next]
    });
    // 等推送真的停在 pull_meta 的行锁上再放开订阅（负载高时固定等多久都可能让推送还没读到旧订阅者）
    await blockedOn('pull_meta');
    await holder.query('COMMIT');
    holder.release();
    await pending;
    const { rows } = await db.pool.query<{ subscribers: string[] }>(
      'SELECT subscribers FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [bench.teamId, bench.appId, prId]
    );
    expect(rows[0].subscribers).toContain(reviewer.id);
  });

  it('复核：部署登记数据模式遇到可重试的冲突照旧整体重试，不把原始错误交给部署命令', async () => {
    const bench = await workbench(context, { slug: 'entry-schema-retry', people: [] });
    // 第一次写 schema_meta 时撞上序列化失败（序列不随事务回滚，所以只撞一次）
    await db.pool.query(
      `CREATE SEQUENCE admin_private.schema_retry_seq;
       CREATE FUNCTION admin_private.schema_retry_fault() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF nextval('admin_private.schema_retry_seq') = 1 THEN
           RAISE EXCEPTION 'injected serialization failure' USING ERRCODE = '40001';
         END IF;
         RETURN NEW;
       END $$;
       CREATE TRIGGER schema_retry_fault BEFORE INSERT ON admin_private.schema_meta FOR EACH ROW
       EXECUTE FUNCTION admin_private.schema_retry_fault();`
    );
    try {
      const schema = { ...structuredClone(bench.schema), schemaVersion: bench.schema.schemaVersion + 1 };
      const outcome = await context.repository
        .registerSchema({ teamId: bench.teamId, appId: bench.appId, schema, releaseId: 'retry-release', dryRun: false })
        .catch((error: unknown) => error);
      expect(outcome).toEqual({ status: 'upgraded', schemaVersion: schema.schemaVersion });
    } finally {
      await db.pool.query(
        `DROP TRIGGER IF EXISTS schema_retry_fault ON admin_private.schema_meta;
         DROP FUNCTION IF EXISTS admin_private.schema_retry_fault();
         DROP SEQUENCE IF EXISTS admin_private.schema_retry_seq;`
      );
    }
  });

  it('复核：推送先过版本链与配额的核对，再算历史预览——审核中的分支带着已解决的锚定讨论时，清单外的字段照旧报字段不受支持', async () => {
    const bench = await workbench(context, {
      slug: 'entry-upload-order',
      people: [
        ['editor', 'editor'],
        ['reviewer', 'reviewer']
      ]
    });
    const s = new Session(context, bench);
    const { taskId, head } = await branch(s, 'editor', 'a');
    const prId = s.id('pr');
    await s.silent('editor', {
      type: 'submit',
      id: prId,
      taskId,
      title: '送审',
      description: '',
      expectedSource: head
    });
    const preview = await s.preview(prId);
    const threadId = s.id('thread');
    await s.silent('reviewer', {
      type: 'thread',
      id: threadId,
      prId,
      candidateId: preview.id,
      recordId: recordId(bench, 'a'),
      field: 'name',
      body: '看一下名称',
      required: true,
      mentions: []
    });
    await s.silent('reviewer', { type: 'resolve_thread', threadId, resolved: true, expectedRevision: 0 });
    const editor = of(bench, 'editor');
    // 清单里没有的字段：版本链核对先拒（字段不受支持），不先拿未核对的单元算历史预览
    const bad = version(
      bench,
      'bad',
      head,
      editor,
      changesOf(bench, {}, { [recordId(bench, 'ghost')]: { entity: 'AssetCategory', fields: { name: 'x', bogus: 1 } } })
    );
    const error = await context.repository
      .operation(editor, bench.teamId, bench.appId, {
        type: 'upload',
        operationId: s.operation(),
        taskId,
        expectedHead: head,
        register: null,
        commits: [bad]
      })
      .catch((caught: unknown) => caught as { code?: string; message?: string });
    expect(error).toMatchObject({ code: 'invalid', message: '字段不受支持' });
  });

  it('组合命令全有或全无：原地送审草稿时生成预览失败，改标题说明与转为待审核一并回滚', async () => {
    const bench = await workbench(context, { slug: 'entry-composite', people: [['editor', 'editor']] });
    const s = new Session(context, bench);
    const { taskId, head } = await branch(s, 'editor', 'a');
    const prId = s.id('draft');
    await s.silent('editor', { type: 'pr', id: prId, taskId, title: '草稿', description: '', target: 'shared' });
    const before = await counters(s);
    await db.pool.query(
      `CREATE FUNCTION admin_private.fail_candidate() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION 'injected candidate failure'; END $$;
       CREATE TRIGGER fail_candidate BEFORE INSERT ON rx_team.candidates FOR EACH ROW
       EXECUTE FUNCTION admin_private.fail_candidate();`
    );
    const submit = {
      type: 'submit' as const,
      operationId: s.operation(),
      id: prId,
      taskId,
      title: '送审',
      description: '说明',
      expectedSource: head
    };
    try {
      await expect(
        context.repository.operation(of(bench, 'editor'), bench.teamId, bench.appId, submit)
      ).rejects.toMatchObject({ code: 'internal' });
    } finally {
      await db.pool.query('DROP TRIGGER IF EXISTS fail_candidate ON rx_team.candidates');
      await db.pool.query('DROP FUNCTION IF EXISTS admin_private.fail_candidate()');
    }
    expect(await s.pr(prId)).toEqual({ status: 'draft', revision: 0, candidateId: null });
    const { rows } = await db.pool.query<{ title: string; draft: boolean; description: string | null }>(
      'SELECT title, draft, description FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [bench.teamId, bench.appId, prId]
    );
    expect(rows).toEqual([{ title: '草稿', draft: true, description: '' }]);
    expect(await counters(s)).toEqual(before);
    // 失败的原因就是注入的触发器：拿掉它，同一条命令（同一个操作标识，上一次没有留回执）照常送审成功
    await expect(
      context.repository.operation(of(bench, 'editor'), bench.teamId, bench.appId, submit)
    ).resolves.toMatchObject({ prId });
    expect((await s.pr(prId)).status).toBe('review');
  });

  it('AC#6：合并写单父版本，说明是 Merge <标题>，带候选引用；分支上的版本不进主干的祖先链', async () => {
    const bench = await workbench(context, { slug: 'entry-ac6', protection: 'none', people: [['editor', 'editor']] });
    const s = new Session(context, bench);
    const before = await s.shared();
    const { taskId, head } = await branch(s, 'admin', 'a');
    const result = await s.silent('admin', {
      type: 'merge_branch',
      taskId,
      title: '调价',
      description: '',
      expectedSource: head
    });
    const merged = String(result['head']);
    const { rows } = await db.pool.query<{ parent_ids: string[]; kind: string; message: string; candidate_id: string }>(
      `SELECT c.parent_ids, c.kind, c.message, t.candidate_id FROM rx_team.commits c
       JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
       WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3`,
      [bench.teamId, bench.appId, merged]
    );
    expect(rows).toEqual([
      { parent_ids: [before], kind: 'normal', message: 'Merge 调价', candidate_id: result['candidateId'] }
    ]);
    const ancestry = await db.pool.query<{ commit_id: string }>(
      `WITH RECURSIVE chain AS (
         SELECT commit_id, first_parent FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND commit_id = $3
         UNION ALL
         SELECT c.commit_id, c.first_parent FROM chain JOIN rx_team.commits c
           ON c.team_id = $1 AND c.app_id = $2 AND c.commit_id = chain.first_parent
       ) SELECT commit_id FROM chain`,
      [bench.teamId, bench.appId, merged]
    );
    expect(ancestry.rows.map(row => row.commit_id)).toEqual([merged, before]);
    expect(ancestry.rows.map(row => row.commit_id)).not.toContain(head);
  });
});
