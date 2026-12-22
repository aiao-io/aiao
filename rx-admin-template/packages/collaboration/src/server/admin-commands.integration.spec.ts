import {
  mergeTeamPull,
  parseTeamAutoMergeCommand,
  parseTeamCommitUpload,
  parseTeamMergeCommand,
  pgTeamBoundDatabase,
  pgTeamStore,
  setTeamAutoMerge,
  uploadTeamCommits,
  type TeamCommitPartition,
  type TeamPullDatabase
} from '@aiao/rx-plugin-team/server';
import { checkCommitExchangeBatch, serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, Records } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { entryCommands } from './entry-commands.testing.js';
import { rewriteAsLegacyMerge } from './legacy-shape-fixture.js';
import type { CommandExecutor } from './local-commands.js';
import { teamRefLockKey } from './pg-workspace.js';
import { defaultQuota } from './quota.js';
import { pgReads } from './reads.testing.js';
import { adminTrunk, CollaborationRepository } from './repository.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';
import { pgAdminAppStore, type AdminCommandStore } from './team-app-store.js';
import { asMember, joinTeam, memberGeneration } from './team-members.testing.js';
import { carriesMergedMessage } from './team-rules.js';
import { sideDataExtension } from './team-side-data.testing.js';
import { onPlatform, TeamBench, type BenchUnit } from './team-storage.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 C 的 S4（构建计划 §4.5、§6、T18～T20）：16 种 Admin 专属命令照旧经 Admin 的命令入口（`CollaborationRepository.operation()`，
 * 以协作专用角色连接），加载器读平台的 `rx_team` 与 Admin 的附表，平台的行只经平台的存储接口写（分支引用 `writeRef()`、另存与接替的版本
 * `insertCommits()`、接替时进行中的变更请求经 `retargetTeamPull()` 改指），按平台的锁顺序只锁用到的行：
 * - 分支登记、另存、改名、归档、恢复、删除、移交、讨论、订阅与通知照旧，搬走的表不在；
 * - 接替：进行中的变更请求改指接替分支，平台清掉候选与自动合并、记一条 `retarget` 审计，`pull_meta` 的修订号加一，Admin 记接替审计与比对；
 * - 走平台的命令经平台的命令入口：以协作专用角色送审，平台的行与附表、Admin 的审计都写得进；
 * - 锁（T19）：调整一名成员的权限不等别人的 Admin 专属命令（D-43 第 5 项：治理行与全部成员行的共享锁不在了），只等锁了这名成员的命令；
 *   归档等团队行；归档与同一分支的推送、讨论与同一变更请求的合并、接替与合并都串行、不成死锁（降级与审核、改主干保护与调整权限在
 *   `team-members.integration.spec.ts`）。
 * 变更请求、推送与合并多数经平台的引擎函数造（`team-storage.testing.ts`，不经命令入口，只看 Admin 专属命令）。
 */
let db: TestDatabase;
let service: pg.Pool;
let commands: CommandExecutor;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('admin-commands-admin');
const owner = person('admin-commands-owner');
const editor = person('admin-commands-editor');
const reviewer = person('admin-commands-reviewer');
const merger = person('admin-commands-merger');
const people = [admin, owner, editor, reviewer, merger];
const extension = sideDataExtension({ quota: defaultQuota });

const category = (entityId: string, name: string): BenchUnit => ({
  unitId: randomUUID(),
  transactionId: null,
  namespace: 'assets',
  entity: 'AssetCategory',
  entityId,
  operation: 'insert',
  patch: { name },
  inversePatch: null,
  origin: 'local'
});
const categoryRecord = (name: string): Records[string] => ({ entity: 'AssetCategory', fields: { name } });

/** 一个新工作台（初始档 `review` 或 `none`），成员都加入。 */
async function workbench(protection: 'none' | 'review' = 'review') {
  const partition = { teamId: `admin-commands-${randomUUID()}`, appId: 'assets' };
  // 初始化是部署命令，以迁移所有者连接（专用角色读不到初始化密钥）
  await new CollaborationRepository(db.pool).initialize({
    ...partition,
    name: 'Admin 专属命令',
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema,
    protection
  });
  await joinTeam(db.pool, partition.teamId, admin, owner, rolePresets.merger);
  await joinTeam(db.pool, partition.teamId, admin, editor, rolePresets.editor);
  await joinTeam(db.pool, partition.teamId, admin, reviewer, rolePresets.reviewer);
  await joinTeam(db.pool, partition.teamId, admin, merger, rolePresets.merger);
  return { partition, bench: new TeamBench(service, partition) };
}
type Workbench = Awaited<ReturnType<typeof workbench>>;

