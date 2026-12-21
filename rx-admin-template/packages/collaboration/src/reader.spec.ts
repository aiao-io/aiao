import { TeamCommitError, type TeamPull } from '@aiao/rx-plugin-team';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { PlatformReads } from './platform-reads.js';
import { callsTo, instant, memoryPlatform, teamCandidate, teamPull, teamReview, teamWorkbench } from './platform-reads.testing.js';
import { readPageSize, supabaseReadSource, type Filter, type ReadSource, type RowQuery } from './read-source.js';
import { CollaborationReader } from './reader.js';
import { noticeOf, taskOf, type NoticeRow, type SucceededTaskRow } from './rows.js';

type Row = Record<string, unknown>;
/** 读取层不用平台入口的用例：碰到即抛。 */
const noPlatform = (): PlatformReads => {
  throw new Error('this read must not use the platform');
};
/**
 * 阶段 E2 起读取层不再读的上移视图与读取函数（ADMIN-US-290 AC#15，D-49）：它们的数据现在读平台（命令入口的 GET、版本历史读取函数、下载函数）与 Admin 附表的
 * 只读投影；内存来源碰到即抛，`reader.ts` 的源码里也不出现这些名字。
 */
const liftedReads = [
  'admin_prs',
  'admin_candidates',
  'admin_reviews',
  'admin_review_inbox',
  'admin_pr_page',
  'admin_commit_exchange',
  'admin_commit_path_page',
  'admin_commit_history',
  'admin_commit_lineage',
  'admin_commit_changes',
  'admin_commit_change_counts',
  'admin_shared_records',
  'admin_commits',
  'shared_records',
  'admin_shared'
];
const forbidLifted = (name: string) => {
  if (liftedReads.includes(name)) throw new Error(`the reader must not read the lifted ${name}`);
};
const matches = (row: Row, where: Readonly<Record<string, Filter>>) =>
  Object.entries(where).every(([column, filter]) =>
    'eq' in filter ? row[column] === filter.eq
    : 'in' in filter ? filter.in.includes(String(row[column]))
    : Number(row[column]) < filter.lt
  );
/** 两个字符串数组逐项相同。 */
const sameList = (value: unknown, expected: readonly unknown[]) =>
  Array.isArray(value) && value.length === expected.length && value.every((item, index) => item === expected[index]);
/**
 * 团队页两个窗口的读取函数（迁移 `202612090248_team_page_windows.sql`）的内存替身：与 SQL 同一个口径从投影行里按 seq 倒序取游标之前的
 * 一窗，并按同一份紧凑约定省去列——顶层为空的列、团队与应用；分支的所有者与正好只有当前所有者的两份名单；通知的收件人。
 * 分支按当前所有者（入参）取，通知只取调用者 `caller` 的。
 */
function windowFunctions(tables: Record<string, Row[]>, caller: string): Record<string, (args: Row) => unknown> {
  const page = (rows: readonly Row[], args: Row) =>
    rows
      .filter(row => args['p_before'] === null || Number(row['seq']) < Number(args['p_before']))
      .sort((a, b) => Number(b['seq']) - Number(a['seq']))
      .slice(0, Number(args['p_limit']));
  const compact = (row: Row, omitted: (key: string, value: unknown) => boolean) =>
    Object.fromEntries(
      Object.entries(row).filter(
        ([key, value]) =>
          value !== null && value !== undefined && !['team_id', 'app_id'].includes(key) && !omitted(key, value)
      )
    );
  return {
    admin_task_page: args =>
      page(
        (tables['admin_tasks'] ?? []).filter(row => row['owner_id'] === args['p_owner_id']),
        args
      ).map(row =>
        compact(
          row,
          (key, value) =>
            key === 'owner_id' ||
            ((key === 'past_owners' || key === 'version_authors') && sameList(value, [row['owner_id']]))
        )
      ),
    admin_notice_page: args =>
      page(
        (tables['admin_notifications'] ?? []).filter(row => row['user_id'] === caller),
        args
      ).map(row => compact(row, key => key === 'user_id'))
  };
}
/** 工作台的根版本（平台 `rx_team_commit_root` 交回的元数据）：团队页的 `root`。 */
const rootMeta = {
  commitId: 'root-1',
  parentIds: [],
  kind: 'baseline',
  message: 'baseline',
  authorId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  candidateId: null
};
/**
 * 内存里的只读投影：按与 PostgREST 相同的语义执行筛选、排序、偏移与条数上限（上限取 {@link readPageSize}），
 * 并记下每次查询（读取函数连同入参），用来断言读取的顺序、范围与分页。读取函数按名字给出固定结果；团队页三个窗口的读取函数缺省按
 * {@link windowFunctions} 从同一份投影行里取（通知的调用者为 `caller`）。
 */
function memorySource(
  tables: Record<string, Row[]>,
  functions: Record<string, (args: Row) => unknown> = {},
  caller = 'alice'
) {
  const queries: {
    view: string;
    query: RowQuery | { count: Readonly<Record<string, Filter>> };
    args?: Row;
  }[] = [];
  const answers: Record<string, (args: Row) => unknown> = {
    rx_team_commit_root: () => [rootMeta],
    ...windowFunctions(tables, caller),
    ...functions
  };
  const source: ReadSource = {
    async rows<T extends object>(view: string, query: RowQuery) {
      forbidLifted(view);
      queries.push({ view, query });
      let rows = (tables[view] ?? []).filter(row => matches(row, query.where));
      for (const [column, direction] of [...(query.order ?? [])].reverse())
        rows = [...rows].sort((a, b) => {
          const order = String(a[column]).localeCompare(String(b[column]), 'en', { numeric: true });
          return direction === 'asc' ? order : -order;
        });
      const offset = query.offset ?? 0;
      const limit = Math.min(query.limit ?? readPageSize, readPageSize);
      return rows
        .slice(offset, offset + limit)
        .map(row => Object.fromEntries(query.columns.map(c => [c, row[c]]))) as T[];
    },
    async count(view, where) {
      forbidLifted(view);
      queries.push({ view, query: { count: where } });
      return (tables[view] ?? []).filter(row => matches(row, where)).length;
    },
    async call<T>(fn: string, args: Readonly<Record<string, unknown>>) {
      forbidLifted(fn);
      queries.push({ view: fn, query: { columns: [], where: {} }, args: { ...args } });
      return (answers[fn]?.({ ...args }) ?? null) as T | null;
    }
  };
  return { source, queries };
}
/** 提交的元数据行（与平台读取函数交回的形状对应的蛇形写法，用例沿用它写夹具）。 */
interface CommitFixture {
  id: string;
  parent_ids: string[];
  kind: string;
  author_id: string | null;
  message: string;
  candidate_id: string | null;
  created_at: string;
}
/** 单元的一行（蛇形写法）。 */
type ChangeFixture = Row & { commit_id: string; entity_id: string };
/**
 * 平台版本历史读取函数的内存实现（ADMIN-US-290 阶段 E2，D-49 第 1 项）：`rx_team_commits` 按标识、`rx_team_commit_history` 沿第一父链
 * 走到终点（不含）或满一页、`rx_team_commit_lineage` 只穿过不带合并预览的 normal（含停下的那一个）、`rx_team_commit_changes` 按提交与
 * 实体 ID 筛、`rx_team_records` 交出主干头与记录（按实体 ID 筛，不分页）。
 */
function platformHistory(
  commits: readonly CommitFixture[],
  changes: readonly ChangeFixture[] = [],
  shared: { head: string; records: { record_id: string; entity: string; fields: Row }[] } = { head: '', records: [] }
): Record<string, (args: Row) => unknown> {
  const byId = new Map(commits.map(commit => [commit.id, commit]));
  const meta = (commit: CommitFixture) => ({
    commitId: commit.id,
    parentIds: commit.parent_ids,
    kind: commit.kind,
    message: commit.message,
    authorId: commit.author_id,
    createdAt: commit.created_at,
    candidateId: commit.candidate_id
  });
  return {
    rx_team_commits: args => (args['p_ids'] as string[]).flatMap(id => (byId.has(id) ? [meta(byId.get(id)!)] : [])),
    rx_team_commit_history: args => {
      const until = (args['p_until'] as string | null) ?? null;
      const limit = Number(args['p_limit']);
      const rows: CommitFixture[] = [];
      let cursor: string | null = String(args['p_from']);
      while (cursor !== null && cursor !== until && byId.has(cursor) && rows.length < limit) {
        rows.push(byId.get(cursor)!);
        cursor = byId.get(cursor)!.parent_ids[0] ?? null;
      }
      return { commits: rows.map(meta), more: rows.length === limit && cursor !== null && cursor !== until };
    },
    rx_team_commit_lineage: args => {
      const rows: CommitFixture[] = [];
      for (let cursor = byId.get(String(args['p_commit_id'])); cursor;) {
        rows.push(cursor);
        if (cursor.kind !== 'normal' || cursor.candidate_id !== null) break;
        cursor = byId.get(cursor.parent_ids[0] ?? '');
      }
      return rows.map(meta);
    },
    rx_team_commit_changes: args => {
      const entities = args['p_entity_ids'] as string[] | null;
      return (args['p_commit_ids'] as string[]).flatMap(id =>
        changes
          .filter(change => change.commit_id === id && (entities === null || entities.includes(change.entity_id)))
          .map(change => ({
            commitId: change.commit_id,
            unitId: change['unit_id'],
            transactionId: change['transaction_id'],
            namespace: change['namespace'],
            entity: change['entity'],
            entityId: change.entity_id,
            operation: change['operation'],
            patch: structuredClone(change['patch']),
            inversePatch: structuredClone(change['inverse_patch']),
            origin: change['origin']
          }))
      );
    },
    rx_team_records: args => {
      const entities = args['p_entity_ids'] as string[] | null;
      return {
        head: shared.head,
        more: false,
        records: shared.records
          .filter(record => entities === null || entities.includes(record.record_id))
          // 每次交回新的对象（同 PostgREST 每次解析出新的 JSON）：推导会就地改记录
          .map(record => ({
            namespace: 'assets',
            entity: record.entity,
            entityId: record.record_id,
            fields: structuredClone(record.fields)
          }))
      };
    }
  };
}
/** 某个读取函数被调用时的入参，按调用顺序。 */
const callsOf = (queries: ReturnType<typeof memorySource>['queries'], fn: string) =>
  queries.filter(entry => entry.view === fn).map(entry => entry.args);
const scope = { team_id: 'team', app_id: 'assets' };
const scopeFilter = { team_id: { eq: 'team' }, app_id: { eq: 'assets' } };
const workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
const workspaceRow = {
  ...scope,
  name: 'Team',
  head: 'merge-1',
  revision: '12',
  audit_count: '40'
};
const member = (user: string, seq: number, permissions = ['read', 'review']) => ({
  ...scope,
  user_id: user,
  email: `${user}@example.test`,
  permissions,
  generation: 1,
  seq
});
const task = (id: string, seq: number, owner = 'alice') => ({
  ...scope,
  id,
  name: id,
  owner_id: owner,
  base: `${id}-base`,
  origin_task_id: null,
  head: `${id}-head`,
  seq,
  succeeded_from: null,
  origin_base: null,
  succeeded_by: null,
  archived_at: null,
  deleted_at: null,
  state_revision: 0,
  state_changed_at: null,
  state_changed_by: null,
  past_owners: [owner],
  version_authors: [owner],
  transfer_to: null,
  transfer_by: null,
  transfer_at: null
});
/** Admin 附表 `pull_meta` 的投影行（`admin_pull_meta`）：订阅者缺省只有作者 alice。 */
const pullMeta = (id: string, subscribers = ['alice']) => ({ ...scope, id, candidate_id: null, subscribers });
/**
 * 预览的投影行（`admin_candidate_meta`，只读 Admin 的附表）：所属的变更请求加上 Admin 形状的冲突选择、冲突、检查、变更与覆盖标注（都为空）；`extra` 改
 * 其余的。候选在平台的列（基准、来源、目标、版本、批准归属、生成者与时间）是平台的候选，见 `teamCandidate`。
 */
const candidateMeta = (id: string, prId: string, seq: number, extra: Row = {}) => ({
  ...scope,
  id,
  pr_id: prId,
  resolutions: [],
  conflicts: [],
  checks: [],
  changes: [],
  overrides: [],
  seq,
  ...extra
});
/** Admin 附表 `review_meta` 的投影行（`admin_review_meta`）：审核标识、来源头、Admin 的审核修订号与阶段。 */
const reviewMeta = (prId: string, seq: number, id: string, source: string | null = 's') => ({
  ...scope,
  pr_id: prId,
  seq,
  id,
  source,
  revision: 1,
  stage_id: 'review'
});
/** 没有任何变更请求的平台入口。 */
const emptyPlatform = () => memoryPlatform().platform();
/** 上移命令里的四种状态：打开着的草稿与审核中、关闭、合并。 */
type Status = 'draft' | 'review' | 'closed' | 'merged';
/** 按 Admin 的状态写平台 PR：草稿与审核中都是打开着的，草稿另带 `draft`。 */
const pullOf = (id: string, order: number, taskId: string, status: Status, overrides: Partial<TeamPull> = {}) =>
  teamPull(id, taskId, order, {
    state: status === 'draft' || status === 'review' ? 'open' : status,
    ...(status === 'draft' && { draft: true as const }),
    ...overrides
  });
