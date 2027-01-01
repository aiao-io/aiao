import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, Permission, Records } from '../model.js';
import { CollaborationReader } from '../reader.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { entryCommands } from './entry-commands.testing.js';
import type { CommandExecutor } from './local-commands.js';
import { pgReadSource } from './pg-read.js';
import { PgWorkspaceLoader, type Queryable } from './pg-workspace.js';
import { CollaborationRepository } from './repository.js';
import { pgAdminAppStore } from './team-app-store.js';
import { adminBroadcastsOf, teamTopic } from './team-broadcast.testing.js';
import { asMember, joinTeam, memberGeneration, setTeamMember } from './team-members.testing.js';
import { RaceBench, type PlatformEntryCommand } from './team-race.testing.js';
import { teamTables } from './team-tables.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 一步送审在真实 PostgreSQL 上的并发与事务边界（ADMIN-US-262 步骤一，D-19）：两个标签页同时送审只成一条；
 * 审核中的变更请求随上传在同一事务里重新生成合并预览，提交之前别的连接看不到半截状态，生成失败时整个上传回滚。
 * 用 Docker 起一次性的 PostgreSQL（`test-database.testing.ts`，与其余集成用例同一镜像），只跑这一份时也自带建库，并经安装清单安装。
 */
const admin: Identity = { id: randomUUID(), email: 'submit-admin@example.test', verified: true };
let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;
let commands: CommandExecutor;

const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
/** 时限内的结果：成功、失败或仍在等待；用于断言某个调用是否被行锁挡住。 */
const outcomeWithin = (pending: Promise<unknown>, ms: number) =>
  Promise.race([
    pending.then(
      () => 'resolved' as const,
      () => 'rejected' as const
    ),
    new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), ms))
  ]);
const category = (name: string): Records[string] => ({ entity: 'AssetCategory', fields: { name } });

/** 一个只有初始管理员的新工作台，带便捷的命令入口与按表读取的查询（不经只读投影，直接读私有表）。 */
/**
 * 登记一个人（认证服务里邮箱已验证）并经平台的邀请与接受 RPC 让他以 `permissions` 加入工作台的团队（ADMIN-US-290 阶段 M：成员与邀请
 * 动作不经命令入口）。
 */
async function enlist(seed: { teamId: string }, who: Identity, permissions: readonly Permission[]) {
  await registerUsers(db, [who]);
  await joinTeam(pool, seed.teamId, admin, who, permissions);
}
async function freshWorkspace(appId: string) {
  const seed = {
    teamId: randomUUID(),
    appId,
    name: 'Submit test',
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema
  };
  await repository.initialize(seed);
  const scope = [seed.teamId, seed.appId];
  const op = (data: Record<string, unknown>) => commands.operation(admin, seed.teamId, seed.appId, command(data));
  const rows = async <T extends object>(sql: string, params: unknown[] = []) =>
    (await pool.query<T>(sql, [...scope, ...params])).rows;
  const root = (
    await rows<{ id: string }>(
      `SELECT id FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'`
    )
  )[0].id;
  /** 分支引用的头（已提交的值）。 */
  const head = async (taskId: string) =>
    (
      await rows<{ head: string }>('SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3', [
        `tasks/${taskId}`
      ])
    )[0].head;
  /** 分支名下的变更请求（已提交的值），按标识排序。 */
  const prs = (taskId: string) =>
    rows<{ id: string; status: string; revision: number; candidate_id: string | null }>(
      `SELECT id, status, revision, candidate_id FROM ${teamTables.prs}
       WHERE team_id = $1 AND app_id = $2 AND task_id = $3 ORDER BY id`,
      [taskId]
    );
  /** 变更请求的全部合并预览（已提交的值），按生成顺序。 */
  const candidates = (prId: string) =>
    rows<{ id: string; source: string; actor_id: string }>(
      `SELECT id, source, actor_id FROM ${teamTables.candidates}
       WHERE team_id = $1 AND app_id = $2 AND pr_id = $3 ORDER BY seq`,
      [prId]
    );
  return { seed, op, rows, root, head, prs, candidates };
}

/**
 * 挂起点：在 admin_audit 插入满足 `condition` 的事件时，让写入它的事务等在一把咨询锁上，直到测试释放。
 * 审计写在命令事务的末尾（业务行与引用已写、版本行未动），所以一条真实命令会停在事务中途、持有它已取得的全部行锁。
 */
async function suspend(name: string, condition: string) {
  const key = Math.floor(Math.random() * 2 ** 31);
  const holder = await pool.connect();
  await holder.query('SELECT pg_advisory_lock($1)', [key]);
  await pool.query(
    `CREATE FUNCTION admin_private.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN PERFORM pg_advisory_xact_lock(${key}); RETURN NEW; END $$`
  );
  await pool.query(
    `CREATE TRIGGER ${name} BEFORE INSERT ON public.admin_audit FOR EACH ROW WHEN (${condition})
     EXECUTE FUNCTION admin_private.${name}()`
  );
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await holder.query('SELECT pg_advisory_unlock($1)', [key]);
  };
  return {
    release,
    drop: async () => {
      await release();
      holder.release();
      await pool.query(`DROP TRIGGER IF EXISTS ${name} ON public.admin_audit`);
      await pool.query(`DROP FUNCTION IF EXISTS admin_private.${name}()`);
    }
  };
}

/** 一段工作在数据库上做了多少，见 {@link meteredPool}。 */
interface Metered {
  /** 发出的语句数，含事务的开始与提交 */
  statements: number;
  /** 各条语句交回的行数之和，见 {@link rowsReadBack} */
  rows: number;
  /** 一条语句最多按包含关系（`fields @> ANY`）找几个取值：取值一多，规划器不走索引，每个取值都要和这个实体的每条记录比一遍 */
  contained: number;
}
/**
 * 一条语句交回了几行。同时发出的几次只读查询合成一条时只有一行，各次读到的行各在一列 JSON 数组里（`r0`、`r1`…）；推送改到的记录也这样随守卫的
 * 那条语句读回（`trunk_records`）：数组里的每一项另算一行。
 */
const rowsReadBack = (rows: readonly Record<string, unknown>[]) =>
  rows
    .flatMap(row => Object.entries(row).filter(([name]) => /^(r\d+|trunk_records)$/.test(name)))
    .reduce((sum, [, found]) => sum + ((found as unknown[] | null)?.length ?? 0), rows.length);