/** 执行一条命令：Admin 专属命令经 Admin 的命令入口，走平台的经平台的命令入口，都以协作专用角色连接。 */
const op = (space: Workbench, who: Identity, data: Record<string, unknown>, operationId: string = randomUUID()) =>
  commands.operation(who, space.partition.teamId, space.partition.appId, { operationId, ...data } as Command);

/** 以迁移所有者读。 */
async function rows<T extends pg.QueryResultRow>(sql: string, values: unknown[]): Promise<T[]> {
  return (await db.pool.query<T>(sql, values)).rows;
}
const scope = (space: Workbench) => [space.partition.teamId, space.partition.appId];

/** 分支的状态修订号（Admin 的状态行）。 */
async function stateRevision(space: Workbench, taskId: string): Promise<number> {
  const [row] = await rows<{ revision: number }>(
    'SELECT revision FROM admin_private.task_states WHERE team_id = $1 AND app_id = $2 AND task_id = $3',
    [...scope(space), taskId]
  );
  return row.revision;
}

/** 经命令入口登记一条分支，再经平台推送一个新增分类的版本；返回分支头与新增的记录。 */
async function pushedBranch(space: Workbench, who: Identity, taskId = randomUUID()) {
  const head = await space.bench.head(adminTrunk);
  await op(space, who, { type: 'task', id: taskId, name: `分支-${taskId.slice(0, 4)}`, expectedHead: head });
  const recordId = randomUUID();
  const name = `分类-${recordId.slice(0, 4)}`;
  const pushed = await space.bench.push(who.id, taskId, [category(recordId, name)]);
  return { taskId, head: pushed, base: head, recordId, name };
}

/**
 * 在一个开着的事务里执行一段平台命令（绑在这个事务上的平台存储，带 PostgreSQL Admin 存储），不提交：返回 `commit` 与 `rollback`。
 * 用来让平台的上传、合并或成员命令持着它的锁，看另一条命令是否等在后面。
 */
async function holdPlatform(work: (database: TeamPullDatabase<AdminCommandStore>) => Promise<unknown>) {
  const client = await service.connect();
  await client.query('BEGIN');
  await client.query('SET LOCAL lock_timeout = 8000');
  try {
    await work(pgTeamBoundDatabase(client, sql => pgAdminAppStore(sql)));
  } catch (error) {
    await client.query('ROLLBACK');
    client.release();
    throw error;
  }
  const end = async (statement: 'COMMIT' | 'ROLLBACK') => {
    try {
      await client.query(statement);
    } finally {
      client.release();
    }
  };
  return { commit: () => end('COMMIT'), rollback: () => end('ROLLBACK') };
}

/** 在一个开着的事务里以登录用户身份调用平台的成员 RPC（PostgREST 的写法），不提交。 */
async function holdRpc(who: Identity, fn: string, args: Record<string, unknown>) {
  const client = await db.pool.connect();
  await client.query('BEGIN');
  const names = Object.keys(args);
  await client.query('SET LOCAL ROLE authenticated');
  await client.query(
    "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
    [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
  );
  await client.query(
    `SELECT public.${fn}(${names.map((name, index) => `${name} => $${index + 1}`).join(', ')})`,
    names.map(name => args[name])
  );
  return {
    commit: async () => {
      try {
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    }
  };
}

/** 时限内的结果：成功、失败或仍在等待。 */
const outcomeWithin = (pending: Promise<unknown>, ms: number) =>
  Promise.race([
    pending.then(
      () => 'resolved' as const,
      () => 'rejected' as const
    ),
    new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), ms))
  ]);

const contextOf = (database: TeamPullDatabase<AdminCommandStore>, partition: TeamCommitPartition, userId: string) => ({
  database,
  extension,
  userId,
  partition,
  onlyActiveReviewersBlock: true
});

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-commands', poolSize: 8 });
  await registerUsers(db, people);
  const password = randomUUID();
  await db.pool.query(await servicePasswordStatement(password));
  service = new pg.Pool({ ...db.connection, user: serviceRole, password, max: 8 });
  service.on('error', () => undefined);
  commands = entryCommands(service, { reads: db.pool });
}, 180_000);
afterAll(async () => {
  await service?.end().catch(() => undefined);
  await db?.stop();
});