/** 详情里来源分支的两份审核资格名单（ADMIN-US-254）：缺省夹具里所有者 alice 也是唯一的版本作者。 */
const aliceBranch = { ownerId: 'alice', pastOwners: ['alice'], versionAuthors: ['alice'] };

describe('团队页只读取团队页需要的元数据，窗口外的不读', () => {
  it('先读工作区行，再并行读成员、邀请、最近的 PR、本人最近的任务与通知，最后按标识补读 PR 的来源任务', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [teamPull('pr-1', 'task-b', 1), teamPull('pr-2', 'task-a', 2), teamPull('pr-3', 'task-c', 3)]
    });
    const { source, queries } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('bob', 2), member('alice', 1, ['read', 'manage'])],
      admin_invitations: [],
      admin_pull_meta: [pullMeta('pr-1'), pullMeta('pr-2'), pullMeta('pr-3')],
      admin_tasks: [task('task-a', 1), task('task-b', 2, 'bob'), task('task-c', 3, 'carol'), task('task-d', 4)],
      admin_notifications: [
        {
          ...scope,
          id: 'n1',
          user_id: 'alice',
          pr_id: 'pr-1',
          thread_id: null,
          candidate_id: null,
          read: true,
          at: 1,
          seq: 1
        },
        {
          ...scope,
          id: 'n2',
          user_id: 'alice',
          pr_id: 'pr-1',
          thread_id: null,
          candidate_id: null,
          read: false,
          at: 2,
          seq: 2
        },
        {
          ...scope,
          id: 'n3',
          user_id: 'alice',
          pr_id: 'pr-2',
          thread_id: null,
          candidate_id: null,
          read: false,
          at: 3,
          seq: 3
        }
      ]
    });
    const reader = new CollaborationReader(() => source, platform);
    const team = await reader.team(workspace, 'alice', {
      prs: 2,
      tasks: 1,
      notices: 2,
      taskIds: ['task-a'],
      prIds: []
    });
    expect(queries[0]).toMatchObject({ view: 'admin_workspaces', query: { where: { team_id: { eq: 'team' } } } });
    // 工作区行不再带规则、数据模式版本与根：规则与数据模式版本读平台的 GET workbench，根读 rx_team_commit_root
    expect(queries[0].query).toMatchObject({
      columns: [
        'team_id',
        'app_id',
        'name',
        'head',
        'revision',
        'audit_count',
        'mainline_versions',
        'storage_bytes',
        'quota_versions',
        'quota_storage'
      ]
    });
    expect(callsOf(queries, 'rx_team_commit_root')).toEqual([{ p_team_id: 'team', p_app_id: 'assets' }]);
    expect(team).toMatchObject({
      revision: 12,
      head: 'merge-1',
      root: 'root-1',
      schemaVersion: 1,
      auditCount: 40,
      policy: { version: 2, stages: [{ id: 'review' }] },
      earlier: { prs: true, tasks: true }
    });
    expect(team.members.map(m => m.id)).toEqual(['alice', 'bob']);
    expect(team.members.every(m => m.active)).toBe(true);
    // 最近两个（按平台的更新时间）并回创建先后
    expect(team.prs.map(p => p.id)).toEqual(['pr-2', 'pr-3']);
    // 本人最近一个任务 task-d，加上窗口里 PR 的来源任务与必须带上的 task-a；更早的本人任务与无关的任务不读
    expect(team.tasks.map(t => t.id)).toEqual(['task-a', 'task-c', 'task-d']);
    expect(team.notices).toEqual({
      notices: [expect.objectContaining({ id: 'n2' }), expect.objectContaining({ id: 'n3' })],
      earlier: true,
      unread: 2
    });
    // PR 窗口经平台命令入口的 GET pull-page（只取窗口那么多，没有变更请求之外的读取）；分支与通知窗口经读取函数（迁移 202612090248）：
    // 各多取一条判断窗口之外还有没有；分支按当前所有者取
    expect(callsTo(calls, 'listPage')).toEqual([[{ limit: 2 }]]);
    expect(calls.map(call => call.method).sort()).toEqual(['listPage', 'workbench']);
    const args = { p_team_id: 'team', p_app_id: 'assets', p_before: null };
    expect(callsOf(queries, 'admin_task_page')).toEqual([{ ...args, p_owner_id: 'alice', p_limit: 2 }]);
    expect(callsOf(queries, 'admin_notice_page')).toEqual([{ ...args, p_limit: 3 }]);
    // Admin 附表只按标识取窗口里 PR 的订阅者；投影只用来按标识补读窗口之外的来源任务与给未读计数，不再经投影取窗口
    expect(
      queries.filter(entry => entry.view === 'admin_pull_meta').map(entry => (entry.query as RowQuery).where)
    ).toEqual([{ ...scopeFilter, id: { in: ['pr-2', 'pr-3'] } }]);
    const tasks = queries.filter(entry => entry.view === 'admin_tasks').map(entry => entry.query as RowQuery);
    expect(tasks.map(query => query.where)).toEqual([{ ...scopeFilter, id: { in: ['task-a', 'task-c'] } }]);
    expect(queries.filter(entry => entry.view === 'admin_notifications').map(entry => entry.query)).toEqual([
      { count: { ...scopeFilter, read: { eq: false } } }
    ]);
  });
  it('工作区行读不到（不是成员、被撤权或工作区不存在）即按无权访问处理', async () => {
    const reader = new CollaborationReader(() => memorySource({ admin_workspaces: [] }).source, noPlatform);
    await expect(
      reader.team(workspace, 'alice', { prs: 50, tasks: 50, notices: 50, taskIds: [], prIds: [] })
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reader.version(workspace)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('规则与数据模式版本读平台的 GET workbench（旧形状的阶段补全标识与前置，保留批准只在打开时带出），根版本读 rx_team_commit_root 并按工作台缓存', async () => {
    const window = { prs: 1, tasks: 1, notices: 1, taskIds: [], prIds: [] };
    const { platform, calls } = memoryPlatform({
      workbench: teamWorkbench({
        schema: { version: 7, entities: [] },
        policy: {
          stages: [
            { name: '一审', minimum: 1, reviewers: ['bob'] },
            { name: '二审', minimum: 2, reviewers: [] }
          ],
          keepApprovals: true
        },
        policyRevision: 5
      })
    });
    const { source, queries } = memorySource({ admin_workspaces: [workspaceRow], admin_members: [] });
    const reader = new CollaborationReader(() => source, platform);
    const first = await reader.team(workspace, 'alice', window);
    expect(first).toMatchObject({
      schemaVersion: 7,
      root: 'root-1',
      policy: {
        version: 5,
        keepApprovals: true,
        stages: [
          { id: '一审', name: '一审', minimum: 1, reviewers: ['bob'], after: [] },
          { id: '二审', name: '二审', minimum: 2, reviewers: [], after: ['一审'] }
        ]
      }
    });
    // 根不变，第二次刷新不再读；规则与数据模式版本每次都读（登记与改规则随时发生）
    await reader.team(workspace, 'alice', window);
    expect(callsOf(queries, 'rx_team_commit_root')).toHaveLength(1);
    expect(callsTo(calls, 'workbench')).toHaveLength(2);
    // 保留批准关着时不带这个键
    const closed = await new CollaborationReader(() => source, memoryPlatform().platform).team(
      workspace,
      'alice',
      window
    );
    expect(closed.policy).not.toHaveProperty('keepApprovals');
  });
  it('分区还没登记工作台、读不到根（不是可读成员）即按无权访问处理，工作台登记了却没有根版本是服务端不可用', async () => {
    const window = { prs: 1, tasks: 1, notices: 1, taskIds: [], prIds: [] };
    const tables = { admin_workspaces: [workspaceRow], admin_members: [] };
    const unregistered = new CollaborationReader(
      () => memorySource(tables).source,
      memoryPlatform({ workbench: null }).platform
    );
    await expect(unregistered.team(workspace, 'alice', window)).rejects.toMatchObject({ code: 'forbidden' });
    const unreadable = new CollaborationReader(
      () => memorySource(tables, { rx_team_commit_root: () => null }).source,
      emptyPlatform
    );
    await expect(unreadable.team(workspace, 'alice', window)).rejects.toMatchObject({ code: 'forbidden' });
    const rootless = new CollaborationReader(
      () => memorySource(tables, { rx_team_commit_root: () => [] }).source,
      emptyPlatform
    );
    await expect(rootless.team(workspace, 'alice', window)).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('全量读取按写入顺序的游标一页页接着读，直到不足一页，结果按写入顺序', async () => {
    const members = Array.from({ length: readPageSize + 3 }, (_, index) => member(`user-${index}`, index));
    const { source, queries } = memorySource({ admin_workspaces: [workspaceRow], admin_members: members });
    const reader = new CollaborationReader(() => source, emptyPlatform);
    const team = await reader.team(workspace, 'alice', { prs: 1, tasks: 1, notices: 1, taskIds: [], prIds: [] });
    expect(team.members.map(item => item.id)).toEqual(members.map(item => item.user_id));
    const pages = queries.filter(entry => entry.view === 'admin_members').map(entry => entry.query as RowQuery);
    expect(pages.map(query => [query.where['seq'], query.offset, query.limit])).toEqual([
      [undefined, undefined, readPageSize],
      [{ lt: 3 }, undefined, readPageSize]
    ]);
  });
  it('翻页期间有已读到的成员被移除（从成员投影里消失）时，其余成员一个不缺、一个不重', async () => {
    const members = Array.from({ length: readPageSize + 3 }, (_, index) => member(`user-${index}`, index));
    const tables = { admin_workspaces: [workspaceRow], admin_members: [...members] };
    const { source } = memorySource(tables);
    const rows = source.rows.bind(source);
    let removed: string | undefined;
    source.rows = async <T extends object>(view: string, query: RowQuery) => {
      const page = await rows<T>(view, query);
      if (view === 'admin_members' && removed === undefined)
        removed = String(tables.admin_members.splice(10, 1)[0].user_id);
      return page;
    };
    const team = await new CollaborationReader(() => source, emptyPlatform).team(workspace, 'alice', {
      prs: 1,
      tasks: 1,
      notices: 1,
      taskIds: [],
      prIds: []
    });
    const ids = team.members.map(item => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter(id => id !== removed)).toEqual(members.map(item => item.user_id).filter(id => id !== removed));
  });
  it('窗口超过一页时按平台的游标往前接着读，窗口外还有更早的变更请求才标记 earlier', async () => {
    const pulls = Array.from({ length: readPageSize + 5 }, (_, index) => teamPull(`pr-${index}`, 'task-a', index));
    for (const [window, earlier] of [
      [readPageSize + 2, true],
      [readPageSize + 5, false],
      [readPageSize + 50, false]
    ] as const) {
      const { platform, calls } = memoryPlatform({ pulls });
      const { source } = memorySource({
        admin_workspaces: [workspaceRow],
        admin_members: [],
        admin_invitations: [],
        admin_pull_meta: pulls.map(pull => pullMeta(pull.pullId)),
        admin_tasks: [task('task-a', 1)],
        admin_notifications: []
      });
      const team = await new CollaborationReader(() => source, platform).team(workspace, 'alice', {
        prs: window,
        tasks: 1,
        notices: 1,
        taskIds: [],
        prIds: []
      });
      const expected = pulls.slice(-Math.min(window, pulls.length)).map(item => item.pullId);
      expect(
        team.prs.map(item => item.id),
        String(window)
      ).toEqual(expected);
      expect(team.earlier.prs, String(window)).toBe(earlier);
      // 平台一页至多 100 个：翻满 5 页之后最后一页只取还差的个数；游标原样带回
      const queries = callsTo(calls, 'listPage').map(([query]) => query as { limit: number; cursor?: string });
      expect(
        queries.map(query => query.limit),
        String(window)
      ).toEqual([100, 100, 100, 100, 100, window - 500]);
      expect(queries[0]).not.toHaveProperty('cursor');
      expect(queries.slice(1).every(query => typeof query.cursor === 'string')).toBe(true);
    }
  });
  it('窗口之外也要带上的 PR 按标识补读、按创建先后并入，来源任务一并补读；已在窗口里的与重复的标识不再读，读不到的标识不报错', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [
        teamPull('pr-1', 'task-a', 1),
        teamPull('pr-2', 'task-b', 2),
        teamPull('pr-3', 'task-c', 3),
        teamPull('pr-4', 'task-c', 4)
      ]
    });
    const { source, queries } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('alice', 1)],
      admin_invitations: [],
      admin_pull_meta: ['pr-1', 'pr-2', 'pr-3', 'pr-4'].map(id => pullMeta(id)),
      admin_tasks: [task('task-a', 1, 'bob'), task('task-b', 2, 'bob'), task('task-c', 3, 'bob')],
      admin_notifications: []
    });
    const reader = new CollaborationReader(() => source, platform);
    // 「gone」已删除：平台里读不到（not_found），结果里没有它
    const team = await reader.team(workspace, 'alice', {
      prs: 2,
      tasks: 1,
      notices: 1,
      taskIds: [],
      prIds: ['pr-1', 'pr-4', 'gone', 'pr-1']
    });
    expect(team.prs.map(item => item.id)).toEqual(['pr-1', 'pr-3', 'pr-4']);
    expect(team.earlier.prs).toBe(true);
    expect(team.tasks.map(item => item.id)).toEqual(['task-a', 'task-c']);
    expect(callsTo(calls, 'read')).toEqual([['pr-1'], ['gone']]);
    expect(
      queries.filter(entry => entry.view === 'admin_pull_meta').map(entry => (entry.query as RowQuery).where)
    ).toEqual([{ ...scopeFilter, id: { in: ['pr-1', 'pr-3', 'pr-4'] } }]);
    calls.length = 0;
    const inWindow = await reader.team(workspace, 'alice', {
      prs: 2,
      tasks: 1,
      notices: 1,
      taskIds: [],
      prIds: ['pr-3']
    });
    expect(inWindow.prs.map(item => item.id)).toEqual(['pr-3', 'pr-4']);
    expect(callsTo(calls, 'read')).toEqual([]);
  });
  it('窗口的读取函数省去的列按约定还原（ADMIN-US-248 AC#1 团队页体积），变更请求按平台的字段与 Admin 附表拼成：模型与按投影行转出的逐项相同，空值、空说明、只有作者的订阅名单、只有所有者的两份名单、所有者与收件人都还原；不是缺省值的照原样', async () => {
    const pulls = [
      teamPull('plain', 'mine', 1),
      teamPull('busy', 'moved', 2, {
        authorId: 'bob',
        description: '说明\n第二行',
        revision: 4,
        candidateId: 'cand',
        autoMerge: { enabledBy: 'carol', generation: 3, sourceHead: 'moved-head', enabledAt: instant(9) }
      }),
      teamPull('quiet', 'mine', 3, { draft: true })
    ];
    const tasks = [
      task('mine', 1),
      {
        ...task('moved', 2),
        past_owners: ['alice', 'bob'],
        version_authors: ['bob'],
        succeeded_from: 'old',
        origin_base: 'root',
        succeeded_by: 'next',
        archived_at: '10',
        deleted_at: 20,
        state_revision: 4,
        state_changed_at: '30',
        state_changed_by: 'bob',
        transfer_to: 'carol',
        transfer_by: 'alice',
        transfer_at: '40'
      },
      { ...task('empty', 3), version_authors: [] }
    ];
    const notices = [
      {
        ...scope,
        id: 'n1',
        user_id: 'alice',
        pr_id: 'busy',
        thread_id: 't',
        candidate_id: 'cand',
        read: false,
        at: 5,
        kind: 'mentioned',
        details: { actorId: 'bob' },
        seq: 1
      },
      {
        ...scope,
        id: 'n2',
        user_id: 'alice',
        pr_id: null,
        thread_id: null,
        candidate_id: null,
        read: true,
        at: '6',
        kind: 'member-left',
        details: { userId: 'dan', email: 'd***@example.test', branches: 1, requests: 0, removedBy: null },
        seq: 2
      }
    ];
    const { platform } = memoryPlatform({ pulls, candidates: [teamCandidate('cand', 'busy')] });
    const { source } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('alice', 1)],
      admin_invitations: [],
      admin_pull_meta: [pullMeta('plain'), pullMeta('busy', ['bob', 'alice']), pullMeta('quiet', [])],
      admin_tasks: tasks,
      admin_notifications: notices
    });
    const team = await new CollaborationReader(() => source, platform).team(workspace, 'alice', {
      prs: 10,
      tasks: 10,
      notices: 10,
      taskIds: [],
      prIds: []
    });
    const base = { target: 'shared', candidateId: null, autoMerge: null, description: '' };
    expect(team.prs).toEqual([
      {
        ...base,
        id: 'plain',
        taskId: 'mine',
        authorId: 'alice',
        title: 'plain',
        status: 'review',
        revision: 1,
        subscribers: ['alice']
      },
      {
        ...base,
        id: 'busy',
        taskId: 'moved',
        authorId: 'bob',
        title: 'busy',
        description: '说明\n第二行',
        status: 'review',
        // 客户端读到的是平台 PR 的修订号（发命令时作预期值）
        revision: 4,
        candidateId: 'cand',
        subscribers: ['bob', 'alice'],
        autoMerge: { by: 'carol', generation: 3, source: 'moved-head' }
      },
      {
        ...base,
        id: 'quiet',
        taskId: 'mine',
        authorId: 'alice',
        title: 'quiet',
        status: 'draft',
        revision: 1,
        subscribers: []
      }
    ]);
    expect(team.tasks).toEqual(tasks.map(row => taskOf(row as SucceededTaskRow)));
    expect(team.notices.notices).toEqual(notices.map(row => noticeOf(row as NoticeRow)));
    // 详情原样带上：详情里的空值不当作省去的列
    expect(team.notices.notices[1].details).toHaveProperty('removedBy', null);
  });
  it('窗口的读取函数返回 NULL（不是成员或已被撤权）即按无权访问处理，不当作空窗口；平台入口拒绝同样按它的错误码换成协作错误', async () => {
    for (const fn of ['admin_task_page', 'admin_notice_page']) {
      const { source } = memorySource({ admin_workspaces: [workspaceRow] }, { [fn]: () => null });
      await expect(
        new CollaborationReader(() => source, emptyPlatform).team(workspace, 'alice', {
          prs: 1,
          tasks: 1,
          notices: 1,
          taskIds: [],
          prIds: []
        }),
        fn
      ).rejects.toMatchObject({ code: 'forbidden' });
    }
    const { source } = memorySource({}, { admin_notice_page: () => null });
    await expect(
      new CollaborationReader(() => source, noPlatform).notices(workspace, 'alice', 1)
    ).rejects.toMatchObject({
      code: 'forbidden'
    });
    // 平台命令入口的拒绝：没有登录是 unauthenticated，无权访问是 forbidden，其余（网关、服务端错误）是 unavailable
    for (const [failure, code] of [
      [new TeamCommitError('unauthenticated', '请登录'), 'unauthenticated'],
      [new TeamCommitError('forbidden', '不是成员'), 'forbidden'],
      [new TeamCommitError('internal', 'boom'), 'unavailable'],
      [new TeamCommitError('unavailable', '网关'), 'unavailable']
    ] as const) {
      const { platform } = memoryPlatform({ failures: { listPage: failure } });
      const { source } = memorySource({ admin_workspaces: [workspaceRow] });
      await expect(
        new CollaborationReader(() => source, platform).team(workspace, 'alice', {
          prs: 1,
          tasks: 1,
          notices: 1,
          taskIds: [],
          prIds: []
        }),
        failure.code
      ).rejects.toMatchObject({ code });
    }
  });
});