/** 包一层连接池，数借出的连接发出的语句；`measure` 交出一段工作期间的数。 */
function meteredPool(target: pg.Pool) {
  let metered: Metered = { statements: 0, rows: 0, contained: 0 };
  const record = async (client: pg.PoolClient, query: string | pg.QueryConfig, values?: unknown[]) => {
    const text = typeof query === 'string' ? query : query.text;
    const result = await client.query<Record<string, unknown>>(query, values);
    metered.statements += 1;
    // 一次发几条语句（开始事务并设时限）时，驱动交回的是一组结果
    for (const { rows } of [result].flat()) metered.rows += rowsReadBack(rows);
    // 合成一条的语句里另有别的数组参数：只看包含关系用的那几个
    const probes = [...text.matchAll(/fields @> ANY \(\$(\d+)/g)].map(([, at]) => values![Number(at) - 1] as unknown[]);
    metered.contained = Math.max(metered.contained, ...probes.map(probe => probe.length));
    return result;
  };
  const connect = async () => {
    const client = await target.connect();
    return new Proxy(client, {
      get: (_, name) => {
        if (name === 'query')
          return (query: string | pg.QueryConfig, values?: unknown[]) => record(client, query, values);
        const value: unknown = Reflect.get(client, name, client);
        return typeof value === 'function' ? (value.bind(client) as unknown) : value;
      }
    });
  };
  const measure = async <T>(work: () => Promise<T>): Promise<{ result: T; metered: Metered }> => {
    metered = { statements: 0, rows: 0, contained: 0 };
    const result = await work();
    // 之后发出的语句还记在同一份上：交出此刻的一份
    return { result, metered: { ...metered } };
  };
  return { pool: { connect } as unknown as pg.Pool, measure };
}

describe('一步送审：并发与同一事务内重算（ADMIN-US-262 步骤一）', () => {
  beforeAll(async () => {
    db = await startTestDatabase({ name: 'admin-collaboration-submit' });
    pool = db.pool;
    // 读来源链的执行计划要在没有统计信息时核对：不让 autovacuum 中途给这几张表收集
    for (const table of lineageTables) await pool.query(`ALTER TABLE ${table} SET (autovacuum_enabled = off)`);
    // 读取判定要求调用者邮箱已验证（ADMIN-US-280）：临时库没有 GoTrue，以之读取的管理员登记为已验证
    await registerUsers(db, [admin]);
    repository = new CollaborationRepository(pool);
    commands = entryCommands(pool);
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  }, 20000);

  it('AC#1 的服务端部分：两个标签页同时送审同一条分支，先到的建出待审核的变更请求并带合并预览，后到的等分支锁、重来之后以 exists 拒绝；库里只有 1 条变更请求与 1 份预览', async () => {
    const { op, root, head, prs, candidates } = await freshWorkspace('submit-race');
    await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
    const commit = taskCommit({
      id: 'task-1',
      parent: root,
      authorId: admin.id,
      message: '第一版',
      changes: diffAssets({}, { c: category('电脑') })
    });
    await op({ type: 'upload', register: null, taskId: 'task', expectedHead: root, commits: [commit] });
    const source = await head('task');
    const submit = (id: string) =>
      op({ type: 'submit', id, taskId: 'task', title: '送审', description: '', expectedSource: source });
    const paused = await suspend('pause_submit', `NEW.action = 'submit' AND NEW.details->'details'->>'id' = 'tab-one'`);
    try {
      // 第一个标签页停在事务中途：已建出变更请求与预览、持有分支引用的排他锁，尚未提交
      const first = submit('tab-one');
      await expect(outcomeWithin(first, 300)).resolves.toBe('pending');
      // 第二个标签页等分支引用的锁，不会读到第一个尚未提交的变更请求而另建一条
      const second = submit('tab-two');
      await expect(outcomeWithin(second, 500)).resolves.toBe('pending');
      expect(await prs('task')).toEqual([]);
      await paused.release();
      const created = await first;
      expect(created).toMatchObject({ prId: 'tab-one', revision: 0, head: source, conflictCount: 0, checkCount: 0 });
      await expect(second).rejects.toMatchObject({ code: 'exists' });
      expect(await prs('task')).toEqual([
        { id: 'tab-one', status: 'review', revision: 0, candidate_id: created['candidateId'] }
      ]);
      expect(await candidates('tab-one')).toEqual([{ id: created['candidateId'], source, actor_id: admin.id }]);
    } finally {
      await paused.drop();
    }
  }, 60000);

  it('AC#5 的服务端部分：审核中的变更请求随上传在同一事务里重新生成合并预览——提交之前别的连接看到的仍是旧分支头与旧预览，提交之后两者一起出现；生成预览失败时整个上传回滚，分支头与预览都不变', async () => {
    const { op, root, head, prs, candidates, rows } = await freshWorkspace('upload-regenerate');
    // 无需审核：最后直接合并推送时生成的那份预览，核对它与按入库版本重算的结果一致
    await op({ type: 'policy', stages: [], expectedVersion: 1 });
    await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
    const v1: Records = { c: category('电脑') };
    const v2: Records = { ...v1, d: category('显示器') };
    const first = taskCommit({
      id: 'v1',
      parent: root,
      authorId: admin.id,
      message: 'v1',
      changes: diffAssets({}, v1)
    });
    await op({ type: 'upload', register: null, taskId: 'task', expectedHead: root, commits: [first] });
    const submitted = await op({
      type: 'submit',
      id: 'cr',
      taskId: 'task',
      title: '送审',
      description: '',
      expectedSource: 'v1'
    });
    const before = (await prs('task'))[0];
    expect(before).toMatchObject({ status: 'review', candidate_id: submitted['candidateId'] });
    const second = taskCommit({
      id: 'v2',
      parent: 'v1',
      authorId: admin.id,
      message: 'v2',
      changes: diffAssets(v1, v2)
    });
    const paused = await suspend('pause_upload', `NEW.action = 'upload'`);
    let result: Record<string, unknown>;
    try {
      const upload = op({ type: 'upload', register: null, taskId: 'task', expectedHead: 'v1', commits: [second] });
      await expect(outcomeWithin(upload, 300)).resolves.toBe('pending');
      // 事务停在中途：分支头已推进、新预览已写入，但还没提交，别的连接读到的仍是旧分支头与旧预览，没有缺预览的中间状态
      expect(await head('task')).toBe('v1');
      expect(await prs('task')).toEqual([before]);
      expect(await candidates('cr')).toHaveLength(1);
      await paused.release();
      result = await upload;
    } finally {
      await paused.drop();
    }
    expect(result).toMatchObject({ head: 'v2', preview: { prId: 'cr', conflictCount: 0, checkCount: 0 } });
    const regenerated = String((result['preview'] as Record<string, unknown>)['candidateId']);
    expect(await head('task')).toBe('v2');
    expect(await prs('task')).toEqual([
      { id: 'cr', status: 'review', revision: before.revision + 1, candidate_id: regenerated }
    ]);
    expect((await candidates('cr')).map(row => [row.id, row.source])).toEqual([
      [before.candidate_id, 'v1'],
      [regenerated, 'v2']
    ]);
    // 生成预览失败（注入在预览行写入时）：上传与重算是同一个事务，分支头、变更请求与预览都保持上传之前的样子
    await pool.query(
      `CREATE FUNCTION admin_private.fail_preview() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION 'injected preview failure'; END $$;
       CREATE TRIGGER fail_preview BEFORE INSERT ON rx_team.candidates FOR EACH ROW
       EXECUTE FUNCTION admin_private.fail_preview();`
    );
    try {
      const third = taskCommit({
        id: 'v3',
        parent: 'v2',
        authorId: admin.id,
        message: 'v3',
        changes: diffAssets(v2, { ...v2, e: category('键盘') })
      });
      await expect(
        op({ type: 'upload', register: null, taskId: 'task', expectedHead: 'v2', commits: [third] })
      ).rejects.toThrow(/injected preview failure/);
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS fail_preview ON rx_team.candidates');
      await pool.query('DROP FUNCTION IF EXISTS admin_private.fail_preview()');
    }
    expect(await head('task')).toBe('v2');
    expect((await prs('task'))[0]).toMatchObject({ revision: before.revision + 1, candidate_id: regenerated });
    expect(await candidates('cr')).toHaveLength(2);
    expect((await pool.query(`SELECT 1 FROM ${teamTables.commits} WHERE id = 'v3'`)).rows).toEqual([]);
    // 推送时生成的预览照常合并：合并按入库的版本重算，与预览一致，主干得到 v2 的内容
    await op({ type: 'merge', prId: 'cr', candidateId: regenerated, expectedSource: 'v2', expectedTarget: root });
    const shared = await rows<{ record_id: string; fields: Record<string, unknown> }>(
      `SELECT record_id, fields FROM ${teamTables.shared} WHERE team_id = $1 AND app_id = $2 ORDER BY record_id`
    );
    expect(shared.map(row => [row.record_id, row.fields['name']])).toEqual([
      ['c', '电脑'],
      ['d', '显示器']
    ]);
  }, 60000);

  it('三类通知（ADMIN-US-262 步骤三）：送审写入的被请求审核、再次推送的有新版本与无需审核时的被请求合并都能入库（不需要迁移），收件人经只读投影读到本人的那几条，失效通知点名收件人；操作者自己没有', async () => {
    const { seed, op, root } = await freshWorkspace('notices');
    const workspace = { teamId: seed.teamId, appId: seed.appId, name: seed.name };
    const reviewer: Identity = { id: randomUUID(), email: 'notice-reviewer@example.test', verified: true };
    const editor: Identity = { id: randomUUID(), email: 'notice-editor@example.test', verified: true };
    // 两人都经只读投影读本人的通知：登记为已验证（ADMIN-US-280）
    await registerUsers(db, [reviewer, editor]);
    for (const [who, permissions] of [
      [reviewer, rolePresets.reviewer],
      [editor, rolePresets.editor]
    ] as const)
      await enlist(seed, who, permissions);
    const asEditor = (data: Record<string, unknown>) =>
      commands.operation(editor, seed.teamId, seed.appId, command(data));
    const notices = async (who: Identity) =>
      (await new CollaborationReader(() => pgReadSource(pool, who.id)).notices(workspace, who.id, 50)).notices.map(
        notice => ({
          kind: notice.kind,
          prId: notice.prId,
          userId: notice.userId
        })
      );
    /** 工作区频道上最近一条失效通知里点名的通知收件人。 */
    const lastNoticed = async () => {
      // 团队频道上这个工作台的 Admin 失效通知（ADMIN-US-290 阶段 E1），解码回 noticeUserIds
      const { rows } = await pool.query<{ event: string; payload: Record<string, unknown> }>(
        `SELECT event, payload FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'
           AND payload -> 'kinds' ?| ARRAY['admin:audit']
         ORDER BY inserted_at DESC, (payload ->> 'revision')::int DESC LIMIT 1`,
        [teamTopic(seed.teamId)]
      );
      return (adminBroadcastsOf(rows, seed.appId)[0].payload as { noticeUserIds: string[] }).noticeUserIds;
    };
    // 编辑者送审：审核者收到被请求审核，送审人自己没有
    await asEditor({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
    const v1: Records = { c: category('电脑') };
    await asEditor({
      type: 'upload',
      register: null,
      taskId: 'task',
      expectedHead: root,
      commits: [taskCommit({ id: 'n1', parent: root, authorId: editor.id, message: 'v1', changes: diffAssets({}, v1) })]
    });
    const submitted = await asEditor({
      type: 'submit',
      id: 'cr',
      taskId: 'task',
      title: '送审',
      description: '',
      expectedSource: 'n1'
    });
    expect(await lastNoticed()).toEqual(expect.arrayContaining([reviewer.id, admin.id]));
    expect(await notices(reviewer)).toEqual([{ kind: 'review-requested', prId: 'cr', userId: reviewer.id }]);
    expect(await notices(admin)).toEqual([{ kind: 'review-requested', prId: 'cr', userId: admin.id }]);
    expect(await notices(editor)).toEqual([]);
    // 审核者批准之后编辑者再次推送：审核者收到有新版本
    await commands.operation(
      reviewer,
      seed.teamId,
      seed.appId,
      command({
        type: 'review',
        prId: 'cr',
        candidateId: submitted['candidateId'],
        expectedSource: 'n1',
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      })
    );
    await asEditor({
      type: 'upload',
      register: null,
      taskId: 'task',
      expectedHead: 'n1',
      commits: [
        taskCommit({
          id: 'n2',
          parent: 'n1',
          authorId: editor.id,
          message: 'v2',
          changes: diffAssets(v1, { ...v1, d: category('显示器') })
        })
      ]
    });
    expect(await lastNoticed()).toEqual([reviewer.id]);
    expect(await notices(reviewer)).toEqual([
      { kind: 'review-requested', prId: 'cr', userId: reviewer.id },
      { kind: 'new-version', prId: 'cr', userId: reviewer.id }
    ]);
    // 无需审核：撤回再重新打开即请求合并，有合并权的管理员收到被请求合并
    await op({ type: 'policy', stages: [], expectedVersion: 1 });
    const withdrawn = await asEditor({ type: 'pr_state', prId: 'cr', status: 'closed', expectedRevision: 1 });
    await asEditor({ type: 'pr_state', prId: 'cr', status: 'review', expectedRevision: withdrawn['revision'] });
    expect((await notices(admin)).filter(notice => notice.kind !== 'protection')).toEqual([
      { kind: 'review-requested', prId: 'cr', userId: admin.id },
      { kind: 'merge-requested', prId: 'cr', userId: admin.id }
    ]);
    expect((await notices(reviewer)).map(notice => notice.kind)).not.toContain('merge-requested');
  }, 60000);

  /**
   * 一键合并（ADMIN-US-262 步骤四）的工作台：主干保护为无需审核，另有一名合并者，他在主干上建了一条分支并推送了一个版本。
   */
  async function mergeReady(appId: string) {
    const ready = await freshWorkspace(appId);
    const merger: Identity = { id: randomUUID(), email: `${appId}-merger@example.test`, verified: true };
    await ready.op({ type: 'policy', stages: [], expectedVersion: 1 });
    await enlist(ready.seed, merger, rolePresets.merger);
    const as = (who: Identity, data: Record<string, unknown>, operationId: string = randomUUID()) =>
      commands.operation(who, ready.seed.teamId, ready.seed.appId, { operationId, ...data } as Command);
    await as(merger, { type: 'task', id: 'tiaojia', name: '调价', expectedHead: ready.root });
    const source = taskCommit({
      id: `${appId}-v1`,
      parent: ready.root,
      authorId: merger.id,
      message: 'v1',
      changes: diffAssets({}, { c: category('电脑') })
    });
    await as(merger, {
      type: 'upload',
      register: null,
      taskId: 'tiaojia',
      expectedHead: ready.root,
      commits: [source]
    });
    const merging = (operationId: string = randomUUID()) =>
      as(
        merger,
        { type: 'merge_branch', taskId: 'tiaojia', title: '调价', description: '', expectedSource: source.commitId },
        operationId
      );
    /** 主干头、这条分支名下的变更请求与库里的版本数（已提交的值）。 */
    const facts = async () => ({
      head: (
        await ready.rows<{ head: string }>(
          "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'"
        )
      )[0].head,
      prs: await ready.prs('tiaojia'),
      commits: (
        await ready.rows<{ count: number }>(
          `SELECT count(*)::int AS count FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2`
        )
      )[0].count
    });
    return { ...ready, merger, source, as, merging, facts };
  }

  it('AC#10 的服务端部分：一键合并在一个事务里建出变更请求、生成合并预览并写主干——主干多出 1 个单父版本（作者是合并人，说明 Merge 〈标题〉），变更请求已合并，审计记下策略修订号、合并人与新主干头；同一幂等键重发返回原回执，不多出版本与变更请求（AC#12）', async () => {
    const { root, merger, merging, facts, rows } = await mergeReady('merge-branch');
    const result = await merging('merge-key');
    const after = await facts();
    expect(after.head).toBe(result['head']);
    expect(after.prs).toEqual([
      { id: result['prId'], status: 'merged', revision: 1, candidate_id: result['candidateId'] }
    ]);
    const [version] = await rows<{ parent_ids: string[]; kind: string; author_id: string; message: string }>(
      `SELECT parent_ids, kind, author_id, message FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
      [after.head]
    );
    expect(version).toEqual({ parent_ids: [root], kind: 'normal', author_id: merger.id, message: 'Merge 调价' });
    const [audit] = await rows<{
      actor_id: string;
      pr_id: string;
      details: { details: { result: Record<string, unknown> } };
    }>(
      "SELECT actor_id, pr_id, details FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action = 'merge_branch'"
    );
    expect(audit).toMatchObject({
      actor_id: merger.id,
      pr_id: result['prId'],
      details: { details: { result: { head: after.head, policy: { version: 2, stages: [] } } } }
    });
    expect(await merging('merge-key')).toEqual(result);
    expect(await facts()).toEqual(after);
  }, 60000);

  it('AC#11 的服务端部分：打开对话框之后管理员改主干保护或改合并者的角色，先提交的一方决定一键合并按哪份策略与授权裁决——一键合并等治理行的锁，随后分别以 state、forbidden 被拒，主干、分支与变更请求都不变', async () => {
    const policy = await mergeReady('merge-policy');
    let before = await policy.facts();
    const pausedPolicy = await suspend('pause_policy_change', `NEW.action = 'policy'`);
    try {
      // 改档的事务停在中途：持有治理行的排他锁；一键合并要治理行的共享锁，等它
      const changing = policy.op({
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: 2
      });
      await expect(outcomeWithin(changing, 300)).resolves.toBe('pending');
      const merging = policy.merging();
      await expect(outcomeWithin(merging, 500)).resolves.toBe('pending');
      await pausedPolicy.release();
      await changing;
      await expect(merging).rejects.toMatchObject({ code: 'state' });
    } finally {
      await pausedPolicy.drop();
    }
    expect(await policy.facts()).toEqual(before);

    const role = await mergeReady('merge-role');
    before = await role.facts();
    const pausedRole = await suspend('pause_role_change', `NEW.action = 'member'`);
    try {
      // 改角色经平台的 RPC（ADMIN-US-290 阶段 M）：它的审计由平台成员表上的触发器写，写到一半停住时持有成员行的锁
      const demoting = asMember(pool, admin, 'rx_team_set_permissions', {
        p_team_id: role.seed.teamId,
        p_user_id: role.merger.id,
        p_permissions: [...rolePresets.editor],
        p_expected_generation: await memberGeneration(pool, role.seed.teamId, role.merger.id)
      });
      await expect(outcomeWithin(demoting, 300)).resolves.toBe('pending');
      const merging = role.merging();
      await expect(outcomeWithin(merging, 500)).resolves.toBe('pending');
      await pausedRole.release();
      await demoting;
      await expect(merging).rejects.toMatchObject({ code: 'forbidden' });
    } finally {
      await pausedRole.drop();
    }
    expect(await role.facts()).toEqual(before);
  }, 60000);

  /**
   * 步骤五（AC#13）的前置：无需审核；管理员的分支上，A 有审核者乙的退回修改、已撤回，B 审核中。交回在 A 上撤销乙的退回修改、乙在 B 上
   * 退回修改与合并 B 三条命令，以及按写入顺序读出的分支审核记录。
   */
  async function sentBackThenWithdrawn(appId: string) {
    const { seed, op, root, head, rows } = await freshWorkspace(appId);
    await op({ type: 'policy', stages: [], expectedVersion: 1 });
    const reviewer: Identity = { id: randomUUID(), email: `${appId}-reviewer@example.test`, verified: true };
    await enlist(seed, reviewer, rolePresets.reviewer);
    // 撤销阻塞意见的人不能是变更请求作者（ADMIN-US-263，C05 修订第 ⑥ 项）：变更请求由管理员发起，由第二名管理员撤销
    const manager: Identity = { id: randomUUID(), email: `${appId}-manager@example.test`, verified: true };
    await enlist(seed, manager, rolePresets.admin);
    await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
    const commit = taskCommit({
      id: 'task-1',
      parent: root,
      authorId: admin.id,
      message: '第一版',
      changes: diffAssets({}, { c: category('电脑') })
    });
    await op({ type: 'upload', register: null, taskId: 'task', expectedHead: root, commits: [commit] });
    const source = await head('task');
    const submit = async (id: string) =>
      String(
        (await op({ type: 'submit', id, taskId: 'task', title: id, description: '', expectedSource: source }))[
          'candidateId'
        ]
      );
    const sendBack = (prId: string, candidateId: string) =>
      commands.operation(
        reviewer,
        seed.teamId,
        seed.appId,
        command({
          type: 'review',
          prId,
          candidateId,
          expectedSource: source,
          decision: 'request_changes',
          reason: '价格要再核对',
          expectedRevision: 0
        })
      );
    await sendBack('cr-a', await submit('cr-a'));
    await op({ type: 'pr_state', prId: 'cr-a', status: 'closed', expectedRevision: 0 });
    const candidateB = await submit('cr-b');
    const bench = new RaceBench(pool, { teamId: seed.teamId, appId: seed.appId });
    return {
      reviewer,
      source,
      /** 平台的命令入口（挂着常设扩展） */
      bench,
      /** 合并一条变更请求的当前合并预览 */
      mergeCurrent: async (prId: string) => {
        const { candidate } = await bench.view(admin, prId);
        const merge = { type: 'merge', prId, candidateId: candidate!.candidateId } as const;
        return bench.platform(admin, { ...merge, expectedSource: source, expectedTarget: root });
      },
      /** 平台经成员 RPC 改审核者的权限，空数组即移出 */
      permit: (permissions: readonly Permission[]) => setTeamMember(pool, seed.teamId, admin, reviewer.id, permissions),
      rows,
      dismissA: () =>
        commands.operation(
          manager,
          seed.teamId,
          seed.appId,
          command({ type: 'dismiss', prId: 'cr-a', reviewerId: reviewer.id, reason: '乙已转岗', expectedRevision: 1 })
        ),
      sendBackB: () => sendBack('cr-b', candidateB),
      mergeB: () =>
        op({ type: 'merge', prId: 'cr-b', candidateId: candidateB, expectedSource: source, expectedTarget: root }),
      decisions: () =>
        rows<{ pr_id: string; decision: string }>(
          `SELECT pr_id, decision FROM ${teamTables.reviews} WHERE team_id = $1 AND app_id = $2 ORDER BY seq`
        )
    };
  }

  it('撤销阻塞意见与同一分支另一条上的退回修改按分支串行（ADMIN-US-262 步骤五，RV-01a2395349f87ff396e9b055e80350a7）：在已撤回的 A 上撤销乙的退回修改锁住分支名下的全部变更请求——撤销先停在事务中途时，乙在 B 上的退回修改等它提交，之后仍拦着 B；乙在 B 上的退回修改先停在中途时，撤销等它提交，随后按它以 state 被拒；两种先后之下合并 B 都以 review 被拒', async () => {
    const first = await sentBackThenWithdrawn('dismiss-first');
    const pausedDismiss = await suspend('pause_dismiss', `NEW.action = 'dismiss'`);
    try {
      // 撤销停在事务中途：已按读到的审核记录裁决、写下撤销，持有它取得的全部行锁，尚未提交
      const dismissing = first.dismissA();
      await expect(outcomeWithin(dismissing, 300)).resolves.toBe('pending');
      // 乙在 B 上退回修改要锁 B，撤销锁着分支名下的全部变更请求：只能等撤销提交，不会排在它前面写下
      const sendingBack = first.sendBackB();
      await expect(outcomeWithin(sendingBack, 500)).resolves.toBe('pending');
      await pausedDismiss.release();
      await dismissing;
      await sendingBack;
    } finally {
      await pausedDismiss.drop();
    }
    expect(await first.decisions()).toEqual([
      { pr_id: 'cr-a', decision: 'request_changes' },
      { pr_id: 'cr-a', decision: 'dismiss' },
      { pr_id: 'cr-b', decision: 'request_changes' }
    ]);
    await expect(first.mergeB()).rejects.toMatchObject({
      code: 'review',
      details: { reviews: [{ prId: 'cr-b', reviewerId: first.reviewer.id }] }
    });

    const second = await sentBackThenWithdrawn('send-back-first');
    const pausedSendBack = await suspend('pause_send_back', `NEW.action = 'review'`);
    try {
      // 乙在 B 上的退回修改停在事务中途：已写下、持有 B 的行锁，尚未提交
      const sendingBack = second.sendBackB();
      await expect(outcomeWithin(sendingBack, 300)).resolves.toBe('pending');
      // 撤销要锁分支名下的全部变更请求（含 B）：等乙的退回修改提交，再按提交之后的审核记录裁决
      const dismissing = second.dismissA();
      await expect(outcomeWithin(dismissing, 500)).resolves.toBe('pending');
      await pausedSendBack.release();
      await sendingBack;
      await expect(dismissing).rejects.toMatchObject({ code: 'state', message: '没有可撤销的阻塞意见' });
    } finally {
      await pausedSendBack.drop();
    }
    expect(await second.decisions()).toEqual([
      { pr_id: 'cr-a', decision: 'request_changes' },
      { pr_id: 'cr-b', decision: 'request_changes' }
    ]);
    await expect(second.mergeB()).rejects.toMatchObject({
      code: 'review',
      details: { reviews: [{ prId: 'cr-b', reviewerId: second.reviewer.id }] }
    });
  }, 90000);

  it('AC#14 的服务端部分（RV-01a23953483779e695598ab503445471）：另存出的分支沿来源链读原分支名下的变更请求、审核记录与必须处理的讨论——「调价二」的一键合并被拒（review），详情写明拦在分支「Task」的 A 上，什么都不变；乙在 A 上批准、讨论解决之后一键合并成功', async () => {
    const { seed, op, root, head, prs, rows } = await freshWorkspace('fork-lineage');
    await op({ type: 'policy', stages: [], expectedVersion: 1 });
    const reviewer: Identity = { id: randomUUID(), email: 'fork-lineage-reviewer@example.test', verified: true };
    await enlist(seed, reviewer, rolePresets.reviewer);
    const asReviewer = (data: Record<string, unknown>) =>
      commands.operation(reviewer, seed.teamId, seed.appId, command(data));
    await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
    const first = { c: category('电脑') };
    await op({
      type: 'upload',
      register: null,
      taskId: 'task',
      expectedHead: root,
      commits: [
        taskCommit({
          id: 'task-1',
          parent: root,
          authorId: admin.id,
          message: '第一版',
          changes: diffAssets({}, first)
        })
      ]
    });
    const source = await head('task');
    const { candidateId } = await op({
      type: 'submit',
      id: 'cr-a',
      taskId: 'task',
      title: '调价 A',
      description: '',
      expectedSource: source
    });
    const review = (decision: 'approve' | 'request_changes', expectedRevision: number) =>
      asReviewer({
        type: 'review',
        prId: 'cr-a',
        candidateId,
        expectedSource: source,
        decision,
        reason: decision === 'approve' ? '' : '价格要再核对',
        expectedRevision
      });
    await review('request_changes', 0);
    await asReviewer({
      type: 'thread',
      id: 't-a',
      prId: 'cr-a',
      candidateId,
      recordId: null,
      field: null,
      body: '采购价要附上报价单',
      required: true,
      mentions: []
    });
    // 另存为「调价二」：照常成功，记下来源
    await op({
      type: 'fork',
      id: 'copy',
      name: '调价二',
      taskId: 'task',
      expectedHead: source,
      commits: [
        taskCommit({
          id: 'copy-1',
          parent: source,
          authorId: admin.id,
          message: '另存',
          changes: diffAssets(first, { ...first, d: category('键盘') })
        })
      ]
    });
    expect(
      await rows<{ origin_task_id: string }>(
        'SELECT origin_task_id FROM admin_private.tasks WHERE team_id = $1 AND app_id = $2 AND id = $3',
        ['copy']
      )
    ).toEqual([{ origin_task_id: 'task' }]);
    const mergeCopy = async () =>
      op({
        type: 'merge_branch',
        taskId: 'copy',
        title: '调价二',
        description: '',
        expectedSource: await head('copy')
      });
    const main = async () =>
      (
        await rows<{ head: string }>(
          "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'"
        )
      )[0].head;
    const where = { prId: 'cr-a', title: '调价 A', taskId: 'task', branch: 'Task' };
    const before = { main: await main(), copy: await prs('copy'), task: await prs('task') };
    await expect(mergeCopy()).rejects.toMatchObject({
      code: 'review',
      details: {
        reviews: [{ ...where, reviewerId: reviewer.id }],
        threads: [{ ...where, threadId: 't-a' }]
      }
    });
    expect({ main: await main(), copy: await prs('copy'), task: await prs('task') }).toEqual(before);
    await review('approve', 1);
    await expect(mergeCopy()).rejects.toMatchObject({ code: 'thread', details: { reviews: [] } });
    await op({ type: 'resolve_thread', threadId: 't-a', resolved: true, expectedRevision: 0 });
    const merged = await mergeCopy();
    expect(await prs('copy')).toEqual([expect.objectContaining({ id: merged['prId'], status: 'merged' })]);
    expect(await prs('task')).toEqual([expect.objectContaining({ id: 'cr-a', status: 'review' })]);
  }, 60000);

  /** 读来源链时按主键查的三张表：分支登记、分支状态与引用。 */
  const lineageTables = ['admin_private.tasks', 'admin_private.task_states', 'rx_team.refs'] as const;
  interface PlanNode {
    Schema?: string;
    'Relation Name'?: string;
    'Index Name'?: string;
    'Actual Rows': number;
    'Actual Loops': number;
    'Rows Removed by Filter'?: number;
    'Rows Removed by Index Recheck'?: number;
    Plans?: PlanNode[];
  }
  const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];
  /** 一个扫描节点读出的行数：交出的加上被过滤条件或索引复查丢掉的，乘以循环次数。 */
  const rowsRead = (scan: PlanNode) =>
    (scan['Actual Rows'] + (scan['Rows Removed by Filter'] ?? 0) + (scan['Rows Removed by Index Recheck'] ?? 0)) *
    scan['Actual Loops'];
  /** 记下经它发出的每条语句的执行器。 */
  const recordingOn = (client: pg.PoolClient) => {
    const statements: { text: string; params: unknown[] }[] = [];
    const recording = {
      query: (text: string, params: unknown[]) => {
        statements.push({ text, params });
        return client.query(text, params);
      }
    } as unknown as Queryable;
    return { recording, statements };
  };
  /** 一条语句的实际执行计划里，`lineageTables` 中用到的各张表的扫描与读出的行数。 */
  const scansOf = async (
    client: pg.PoolClient,
    { text, params }: { readonly text: string; readonly params: unknown[] }
  ) => {
    const explained = await client.query<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(
      `EXPLAIN (ANALYZE, VERBOSE, FORMAT JSON) ${text}`,
      params
    );
    const nodes = flatten(explained.rows[0]['QUERY PLAN'][0].Plan);
    return lineageTables
      .filter(name => text.includes(name))
      .map(table => {
        const scans = nodes.filter(node => `${node.Schema}.${node['Relation Name']}` === table);
        return { table, scans, total: scans.reduce((sum, scan) => sum + rowsRead(scan), 0) };
      });
  };
  /** 这几张表有几列收集过统计信息。 */
  const statisticsOf = async (client: pg.PoolClient) =>
    (
      await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM pg_stats WHERE schemaname || '.' || tablename = ANY ($1::text[])",
        [lineageTables]
      )
    ).rows[0].count;
  type Workspace = Awaited<ReturnType<typeof freshWorkspace>>;
  /** 每个工作台 300 条分支：`own` 里 b-2、b-3 另存自上一条，b-4 接替 b-3，其余没有来源；`other` 里同样的标识都没有来源。 */
  const seedBranches = async (client: pg.PoolClient, own: Workspace, other: Workspace) => {
    for (const { seed, root } of [own, other]) {
      const linked = seed === own.seed;
      await client.query(
        `INSERT INTO admin_private.tasks (team_id, app_id, id, name, owner_id, base, origin_task_id, succeeded_from)
         SELECT $1, $2, 'b-' || i, '第 ' || i || ' 条', $3, $4, CASE WHEN $5 AND i IN (2, 3) THEN 'b-' || (i - 1) END,
           CASE WHEN $5 AND i = 4 THEN 'b-3' END
         FROM generate_series(1, 300) AS i ORDER BY i`,
        [seed.teamId, seed.appId, admin.id, root, linked]
      );
      await client.query(
        `INSERT INTO rx_team.refs (team_id, app_id, ref, head, revision, updated_by)
         SELECT $1, $2, 'tasks/b-' || i, $3, 1, $4 FROM generate_series(1, 300) AS i`,
        [seed.teamId, seed.appId, root, admin.id]
      );
    }
  };

  it('来源链的两条语句从链上的分支出发，按主键找分支登记、状态与引用：工作台里有 300 条分支、还没有统计信息时，读的行数也只随来源链的长度走，收集统计信息之后同样；已删除的来源分支照样在链上，别的团队里同一标识的分支不混进来，成环时每条只走一次', async () => {
    const own = await freshWorkspace('lineage-plan');
    const other = await freshWorkspace('lineage-plan');
    const chain = ['b-4', 'b-3', 'b-2', 'b-1'];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { recording, statements } = recordingOn(client);
      /** 经加载器与 Admin 存储各读一次 `taskId` 的来源链（各一条语句），核对两边读到的都是 `expected`。 */
      const read = async (taskId: string, expected: readonly string[]) => {
        statements.length = 0;
        const { teamId, appId } = own.seed;
        const loader = new PgWorkspaceLoader(recording, teamId, appId);
        expect(await loader.taskLineage(taskId)).toEqual(expected);
        const facts = await pgAdminAppStore(recording).lineage({ teamId, appId }, taskId);
        expect(facts.tasks.map(task => task.id)).toEqual(expected);
        expect(statements).toHaveLength(2);
        return { tasks: loader.state.tasks, statements: [...statements] };
      };
      /** 这两条语句的实际执行计划里，用到的表都只经主键读，每张表读的行数在来源链长度的一倍到两倍之间（沿链走一遍，再按链读一遍）。 */
      const expectBounded = async (when: string) => {
        for (const statement of (await read('b-4', chain)).statements) {
          for (const { table, scans, total } of await scansOf(client, statement)) {
            expect(total, `${when}：${table} 读的行数`).toBeLessThanOrEqual(2 * chain.length);
            expect(total, `${when}：${table} 读的行数`).toBeGreaterThanOrEqual(chain.length);
            for (const scan of scans)
              expect(scan['Index Name'], `${when}：${table}`).toBe(`${table.split('.')[1]}_pkey`);
          }
        }
      };
      await seedBranches(client, own, other);
      await client.query(
        `UPDATE admin_private.task_states SET deleted_at = 5, changed_at = 5, changed_by = $3
         WHERE team_id = $1 AND app_id = $2 AND task_id = 'b-2'`,
        [own.seed.teamId, own.seed.appId, admin.id]
      );
      expect(await statisticsOf(client)).toBe(0);
      await expectBounded('没有统计信息');
      await client.query(`ANALYZE ${lineageTables.join(', ')}`);
      expect(await statisticsOf(client)).toBeGreaterThan(0);
      await expectBounded('有统计信息');

      const { tasks } = await read('b-4', chain);
      expect(tasks['b-4']).toMatchObject({ succeededFrom: 'b-3', originTaskId: null, name: '第 4 条', head: own.root });
      expect(tasks['b-2']).toMatchObject({ originTaskId: 'b-1', base: own.root, deletedAt: 5 });
      // 成环（数据损坏）：从哪一条起都各走一次
      await client.query(
        "UPDATE admin_private.tasks SET origin_task_id = 'b-4' WHERE team_id = $1 AND app_id = $2 AND id = 'b-1'",
        [own.seed.teamId, own.seed.appId]
      );
      await read('b-4', chain);
      await read('b-1', ['b-1', 'b-4', 'b-3', 'b-2']);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }, 60000);

  it('命令的守卫读状态的那条语句同样：连来源链一起读、只读一条分支、推送读自己的那条分支，分支登记、状态与引用读的行数都只随要读的分支数走，不随工作台里的 300 条分支走，还没有统计信息时也是', async () => {
    const own = await freshWorkspace('snapshot-plan');
    const other = await freshWorkspace('snapshot-plan');
    const partition = { teamId: own.seed.teamId, appId: own.seed.appId };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { recording, statements } = recordingOn(client);
      const store = pgAdminAppStore(recording);
      /** 三种读法：各要读几条分支，读完之后局部状态里有哪几条。 */
      const reads: readonly (readonly [string, number, () => Promise<Record<string, unknown> | undefined>])[] = [
        [
          '连来源链一起读',
          4,
          async () => {
            const loader = store.loader(partition, { taskId: 'b-4', lineage: true, reviews: true, previews: true });
            await loader.workbench();
            expect(await loader.taskLineage('b-4')).toEqual(['b-4', 'b-3', 'b-2', 'b-1']);
            return loader.state.tasks;
          }
        ],
        [
          '只读一条分支',
          1,
          async () => {
            const loader = store.loader(partition, { taskId: 'b-4' });
            await loader.workbench();
            await loader.task('b-4', 'none');
            return loader.state.tasks;
          }
        ],
        [
          '推送读自己的那条分支',
          1,
          async () => {
            const pushed = { start: own.root, commitIds: [], entityIds: [] };
            return (await store.branchState(partition, 'b-4', pushed))?.state.tasks;
          }
        ]
      ];
      const expectBounded = async (when: string) => {
        for (const [name, count, read] of reads) {
          statements.length = 0;
          expect(Object.keys((await read()) ?? {})).toHaveLength(count);
          expect(statements).toHaveLength(1);
          for (const { table, total } of await scansOf(client, statements[0])) {
            // 分支登记沿链走一遍、按链读一遍，再找被谁接替；引用另有主干的头
            expect(total, `${name}，${when}：${table} 读的行数`).toBeLessThanOrEqual(2 * count + 1);
            expect(total, `${name}，${when}：${table} 读的行数`).toBeGreaterThanOrEqual(count);
          }
        }
      };
      await seedBranches(client, own, other);
      expect(await statisticsOf(client)).toBe(0);
      await expectBounded('没有统计信息');
      await client.query(`ANALYZE ${lineageTables.join(', ')}`);
      expect(await statisticsOf(client)).toBeGreaterThan(0);
      await expectBounded('有统计信息');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }, 60000);

  it('来源链在取锁之前一次读完、深度上限 100 层（RV-01a239c809df74599b501219fa5b274d）：递归查询一次往返读出分支与最多 100 条来源分支，从近到远；一键合并加载的查询条数与来源链深度无关，来源链在第一条行锁之前读完；超过 100 层时一键合并与合并以 limit 拒绝、什么都不变，读取写明来源链过长；正好 100 层照常判定', async () => {
    const { seed, op, root, head, rows } = await freshWorkspace('deep-lineage');
    await op({ type: 'policy', stages: [], expectedVersion: 1 });
    const reviewer: Identity = { id: randomUUID(), email: 'deep-lineage-reviewer@example.test', verified: true };
    await enlist(seed, reviewer, rolePresets.reviewer);
    const asReviewer = (data: Record<string, unknown>) =>
      commands.operation(reviewer, seed.teamId, seed.appId, command(data));
    await op({ type: 'task', id: 'task', name: 'Task', expectedHead: root });
    await op({
      type: 'upload',
      register: null,
      taskId: 'task',
      expectedHead: root,
      commits: [
        taskCommit({
          id: 'deep-1',
          parent: root,
          authorId: admin.id,
          message: '第一版',
          changes: diffAssets({}, { c: category('电脑') })
        })
      ]
    });
    const source = await head('task');
    const { candidateId } = await op({
      type: 'submit',
      id: 'cr-a',
      taskId: 'task',
      title: '调价 A',
      description: '',
      expectedSource: source
    });
    await asReviewer({
      type: 'review',
      prId: 'cr-a',
      candidateId,
      expectedSource: source,
      decision: 'request_changes',
      reason: '价格要再核对',
      expectedRevision: 0
    });
    // 逐层另存 101 层：`level-i` 另存自 `level-(i-1)`，`level-1` 另存自 Task。行的形状同另存写下的（来源、共同起点与任务引用），
    // 直接写进私有表，免得逐条走命令
    await rows(
      `INSERT INTO admin_private.tasks (team_id, app_id, id, name, owner_id, base, origin_task_id)
       SELECT $1, $2, 'level-' || i, '第 ' || i || ' 层', $3, $4, CASE WHEN i = 1 THEN 'task' ELSE 'level-' || (i - 1) END
       FROM generate_series(1, 101) AS i ORDER BY i`,
      [admin.id, root]
    );
    await rows(
      `INSERT INTO rx_team.refs (team_id, app_id, ref, head, revision, updated_by)
       SELECT $1, $2, 'tasks/level-' || i, $3, 1, $4 FROM generate_series(1, 101) AS i`,
      [source, admin.id]
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const statements: string[] = [];
      const counting = {
        query: (text: string, params?: unknown[]) => {
          statements.push(text);
          return client.query(text, params);
        }
      } as unknown as Queryable;
      const fresh = () => {
        statements.length = 0;
        return new PgWorkspaceLoader(counting, seed.teamId, seed.appId);
      };
      let loader = fresh();
      expect(await loader.taskLineage('level-3')).toEqual(['level-3', 'level-2', 'level-1', 'task']);
      expect(statements).toHaveLength(1);
      expect(loader.state.tasks['level-1']).toMatchObject({
        name: '第 1 层',
        originTaskId: 'task',
        base: root,
        head: source,
        ownerId: admin.id
      });
      loader = fresh();
      expect(await loader.taskLineage('level-101')).toEqual(
        Array.from({ length: 101 }, (_, index) => `level-${101 - index}`)
      );
      expect(statements).toHaveLength(1);
      expect(loader.state.tasks).not.toHaveProperty('task');
      loader = fresh();
      expect(await loader.taskLineage('missing')).toEqual([]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    // 一键合并的加载：查询条数与来源链深度无关，递归查询在第一条行锁之前
    const bench = new RaceBench(pool, { teamId: seed.teamId, appId: seed.appId });
    const loading = async (taskId: string) => {
      const merging = bench.platform(admin, {
        type: 'merge_branch',
        taskId,
        title: taskId,
        description: '',
        expectedSource: source
      });
      await expect(merging).rejects.toThrow('存在未解除的退回修改');
      return bench.attempts.at(-1)!;
    };
    const shallow = await loading('level-1');
    const deep = await loading('level-100');
    expect(deep).toHaveLength(shallow.length);
    const recursive = deep.findIndex(sql => sql.includes('WITH RECURSIVE'));
    expect(recursive).toBeGreaterThan(-1);
    // 团队行平台最先锁（`rx_team.pull_lock()`）；来源链读完之前，变更请求行、引用与附表的锁一把都没有取
    expect(recursive).toBeGreaterThan(0);
    expect(
      deep.slice(0, recursive).filter(sql => /FOR (NO KEY )?UPDATE|FOR SHARE|pg_advisory_xact_lock/.test(sql))
    ).toEqual([]);
    const mergeLevel = (taskId: string) =>
      op({ type: 'merge_branch', taskId, title: taskId, description: '', expectedSource: source });
    // 正好 100 层：第 100 条来源分支就是 Task，A 上乙的退回修改照样拦着
    await expect(mergeLevel('level-100')).rejects.toMatchObject({
      code: 'review',
      details: { reviews: [{ prId: 'cr-a', title: '调价 A', taskId: 'task', branch: 'Task', reviewerId: reviewer.id }] }
    });
    const main = async () =>
      (
        await rows<{ head: string }>(
          "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'"
        )
      )[0].head;
    const tooLong = { code: 'limit', message: '来源链过长（超过 100 层），无法合并' };
    await expect(mergeLevel('level-101')).rejects.toMatchObject(tooLong);
    const deepPr = await op({
      type: 'submit',
      id: 'cr-d',
      taskId: 'level-101',
      title: '最深 D',
      description: '',
      expectedSource: source
    });
    await expect(
      op({
        type: 'merge',
        prId: 'cr-d',
        candidateId: deepPr['candidateId'],
        expectedSource: source,
        expectedTarget: root
      })
    ).rejects.toMatchObject(tooLong);
    expect(await main()).toBe(root);
    expect(
      await rows<{ status: string }>(
        `SELECT status FROM ${teamTables.prs} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
        ['cr-d']
      )
    ).toEqual([{ status: 'review' }]);
    // 读取：经只读投影读到第 100 条来源分支就停，写明来源链过长
    const reader = new CollaborationReader(() => pgReadSource(pool, admin.id));
    const entry = { teamId: seed.teamId, appId: seed.appId, name: seed.name };
    const team = await reader.team(entry, admin.id, { prs: 10, tasks: 1, notices: 1, taskIds: [], prIds: [] });
    const detail = await reader.prDetail(
      entry,
      team.prs.find(pr => pr.id === 'cr-d')!,
      team
    );
    expect(detail.governance).toMatchObject({ lineageTooLong: true, blockers: [], requests: [] });
  }, 90000);

  it('退回修改的审核者失去审核权之后不再拦着合并，恢复审核权重新拦着（契约 C12，D-55；命令入口：platform）', async () => {
    const { sendBackB, mergeCurrent, permit, decisions } = await sentBackThenWithdrawn('lost-reviewer');
    await sendBackB();
    const refused = () => expect(mergeCurrent('cr-b')).rejects.toThrow('存在未解除的退回修改');
    await refused();
    await permit(['read']);
    await permit(rolePresets.reviewer);
    await refused();
    await permit(['read']);
    await expect(mergeCurrent('cr-b')).resolves.toBeDefined();
    // 审核记录一条没动：不再拦着是按此刻的成员行算的
    expect(await decisions()).toEqual([
      { pr_id: 'cr-a', decision: 'request_changes' },
      { pr_id: 'cr-b', decision: 'request_changes' }
    ]);
  }, 90000);

  it('同一名审核者在一条分支两条变更请求上的意见按写入的先后算，不按建变更请求的先后与记下的时刻（ADMIN-US-262 AC#13；命令入口：platform）', async () => {
    const { reviewer, source, bench, sendBackB, mergeCurrent, rows } = await sentBackThenWithdrawn('order');
    await sendBackB();
    const turn = async (prId: string, status: 'closed' | 'review') => {
      const [{ revision }] = await rows<{ revision: number }>(
        `SELECT revision FROM ${teamTables.prs} WHERE team_id = $1 AND app_id = $2 AND id = $3`,
        [prId]
      );
      await bench.platform(admin, { type: 'pr_state', prId, status, expectedRevision: revision });
    };
    await turn('cr-b', 'closed');
    await turn('cr-a', 'review');
    await expect(mergeCurrent('cr-a')).rejects.toThrow('存在未解除的退回修改');
    const { candidate } = await bench.view(reviewer, 'cr-a');
    const approval: PlatformEntryCommand = {
      type: 'review',
      prId: 'cr-a',
      candidateId: candidate!.candidateId,
      expectedSource: source,
      decision: 'approve',
      reason: '',
      expectedRevision: 1
    };
    await bench.platform(reviewer, approval);
    // 命令入口在取锁之前记下时刻，几台服务端的时钟也不会完全一致：让最后写下的批准记着更早的时刻
    await pool.query(
      `UPDATE rx_team.reviews SET created_at = created_at - interval '1 hour'
         WHERE team_id = $1 AND app_id = $2 AND verdict = 'approve'`,
      [bench.partition.teamId, bench.partition.appId]
    );
    await expect(mergeCurrent('cr-a')).resolves.toBeDefined();
  }, 90000);

  it('两条分支以同一个标识新增了不同实体的记录、都在第一条合并之前推送：后合并的一条预览报出标识被占用与引用了它的记录，合并以检查不通过拒绝，主干不变（命令入口：platform）', async () => {
    const { seed, rows, root } = await freshWorkspace('same-id');
    const bench = new RaceBench(pool, { teamId: seed.teamId, appId: seed.appId });
    await bench.platform(admin, { type: 'policy', stages: [], expectedVersion: 1 });
    const described = { title: '同一个标识', description: '' };
    const push = (taskId: string, base: string, before: Records, after: Records) => {
      const id = `${taskId}-1`;
      const commit = taskCommit({
        id,
        parent: base,
        authorId: admin.id,
        message: id,
        changes: diffAssets(before, after)
      });
      const register = { name: taskId, base };
      return bench.platform(admin, { type: 'upload', taskId, expectedHead: base, commits: [commit], register });
    };
    const land = async (taskId: string) =>
      String(
        (await bench.platform(admin, { type: 'merge_branch', taskId, expectedSource: `${taskId}-1`, ...described }))[
          'head'
        ]
      );
    const asset = (name: string, categoryId: string) => ({ entity: 'Asset', fields: { name, categoryId } });
    const shared = { c1: category('一'), c2: category('二') };
    await push('seed', root, {}, shared);
    const base = await land('seed');
    await push('first', base, shared, { ...shared, x: category('甲'), a1: asset('桌子', 'x') });
    await push('second', base, shared, { ...shared, x: asset('台灯', 'c1') });
    const head = await land('first');
    const submit = { type: 'submit', id: 'pr-second', taskId: 'second', expectedSource: 'second-1' } as const;
    await bench.platform(admin, { ...submit, ...described });
    const [{ id: candidateId, checks }] = await rows<{ id: string; checks: unknown }>(
      `SELECT id, checks FROM ${teamTables.candidates} WHERE team_id = $1 AND app_id = $2 AND pr_id = $3`,
      [submit.id]
    );
    expect(checks).toEqual([
      { recordId: 'x', field: '$record', message: '记录标识已被主干上另一种实体的记录占用' },
      { recordId: 'a1', field: 'categoryId', message: '关联记录不存在' }
    ]);
    const merge = { type: 'merge', prId: submit.id, candidateId } as const;
    await expect(
      bench.platform(admin, { ...merge, expectedSource: 'second-1', expectedTarget: head })
    ).rejects.toMatchObject({ message: '最终结果检查未通过', details: { checks } });
    expect(
      await rows(`SELECT entity FROM ${teamTables.shared} WHERE team_id = $1 AND app_id = $2 AND record_id = $3`, ['x'])
    ).toEqual([{ entity: 'AssetCategory' }]);
    expect(
      await rows(`SELECT head FROM ${teamTables.refs} WHERE team_id = $1 AND app_id = $2 AND ref = $3`, ['shared'])
    ).toEqual([{ head }]);
  }, 60000);

  it('Edge 预算的服务端部分：一次改很多条记录时，生成合并预览、合并、一键合并与审核中推送的语句数不变，读回的行数每条改动只有固定几行，按取值找记录不逐个取值扫整个实体', async () => {
    const { seed, op, root } = await freshWorkspace('bulk-commands');
    await op({ type: 'policy', stages: [], expectedVersion: 1 });
    // 每条分类各有一件资产引用它：改分类的说明不该连带读出这些资产
    const shared: Records = {};
    for (let index = 0; index < 160; index++) {
      const id = String(index).padStart(3, '0');
      shared[`c${id}`] = { entity: 'AssetCategory', fields: { name: `分类 ${id}`, description: '' } };
      shared[`a${id}`] = { entity: 'Asset', fields: { name: `资产 ${id}`, categoryId: `c${id}` } };
    }
    const { pool: counted, measure } = meteredPool(pool);
    const bench = new RaceBench(counted, { teamId: seed.teamId, appId: seed.appId });
    /** 把前 `count` 条分类的说明改成 `description`。 */
    const edited = (count: number, description: string): Records =>
      Object.fromEntries(
        Object.entries(shared).map(([id, row]) => [
          id,
          id.startsWith('c') && Number(id.slice(1)) < count ? { ...row, fields: { ...row.fields, description } } : row
        ])
      );
    const push = (taskId: string, id: string, parent: string, before: Records, after: Records) => {
      const changes = diffAssets(before, after);
      const commit = taskCommit({ id, parent, authorId: admin.id, message: id, changes });
      const register = id === `${taskId}-1` ? { name: taskId, base: parent } : null;
      return bench.platform(admin, { type: 'upload', taskId, expectedHead: parent, commits: [commit], register });
    };
    const described = { title: '批量', description: '' };
    await push('seed', 'seed-1', root, {}, shared);
    let head = String(
      (await bench.platform(admin, { type: 'merge_branch', taskId: 'seed', expectedSource: 'seed-1', ...described }))[
        'head'
      ]
    );
    let trunk = shared;
    const measured = async (count: number) => {
      const [first, second, third] = [`甲 ${count}`, `乙 ${count}`, `丙 ${count}`].map(text => edited(count, text));
      const task = `bulk-${count}`;
      await push(task, `${task}-1`, head, trunk, first);
      const submit = { type: 'submit', id: `pr-${count}`, taskId: task, expectedSource: `${task}-1` } as const;
      const submitted = await measure(() => bench.platform(admin, { ...submit, ...described }));
      const pushed = await measure(() => push(task, `${task}-2`, `${task}-1`, first, second));
      const { candidate } = await bench.view(admin, submit.id);
      const merge = { type: 'merge', prId: submit.id, candidateId: candidate!.candidateId } as const;
      const merged = await measure(() =>
        bench.platform(admin, { ...merge, expectedSource: `${task}-2`, expectedTarget: head })
      );
      head = String(merged.result['head']);
      await push(`one-${count}`, `one-${count}-1`, head, second, third);
      const branch = { type: 'merge_branch', taskId: `one-${count}`, expectedSource: `one-${count}-1` } as const;
      const direct = await measure(() => bench.platform(admin, { ...branch, ...described }));
      head = String(direct.result['head']);
      trunk = third;
      return { submit: submitted.metered, upload: pushed.metered, merge: merged.metered, merge_branch: direct.metered };
    };
    const small = await measured(40);
    const large = await measured(160);
    /** 从改 40 条到改 160 条，每多改一条多读几行。 */
    const perRecord = (type: keyof typeof large) => (large[type].rows - small[type].rows) / 120;
    // 主干上的这一条，平台的唯一检查找一次它的名称；推送另在取锁之前按主干核对一遍新版本。Admin 的检查一行都不另读：
    // 名称没改，引用它的资产也不受牵连
    expect({
      submit: perRecord('submit'),
      upload: perRecord('upload'),
      merge: perRecord('merge'),
      merge_branch: perRecord('merge_branch')
    }).toEqual({ submit: 2, upload: 3, merge: 2, merge_branch: 2 });
    for (const [type, { statements, contained }] of Object.entries(large)) {
      expect(statements, type).toBe(small[type as keyof typeof small].statements);
      expect(contained, type).toBeLessThanOrEqual(32);
    }
  }, 60000);
});