describe('Admin 专属命令读写 rx_team 与附表（构建计划 §4.5，T18、T20）', () => {
  it('分支登记：分支行在 Admin 的表里，引用 tasks/<分支> 经平台的存储写在主干头上；同一幂等键原样返回回执，换幂等键以 exists 拒绝', async () => {
    const space = await workbench();
    const trunk = await space.bench.head(adminTrunk);
    const taskId = randomUUID();
    const operationId = randomUUID();
    const command = { type: 'task', id: taskId, name: '登记', expectedHead: trunk };
    const result = await op(space, owner, command, operationId);
    expect(await op(space, owner, command, operationId)).toEqual(result);
    await expect(op(space, owner, command)).rejects.toMatchObject({ code: 'exists' });
    expect(
      await rows(
        'SELECT ref, head, revision, updated_by FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
        [...scope(space), `tasks/${taskId}`]
      )
    ).toEqual([{ ref: `tasks/${taskId}`, head: trunk, revision: '1', updated_by: owner.id }]);
    expect(
      await rows(
        `SELECT t.base, s.name, s.owner_id, s.past_owners FROM admin_private.tasks t
         JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
         WHERE t.team_id = $1 AND t.app_id = $2 AND t.id = $3`,
        [...scope(space), taskId]
      )
    ).toEqual([{ base: trunk, name: '登记', owner_id: owner.id, past_owners: [owner.id] }]);
    const audit = await rows<{ action: string }>(
      "SELECT action FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action = 'task'",
      scope(space)
    );
    expect(audit).toHaveLength(1);
  });

  it('另存为新分支：新版本经平台的存储写进 rx_team.commits（上传者是调用者），新分支的引用指向链尾，登记行带另存来源', async () => {
    const space = await workbench();
    const source = await pushedBranch(space, owner);
    const before: Records = { [source.recordId]: categoryRecord(source.name) };
    const added = randomUUID();
    const commit = taskCommit({
      id: randomUUID(),
      parent: source.head,
      authorId: owner.id,
      message: '另存的版本',
      changes: diffAssets(before, { ...before, [added]: categoryRecord('另存新增') })
    });
    const forkId = randomUUID();
    await op(space, owner, {
      type: 'fork',
      id: forkId,
      name: '另存',
      taskId: source.taskId,
      expectedHead: source.head,
      commits: [commit]
    });
    expect(
      await rows(
        `SELECT parent_ids, author_id, uploaded_by,
           (SELECT array_agg(entity_id) FROM rx_team.commit_changes x
             WHERE x.team_id = c.team_id AND x.app_id = c.app_id AND x.commit_id = c.commit_id) AS records
         FROM rx_team.commits c WHERE team_id = $1 AND app_id = $2 AND commit_id = $3`,
        [...scope(space), commit.commitId]
      )
    ).toEqual([{ parent_ids: [source.head], author_id: owner.id, uploaded_by: owner.id, records: [added] }]);
    expect(await space.bench.head(`tasks/${forkId}`)).toBe(commit.commitId);
    expect(
      await rows(
        `SELECT t.origin_task_id, t.base, s.owner_id, s.version_authors FROM admin_private.tasks t
         JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
         WHERE t.team_id = $1 AND t.app_id = $2 AND t.id = $3`,
        [...scope(space), forkId]
      )
    ).toEqual([{ origin_task_id: source.taskId, base: source.base, owner_id: owner.id, version_authors: [owner.id] }]);
    // 前像不符（父内容里没有这条分类却要删它）：整笔拒绝，平台的表里没有这个版本
    const bad = taskCommit({
      id: randomUUID(),
      parent: source.head,
      authorId: owner.id,
      message: '坏的前像',
      changes: diffAssets({ [randomUUID()]: categoryRecord('不存在') }, {})
    });
    await expect(
      op(space, owner, {
        type: 'fork',
        id: randomUUID(),
        name: '坏',
        taskId: source.taskId,
        expectedHead: source.head,
        commits: [bad]
      })
    ).rejects.toBeInstanceOf(Error);
    expect(
      await rows('SELECT 1 FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND commit_id = $3', [
        ...scope(space),
        bad.commitId
      ])
    ).toEqual([]);
  });

  it('改名、归档、恢复、删除与移交改 Admin 的状态行；名下有进行中的变更请求时归档以 state 拒绝', async () => {
    const space = await workbench();
    const branch = await pushedBranch(space, owner);
    await op(space, owner, { type: 'rename_task', taskId: branch.taskId, name: '改过的名', expectedRevision: 0 });
    await op(space, owner, { type: 'archive_task', taskId: branch.taskId, expectedRevision: 1 });
    await op(space, owner, { type: 'restore_task', taskId: branch.taskId, expectedRevision: 2 });
    await op(space, owner, { type: 'transfer_task', taskId: branch.taskId, toId: editor.id, expectedRevision: 3 });
    await op(space, owner, { type: 'cancel_transfer', taskId: branch.taskId, expectedRevision: 4 });
    await op(space, owner, { type: 'transfer_task', taskId: branch.taskId, toId: editor.id, expectedRevision: 5 });
    await op(space, editor, { type: 'answer_transfer', taskId: branch.taskId, accept: true, expectedRevision: 6 });
    expect(
      await rows(
        `SELECT name, owner_id, archived_at, revision, past_owners, transfer_to FROM admin_private.task_states
         WHERE team_id = $1 AND app_id = $2 AND task_id = $3`,
        [...scope(space), branch.taskId]
      )
    ).toEqual([
      {
        name: '改过的名',
        owner_id: editor.id,
        archived_at: null,
        revision: 7,
        past_owners: [owner.id, editor.id],
        transfer_to: null
      }
    ]);
    const pullId = randomUUID();
    await space.bench.submit(editor.id, branch.taskId, pullId);
    await expect(
      op(space, editor, { type: 'archive_task', taskId: branch.taskId, expectedRevision: 7 })
    ).rejects.toMatchObject({ code: 'state' });
    const other = await pushedBranch(space, owner);
    await op(space, owner, { type: 'delete_task', taskId: other.taskId, expectedRevision: 0 });
    expect(await stateRevision(space, other.taskId)).toBe(1);
  });

  it('讨论、回复、编辑、处理与订阅：讨论表与通知照旧，订阅者写在 pull_meta；通知标为已读', async () => {
    const space = await workbench();
    const branch = await pushedBranch(space, owner);
    const pullId = randomUUID();
    await space.bench.submit(owner.id, branch.taskId, pullId);
    const threadId = randomUUID();
    await op(space, reviewer, {
      type: 'thread',
      id: threadId,
      prId: pullId,
      candidateId: null,
      recordId: null,
      field: null,
      body: '请看一下',
      required: true,
      mentions: [editor.id]
    });
    await op(space, owner, { type: 'reply', threadId, body: '好的', mentions: [] });
    const [comment] = await rows<{ id: string; revision: number }>(
      `SELECT id, revision FROM admin_private.comments WHERE team_id = $1 AND app_id = $2 AND thread_id = $3
       ORDER BY seq LIMIT 1`,
      [...scope(space), threadId]
    );
    await op(space, reviewer, {
      type: 'edit_comment',
      threadId,
      commentId: comment.id,
      body: '请再看一下',
      deleted: false,
      expectedRevision: comment.revision
    });
    const [thread] = await rows<{ revision: number }>(
      'SELECT revision FROM admin_private.threads WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [...scope(space), threadId]
    );
    await op(space, owner, { type: 'resolve_thread', threadId, resolved: true, expectedRevision: thread.revision });
    await op(space, merger, { type: 'subscribe', prId: pullId, subscribed: true });
    const [meta] = await rows<{ revision: number; subscribers: string[] }>(
      'SELECT revision, subscribers FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [...scope(space), pullId]
    );
    expect(meta.revision).toBe(0);
    // 发起讨论不订阅（只有审核结论订阅审核者），订阅命令加进订阅者
    expect([...meta.subscribers].sort()).toEqual([owner.id, merger.id].sort());
    const [mention] = await rows<{ id: string; kind: string }>(
      `SELECT id, kind FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND user_id = $3
       AND pr_id = $4`,
      [...scope(space), editor.id, pullId]
    );
    expect(mention.kind).toBe('mentioned');
    await op(space, editor, { type: 'read_notice', id: mention.id });
    expect(
      await rows('SELECT read FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND id = $3', [
        ...scope(space),
        mention.id
      ])
    ).toEqual([{ read: true }]);
  });

  it('接替登记：进行中的变更请求经平台改指接替分支，候选与开着的自动合并清掉、平台记 retarget 审计；pull_meta 修订号加一；Admin 记接替审计与比对', async () => {
    const space = await workbench();
    const branch = await pushedBranch(space, owner);
    const pullId = randomUUID();
    const submitted = await space.bench.submit(owner.id, branch.taskId, pullId);
    expect(submitted.candidate.candidateId).toEqual(expect.any(String));
    // 开着「通过后自动合并」（经平台；Admin 的修订号加一）：接替时两边都清掉它，写回核对引擎与平台的结果一致
    await onPlatform(service, database =>
      setTeamAutoMerge(
        contextOf(database, space.partition, owner.id),
        pullId,
        parseTeamAutoMergeCommand({
          operationId: randomUUID(),
          enabled: true,
          expectedRevision: submitted.pull.revision
        })
      )
    );
    expect(
      await rows<{ auto_merge_by: string }>(
        'SELECT auto_merge_by FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
        [...scope(space), pullId]
      )
    ).toEqual([{ auto_merge_by: owner.id }]);
    const trunk = await space.bench.head(adminTrunk);
    const replay = taskCommit({
      id: randomUUID(),
      parent: trunk ?? '',
      authorId: owner.id,
      message: '重放',
      changes: diffAssets({}, { [branch.recordId]: categoryRecord(branch.name) })
    });
    const nextId = randomUUID();
    const result = await op(space, owner, {
      type: 'succeed',
      id: nextId,
      taskId: branch.taskId,
      expectedHead: branch.head,
      base: trunk,
      commits: [replay]
    });
    expect(result).toMatchObject({ taskId: nextId, succeededFrom: branch.taskId, prId: pullId, head: replay.commitId });
    expect(
      await rows(
        'SELECT source_ref, candidate_id, auto_merge_by FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
        [...scope(space), pullId]
      )
    ).toEqual([{ source_ref: `tasks/${nextId}`, candidate_id: null, auto_merge_by: null }]);
    expect(
      await rows(
        'SELECT revision, candidate_id FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
        [...scope(space), pullId]
      )
    ).toEqual([{ revision: 2, candidate_id: null }]);
    expect(
      await rows(
        "SELECT details->>'from' AS from, details->>'to' AS to, actor_id FROM rx_team.audit WHERE team_id = $1 AND app_id = $2 AND kind = 'retarget'",
        scope(space)
      )
    ).toEqual([{ from: `tasks/${branch.taskId}`, to: `tasks/${nextId}`, actor_id: owner.id }]);
    expect(
      await rows<{ pr_id: string }>(
        "SELECT pr_id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action = 'succeed'",
        scope(space)
      )
    ).toEqual([{ pr_id: pullId }]);
    expect(
      await rows(
        'SELECT task_id, from_id, pr_id FROM admin_private.task_comparisons WHERE team_id = $1 AND app_id = $2',
        scope(space)
      )
    ).toEqual([{ task_id: nextId, from_id: branch.taskId, pr_id: pullId }]);
    expect(await space.bench.head(`tasks/${nextId}`)).toBe(replay.commitId);
  });

  it('走平台的命令经平台的命令入口执行：协作专用角色送审，平台建出客户端选定标识的 PR 与候选，pull_meta 按 Admin 的编号，审计照旧', async () => {
    const space = await workbench();
    const branch = await pushedBranch(space, owner);
    const [before] = await rows<{ revision: string }>(
      'SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      scope(space)
    );
    const prId = `submit-${randomUUID()}`;
    const result = await op(space, owner, {
      type: 'submit',
      id: prId,
      taskId: branch.taskId,
      title: '送审',
      description: '',
      expectedSource: branch.head
    });
    expect(result).toMatchObject({ prId, revision: 0, head: branch.head, conflictCount: 0, checkCount: 0 });
    const [pull] = await rows<{ state: string; draft: boolean; candidate_id: string; revision: number }>(
      'SELECT state, draft, candidate_id, revision FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [...scope(space), prId]
    );
    expect(pull).toMatchObject({ state: 'open', draft: false, candidate_id: result['candidateId'] });
    const [meta] = await rows<{ revision: number; candidate_id: string; subscribers: string[] }>(
      'SELECT revision, candidate_id, subscribers FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [...scope(space), prId]
    );
    expect(meta).toEqual({ revision: 0, candidate_id: result['candidateId'], subscribers: [owner.id] });
    const [after] = await rows<{ revision: string }>(
      'SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      scope(space)
    );
    expect(Number(after.revision)).toBe(Number(before.revision) + 1);
    const audit = await rows<{ action: string; pr_id: string }>(
      `SELECT action, pr_id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action = 'submit'`,
      scope(space)
    );
    expect(audit).toEqual([{ action: 'submit', pr_id: prId }]);
  });
});