describe('列表上的「预览待刷新」（ADMIN-US-262 步骤三）', () => {
  it('团队页在同一窗里按标识向平台补读审核中变更请求当前预览的摘要（标识、分支版本、主干版本、策略修订、数据模式版本），不读 Admin 附表里的变更内容；没有预览的与不在审核中的不读', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [
        teamPull('reviewing', 'task-a', 1, { candidateId: 'cand-1' }),
        pullOf('draft', 2, 'task-a', 'draft', { candidateId: 'cand-2' }),
        teamPull('no-preview', 'task-a', 3)
      ],
      candidates: [teamCandidate('cand-1', 'reviewing'), teamCandidate('cand-2', 'draft')],
      // 候选的 GET 要把来源链整条重放一遍，重算不出来（candidate_inconsistent）就整条拒绝；摘要只要候选的头，读 PR 附带的当前候选就够，不走那一条
      failures: { candidate: new TeamCommitError('ancestry', '候选不一致', { problem: 'candidate_inconsistent' }) }
    });
    const { source, queries } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('alice', 1)],
      admin_invitations: [],
      admin_pull_meta: [pullMeta('reviewing'), pullMeta('draft'), pullMeta('no-preview')],
      admin_tasks: [task('task-a', 1)],
      admin_notifications: [],
      admin_candidate_meta: [
        candidateMeta('cand-1', 'reviewing', 1, { changes: [{ huge: true }] }),
        candidateMeta('cand-2', 'draft', 2)
      ]
    });
    const team = await new CollaborationReader(() => source, platform).team(workspace, 'alice', {
      prs: 10,
      tasks: 10,
      notices: 10,
      taskIds: [],
      prIds: []
    });
    expect(team.previews).toEqual({
      'cand-1': { id: 'cand-1', source: 'reviewing-source', target: 'merge-1', policyVersion: 2, schemaVersion: 1 }
    });
    // 摘要读平台读 PR 附带的当前候选（不重放候选的来源链），不读 Admin 的附表，只读审核中的 PR
    expect(queries.filter(entry => entry.view === 'admin_candidate_meta')).toEqual([]);
    expect(callsTo(calls, 'candidate')).toEqual([]);
    expect(callsTo(calls, 'read')).toEqual([['reviewing']]);
  });
  it('审核中的变更请求读不到当前合并预览：团队页按数据不一致拒绝，不当作没有预览', async () => {
    const { platform } = memoryPlatform({ pulls: [teamPull('reviewing', 'task-a', 1, { candidateId: 'cand-1' })] });
    const { source } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('alice', 1)],
      admin_invitations: [],
      admin_pull_meta: [pullMeta('reviewing')],
      admin_tasks: [task('task-a', 1)],
      admin_notifications: []
    });
    await expect(
      new CollaborationReader(() => source, platform).team(workspace, 'alice', {
        prs: 10,
        tasks: 10,
        notices: 10,
        taskIds: [],
        prIds: []
      })
    ).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('PR 详情与内容推导', () => {
  it('读取一个 PR 的候选、审核与讨论，按审批规则推导阻塞意见与阶段进度', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [teamPull('pr', 'task', 1, { candidateId: 'cand' })],
      candidates: [
        teamCandidate('old', 'pr', { source: 'old-source', approvalBase: 'cand', createdAt: instant(3) }),
        teamCandidate('cand', 'pr', { source: 's' })
      ],
      reviews: {
        pr: [
          teamReview(1, 'bob', 'approve', 'cand'),
          teamReview(2, 'carol', 'request_changes', 'cand'),
          // 已被移除的成员（不在团队页的成员里）的要求修改不再阻塞
          teamReview(3, 'dave', 'request_changes', 'cand')
        ]
      }
    });
    const { source, queries } = memorySource({
      admin_tasks: [task('task', 1)],
      admin_candidate_meta: [candidateMeta('old', 'pr', 1), candidateMeta('cand', 'pr', 2)],
      admin_review_meta: [reviewMeta('pr', 1, 'r1'), reviewMeta('pr', 2, 'r2'), reviewMeta('pr', 3, 'r3')],
      admin_threads: [
        {
          ...scope,
          id: 't',
          pr_id: 'pr',
          candidate_id: 'cand',
          record_id: null,
          field: null,
          required: true,
          resolved: false,
          resolved_candidate_id: null,
          revision: 1,
          seq: 1
        }
      ],
      admin_comments: [
        {
          ...scope,
          id: 'c2',
          thread_id: 't',
          pr_id: 'pr',
          author_id: 'bob',
          body: 'Second',
          deleted: false,
          revision: 0,
          at: 2,
          seq: 2
        },
        {
          ...scope,
          id: 'c1',
          thread_id: 't',
          pr_id: 'pr',
          author_id: 'alice',
          body: 'First',
          deleted: false,
          revision: 0,
          at: 1,
          seq: 1
        }
      ]
    });
    const reader = new CollaborationReader(() => source, platform);
    const members = [
      { id: 'alice', email: 'a', permissions: ['read', 'edit'] as const, generation: 1, active: true },
      { id: 'bob', email: 'b', permissions: ['read', 'review'] as const, generation: 1, active: true },
      { id: 'carol', email: 'c', permissions: ['read', 'review'] as const, generation: 1, active: true }
    ].map(item => ({ ...item, permissions: [...item.permissions] }));
    const request = {
      ...{ id: 'pr', taskId: 'task', authorId: 'alice', title: 'PR', description: '', target: 'shared' as const },
      status: 'review' as const,
      revision: 2,
      candidateId: 'cand',
      subscribers: [],
      autoMerge: null
    };
    const team = {
      members,
      policy: { version: 2, stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }] }
    };
    const detail = await reader.prDetail(workspace, request, team);
    // 候选的标识、冲突选择与检查读 Admin 附表的投影，在平台的列读平台的候选，不带变更
    expect(Object.keys(detail.candidates)).toEqual(['old', 'cand']);
    expect(detail.candidates['cand']).not.toHaveProperty('changes');
    expect(detail.candidates['cand']).toMatchObject({
      id: 'cand',
      prId: 'pr',
      source: 's',
      target: 'merge-1',
      policyVersion: 2,
      schemaVersion: 1,
      actorId: 'alice',
      at: Date.parse(instant(5)),
      resolutions: [],
      overrides: []
    });
    expect(detail.candidates['cand']).not.toHaveProperty('approvalBaseId');
    // 批准归属是别的候选时带上它（沿用批准）
    expect(detail.candidates['old']).toMatchObject({ source: 'old-source', approvalBaseId: 'cand' });
    // 审核：平台的结论、审核者与时间，附表的标识、来源头、审核修订号与阶段
    expect(detail.reviews[0]).toEqual({
      id: 'r1',
      source: 's',
      prId: 'pr',
      reviewerId: 'bob',
      candidateId: 'cand',
      stageId: 'review',
      decision: 'approve',
      generation: 1,
      revision: 1,
      reason: '',
      at: Date.parse(instant(1))
    });
    expect(detail.threads[0].comments.map(c => c.body)).toEqual(['First', 'Second']);
    expect(detail.governance).toEqual({
      prId: 'pr',
      blockers: [expect.objectContaining({ id: 'r2', reviewerId: 'carol' })],
      // 未解决的必须处理讨论按分支列出（ADMIN-US-262 AC#13）；都在这一条上，没有别的变更请求要写明
      threads: [{ id: 't', prId: 'pr' }],
      requests: [],
      // 计入各阶段的人由服务端按归入规则推导（ADMIN-US-263 AC#4）
      stages: [{ id: 'review', name: '审核', minimum: 1, approved: 1, complete: true, approverIds: ['bob'] }],
      // 来源分支的当前所有者与两份名单读自同一条分支投影（ADMIN-US-254）
      branch: aliceBranch
    });
    // 平台读一次这个 PR（审核记录与当前候选）；当前候选取自它，只有旧候选另读一次候选
    expect(callsTo(calls, 'read')).toEqual([['pr']]);
    expect(callsTo(calls, 'candidate')).toEqual([['pr', 'old', { limit: 1 }]]);
    // 候选与审核的附表按变更请求读，不读变更内容
    const metaColumns = queries
      .filter(entry => entry.view === 'admin_candidate_meta')
      .map(entry => (entry.query as RowQuery).columns);
    expect(metaColumns.every(columns => !columns.includes('changes'))).toBe(true);
  });
  it('拦截项按分支推导（ADMIN-US-262 步骤五，AC#13）：另读同一条分支上其余未合并的变更请求的审核记录与未解决的必须处理讨论，与这一条的按写入顺序合在一起判定，写明拦在哪一条上；已合并的与别的分支上的不读', async () => {
    const thread = (id: string, prId: string, required: boolean, resolved: boolean, seq: number) => ({
      ...scope,
      id,
      pr_id: prId,
      candidate_id: null,
      record_id: null,
      field: null,
      required,
      resolved,
      resolved_candidate_id: null,
      revision: 0,
      seq
    });
    const { platform, calls } = memoryPlatform({
      pulls: [
        pullOf('old', 1, 'task', 'merged'),
        pullOf('a', 2, 'task', 'closed', { title: '调价 A' }),
        pullOf('b', 3, 'task', 'review', { title: '调价 B' }),
        pullOf('x', 4, 'other', 'closed')
      ],
      reviews: {
        // 卡罗尔在 A 上退回修改、之后在 B 上批准：解除；鲍勃在 A 上退回修改：仍拦着，记在 A 上
        a: [teamReview(1, 'carol', 'request_changes', null), teamReview(2, 'bob', 'request_changes', null)],
        b: [teamReview(3, 'carol', 'approve', null)],
        old: [teamReview(4, 'carol', 'request_changes', null)],
        x: [teamReview(5, 'carol', 'request_changes', null)]
      }
    });
    const { source, queries } = memorySource({
      admin_tasks: [{ ...task('task', 1), name: '调价' }, task('other', 2)],
      admin_review_meta: [
        reviewMeta('a', 1, 'r1'),
        reviewMeta('a', 2, 'r2'),
        reviewMeta('b', 3, 'r3'),
        reviewMeta('old', 4, 'r4'),
        reviewMeta('x', 5, 'r5')
      ],
      admin_threads: [
        thread('t-a', 'a', true, false, 1),
        thread('t-a-done', 'a', true, true, 2),
        thread('t-old', 'old', true, false, 3),
        thread('t-x', 'x', true, false, 4),
        thread('t-b', 'b', false, false, 5)
      ]
    });
    const reader = new CollaborationReader(() => source, platform);
    const members = ['alice', 'bob', 'carol'].map(id => ({
      id,
      email: id,
      permissions: ['read', 'review'] as ('read' | 'review')[],
      generation: 1,
      active: true
    }));
    const detail = await reader.prDetail(
      workspace,
      {
        ...{ id: 'b', taskId: 'task', authorId: 'alice', title: '调价 B', description: '', target: 'shared' as const },
        status: 'review',
        revision: 1,
        candidateId: null,
        subscribers: [],
        autoMerge: null
      },
      { members, policy: { version: 2, stages: [] } }
    );
    expect(detail.governance).toEqual({
      prId: 'b',
      blockers: [expect.objectContaining({ id: 'r2', prId: 'a', reviewerId: 'bob' })],
      threads: [{ id: 't-a', prId: 'a' }],
      requests: [{ id: 'a', title: '调价 A', status: 'closed', taskId: 'task', branch: '调价' }],
      stages: [],
      branch: aliceBranch
    });
    // 这一条自己的审核记录与讨论照旧只有它的
    expect(detail.reviews.map(item => item.id)).toEqual(['r3']);
    expect(detail.threads.map(item => item.id)).toEqual(['t-b']);
    const where = (view: string) =>
      queries.filter(entry => entry.view === view).map(entry => (entry.query as RowQuery).where);
    // 分支上的变更请求按来源引用读平台；其余未合并的那一条（A）才读它的审核记录，已合并的与别的分支上的不读
    expect(callsTo(calls, 'listPage')).toEqual([[{ sourceRef: 'tasks/task', limit: 100 }]]);
    expect(callsTo(calls, 'read')).toEqual([['b'], ['a']]);
    expect(where('admin_review_meta')).toContainEqual(expect.objectContaining({ pr_id: { in: ['a'] } }));
    expect(where('admin_threads')).toContainEqual(
      expect.objectContaining({ pr_id: { in: ['a'] }, required: { eq: true }, resolved: { eq: false } })
    );
  });
  it('另存出的分支沿来源链推导（ADMIN-US-262 AC#14）：沿 origin_task_id 逐条读来源分支，另读来源分支名下的变更请求与其中未合并分支上各条的审核记录与未解决的必须处理讨论；拦截项写明在哪条分支的哪一条上；来源链上已合并的分支不参与、不读它的审核记录', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [
        pullOf('a', 1, 'task', 'review', { title: '调价 A' }),
        pullOf('m', 2, 'copy', 'merged', { title: '调价二 M' }),
        pullOf('c', 3, 'third', 'review', { title: '调价三 C' })
      ],
      reviews: {
        a: [teamReview(1, 'bob', 'request_changes', null)],
        m: [teamReview(2, 'carol', 'request_changes', null)]
      }
    });
    const { source, queries } = memorySource({
      // 「调价三」另存自「调价二」，「调价二」另存自「调价」；「调价二」已合并
      admin_tasks: [
        { ...task('task', 1), name: '调价' },
        { ...task('copy', 2), name: '调价二', origin_task_id: 'task' },
        { ...task('third', 3), name: '调价三', origin_task_id: 'copy' }
      ],
      admin_review_meta: [reviewMeta('a', 1, 'r1'), reviewMeta('m', 2, 'r2')],
      admin_threads: [
        {
          ...scope,
          id: 't-a',
          pr_id: 'a',
          candidate_id: null,
          record_id: null,
          field: null,
          required: true,
          resolved: false,
          resolved_candidate_id: null,
          revision: 0,
          seq: 1
        }
      ]
    });
    const reader = new CollaborationReader(() => source, platform);
    const members = ['alice', 'bob', 'carol'].map(id => ({
      id,
      email: id,
      permissions: ['read', 'review'] as ('read' | 'review')[],
      generation: 1,
      active: true
    }));
    const detail = await reader.prDetail(
      workspace,
      {
        ...{
          id: 'c',
          taskId: 'third',
          authorId: 'alice',
          title: '调价三 C',
          description: '',
          target: 'shared' as const
        },
        status: 'review',
        revision: 1,
        candidateId: null,
        subscribers: [],
        autoMerge: null
      },
      { members, policy: { version: 2, stages: [] } }
    );
    expect(detail.governance).toEqual({
      prId: 'c',
      blockers: [expect.objectContaining({ id: 'r1', prId: 'a', reviewerId: 'bob' })],
      threads: [{ id: 't-a', prId: 'a' }],
      requests: [{ id: 'a', title: '调价 A', status: 'review', taskId: 'task', branch: '调价' }],
      stages: [],
      branch: aliceBranch
    });
    const where = (view: string) =>
      queries.filter(entry => entry.view === view).map(entry => (entry.query as RowQuery).where);
    expect(where('admin_tasks').map(filter => filter['id'])).toEqual([{ eq: 'third' }, { eq: 'copy' }, { eq: 'task' }]);
    // 这条分支与来源链上每条分支各按来源引用读一次平台的变更请求；已合并的 M 不读它的审核记录
    expect(callsTo(calls, 'listPage').map(([query]) => (query as { sourceRef: string }).sourceRef)).toEqual([
      'tasks/third',
      'tasks/copy',
      'tasks/task'
    ]);
    expect(callsTo(calls, 'read')).toEqual([['c'], ['a']]);
    expect(where('admin_review_meta')).toContainEqual(expect.objectContaining({ pr_id: { in: ['a'] } }));
    expect(where('admin_review_meta')).not.toContainEqual(expect.objectContaining({ pr_id: { in: ['m', 'a'] } }));
  });
  it('接替分支沿 succeeded_from 推导（ADMIN-US-256，默认做法，待产品确认）：撤回之后更新分支，被接替分支名下已关闭的变更请求上仍生效的退回修改照样拦着接替分支上的变更请求，写明拦在哪条分支的哪一条上', async () => {
    const { platform } = memoryPlatform({
      pulls: [
        pullOf('a', 1, 'task', 'closed', { title: '调价 A' }),
        pullOf('n', 2, 'next', 'review', { title: '调价 N' })
      ],
      reviews: { a: [teamReview(1, 'bob', 'request_changes', null)] }
    });
    const { source, queries } = memorySource({
      admin_tasks: [
        { ...task('task', 1), name: '调价', succeeded_by: 'next' },
        { ...task('next', 2), name: '调价', succeeded_from: 'task', origin_base: 'root' }
      ],
      admin_review_meta: [reviewMeta('a', 1, 'r1')]
    });
    const members = ['alice', 'bob'].map(id => ({
      id,
      email: id,
      permissions: ['read', 'review'] as ('read' | 'review')[],
      generation: 1,
      active: true
    }));
    const detail = await new CollaborationReader(() => source, platform).prDetail(
      workspace,
      {
        ...{ id: 'n', taskId: 'next', authorId: 'alice', title: '调价 N', description: '' },
        target: 'shared',
        status: 'review',
        revision: 1,
        candidateId: null,
        subscribers: [],
        autoMerge: null
      },
      { members, policy: { version: 2, stages: [] } }
    );
    expect(detail.governance).toMatchObject({
      blockers: [expect.objectContaining({ id: 'r1', prId: 'a', reviewerId: 'bob' })],
      requests: [{ id: 'a', title: '调价 A', status: 'closed', taskId: 'task', branch: '调价' }]
    });
    const where = (view: string) =>
      queries
        .filter(entry => entry.view === view)
        .map(entry => entry.query as RowQuery)
        .map(query => query.where);
    expect(where('admin_tasks').map(filter => filter['id'])).toEqual([{ eq: 'next' }, { eq: 'task' }]);
  });
  it('分支行带出接替三列（ADMIN-US-256）：接替自、原起点与只读投影现算的被谁接替，团队页与全部分支的列表里都有', async () => {
    const rows = [
      { ...task('task-a', 1), succeeded_by: 'task-b' },
      { ...task('task-b', 2), succeeded_from: 'task-a', origin_base: 'root' }
    ];
    const { source, queries } = memorySource({ admin_workspaces: [workspaceRow], admin_tasks: rows });
    const reader = new CollaborationReader(() => source, emptyPlatform);
    const team = await reader.team(workspace, 'alice', { prs: 1, tasks: 2, notices: 1, taskIds: [], prIds: [] });
    expect(team.tasks).toEqual([
      expect.objectContaining({ id: 'task-a', succeededFrom: null, originBase: null, succeededBy: 'task-b' }),
      expect.objectContaining({ id: 'task-b', succeededFrom: 'task-a', originBase: 'root', succeededBy: null })
    ]);
    const branches = await reader.branches(workspace, { limit: 2, ids: [] });
    expect(branches.tasks.map(item => [item.id, item.succeededFrom, item.succeededBy])).toEqual([
      ['task-a', null, 'task-b'],
      ['task-b', 'task-a', null]
    ]);
    const columns = queries
      .filter(entry => entry.view === 'admin_tasks')
      .map(entry => (entry.query as RowQuery).columns);
    for (const list of columns)
      expect(list).toEqual(expect.arrayContaining(['succeeded_from', 'origin_base', 'succeeded_by']));
  });
  it('来源链深度上限 100 层（RV-01a239c809df74599b501219fa5b274d）：超过时读到第 100 条来源分支就停、不再逐级读下去，governance 写明来源链过长；正好 100 层照常读完、读到第 100 层上的拦截项；来源分支名下的变更请求按分支各读一次平台，每批至多 8 个并行', async () => {
    const members = ['alice', 'bob'].map(id => ({
      id,
      email: id,
      permissions: ['read', 'review'] as ('read' | 'review')[],
      generation: 1,
      active: true
    }));
    /** `level-0` 没有来源、名下是 A（有乙的退回修改），`level-i` 另存自 `level-(i-1)`；读最深那一层上 D 的详情。 */
    const deepest = async (depth: number) => {
      const fixture = memoryPlatform({
        pulls: [pullOf('a', 1, 'level-0', 'review', { title: '调价 A' }), pullOf('d', 2, `level-${depth}`, 'review')],
        reviews: { a: [teamReview(1, 'bob', 'request_changes', null)] }
      });
      // 记下同时在途的 pull-page 读取数
      let running = 0;
      let peak = 0;
      const listPage = fixture.platform().pulls.listPage;
      const platform = (): PlatformReads => ({
        ...fixture.platform(),
        pulls: {
          ...fixture.platform().pulls,
          async listPage(...args: Parameters<typeof listPage>) {
            peak = Math.max(peak, ++running);
            await Promise.resolve();
            try {
              return await listPage(...args);
            } finally {
              running--;
            }
          }
        }
      });
      const { source, queries } = memorySource({
        admin_tasks: Array.from({ length: depth + 1 }, (_, level) => ({
          ...task(`level-${level}`, level + 1),
          origin_task_id: level ? `level-${level - 1}` : null
        })),
        admin_review_meta: [reviewMeta('a', 1, 'r1')]
      });
      const detail = await new CollaborationReader(() => source, platform).prDetail(
        workspace,
        {
          ...{ id: 'd', taskId: `level-${depth}`, authorId: 'alice', title: '最深 D', description: '' },
          target: 'shared',
          status: 'review',
          revision: 1,
          candidateId: null,
          subscribers: [],
          autoMerge: null
        },
        { members, policy: { version: 2, stages: [] } }
      );
      const where = (view: string) =>
        queries.filter(entry => entry.view === view).map(entry => (entry.query as RowQuery).where);
      return { governance: detail.governance, where, calls: fixture.calls, peak: () => peak };
    };
    const atLimit = await deepest(100);
    expect(atLimit.governance).not.toHaveProperty('lineageTooLong');
    expect(atLimit.governance.requests).toEqual([
      { id: 'a', title: '调价 A', status: 'review', taskId: 'level-0', branch: 'level-0' }
    ]);
    expect(atLimit.governance.blockers).toEqual([expect.objectContaining({ id: 'r1', prId: 'a' })]);
    expect(atLimit.where('admin_tasks')).toHaveLength(101);
    // 这条分支一次、来源链上 100 条分支各一次；来源链上的分批并行，每批至多 8 个
    expect(callsTo(atLimit.calls, 'listPage')).toHaveLength(101);
    expect(atLimit.peak()).toBe(8);
    const over = await deepest(101);
    expect(over.governance).toMatchObject({ lineageTooLong: true, blockers: [], threads: [], requests: [] });
    expect(over.where('admin_tasks')).toHaveLength(101);
    expect(over.where('admin_tasks').map(filter => filter['id'])).not.toContainEqual({ eq: 'level-0' });
  });
  it('推导内容时核对共享头：服务端的共享头已不是手里的版本就按版本已变化拒绝，读取函数返回 NULL 即无权访问', async () => {
    const shared = vi.fn((args: Row) => ({
      head: 'merge-2',
      more: false,
      records:
        args['p_entity_ids'] === null ?
          [{ namespace: 'assets', entity: 'AssetCategory', entityId: 'a', fields: { name: 'A' } }]
        : []
    }));
    const reader = new CollaborationReader(() => memorySource({}, { rx_team_records: shared }).source, noPlatform);
    await expect(reader.records(workspace, 'merge-1')).rejects.toMatchObject({ code: 'stale' });
    await expect(reader.records(workspace, 'merge-2')).resolves.toEqual({
      head: 'merge-2',
      records: { a: { entity: 'AssetCategory', fields: { name: 'A' } } }
    });
    const denied = new CollaborationReader(() => memorySource({}).source, noPlatform);
    await expect(denied.records(workspace, 'merge-1')).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('提交内容由提交图推导：合并提交取共享头反向应用其后的合并，任务提交在锚点上正向应用任务变更', async () => {
    // 共享分支：根 r → 合并 m1（第二父 s1）→ 合并 m2（第二父 s2）；任务提交 t1 从 m1 起步
    const commit = (id: string, parents: string[], kind: string, author: string | null, candidate: string | null) => ({
      ...scope,
      id,
      parent_ids: parents,
      kind,
      author_id: author,
      message: id,
      candidate_id: candidate,
      created_at: '2026-11-18T00:00:00.000Z'
    });
    const commits = [
      commit('r', [], 'baseline', null, null),
      commit('m1', ['r', 's1'], 'merge', 'alice', 'k1'),
      commit('m2', ['m1', 's2'], 'merge', 'alice', 'k2'),
      commit('t1', ['m1'], 'normal', 'bob', null)
    ];
    const unit = { unit_id: 'u', transaction_id: null, origin: 'local', sequence: 0 };
    const changes = [
      {
        ...unit,
        commit_id: 'm2',
        namespace: 'assets',
        entity: 'AssetCategory',
        entity_id: 'a',
        operation: 'update',
        patch: { name: 'A2' },
        inverse_patch: { name: 'A1' }
      },
      {
        ...unit,
        commit_id: 't1',
        namespace: 'assets',
        entity: 'AssetCategory',
        entity_id: 'b',
        operation: 'insert',
        patch: { name: 'B' },
        inverse_patch: null
      }
    ];
    const { source } = memorySource(
      {},
      platformHistory(commits, changes, {
        head: 'm2',
        records: [{ record_id: 'a', entity: 'AssetCategory', fields: { name: 'A2' } }]
      })
    );
    const reader = new CollaborationReader(() => source, noPlatform);
    const shared = { head: 'm2', root: 'r' };
    await expect(reader.commit(workspace, shared, 'm1')).resolves.toMatchObject({
      id: 'm1',
      parentIds: ['r', 's1'],
      kind: 'merge',
      candidateId: 'k1',
      changes: [],
      records: { a: { entity: 'AssetCategory', fields: { name: 'A1' } } }
    });
    await expect(reader.commit(workspace, shared, 't1')).resolves.toMatchObject({
      id: 't1',
      authorId: 'bob',
      records: {
        a: { entity: 'AssetCategory', fields: { name: 'A1' } },
        b: { entity: 'AssetCategory', fields: { name: 'B' } }
      }
    });
    // 根的内容是空记录，不沿共享分支回退
    await expect(reader.commit(workspace, shared, 'r')).resolves.toMatchObject({ kind: 'baseline', records: {} });
    await expect(reader.commit(workspace, shared, 'missing')).rejects.toMatchObject({ code: 'not_found' });
  });
  it('压缩合并版本（单父 normal、带合并预览）按主干版本推导；分支血缘截断在它上面，读取函数不必交回更早的行（ADMIN-US-275）', async () => {
    // 主干：根 r → 升级前的合并 m1（第二父 s1）→ 压缩合并 q2（唯一的父 m1）；任务提交 t1 从 q2 起步
    const row = (id: string, parents: string[], kind: string, author: string | null, candidate: string | null) => ({
      ...scope,
      id,
      parent_ids: parents,
      kind,
      author_id: author,
      message: id,
      candidate_id: candidate,
      created_at: '2026-11-18T00:00:00.000Z'
    });
    const commits = [
      row('r', [], 'baseline', null, null),
      row('m1', ['r', 's1'], 'merge', 'alice', 'k1'),
      row('q2', ['m1'], 'normal', 'alice', 'k2'),
      row('t1', ['q2'], 'normal', 'bob', null)
    ];
    const unit = { unit_id: 'u', transaction_id: null, origin: 'local', sequence: 0 };
    const changes = [
      {
        ...unit,
        commit_id: 'q2',
        namespace: 'assets',
        entity: 'AssetCategory',
        entity_id: 'a',
        operation: 'update',
        patch: { name: 'A2' },
        inverse_patch: { name: 'A1' }
      },
      {
        ...unit,
        commit_id: 't1',
        namespace: 'assets',
        entity: 'AssetCategory',
        entity_id: 'b',
        operation: 'insert',
        patch: { name: 'B' },
        inverse_patch: null
      }
    ];
    const calls: string[] = [];
    const history = platformHistory(commits, changes, {
      head: 'q2',
      records: [{ record_id: 'a', entity: 'AssetCategory', fields: { name: 'A2' } }]
    });
    const { source } = memorySource(
      { admin_candidate_meta: [candidateMeta('k2', 'pr-2', 1)] },
      {
        ...history,
        rx_team_commit_lineage: args => {
          calls.push(String(args['p_commit_id']));
          return history['rx_team_commit_lineage'](args);
        }
      }
    );
    const reader = new CollaborationReader(() => source, noPlatform);
    const shared = { head: 'q2', root: 'r' };
    await expect(reader.commit(workspace, shared, 'q2')).resolves.toMatchObject({
      id: 'q2',
      parentIds: ['m1'],
      kind: 'normal',
      candidateId: 'k2',
      records: { a: { entity: 'AssetCategory', fields: { name: 'A2' } } }
    });
    await expect(reader.commit(workspace, shared, 'm1')).resolves.toMatchObject({
      kind: 'merge',
      records: { a: { entity: 'AssetCategory', fields: { name: 'A1' } } }
    });
    // 主干版本不走血缘；分支版本的血缘只有 t1 与锚点 q2
    expect(calls).toEqual([]);
    await expect(reader.commit(workspace, shared, 't1')).resolves.toMatchObject({
      records: {
        a: { entity: 'AssetCategory', fields: { name: 'A2' } },
        b: { entity: 'AssetCategory', fields: { name: 'B' } }
      }
    });
    expect(calls).toEqual(['t1']);
    expect(
      (history['rx_team_commit_lineage']({ p_commit_id: 't1' }) as { commitId: string }[]).map(link => link.commitId)
    ).toEqual(['t1', 'q2']);
    // 经合并预览找回变更请求
    await expect(reader.candidatePr(workspace, 'k2')).resolves.toBe('pr-2');
    await expect(reader.candidatePr(workspace, 'missing')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('审计、回执与数据模式', () => {
  it('审计按写入顺序从新到旧分页，游标不存在返回 not_found；回执只区分读得到与读不到', async () => {
    const events = Array.from({ length: 5 }, (_, index) => ({
      ...scope,
      id: `e${index}`,
      seq: index + 1,
      pr_id: index % 2 ? 'pr' : null,
      thread_id: null,
      details: { id: `e${index}`, actorId: 'alice', action: 'reply', operationId: `o${index}`, at: index, details: {} }
    }));
    // 审计含归档的事件：游标按投影 admin_audit_events 查（事件 ID → 写入顺序），各页经读取函数 admin_audit_page 读
    // （热表与归档表各自带上限地取再合并，每页读的行数只与页大小有关）；只读热表 admin_audit 会漏掉归档的事件
    const calls: Record<string, unknown>[] = [];
    const page = (args: Record<string, unknown>) => {
      calls.push(args);
      return events
        .filter(event => args['p_before'] === null || event.seq < Number(args['p_before']))
        .filter(event => args['p_pr_id'] === null || event.pr_id === args['p_pr_id'])
        .filter(event => args['p_thread_id'] === null || event.thread_id === args['p_thread_id'])
        .sort((a, b) => b.seq - a.seq)
        .slice(0, Number(args['p_limit']))
        .map(event => ({ id: event.id, seq: event.seq, details: event.details }));
    };
    const { source, queries } = memorySource(
      {
        admin_audit_events: events,
        admin_audit: events.slice(3),
        admin_receipts: [{ ...scope, operation_id: 'mine', result: { head: 'h' } }]
      },
      { admin_audit_page: page }
    );
    const { platform, calls: platformCalls } = memoryPlatform({ receipts: { 'pr-operation': { pullId: 'p' } } });
    const reader = new CollaborationReader(() => source, platform);
    expect((await reader.recentAudit(workspace)).map(event => event.id)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4']);
    const first = await reader.audit(workspace, { limit: 2 });
    expect(first.events.map(event => event.id)).toEqual(['e4', 'e3']);
    const second = await reader.audit(workspace, { limit: 2, before: first.nextBefore! });
    expect(second.events.map(event => event.id)).toEqual(['e2', 'e1']);
    expect((await reader.audit(workspace, { prId: 'pr' })).events.map(event => event.id)).toEqual(['e3', 'e1']);
    await expect(reader.audit(workspace, { before: 'missing' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(reader.audit(workspace, { limit: 101 })).rejects.toMatchObject({ code: 'invalid' });
    expect(new Set(queries.filter(query => query.view.startsWith('admin_audit')).map(query => query.view))).toEqual(
      new Set(['admin_audit_events', 'admin_audit_page'])
    );
    // 多取一条判断还有没有更早的；游标换成它的写入顺序交给读取函数
    // 动作与操作者两个筛选（ADMIN-US-259）总是带上，没有时为 null：读取函数只剩一个签名，按参数名调用
    const unfiltered = { p_pr_id: null, p_thread_id: null, p_actions: null, p_actor_id: null };
    expect(calls.slice(0, 3)).toEqual([
      { p_team_id: 'team', p_app_id: 'assets', p_before: null, p_limit: 50, ...unfiltered },
      { p_team_id: 'team', p_app_id: 'assets', p_before: null, p_limit: 3, ...unfiltered },
      { p_team_id: 'team', p_app_id: 'assets', p_before: 4, p_limit: 3, ...unfiltered }
    ]);
    // 读取函数对不可读的工作区返回 null：与经投影读取时一样，没有任何可见的事件
    const hidden = new CollaborationReader(() => memorySource({}, { admin_audit_page: () => null }).source, noPlatform);
    await expect(hidden.audit(workspace, { limit: 2 })).resolves.toEqual({ events: [], nextBefore: null });
    await expect(hidden.recentAudit(workspace)).resolves.toEqual([]);
    await expect(reader.receipt(workspace, 'mine')).resolves.toEqual({ status: 'accepted', value: { head: 'h' } });
    // Admin 自己命令的回执读 Admin 的投影，读到就不再问平台；数据 PR 命令的回执读平台命令入口
    expect(callsTo(platformCalls, 'receipt')).toEqual([]);
    await expect(reader.receipt(workspace, 'pr-operation')).resolves.toEqual({
      status: 'accepted',
      value: { pullId: 'p' }
    });
    await expect(reader.receipt(workspace, 'theirs')).resolves.toEqual({ status: 'unknown' });
    expect(callsTo(platformCalls, 'receipt')).toEqual([['pr-operation'], ['theirs']]);
    await expect(reader.schema(workspace, 1)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('审计按动作与操作者筛选（ADMIN-US-259 AC#4）：两项交给读取函数在服务端筛，游标照常；动作 1～32 个、标识格式不对或与变更请求、讨论的筛选同用即 invalid，不发请求', async () => {
    const actors = ['alice', 'bob'];
    const actions = ['task', 'invite', 'reply'];
    const events = Array.from({ length: 12 }, (_, index) => ({
      ...scope,
      id: `e${index}`,
      seq: index + 1,
      actor_id: actors[index % 2],
      action: actions[index % 3],
      details: {
        id: `e${index}`,
        actorId: actors[index % 2],
        action: actions[index % 3],
        operationId: `o${index}`,
        at: index,
        details: {}
      }
    }));
    const calls: Record<string, unknown>[] = [];
    const page = (args: Record<string, unknown>) => {
      calls.push(args);
      const wanted = args['p_actions'] as string[] | null;
      return events
        .filter(event => args['p_before'] === null || event.seq < Number(args['p_before']))
        .filter(event => wanted === null || wanted.includes(event.action))
        .filter(event => args['p_actor_id'] === null || event.actor_id === args['p_actor_id'])
        .sort((a, b) => b.seq - a.seq)
        .slice(0, Number(args['p_limit']))
        .map(event => ({ id: event.id, seq: event.seq, details: event.details }));
    };
    const { source, queries } = memorySource({ admin_audit_events: events }, { admin_audit_page: page });
    const reader = new CollaborationReader(() => source, noPlatform);
    const first = await reader.audit(workspace, { actions: ['task', 'invite'], actorId: 'alice', limit: 2 });
    // alice 写的是偶数号；task 是 3 的倍数号、invite 是除 3 余 1 的号：e10、e6、e4、e0
    expect(first.events.map(event => event.id)).toEqual(['e10', 'e6']);
    expect(calls.at(-1)).toEqual({
      p_team_id: 'team',
      p_app_id: 'assets',
      p_before: null,
      p_limit: 3,
      p_pr_id: null,
      p_thread_id: null,
      p_actions: ['task', 'invite'],
      p_actor_id: 'alice'
    });
    const second = await reader.audit(workspace, {
      actions: ['task', 'invite'],
      actorId: 'alice',
      limit: 2,
      before: first.nextBefore!
    });
    expect(second).toEqual({ events: [events[4].details, events[0].details], nextBefore: null });
    expect(calls.at(-1)).toMatchObject({ p_before: 7, p_actions: ['task', 'invite'], p_actor_id: 'alice' });
    expect((await reader.audit(workspace, { actorId: 'bob' })).events.map(event => event.id)).toEqual([
      'e11',
      'e9',
      'e7',
      'e5',
      'e3',
      'e1'
    ]);
    expect(calls.at(-1)).toMatchObject({ p_actions: null, p_actor_id: 'bob' });
    const sent = calls.length;
    const sentQueries = queries.length;
    for (const query of [
      { actions: [] },
      { actions: Array.from({ length: 33 }, (_, index) => `action_${index}`) },
      { actions: ['task', 'has space'] },
      { actions: ['__proto__'] },
      { actorId: '' },
      { actorId: 'x'.repeat(129) },
      { actions: ['task'], prId: 'pr' },
      { actorId: 'alice', threadId: 'thread' }
    ])
      await expect(reader.audit(workspace, query), JSON.stringify(query)).rejects.toMatchObject({ code: 'invalid' });
    expect(calls).toHaveLength(sent);
    expect(queries).toHaveLength(sentQueries);
    // 32 个动作与部署身份的操作者（ADMIN-US-248：deploy: 加运行标识）照常放行
    const many = Array.from({ length: 32 }, (_, index) => `action_${index}`);
    await expect(reader.audit(workspace, { actions: many, actorId: 'deploy:run-42' })).resolves.toEqual({
      events: [],
      nextBefore: null
    });
  });
});

describe('PostgREST 读取来源', () => {
  /** 真的 supabase-js 客户端，拦下它发出的请求：断言查询怎样落到 PostgREST 的 URL 上。 */
  function postgrest(response: (request: Request) => Response) {
    const requests: Request[] = [];
    // 关掉 supabase-js 对暂时性失败（503 等）的自动退避重试，失败用例才不必等几秒；生产客户端保留重试
    const client = createClient('https://project.supabase.test', 'public-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { retry: false },
      global: {
        fetch: async (input, init) => {
          const request = new Request(input, init);
          requests.push(request);
          return response(request);
        }
      }
    });
    return { source: supabaseReadSource(client), requests };
  }
  it('把筛选、排序、偏移、条数、计数与读取函数映射成 PostgREST 请求', async () => {
    const { source, requests } = postgrest(request =>
      request.method === 'HEAD' ?
        new Response(null, { status: 200, headers: { 'content-range': '0-0/7' } })
      : Response.json(request.url.includes('/rpc/') ? { head: null, records: [] } : [])
    );
    await source.rows('admin_tasks', {
      columns: ['id', 'seq'],
      where: { team_id: { eq: 'team' }, id: { in: ['a', 'b'] }, seq: { lt: 9 } },
      order: [['seq', 'desc']],
      limit: 51
    });
    await source.rows('admin_members', {
      columns: ['user_id'],
      where: {},
      order: [['seq', 'asc']],
      offset: 500,
      limit: 500
    });
    await expect(source.count('admin_notifications', { read: { eq: false } })).resolves.toBe(7);
    await source.call('admin_task_page', {
      p_team_id: 'team',
      p_app_id: 'assets',
      p_owner_id: 'alice',
      p_before: null,
      p_limit: 10
    });
    const [rows, paged, count, call] = requests;
    expect(decodeURIComponent(new URL(rows.url).search)).toBe(
      '?select=id,seq&team_id=eq.team&id=in.(a,b)&seq=lt.9&order=seq.desc&limit=51'
    );
    expect(decodeURIComponent(new URL(paged.url).search)).toBe('?select=user_id&order=seq.asc&offset=500&limit=500');
    expect(count.method).toBe('HEAD');
    expect(count.headers.get('prefer')).toContain('count=exact');
    expect(new URL(call.url).pathname).toBe('/rest/v1/rpc/admin_task_page');
    expect(await call.json()).toEqual({
      p_team_id: 'team',
      p_app_id: 'assets',
      p_owner_id: 'alice',
      p_before: null,
      p_limit: 10
    });
  });
  it('会话失效（401 或 JWT 错误）报 unauthenticated，其余失败报 unavailable，都不当作空结果', async () => {
    const statuses = [401, 400, 503];
    let index = 0;
    const { source } = postgrest(() => {
      const status = statuses[index++];
      return Response.json(
        { code: status === 400 ? 'PGRST303' : 'XX000', message: 'detail', details: null, hint: null },
        { status }
      );
    });
    const query = { columns: ['id'], where: {} };
    await expect(source.rows('admin_tasks', query)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(source.rows('admin_tasks', query)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(source.rows('admin_tasks', query)).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('成员名下进行中的分支与变更请求（ADMIN-US-241 移除成员的确认框）', () => {
  const owned = (id: string, seq: number, owner = 'dave', extra: Row = {}) => ({ ...task(id, seq, owner), ...extra });
  const request = (id: string, order: number, taskId: string, status: Status, author = 'dave') =>
    pullOf(id, order, taskId, status, { authorId: author });
  /** 平台里某条分支名下的变更请求，按来源引用读的次数与内容。 */
  const sourcesOf = (calls: ReturnType<typeof memoryPlatform>['calls']) =>
    callsTo(calls, 'listPage').map(([query]) => (query as { sourceRef: string }).sourceRef);

  it('名下进行中的分支是没有已合并变更请求的分支，进行中的变更请求是作者名下未送审或审核中的：已合并的分支不计入', async () => {
    const { platform } = memoryPlatform({
      pulls: [
        request('p1', 1, 't1', 'review'),
        request('p3', 2, 't3', 'merged'),
        request('p4', 3, 't4', 'review', 'erin')
      ]
    });
    const { source } = memorySource({
      admin_tasks: [
        owned('t1', 1),
        owned('t2', 2),
        owned('t3', 3),
        owned('t4', 4, 'erin'),
        owned('t5', 5, 'dave', { team_id: 'other-team' })
      ]
    });
    expect(await new CollaborationReader(() => source, platform).ownedWork(workspace, 'dave')).toEqual({
      branches: 2,
      requests: 1
    });
  });

  it('被关闭的变更请求不计入进行中，但它的分支没有合并就仍是进行中的分支；未送审的算进行中', async () => {
    const { platform } = memoryPlatform({
      pulls: [request('p1', 1, 't1', 'closed'), request('p2', 2, 't2', 'draft'), request('p3', 3, 't3', 'merged')]
    });
    const { source } = memorySource({ admin_tasks: [owned('t1', 1), owned('t2', 2), owned('t3', 3)] });
    expect(await new CollaborationReader(() => source, platform).ownedWork(workspace, 'dave')).toEqual({
      branches: 2,
      requests: 1
    });
  });

  it('已被接替的分支不计入进行中（ADMIN-US-256，同已合并是终态）：更新过两次只算接替到最后的一条，已被接替的不再按分支向平台核对是否合并', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [request('p1', 1, 't1', 'closed'), request('p2', 2, 'u2', 'merged')]
    });
    const { source, queries } = memorySource({
      admin_tasks: [
        owned('t1', 1, 'dave', { succeeded_by: 't2' }),
        owned('t2', 2, 'dave', { succeeded_from: 't1', succeeded_by: 't3' }),
        owned('t3', 3, 'dave', { succeeded_from: 't2' }),
        owned('u1', 4, 'dave', { succeeded_by: 'u2' }),
        owned('u2', 5, 'dave', { succeeded_from: 'u1' })
      ]
    });
    expect(await new CollaborationReader(() => source, platform).ownedWork(workspace, 'dave')).toEqual({
      branches: 1,
      requests: 0
    });
    const owners = queries.find(item => item.view === 'admin_tasks' && 'columns' in item.query);
    expect(owners?.query).toMatchObject({ columns: expect.arrayContaining(['id', 'seq', 'succeeded_by']) });
    expect(sourcesOf(calls)).toEqual(['tasks/t3', 'tasks/u2']);
  });

  it('没有分支也没有变更请求时两个数都是 0，不发多余的变更请求查询', async () => {
    const { platform, calls } = memoryPlatform();
    const { source } = memorySource({ admin_tasks: [] });
    expect(await new CollaborationReader(() => source, platform).ownedWork(workspace, 'dave')).toEqual({
      branches: 0,
      requests: 0
    });
    expect(calls).toEqual([]);
  });

  it('名下的分支超过一页时翻页读完，每条分支向平台读一次它名下的变更请求（分批并行，每批至多 8 个），合并计数', async () => {
    const total = readPageSize + 70;
    const tasks = Array.from({ length: total }, (_, index) => owned(`t${index}`, index + 1));
    const merged = [3, 60, 120, total - 1].map(index => request(`p${index}`, index + 1, `t${index}`, 'merged'));
    const fixture = memoryPlatform({ pulls: merged });
    let running = 0;
    let peak = 0;
    const platform = (): PlatformReads => ({
      ...fixture.platform(),
      pulls: {
        ...fixture.platform().pulls,
        async listPage(...args: Parameters<PlatformReads['pulls']['listPage']>) {
          peak = Math.max(peak, ++running);
          await Promise.resolve();
          try {
            return await fixture.platform().pulls.listPage(...args);
          } finally {
            running--;
          }
        }
      }
    });
    const { source } = memorySource({ admin_tasks: tasks });
    expect(await new CollaborationReader(() => source, platform).ownedWork(workspace, 'dave')).toEqual({
      branches: total - merged.length,
      requests: 0
    });
    expect(sourcesOf(fixture.calls)).toEqual(tasks.map(item => `tasks/${item['id']}`));
    expect(peak).toBe(8);
  });

  it('已归档与已删除的分支不计入进行中（ADMIN-US-253，与服务端退出时的口径相同）', async () => {
    const { source } = memorySource({
      admin_tasks: [
        owned('t1', 1),
        owned('t2', 2, 'dave', { archived_at: 1700000000000 }),
        owned('t3', 3, 'dave', { deleted_at: '1700000000000' }),
        owned('t4', 4, 'dave', { archived_at: 1700000000000, deleted_at: 1700000000001 })
      ]
    });
    expect(await new CollaborationReader(() => source, emptyPlatform).ownedWork(workspace, 'dave')).toEqual({
      branches: 1,
      requests: 0
    });
  });

  it('遗留的工作按同一口径读出行（ADMIN-US-254 AC#16）：进行中的分支与这些分支名下未送审、审核中的变更请求；已合并、已归档、已被接替的分支不列', async () => {
    const { platform } = memoryPlatform({
      pulls: [
        request('p1', 1, 't1', 'review', 'erin'),
        request('p2', 2, 't2', 'draft'),
        request('p3', 3, 't3', 'merged'),
        request('p5', 4, 't5', 'review', 'dave')
      ]
    });
    const { source, queries } = memorySource({
      admin_tasks: [
        owned('t1', 1),
        owned('t2', 2, 'dave', { archived_at: 1700000000000 }),
        owned('t3', 3),
        owned('t4', 4, 'dave', { succeeded_by: 't9' }),
        owned('t5', 5, 'erin')
      ],
      admin_pull_meta: [pullMeta('p1', ['erin']), pullMeta('p2', ['dave'])]
    });
    const found = await new CollaborationReader(() => source, platform).leftover(workspace, 'dave');
    expect(found.tasks.map(task => task.id)).toEqual(['t1']);
    expect(found.prs.map(pr => [pr.id, pr.status, pr.subscribers])).toEqual([
      ['p1', 'review', ['erin']],
      ['p2', 'draft', ['dave']]
    ]);
    expect(
      queries.filter(entry => entry.view === 'admin_pull_meta').map(entry => (entry.query as RowQuery).where)
    ).toEqual([{ ...scopeFilter, id: { in: ['p1', 'p2'] } }]);
  });

  it('变更请求按来源分支的当前所有者计、不按作者（ADMIN-US-254，C09）：移交来的分支上别人发起的变更请求计入，我发起、分支已移交走的不计入；不另发作者计数', async () => {
    const { platform } = memoryPlatform({
      pulls: [request('p1', 1, 't1', 'review', 'erin'), request('p2', 2, 't2', 'draft', 'dave')]
    });
    const { source, queries } = memorySource({ admin_tasks: [owned('t1', 1), owned('t2', 2, 'erin')] });
    expect(await new CollaborationReader(() => source, platform).ownedWork(workspace, 'dave')).toEqual({
      branches: 1,
      requests: 1
    });
    expect(queries.filter(item => 'count' in item.query)).toEqual([]);
  });
  it('进行中的变更请求数读平台里打开着的变更请求，翻页数完（ADMIN-US-243）', async () => {
    const pulls = [
      ...Array.from({ length: 130 }, (_, index) => request(`o${index}`, index, 't1', index % 2 ? 'draft' : 'review')),
      request('c', 200, 't1', 'closed'),
      request('m', 201, 't1', 'merged')
    ];
    const { platform, calls } = memoryPlatform({ pulls });
    const reader = new CollaborationReader(() => memorySource({}).source, platform);
    await expect(reader.openRequests(workspace)).resolves.toBe(130);
    expect(callsTo(calls, 'listPage').map(([query]) => query)).toEqual([
      { state: 'open', limit: 100 },
      { state: 'open', limit: 100, cursor: expect.any(String) }
    ]);
  });
});

describe('邀请预览（ADMIN-US-245）', () => {
  it('以令牌摘要调读取函数：入参只有团队、邀请标识与摘要（ADMIN-US-290 阶段 M 起不带应用），原样返回函数的结果；身份不满足时为 null', async () => {
    const joinable = {
      status: 'joinable',
      workbench: '资产工作台',
      inviter: 'admin@example.test',
      permissions: ['read', 'edit', 'comment'],
      expiresAt: 5000
    };
    const { source, queries } = memorySource(
      {},
      { admin_invitation_preview: args => (args['p_token_hash'] === 'digest' ? joinable : null) }
    );
    const reader = new CollaborationReader(() => source, noPlatform);
    expect(await reader.invitationPreview('team', 'invite', 'digest')).toEqual(joinable);
    expect(await reader.invitationPreview('team', 'invite', 'other')).toBeNull();
    expect(queries.map(item => item.view)).toEqual(['admin_invitation_preview', 'admin_invitation_preview']);
  });

  it('经 PostgREST 走 POST 的函数调用：参数在请求体里，不在请求地址里', async () => {
    const requests: { url: string; method: string; body: string }[] = [];
    const client = createClient('https://project.supabase.test', 'public-key', {
      global: {
        fetch: async (input, init) => {
          requests.push({ url: String(input), method: init?.method ?? 'GET', body: String(init?.body ?? '') });
          return new Response('{"status":"voided"}', { headers: { 'content-type': 'application/json' } });
        }
      }
    });
    const reader = new CollaborationReader(() => supabaseReadSource(client), noPlatform);
    expect(await reader.invitationPreview('team', 'invite', 'a'.repeat(64))).toEqual({ status: 'voided' });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST' });
    expect(requests[0].url).toBe('https://project.supabase.test/rest/v1/rpc/admin_invitation_preview');
    expect(JSON.parse(requests[0].body)).toEqual({
      p_team_id: 'team',
      p_invitation_id: 'invite',
      p_token_hash: 'a'.repeat(64)
    });
  });
});

describe('版本历史的读取（ADMIN-US-258）', () => {
  it('每个版本改了几条记录：按每批 100 个标识调平台的读取函数并合并，没有改动的版本不在结果里；读取函数返回 NULL 即无权访问', async () => {
    const calls: string[][] = [];
    const ids = Array.from({ length: 120 }, (_, index) => `c${index}`);
    const { source } = memorySource(
      {},
      {
        rx_team_commit_change_counts: args => {
          const batch = args['p_commit_ids'] as string[];
          calls.push(batch);
          return Object.fromEntries(batch.filter(id => id !== 'c7').map(id => [id, Number(id.slice(1)) % 3]));
        }
      }
    );
    const counts = await new CollaborationReader(() => source, noPlatform).changeCounts(workspace, [...ids, 'c1']);
    expect(calls.map(batch => batch.length)).toEqual([100, 20]);
    expect(counts.get('c5')).toBe(2);
    expect(counts.has('c7')).toBe(false);
    expect(counts.size).toBe(119);
    await expect(new CollaborationReader(() => source, noPlatform).changeCounts(workspace, [])).resolves.toEqual(
      new Map()
    );
    const denied = new CollaborationReader(() => memorySource({}).source, noPlatform);
    await expect(denied.changeCounts(workspace, ['c1'])).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('版本来自哪条分支：按合并预览标识读 Admin 附表里的变更请求，再向平台读已合并变更请求的标题与来源分支，最后读分支名称；读不到的不在结果里；合并之后不再变，读到就缓存', async () => {
    const { platform, calls } = memoryPlatform({
      // 最近合并的在前：pr-1 早于 pr-2、都已合并；pr-gone 在平台里读不到
      pulls: [
        pullOf('pr-1', 1, 'task-a', 'merged', { title: '调价' }),
        pullOf('pr-2', 2, 'task-b', 'merged', { title: '新增分类' })
      ]
    });
    const { source, queries } = memorySource({
      admin_candidate_meta: [
        candidateMeta('k1', 'pr-1', 1),
        candidateMeta('k2', 'pr-2', 2),
        candidateMeta('k3', 'pr-gone', 3)
      ],
      admin_tasks: [{ ...task('task-a', 1, 'bob'), name: '乙的调价' }]
    });
    const reader = new CollaborationReader(() => source, platform);
    const origins = await reader.versionOrigins(workspace, ['k1', 'k2', 'k3', 'k1']);
    expect(Object.fromEntries(origins)).toEqual({
      k1: { candidateId: 'k1', prId: 'pr-1', title: '调价', taskId: 'task-a', branch: '乙的调价' },
      k2: { candidateId: 'k2', prId: 'pr-2', title: '新增分类', taskId: 'task-b', branch: null }
    });
    expect(queries.map(query => query.view)).toEqual(['admin_candidate_meta', 'admin_tasks']);
    // 先翻一页已合并的列表就找到了前两个，翻不到的 pr-gone 按标识读（平台里不存在）
    expect(callsTo(calls, 'listPage')).toEqual([[{ state: 'merged', limit: 100 }]]);
    expect(callsTo(calls, 'read')).toEqual([['pr-gone']]);
    calls.length = 0;
    await reader.versionOrigins(workspace, ['k1', 'k2']);
    expect(calls).toEqual([]);
  });
  it('全部已登记的分支：按写入顺序读最近一窗、不按所有者过滤，窗口外的按标识补读', async () => {
    const { source, queries } = memorySource({
      admin_tasks: [task('a', 1, 'alice'), task('b', 2, 'bob'), task('c', 3, 'carol'), task('d', 4, 'alice')]
    });
    const branches = await new CollaborationReader(() => source, noPlatform).branches(workspace, {
      limit: 2,
      ids: ['a', 'd']
    });
    expect(branches.tasks.map(item => [item.id, item.ownerId])).toEqual([
      ['a', 'alice'],
      ['c', 'carol'],
      ['d', 'alice']
    ]);
    expect(branches.earlier).toBe(true);
    expect(queries.some(query => 'where' in query.query && 'owner_id' in query.query.where)).toBe(false);
  });
});

describe('分支管理的读取（ADMIN-US-253）', () => {
  it('分支投影带出归档时间、删除时间、状态修订号与最后变更：毫秒数，驱动读出的字符串同样换成数字；从未变化为 null', async () => {
    const { source, queries } = memorySource({
      admin_tasks: [
        {
          ...task('a', 1),
          archived_at: '1700000000000',
          deleted_at: 1700000000500,
          state_revision: 3,
          state_changed_at: '1700000000500',
          state_changed_by: 'alice'
        },
        task('b', 2)
      ]
    });
    const branches = await new CollaborationReader(() => source, noPlatform).branches(workspace, {
      limit: 10,
      ids: []
    });
    expect(branches.tasks[0]).toMatchObject({
      id: 'a',
      archivedAt: 1700000000000,
      deletedAt: 1700000000500,
      stateRevision: 3,
      stateChangedAt: 1700000000500,
      stateChangedBy: 'alice'
    });
    expect(branches.tasks[1]).toMatchObject({
      id: 'b',
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null
    });
    const read = queries.find(item => item.view === 'admin_tasks');
    expect(read?.query).toMatchObject({
      columns: expect.arrayContaining([
        'archived_at',
        'deleted_at',
        'state_revision',
        'state_changed_at',
        'state_changed_by'
      ])
    });
  });

  it('分支概览：按每批 50 个标识调读取函数 admin_branch_overview 并合并（同一标识只问一次），名下最近一条变更请求（按创建先后）向平台按来源引用读；不认识的标识不在结果里；读取函数返回 NULL 即无权访问', async () => {
    const calls: Record<string, unknown>[] = [];
    const ids = Array.from({ length: 120 }, (_, index) => `t${index}`);
    const { platform, calls: platformCalls } = memoryPlatform({
      pulls: [
        pullOf('old', 1, 't1', 'closed', { title: '旧的' }),
        pullOf('pr-1', 2, 't1', 'review', { title: '调价' }),
        // 最近更新的不是最近创建的：名下最近一条按创建先后
        pullOf('older', 3, 't2', 'merged', { title: '先建的', updatedAt: instant(90) }),
        pullOf('newer', 4, 't2', 'draft', { title: '后建的' })
      ]
    });
    const { source } = memorySource(
      {},
      {
        admin_branch_overview: args => {
          calls.push(args);
          const batch = args['p_task_ids'] as string[];
          return Object.fromEntries(
            batch
              .filter(id => id !== 't7')
              .map(id => [
                id,
                {
                  ahead: Number(id.slice(1)) % 3,
                  behind: id === 't5' ? 101 : 0,
                  pushedAt: id === 't0' ? null : '2026-12-04T10:00:00.000Z'
                }
              ])
          );
        }
      }
    );
    const reader = new CollaborationReader(() => source, platform);
    const overview = await reader.branchOverview(workspace, [...ids, 't1']);
    expect(calls.map(args => (args['p_task_ids'] as string[]).length)).toEqual([50, 50, 20]);
    expect(calls.every(args => args['p_team_id'] === 'team' && args['p_app_id'] === 'assets')).toBe(true);
    expect(overview.size).toBe(119);
    expect(overview.has('t7')).toBe(false);
    expect(overview.get('t1')).toEqual({
      ahead: 1,
      behind: 0,
      pushedAt: '2026-12-04T10:00:00.000Z',
      request: { id: 'pr-1', title: '调价', status: 'review' }
    });
    expect(overview.get('t2')).toMatchObject({ request: { id: 'newer', title: '后建的', status: 'draft' } });
    expect(overview.get('t5')).toMatchObject({ behind: 101 });
    expect(overview.get('t0')).toMatchObject({ ahead: 0, pushedAt: null, request: null });
    // 只为读得到的分支问平台
    expect(callsTo(platformCalls, 'listPage')).toHaveLength(119);
    await expect(reader.branchOverview(workspace, [])).resolves.toEqual(new Map());
    expect(calls).toHaveLength(3);
    const denied = new CollaborationReader(() => memorySource({}).source, emptyPlatform);
    await expect(denied.branchOverview(workspace, ['t1'])).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('团队分支的查看改动（ADMIN-US-254 AC#1）', () => {
  /** 主干 r → m1（分类 a）；分支从 m1 起步，t1 新增分类 b，t2…t205 逐个改它的名称，t205 另改 a 的名称。 */
  function branchFixture() {
    const link = (id: string, parent: string | null, kind = 'normal') => ({
      id,
      parent_id: parent,
      kind,
      candidate_id: null
    });
    const links: Record<string, ReturnType<typeof link>> = {
      r: link('r', null, 'baseline'),
      m1: link('m1', 'r', 'merge')
    };
    const tasks = Array.from({ length: 205 }, (_, index) => `t${index + 1}`);
    tasks.forEach((id, index) => (links[id] = link(id, index ? tasks[index - 1] : 'm1')));
    const unit = { unit_id: 'u', transaction_id: null, origin: 'local', sequence: 0, namespace: 'assets' };
    const changes = tasks.map((id, index) => ({
      ...unit,
      commit_id: id,
      entity: 'AssetCategory',
      entity_id: 'b',
      operation: index ? 'update' : 'insert',
      patch: { name: `B${index + 1}` },
      inverse_patch: index ? { name: `B${index}` } : null
    }));
    changes.push({
      ...unit,
      commit_id: 't205',
      sequence: 1,
      entity: 'AssetCategory',
      entity_id: 'a',
      operation: 'update',
      patch: { name: 'A2' },
      inverse_patch: { name: 'A1' }
    });
    const pages: Row[] = [];
    const commits = Object.values(links).map(row => ({
      id: row.id,
      parent_ids: row.parent_id === null ? [] : [row.parent_id],
      kind: row.kind,
      author_id: null,
      message: row.id,
      candidate_id: row.candidate_id,
      created_at: '2026-11-18T00:00:00.000Z'
    }));
    const history = platformHistory(commits, changes, {
      head: 'm1',
      records: [{ record_id: 'a', entity: 'AssetCategory', fields: { name: 'A1' } }]
    });
    const { source, queries } = memorySource(
      {},
      {
        ...history,
        // 按页读：从 p_from 沿第一父走到 p_until（不含）或满 p_limit 个
        rx_team_commit_history: args => {
          pages.push(args);
          return history['rx_team_commit_history'](args);
        }
      }
    );
    return { source, queries, pages };
  }

  it('分支自己的版本链按页读（平台的 rx_team_commit_history，每页至多 100 个版本），给出起点到分支头的净改动；不调用不限长度的 admin_commit_path', async () => {
    const { source, queries, pages } = branchFixture();
    const reader = new CollaborationReader(() => source, noPlatform);
    const diff = await reader.branchChanges(workspace, { head: 'm1', root: 'r' }, { base: 'm1', head: 't205' });
    expect(diff).toEqual({
      before: { a: { entity: 'AssetCategory', fields: { name: 'A1' } } },
      after: {
        a: { entity: 'AssetCategory', fields: { name: 'A2' } },
        b: { entity: 'AssetCategory', fields: { name: 'B205' } }
      },
      changed: 2
    });
    expect(pages.every(page => page['p_limit'] === 100)).toBe(true);
    // 净改动与分支头的内容各沿分支读一遍：205 个版本各读三页
    expect(pages.filter(page => page['p_until'] === 'm1').map(page => page['p_from'])).toEqual([
      't205',
      't105',
      't5',
      't205',
      't105',
      't5'
    ]);
    expect(queries.some(query => query.view === 'admin_commit_path')).toBe(false);
  });

  it('浏览器读版本链全部按页读：两个版本的对比等其余读取也不调用整段读取的 admin_commit_path（迁移已把它收回），每页至多 100 个版本，结果与查看改动相同', async () => {
    const { source, queries, pages } = branchFixture();
    const reader = new CollaborationReader(() => source, noPlatform);
    const shared = { head: 'm1', root: 'r' };
    const branch = await reader.branchChanges(workspace, shared, { base: 'm1', head: 't205' });
    pages.length = 0;
    queries.length = 0;
    await expect(reader.compare(workspace, shared, { older: 'm1', newer: 't205', base: 'm1' })).resolves.toEqual(
      branch
    );
    // 205 个版本、每页 100 个：净改动与分支头的内容各沿分支读三页
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(pages.every(page => page['p_limit'] === 100)).toBe(true);
    expect(queries.some(query => query.view === 'admin_commit_path')).toBe(false);
  });

  it('分支在起点之后还没有版本时不发请求；读取函数返回 NULL 即无权访问', async () => {
    const { source, queries } = branchFixture();
    await expect(
      new CollaborationReader(() => source, noPlatform).branchChanges(
        workspace,
        { head: 'm1', root: 'r' },
        { base: 'm1', head: 'm1' }
      )
    ).resolves.toEqual({ before: {}, after: {}, changed: 0 });
    expect(queries).toEqual([]);
    const denied = new CollaborationReader(() => memorySource({}).source, noPlatform);
    await expect(
      denied.branchChanges(workspace, { head: 'm1', root: 'r' }, { base: 'm1', head: 't1' })
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('变更请求分页读取（ADMIN-US-265「我发起的」「全部」）', () => {
  it('经平台命令入口的 pull-page 从新到旧（按更新时间）分页：游标是平台交回的、原样带回；按作者筛选交给平台；订阅者按标识取 Admin 附表', async () => {
    const pulls = [
      teamPull('a1', 't1', 1),
      teamPull('b1', 't2', 2, { authorId: 'bob' }),
      pullOf('a2', 3, 't3', 'merged'),
      teamPull('a3', 't4', 4)
    ];
    const { platform, calls } = memoryPlatform({ pulls });
    const { source, queries } = memorySource({
      admin_pull_meta: pulls.map(pull => pullMeta(pull.pullId, pull.pullId === 'a3' ? ['alice', 'bob'] : ['alice']))
    });
    const reader = new CollaborationReader(() => source, platform);
    const first = await reader.prPage(workspace, { authorId: 'alice', before: null, limit: 2 });
    expect(first.prs.map(item => item.id)).toEqual(['a3', 'a2']);
    expect(first.prs[0]).toMatchObject({ subscribers: ['alice', 'bob'], revision: 1 });
    expect(first.prs[1]).toMatchObject({ status: 'merged', authorId: 'alice', taskId: 't3' });
    expect(first.nextBefore).toBe(`${instant(3)}~a2`);
    const second = await reader.prPage(workspace, { authorId: 'alice', before: first.nextBefore, limit: 2 });
    expect(second.nextBefore).toBeNull();
    expect(second.prs.map(item => item.id)).toEqual(['a1']);
    const all = await reader.prPage(workspace, { authorId: null, before: null, limit: 50 });
    expect(all.prs.map(item => item.id)).toEqual(['a3', 'a2', 'b1', 'a1']);
    expect(callsTo(calls, 'listPage')).toEqual([
      [{ authorId: 'alice', limit: 2 }],
      [{ authorId: 'alice', cursor: `${instant(3)}~a2`, limit: 2 }],
      [{ limit: 50 }]
    ]);
    // 只读订阅者的附表，不读团队页的投影
    expect(new Set(queries.map(query => query.view))).toEqual(new Set(['admin_pull_meta']));
  });

  it('每页 1～100 条，超出即 invalid、不发请求；平台拒绝（不是成员）即无权访问', async () => {
    const { platform, calls } = memoryPlatform();
    const reader = new CollaborationReader(() => memorySource({}).source, platform);
    await expect(reader.prPage(workspace, { authorId: null, before: null, limit: 101 })).rejects.toMatchObject({
      code: 'invalid'
    });
    await expect(reader.prPage(workspace, { authorId: null, before: null, limit: 0 })).rejects.toMatchObject({
      code: 'invalid'
    });
    expect(calls).toEqual([]);
    const denied = memoryPlatform({ failures: { listPage: new TeamCommitError('forbidden', '不是成员') } });
    await expect(
      new CollaborationReader(() => memorySource({}).source, denied.platform).prPage(workspace, {
        authorId: null,
        before: null,
        limit: 10
      })
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('平台入口上的其余读取（ADMIN-US-290 阶段 E2，D-49）', () => {
  it('待我审核：读平台的收件箱，按创建先后交回标识', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [teamPull('p1', 't', 1), teamPull('p2', 't', 2), teamPull('p3', 't', 3, { updatedAt: instant(50) })],
      // 平台按更新时间新的在前交回
      inbox: ['p3', 'p2', 'p1']
    });
    await expect(
      new CollaborationReader(() => memorySource({}).source, platform).reviewInbox(workspace)
    ).resolves.toEqual(['p1', 'p2', 'p3']);
    expect(callsTo(calls, 'inbox')).toEqual([[]]);
  });

  it('候选的完整内容：冲突选择、检查、覆盖标注与存储的变更读 Admin 附表的投影，基准、来源、目标、版本、生成者与时间读平台的候选；不存在的候选 not_found', async () => {
    const { platform, calls } = memoryPlatform({
      pulls: [teamPull('pr', 'task', 1)],
      candidates: [teamCandidate('cand', 'pr', { source: 'branch-head', target: 'm1', createdBy: 'bob' })]
    });
    const commits = platformHistory(
      [
        {
          id: 'm1',
          parent_ids: [],
          kind: 'baseline',
          author_id: null,
          message: 'm1',
          candidate_id: null,
          created_at: '2026-11-18T00:00:00.000Z'
        }
      ],
      [],
      { head: 'm1', records: [] }
    );
    const { source, queries } = memorySource(
      {
        admin_candidate_meta: [
          candidateMeta('cand', 'pr', 1, { checks: [{ recordId: 'a', field: 'name', message: '必填' }] })
        ]
      },
      commits
    );
    const reader = new CollaborationReader(() => source, platform);
    const found = await reader.candidate(workspace, { head: 'm1', root: 'm1' }, 'cand');
    expect(found).toMatchObject({
      id: 'cand',
      prId: 'pr',
      source: 'branch-head',
      target: 'm1',
      actorId: 'bob',
      checks: [{ recordId: 'a', field: 'name', message: '必填' }]
    });
    expect(queries.find(entry => entry.view === 'admin_candidate_meta')?.query).toMatchObject({
      columns: expect.arrayContaining(['changes', 'pr_id'])
    });
    expect(callsTo(calls, 'candidate')).toEqual([['pr', 'cand', { limit: 1 }]]);
    await expect(reader.candidate(workspace, { head: 'm1', root: 'm1' }, 'missing')).rejects.toMatchObject({
      code: 'not_found'
    });
  });

  it('提交下发：分支按引用、一页条数 1～100，已知提交从后往前试作 afterCommitId（不在第一父链上的被忽略、都不在就从根开始），记录原样交回；分支不存在 not_found', async () => {
    const page = { head: 'h2', more: true, remaining: 7, commits: [] };
    const requests: unknown[] = [];
    const { platform } = memoryPlatform({
      download: request => {
        requests.push(request);
        if (request.afterCommitId?.startsWith('stranger')) throw new TeamCommitError('ancestry', '不在第一父链上');
        return request.ref === 'tasks/gone' ? { head: null, more: false, remaining: 0, commits: [] } : page;
      }
    });
    const reader = new CollaborationReader(() => memorySource({}).source, platform);
    await expect(reader.exchange(workspace, { branch: 'shared' }, ['k0', 'k1'])).resolves.toEqual(page);
    await expect(reader.exchange(workspace, { taskId: 't1' }, [], 10)).resolves.toEqual(page);
    expect(requests).toEqual([
      { ref: 'shared', afterCommitId: 'k1', limit: 100 },
      { ref: 'tasks/t1', afterCommitId: null, limit: 10 }
    ]);
    requests.length = 0;
    // 最后一个不在第一父链上（平台说 ancestry）：换前一个；都不在：从根开始
    await expect(reader.exchange(workspace, { branch: 'shared' }, ['k0', 'stranger-1'])).resolves.toEqual(page);
    await expect(reader.exchange(workspace, { branch: 'shared' }, ['stranger-1', 'stranger-2'])).resolves.toEqual(page);
    expect(requests).toEqual([
      { ref: 'shared', afterCommitId: 'stranger-1', limit: 100 },
      { ref: 'shared', afterCommitId: 'k0', limit: 100 },
      { ref: 'shared', afterCommitId: 'stranger-2', limit: 100 },
      { ref: 'shared', afterCommitId: 'stranger-1', limit: 100 },
      { ref: 'shared', afterCommitId: null, limit: 100 }
    ]);
    await expect(reader.exchange(workspace, { taskId: 'gone' }, [])).rejects.toMatchObject({ code: 'not_found' });
    await expect(reader.exchange(workspace, { branch: 'shared' }, [], 101)).rejects.toMatchObject({ code: 'invalid' });
  });

  it('读取层不再读上移的视图与读取函数（AC#15）：reader.ts 的源码里没有它们的名字', async () => {
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(new URL('./reader.ts', import.meta.url), 'utf8');
    for (const name of liftedReads) expect(text, name).not.toMatch(new RegExp(`\\b${name}\\b`));
  });
});