describe('锁：平台的锁顺序，只锁用到的成员行（构建计划 §6、T19；D-43 第 5 项）', () => {
  it('调整权限只等锁了那名成员的命令（D-43 第 5 项）：Admin 专属命令只共享锁调用者的成员行，别的成员的权限照常调整、不排队', async () => {
    const space = await workbench();
    const theirs = await pushedBranch(space, editor);
    // Admin 专属命令（改名、登记、另存、讨论、通知）在途时持有的锁：调用者的成员行（平台的 pull_members，FOR SHARE）与分支引用
    const client = await service.connect();
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM rx_team.pull_members($1, $2::text[])', [space.partition.teamId, [editor.id]]);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      teamRefLockKey(space.partition, `tasks/${theirs.taskId}`)
    ]);
    try {
      const other = asMember(db.pool, admin, 'rx_team_set_permissions', {
        p_team_id: space.partition.teamId,
        p_user_id: reviewer.id,
        p_permissions: [...rolePresets.merger],
        p_expected_generation: await memberGeneration(db.pool, space.partition.teamId, reviewer.id)
      });
      expect(await outcomeWithin(other, 3000)).toBe('resolved');
      const same = asMember(db.pool, admin, 'rx_team_set_permissions', {
        p_team_id: space.partition.teamId,
        p_user_id: editor.id,
        p_permissions: [...rolePresets.reviewer],
        p_expected_generation: await memberGeneration(db.pool, space.partition.teamId, editor.id)
      });
      expect(await outcomeWithin(same, 600)).toBe('pending');
      await client.query('COMMIT');
      await expect(same).resolves.toBeDefined();
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });

  it('调整一名成员的权限在途：这名成员的命令等它提交、按新的权限裁决（forbidden）；归档等团队行，之后照常完成', async () => {
    const space = await workbench();
    const mine = await pushedBranch(space, owner);
    const theirs = await pushedBranch(space, editor);
    const held = await holdRpc(admin, 'rx_team_set_permissions', {
      p_team_id: space.partition.teamId,
      p_user_id: editor.id,
      p_permissions: [...rolePresets.viewer],
      p_expected_generation: await memberGeneration(db.pool, space.partition.teamId, editor.id)
    });
    const demoted = op(space, editor, { type: 'rename_task', taskId: theirs.taskId, name: '等', expectedRevision: 0 });
    const archive = op(space, owner, { type: 'archive_task', taskId: mine.taskId, expectedRevision: 0 });
    expect(await outcomeWithin(demoted, 600)).toBe('pending');
    expect(await outcomeWithin(archive, 600)).toBe('pending');
    await held.commit();
    await expect(demoted).rejects.toMatchObject({ code: 'forbidden' });
    await expect(archive).resolves.toBeDefined();
  });

  it('Admin 的共享锁与平台的引用锁是同一把：共享锁住主干时平台锁主干要等，锁释放之后照常', async () => {
    const space = await workbench();
    const holder = await service.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [
      teamRefLockKey(space.partition, adminTrunk)
    ]);
    const waiter = await service.connect();
    try {
      await waiter.query('BEGIN');
      await waiter.query('SET LOCAL lock_timeout = 300');
      await expect(pgTeamStore(waiter).lockRef(space.partition, adminTrunk)).rejects.toMatchObject({ code: '55P03' });
      await waiter.query('ROLLBACK');
      await holder.query('COMMIT');
      await waiter.query('BEGIN');
      await expect(pgTeamStore(waiter).lockRef(space.partition, adminTrunk)).resolves.toMatchObject({
        head: await space.bench.head(adminTrunk)
      });
      await waiter.query('COMMIT');
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      waiter.release();
    }
  });

  it('归档与同一分支在途的推送：归档等推送提交（分支引用的锁），之后推送以 state 被拒', async () => {
    const space = await workbench();
    const branch = await pushedBranch(space, owner);
    const commit = space.bench.draft(owner.id, branch.head, [category(randomUUID(), '在途')]);
    const upload = await holdPlatform(database =>
      uploadTeamCommits(
        database,
        owner.id,
        parseTeamCommitUpload(space.partition, {
          operationId: randomUUID(),
          ref: `tasks/${branch.taskId}`,
          expectedHead: branch.head,
          commits: [serializeCommitExchangeRecord(commit)]
        }),
        { extension, regenerateOnPush: true }
      )
    );
    const archive = op(space, owner, { type: 'archive_task', taskId: branch.taskId, expectedRevision: 0 });
    expect(await outcomeWithin(archive, 600)).toBe('pending');
    await upload.commit();
    await expect(archive).resolves.toBeDefined();
    expect(await space.bench.head(`tasks/${branch.taskId}`)).toBe(commit.commitId);
    const late = space.bench.draft(owner.id, commit.commitId, [category(randomUUID(), '归档之后')]);
    const pushed = op(space, owner, {
      type: 'upload',
      register: null,
      taskId: branch.taskId,
      expectedHead: commit.commitId,
      commits: [serializeCommitExchangeRecord(late)]
    });
    await expect(pushed).rejects.toMatchObject({ code: 'state' });
  });

  it('讨论等同一变更请求在途的合并（变更请求行），接替等在途的合并（团队行）；合并提交之后两条都以 state 拒绝，不成死锁', async () => {
    const space = await workbench('none');
    const branch = await pushedBranch(space, owner);
    const pullId = randomUUID();
    const submitted = await space.bench.submit(owner.id, branch.taskId, pullId);
    const merge = await holdPlatform(database =>
      mergeTeamPull(
        contextOf(database, space.partition, owner.id),
        pullId,
        parseTeamMergeCommand({
          operationId: randomUUID(),
          candidateId: submitted.candidate.candidateId,
          expectedSourceHead: submitted.candidate.source,
          expectedTargetHead: submitted.candidate.target
        })
      )
    );
    const thread = op(space, reviewer, {
      type: 'thread',
      id: randomUUID(),
      prId: pullId,
      candidateId: null,
      recordId: null,
      field: null,
      body: '合并时的讨论',
      required: false,
      mentions: []
    });
    const succeed = op(space, owner, {
      type: 'succeed',
      id: randomUUID(),
      taskId: branch.taskId,
      expectedHead: branch.head,
      base: branch.base,
      commits: []
    });
    expect(await outcomeWithin(thread, 600)).toBe('pending');
    expect(await outcomeWithin(succeed, 600)).toBe('pending');
    await merge.commit();
    // 两条都等合并提交之后才裁决：变更请求已合并，讨论与接替都以 state 拒绝
    await expect(thread).rejects.toMatchObject({ code: 'state' });
    await expect(succeed).rejects.toMatchObject({ code: 'state' });
  });

  it('同一名成员的推送与调整权限：调整权限等在途的推送（成员行的共享锁），没有死锁', async () => {
    const space = await workbench();
    const branch = await pushedBranch(space, editor);
    const commit = space.bench.draft(editor.id, branch.head, [category(randomUUID(), '在途')]);
    const upload = await holdPlatform(database =>
      uploadTeamCommits(
        database,
        editor.id,
        parseTeamCommitUpload(space.partition, {
          operationId: randomUUID(),
          ref: `tasks/${branch.taskId}`,
          expectedHead: branch.head,
          commits: [serializeCommitExchangeRecord(commit)]
        }),
        { extension, regenerateOnPush: true }
      )
    );
    const demote = asMember(db.pool, admin, 'rx_team_set_permissions', {
      p_team_id: space.partition.teamId,
      p_user_id: editor.id,
      p_permissions: [...rolePresets.reviewer],
      p_expected_generation: await memberGeneration(db.pool, space.partition.teamId, editor.id)
    });
    expect(await outcomeWithin(demote, 600)).toBe('pending');
    await upload.commit();
    await expect(demote).resolves.toBeDefined();
  });
});

describe('阶段 C 收尾：接替过的分支的一键合并与压缩合并之后另存出的分支（D-45 第 1 项）', () => {
  /** 一键合并一条分支（经命令入口，主干保护为无需审核）。 */
  const mergeBranch = (space: Workbench, who: Identity, taskId: string, head: string, title: string) =>
    op(space, who, { type: 'merge_branch', taskId, title, description: '', expectedSource: head });
  /** 拒绝的错误（码与说明）。 */
  const refusal = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (error: { code?: string; message?: string }) => ({ code: error.code, message: error.message })
    );
  /** 新增分类的版本：在 `before` 之上新增一条。 */
  function addition(parent: string, before: Records, name: string) {
    const recordId = randomUUID();
    const after: Records = { ...before, [recordId]: categoryRecord(name) };
    const commit = taskCommit({
      id: randomUUID(),
      parent,
      authorId: owner.id,
      message: name,
      changes: diffAssets(before, after)
    });
    return { commit, after, recordId };
  }
  /** 接替：把 `content` 相对主干内容 `trunkContent` 的差异重放成主干头上的一个版本。 */
  async function succeed(space: Workbench, taskId: string, head: string, trunkContent: Records, content: Records) {
    const trunk = (await space.bench.head(adminTrunk)) as string;
    const replay = taskCommit({
      id: randomUUID(),
      parent: trunk,
      authorId: owner.id,
      message: '重放',
      changes: diffAssets(trunkContent, content)
    });
    const nextId = randomUUID();
    await op(space, owner, { type: 'succeed', id: nextId, taskId, expectedHead: head, base: trunk, commits: [replay] });
    return { nextId, head: replay.commitId };
  }
  const trunkNames = async (space: Workbench) =>
    (
      await rows<{ name: string }>(
        "SELECT fields->>'name' AS name FROM rx_team.records WHERE team_id = $1 AND app_id = $2 AND entity = 'AssetCategory'",
        scope(space)
      )
    )
      .map(row => row.name)
      .sort();

  it('接替过的分支一键合并：平台生成标识的 PR 拿到照现行算好的覆盖标注，合并写进主干', async () => {
    const space = await workbench('none');
    const branch = await pushedBranch(space, owner);
    const other = await pushedBranch(space, owner);
    await mergeBranch(space, owner, other.taskId, other.head, '先合并另一条');
    const trunkContent: Records = { [other.recordId]: categoryRecord(other.name) };
    const next = await succeed(space, branch.taskId, branch.head, trunkContent, {
      ...trunkContent,
      [branch.recordId]: categoryRecord(branch.name)
    });
    const merged = (await mergeBranch(space, owner, next.nextId, next.head, '合并接替的分支')) as {
      prId: string;
      candidateId: string;
      head: string;
    };
    expect(await space.bench.head(adminTrunk)).toBe(merged.head);
    expect(await trunkNames(space)).toEqual([branch.name, other.name].sort());
    expect(
      await rows(
        'SELECT overrides FROM admin_private.candidate_meta WHERE team_id = $1 AND app_id = $2 AND candidate_id = $3',
        [...scope(space), merged.candidateId]
      )
    ).toEqual([{ overrides: [] }]);
  });

  it('全栈用例的夹具 rewriteAsLegacyMerge：压缩合并版本改写成双父形状，压进去的分支版本成为它的侧枝、随它下发；不是压缩合并版本时什么都不改', async () => {
    const space = await workbench('none');
    const branch = await pushedBranch(space, owner);
    const merged = (await mergeBranch(space, owner, branch.taskId, branch.head, '合并分支')) as { head: string };
    const { teamId, appId } = space.partition;
    const download = () => pgReads(db.pool).download(owner, teamId, appId, { branch: adminTrunk }, null, 100);
    const root = branch.base;
    expect((await download()).commits.map(c => c.commitId)).toEqual([root, merged.head]);
    await rewriteAsLegacyMerge(db.pool, space.partition, merged.head, branch.head);
    expect(
      await rows(
        `SELECT c.kind, c.parent_ids, t.mainline_seq, t.candidate_id IS NOT NULL AS candidate
         FROM rx_team.commits c JOIN rx_team.trunk_commits t USING (team_id, app_id, commit_id)
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3`,
        [...scope(space), merged.head]
      )
    ).toEqual([{ kind: 'merge', parent_ids: [root, branch.head], mainline_seq: '1', candidate: true }]);
    const whole = await download();
    expect(whole.commits.map(c => c.commitId)).toEqual([root, branch.head, merged.head]);
    expect(checkCommitExchangeBatch(whole.commits)).toBeUndefined();
    // 再改一次：它已经不是压缩合并版本，以 invalid 拒绝，什么都不改
    await expect(rewriteAsLegacyMerge(db.pool, space.partition, merged.head, branch.head)).rejects.toMatchObject({
      code: 'invalid'
    });
    expect((await download()).commits).toEqual(whole.commits);
  });

  it('原分支压缩合并之后，另存出的分支推送与一键合并都以 ancestry 拒绝、写明出路，什么都不写；更新分支之后照常合并', async () => {
    const space = await workbench('none');
    const source = await pushedBranch(space, owner);
    const before: Records = { [source.recordId]: categoryRecord(source.name) };
    const fork = addition(source.head, before, '另存新增');
    const forkId = randomUUID();
    await op(space, owner, {
      type: 'fork',
      id: forkId,
      name: '另存',
      taskId: source.taskId,
      expectedHead: source.head,
      commits: [fork.commit]
    });
    await mergeBranch(space, owner, source.taskId, source.head, '合并原分支');
    const trunk = await space.bench.head(adminTrunk);
    const pulls = async () =>
      (
        await rows<{ n: string }>(
          'SELECT count(*) AS n FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND source_ref = $3',
          [...scope(space), `tasks/${forkId}`]
        )
      )[0].n;
    const expected = { code: 'ancestry', message: carriesMergedMessage };
    // 推送：版本链核对认出分支带着已压缩合并的版本，平台的表里没有新版本
    const more = addition(fork.commit.commitId, fork.after, '再推新增');
    expect(
      await refusal(
        op(space, owner, {
          type: 'upload',
          taskId: forkId,
          expectedHead: fork.commit.commitId,
          commits: [more.commit],
          register: null
        })
      )
    ).toEqual(expected);
    expect(
      await rows('SELECT 1 FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND commit_id = $3', [
        ...scope(space),
        more.commit.commitId
      ])
    ).toEqual([]);
    expect(await space.bench.head(`tasks/${forkId}`)).toBe(fork.commit.commitId);
    // 一键合并：平台生成候选时认出（already_merged），没有建出 PR，主干不动
    expect(await refusal(mergeBranch(space, owner, forkId, fork.commit.commitId, '合并另存'))).toEqual(expected);
    expect(await pulls()).toBe('0');
    expect(await space.bench.head(adminTrunk)).toBe(trunk);
    // 出路：更新分支（接替）把另存新增的那条重放到主干头上，接替的分支照常合并
    const next = await succeed(space, forkId, fork.commit.commitId, before, fork.after);
    await mergeBranch(space, owner, next.nextId, next.head, '合并接替的分支');
    expect(await trunkNames(space)).toEqual([source.name, '另存新增'].sort());
  });
});
