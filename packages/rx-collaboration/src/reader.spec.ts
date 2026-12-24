import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { readPageSize, supabaseReadSource, type Filter, type ReadSource, type RowQuery } from './read-source.js';
import { CollaborationReader } from './reader.js';
import { noticeOf, prOf, taskOf, type NoticeRow, type PrRow, type SucceededTaskRow } from './rows.js';
import { assetSchema } from './schema.testing.js';

type Row = Record<string, unknown>;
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
 * 团队页三个窗口的读取函数（迁移 `202612090248_team_page_windows.sql`）的内存替身：与 SQL 同一个口径从投影行里按 seq 倒序取游标之前的
 * 一窗，并按同一份紧凑约定省去列——顶层为空的列、团队与应用；变更请求的目标、空说明与正好只有作者的订阅名单；分支的所有者与正好只有
 * 当前所有者的两份名单；通知的收件人。分支按当前所有者（入参）取，通知只取调用者 `caller` 的。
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
    admin_pr_page: args =>
      page(tables['admin_prs'] ?? [], args).map(row =>
        compact(
          row,
          (key, value) =>
            key === 'target' ||
            (key === 'description' && value === '') ||
            (key === 'subscribers' && sameList(value, [row['author_id']]))
        )
      ),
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
  const answers = { ...windowFunctions(tables, caller), ...functions };
  const source: ReadSource = {
    async rows<T extends object>(view: string, query: RowQuery) {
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
      queries.push({ view, query: { count: where } });
      return (tables[view] ?? []).filter(row => matches(row, where)).length;
    },
    async call<T>(fn: string, args: Readonly<Record<string, unknown>>) {
      queries.push({ view: fn, query: { columns: [], where: {} }, args: { ...args } });
      return (answers[fn]?.({ ...args }) ?? null) as T | null;
    }
  };
  return { source, queries };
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
  schema_version: 1,
  policy_version: 2,
  policy_stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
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
const pr = (id: string, seq: number, task: string) => ({
  ...scope,
  id,
  task_id: task,
  author_id: 'alice',
  title: id,
  description: '',
  target: 'shared',
  status: 'review',
  revision: 1,
  candidate_id: null,
  subscribers: ['alice'],
  auto_merge_by: null,
  auto_merge_generation: null,
  auto_merge_source: null,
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
/** 详情里来源分支的两份审核资格名单（ADMIN-US-254）：缺省夹具里所有者 alice 也是唯一的版本作者。 */
const aliceBranch = { ownerId: 'alice', pastOwners: ['alice'], versionAuthors: ['alice'] };

describe('团队页只读取团队页需要的元数据，窗口外的不读', () => {
  it('先读工作区行，再并行读成员、邀请、最近的 PR、本人最近的任务与通知，最后按标识补读 PR 的来源任务', async () => {
    const { source, queries } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('bob', 2), member('alice', 1, ['read', 'manage'])],
      admin_invitations: [],
      admin_prs: [pr('pr-1', 1, 'task-b'), pr('pr-2', 2, 'task-a'), pr('pr-3', 3, 'task-c')],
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
    const reader = new CollaborationReader(() => source);
    const team = await reader.team(workspace, 'alice', {
      prs: 2,
      tasks: 1,
      notices: 2,
      taskIds: ['task-a'],
      prIds: []
    });
    expect(queries[0]).toMatchObject({ view: 'admin_workspaces', query: { where: { team_id: { eq: 'team' } } } });
    expect(team).toMatchObject({
      revision: 12,
      head: 'merge-1',
      schemaVersion: 1,
      auditCount: 40,
      policy: { version: 2, stages: [{ id: 'review' }] },
      earlier: { prs: true, tasks: true }
    });
    expect(team.members.map(m => m.id)).toEqual(['alice', 'bob']);
    expect(team.members.every(m => m.active)).toBe(true);
    expect(team.prs.map(p => p.id)).toEqual(['pr-2', 'pr-3']);
    // 本人最近一个任务 task-d，加上窗口里 PR 的来源任务与必须带上的 task-a；更早的本人任务与无关的任务不读
    expect(team.tasks.map(t => t.id)).toEqual(['task-a', 'task-c', 'task-d']);
    expect(team.notices).toEqual({
      notices: [expect.objectContaining({ id: 'n2' }), expect.objectContaining({ id: 'n3' })],
      earlier: true,
      unread: 2
    });
    // 三个窗口经读取函数取（迁移 202612090248）：各多取一条判断窗口之外还有没有；分支按当前所有者取
    const args = { p_team_id: 'team', p_app_id: 'assets', p_before: null };
    expect(callsOf(queries, 'admin_pr_page')).toEqual([{ ...args, p_limit: 3 }]);
    expect(callsOf(queries, 'admin_task_page')).toEqual([{ ...args, p_owner_id: 'alice', p_limit: 2 }]);
    expect(callsOf(queries, 'admin_notice_page')).toEqual([{ ...args, p_limit: 3 }]);
    // 投影只用来按标识补读窗口之外的来源任务与给未读计数，不再经投影取窗口
    const tasks = queries.filter(entry => entry.view === 'admin_tasks').map(entry => entry.query as RowQuery);
    expect(tasks.map(query => query.where)).toEqual([{ ...scopeFilter, id: { in: ['task-a', 'task-c'] } }]);
    expect(queries.filter(entry => entry.view === 'admin_prs')).toEqual([]);
    expect(queries.filter(entry => entry.view === 'admin_notifications').map(entry => entry.query)).toEqual([
      { count: { ...scopeFilter, read: { eq: false } } }
    ]);
  });
  it('工作区行读不到（不是成员、被撤权或工作区不存在）即按无权访问处理', async () => {
    const reader = new CollaborationReader(() => memorySource({ admin_workspaces: [] }).source);
    await expect(
      reader.team(workspace, 'alice', { prs: 50, tasks: 50, notices: 50, taskIds: [], prIds: [] })
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reader.version(workspace)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('全量读取按写入顺序的游标一页页接着读，直到不足一页，结果按写入顺序', async () => {
    const members = Array.from({ length: readPageSize + 3 }, (_, index) => member(`user-${index}`, index));
    const { source, queries } = memorySource({ admin_workspaces: [workspaceRow], admin_members: members });
    const reader = new CollaborationReader(() => source);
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
    const team = await new CollaborationReader(() => source).team(workspace, 'alice', {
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
  it('窗口超过一页时按写入顺序的游标往前接着读，窗口外还有更早的行才标记 earlier', async () => {
    const prs = Array.from({ length: readPageSize + 5 }, (_, index) => pr(`pr-${index}`, index, 'task-a'));
    for (const [window, earlier] of [
      [readPageSize + 2, true],
      [readPageSize + 5, false],
      [readPageSize + 50, false]
    ] as const) {
      const { source, queries } = memorySource({
        admin_workspaces: [workspaceRow],
        admin_members: [],
        admin_invitations: [],
        admin_prs: prs,
        admin_tasks: [task('task-a', 1)],
        admin_notifications: []
      });
      const team = await new CollaborationReader(() => source).team(workspace, 'alice', {
        prs: window,
        tasks: 1,
        notices: 1,
        taskIds: [],
        prIds: []
      });
      const expected = prs.slice(-Math.min(window, prs.length)).map(item => item.id);
      expect(
        team.prs.map(item => item.id),
        String(window)
      ).toEqual(expected);
      expect(team.earlier.prs, String(window)).toBe(earlier);
      expect(
        callsOf(queries, 'admin_pr_page').map(args => [args?.['p_before'], args?.['p_limit']]),
        String(window)
      ).toEqual([
        [null, readPageSize],
        [5, Math.min(readPageSize, window + 1 - readPageSize)]
      ]);
    }
  });
  it('窗口之外也要带上的 PR 按标识补读、按写入顺序并入，来源任务一并补读；已在窗口里的与重复的标识不再读，读不到的标识不报错', async () => {
    const { source, queries } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('alice', 1)],
      admin_invitations: [],
      admin_prs: [pr('pr-1', 1, 'task-a'), pr('pr-2', 2, 'task-b'), pr('pr-3', 3, 'task-c'), pr('pr-4', 4, 'task-c')],
      admin_tasks: [task('task-a', 1, 'bob'), task('task-b', 2, 'bob'), task('task-c', 3, 'bob')],
      admin_notifications: []
    });
    const reader = new CollaborationReader(() => source);
    const byId = () =>
      queries
        .filter(entry => entry.view === 'admin_prs')
        .map(entry => (entry.query as RowQuery).where['id'])
        .filter(filter => filter !== undefined);
    // 「gone」已删除或无权访问：只读投影里读不到，结果里没有它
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
    expect(byId()).toEqual([{ in: ['pr-1', 'gone'] }]);
    queries.length = 0;
    const inWindow = await reader.team(workspace, 'alice', {
      prs: 2,
      tasks: 1,
      notices: 1,
      taskIds: [],
      prIds: ['pr-3']
    });
    expect(inWindow.prs.map(item => item.id)).toEqual(['pr-3', 'pr-4']);
    expect(byId()).toEqual([]);
  });
  it('三个窗口的读取函数省去的列按约定还原（ADMIN-US-248 AC#1 团队页体积）：模型与按投影行转出的逐项相同，空值、空说明、只有作者的订阅名单、只有所有者的两份名单、所有者与收件人都还原；不是缺省值的照原样', async () => {
    const prs = [
      pr('plain', 1, 'mine'),
      {
        ...pr('busy', 2, 'moved'),
        author_id: 'bob',
        description: '说明\n第二行',
        candidate_id: 'cand',
        subscribers: ['bob', 'alice'],
        auto_merge_by: 'carol',
        auto_merge_generation: 3,
        auto_merge_source: 'moved-head'
      },
      { ...pr('quiet', 3, 'mine'), subscribers: [] }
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
    const { source } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('alice', 1)],
      admin_invitations: [],
      admin_prs: prs,
      admin_tasks: tasks,
      admin_notifications: notices
    });
    const team = await new CollaborationReader(() => source).team(workspace, 'alice', {
      prs: 10,
      tasks: 10,
      notices: 10,
      taskIds: [],
      prIds: []
    });
    expect(team.prs).toEqual(prs.map(row => prOf(row as PrRow)));
    expect(team.tasks).toEqual(tasks.map(row => taskOf(row as SucceededTaskRow)));
    expect(team.notices.notices).toEqual(notices.map(row => noticeOf(row as NoticeRow)));
    // 详情原样带上：详情里的空值不当作省去的列
    expect(team.notices.notices[1].details).toHaveProperty('removedBy', null);
  });
  it('窗口的读取函数返回 NULL（不是成员或已被撤权）即按无权访问处理，不当作空窗口', async () => {
    for (const fn of ['admin_pr_page', 'admin_task_page', 'admin_notice_page']) {
      const { source } = memorySource({ admin_workspaces: [workspaceRow] }, { [fn]: () => null });
      await expect(
        new CollaborationReader(() => source).team(workspace, 'alice', {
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
    await expect(new CollaborationReader(() => source).notices(workspace, 'alice', 1)).rejects.toMatchObject({
      code: 'forbidden'
    });
  });
});

describe('列表上的「预览待刷新」（ADMIN-US-262 步骤三）', () => {
  it('团队页在同一窗里按标识补读审核中变更请求当前预览的五列摘要（标识、分支版本、主干版本、策略修订、数据模式版本），不读变更内容；没有预览的与不在审核中的不读', async () => {
    const candidate = (id: string, prId: string) => ({
      ...scope,
      id,
      pr_id: prId,
      base: 'base',
      source: `${prId}-source`,
      target: 'merge-1',
      schema_version: 1,
      policy_version: 2,
      resolutions: [],
      conflicts: [],
      checks: [],
      actor_id: 'alice',
      at: 1,
      changes: [{ huge: true }]
    });
    const { source, queries } = memorySource({
      admin_workspaces: [workspaceRow],
      admin_members: [member('alice', 1)],
      admin_invitations: [],
      admin_prs: [
        { ...pr('reviewing', 1, 'task-a'), candidate_id: 'cand-1' },
        { ...pr('draft', 2, 'task-a'), status: 'draft', candidate_id: 'cand-2' },
        { ...pr('no-preview', 3, 'task-a') }
      ],
      admin_tasks: [task('task-a', 1)],
      admin_notifications: [],
      admin_candidates: [candidate('cand-1', 'reviewing'), candidate('cand-2', 'draft')]
    });
    const team = await new CollaborationReader(() => source).team(workspace, 'alice', {
      prs: 10,
      tasks: 10,
      notices: 10,
      taskIds: [],
      prIds: []
    });
    expect(team.previews).toEqual({
      'cand-1': { id: 'cand-1', source: 'reviewing-source', target: 'merge-1', policyVersion: 2, schemaVersion: 1 }
    });
    const reads = queries.filter(entry => entry.view === 'admin_candidates').map(entry => entry.query as RowQuery);
    expect(reads).toEqual([
      expect.objectContaining({
        columns: ['id', 'source', 'target', 'policy_version', 'schema_version'],
        where: { ...{ team_id: { eq: 'team' }, app_id: { eq: 'assets' } }, id: { in: ['cand-1'] } }
      })
    ]);
  });
});

describe('PR 详情与内容推导', () => {
  it('读取一个 PR 的候选、审核与讨论，按审批规则推导阻塞意见与阶段进度', async () => {
    const candidate = {
      ...scope,
      id: 'cand',
      pr_id: 'pr',
      base: null,
      source: 's',
      target: 'merge-1',
      schema_version: 1,
      policy_version: 2,
      resolutions: [],
      conflicts: [],
      checks: [],
      actor_id: 'alice',
      at: 5,
      seq: 1
    };
    const review = (id: string, reviewer: string, decision: string, seq: number) => ({
      ...scope,
      id,
      pr_id: 'pr',
      reviewer_id: reviewer,
      source: 's',
      candidate_id: 'cand',
      stage_id: 'review',
      decision,
      generation: 1,
      revision: seq,
      reason: '',
      at: seq,
      dismissed_reviewer_id: null,
      seq
    });
    const { source } = memorySource({
      admin_tasks: [task('task', 1)],
      admin_candidates: [candidate],
      admin_reviews: [
        review('r1', 'bob', 'approve', 1),
        review('r2', 'carol', 'request_changes', 2),
        // 已被移除的成员（不在团队页的成员里）的要求修改不再阻塞
        review('r3', 'dave', 'request_changes', 3)
      ],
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
    const reader = new CollaborationReader(() => source);
    const members = [
      { id: 'alice', email: 'a', permissions: ['read', 'edit'] as const, generation: 1, active: true },
      { id: 'bob', email: 'b', permissions: ['read', 'review'] as const, generation: 1, active: true },
      { id: 'carol', email: 'c', permissions: ['read', 'review'] as const, generation: 1, active: true }
    ].map(item => ({ ...item, permissions: [...item.permissions] }));
    const detail = await reader.prDetail(
      workspace,
      {
        ...{ id: 'pr', taskId: 'task', authorId: 'alice', title: 'PR', description: '', target: 'shared' as const },
        status: 'review',
        revision: 2,
        candidateId: 'cand',
        subscribers: [],
        autoMerge: null
      },
      {
        members,
        policy: { version: 2, stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }] }
      }
    );
    expect(Object.keys(detail.candidates)).toEqual(['cand']);
    expect(detail.candidates['cand']).not.toHaveProperty('changes');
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
  });
  it('拦截项按分支推导（ADMIN-US-262 步骤五，AC#13）：另读同一条分支上其余未合并的变更请求的审核记录与未解决的必须处理讨论，与这一条的按写入顺序合在一起判定，写明拦在哪一条上；已合并的与别的分支上的不读', async () => {
    const review = (id: string, prId: string, reviewer: string, decision: string, seq: number) => ({
      ...scope,
      id,
      pr_id: prId,
      reviewer_id: reviewer,
      source: 's',
      candidate_id: null,
      stage_id: 'review',
      decision,
      generation: 1,
      revision: 1,
      reason: '价格要再核对',
      at: seq,
      dismissed_reviewer_id: null,
      seq
    });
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
    const { source, queries } = memorySource({
      admin_tasks: [{ ...task('task', 1), name: '调价' }, task('other', 2)],
      admin_prs: [
        { ...pr('old', 1, 'task'), status: 'merged' },
        { ...pr('a', 2, 'task'), title: '调价 A', status: 'closed' },
        { ...pr('b', 3, 'task'), title: '调价 B' },
        { ...pr('x', 4, 'other'), status: 'closed' }
      ],
      admin_reviews: [
        // 卡罗尔在 A 上退回修改、之后在 B 上批准：解除；鲍勃在 A 上退回修改：仍拦着，记在 A 上
        review('r1', 'a', 'carol', 'request_changes', 1),
        review('r2', 'a', 'bob', 'request_changes', 2),
        review('r3', 'b', 'carol', 'approve', 3),
        review('r4', 'old', 'carol', 'request_changes', 4),
        review('r5', 'x', 'carol', 'request_changes', 5)
      ],
      admin_threads: [
        thread('t-a', 'a', true, false, 1),
        thread('t-a-done', 'a', true, true, 2),
        thread('t-old', 'old', true, false, 3),
        thread('t-x', 'x', true, false, 4),
        thread('t-b', 'b', false, false, 5)
      ]
    });
    const reader = new CollaborationReader(() => source);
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
    expect(where('admin_prs')).toEqual([expect.objectContaining({ task_id: { eq: 'task' } })]);
    expect(where('admin_reviews')).toContainEqual(expect.objectContaining({ pr_id: { in: ['a'] } }));
    expect(where('admin_threads')).toContainEqual(
      expect.objectContaining({ pr_id: { in: ['a'] }, required: { eq: true }, resolved: { eq: false } })
    );
  });
  it('另存出的分支沿来源链推导（ADMIN-US-262 AC#14）：沿 origin_task_id 逐条读来源分支，另读来源分支名下的变更请求与其中未合并分支上各条的审核记录与未解决的必须处理讨论；拦截项写明在哪条分支的哪一条上；来源链上已合并的分支不参与、不读它的审核记录', async () => {
    const review = (id: string, prId: string, reviewer: string, seq: number) => ({
      ...scope,
      id,
      pr_id: prId,
      reviewer_id: reviewer,
      source: 's',
      candidate_id: null,
      stage_id: 'review',
      decision: 'request_changes',
      generation: 1,
      revision: 1,
      reason: '价格要再核对',
      at: seq,
      dismissed_reviewer_id: null,
      seq
    });
    const { source, queries } = memorySource({
      // 「调价三」另存自「调价二」，「调价二」另存自「调价」；「调价二」已合并
      admin_tasks: [
        { ...task('task', 1), name: '调价' },
        { ...task('copy', 2), name: '调价二', origin_task_id: 'task' },
        { ...task('third', 3), name: '调价三', origin_task_id: 'copy' }
      ],
      admin_prs: [
        { ...pr('a', 1, 'task'), title: '调价 A' },
        { ...pr('m', 2, 'copy'), title: '调价二 M', status: 'merged' },
        { ...pr('c', 3, 'third'), title: '调价三 C' }
      ],
      admin_reviews: [review('r1', 'a', 'bob', 1), review('r2', 'm', 'carol', 2)],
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
    const reader = new CollaborationReader(() => source);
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
    expect(where('admin_prs')).toEqual([
      expect.objectContaining({ task_id: { eq: 'third' } }),
      expect.objectContaining({ task_id: { in: ['copy', 'task'] } })
    ]);
    expect(where('admin_reviews')).toContainEqual(expect.objectContaining({ pr_id: { in: ['a'] } }));
    expect(where('admin_reviews')).not.toContainEqual(expect.objectContaining({ pr_id: { in: ['m', 'a'] } }));
  });
  it('接替分支沿 succeeded_from 推导（ADMIN-US-256，默认做法，待产品确认）：撤回之后更新分支，被接替分支名下已关闭的变更请求上仍生效的退回修改照样拦着接替分支上的变更请求，写明拦在哪条分支的哪一条上', async () => {
    const { source, queries } = memorySource({
      admin_tasks: [
        { ...task('task', 1), name: '调价', succeeded_by: 'next' },
        { ...task('next', 2), name: '调价', succeeded_from: 'task', origin_base: 'root' }
      ],
      admin_prs: [
        { ...pr('a', 1, 'task'), title: '调价 A', status: 'closed' },
        { ...pr('n', 2, 'next'), title: '调价 N' }
      ],
      admin_reviews: [
        {
          ...scope,
          id: 'r1',
          pr_id: 'a',
          reviewer_id: 'bob',
          source: 's',
          candidate_id: null,
          stage_id: 'review',
          decision: 'request_changes',
          generation: 1,
          revision: 1,
          reason: '价格要再核对',
          at: 1,
          dismissed_reviewer_id: null,
          seq: 1
        }
      ]
    });
    const members = ['alice', 'bob'].map(id => ({
      id,
      email: id,
      permissions: ['read', 'review'] as ('read' | 'review')[],
      generation: 1,
      active: true
    }));
    const detail = await new CollaborationReader(() => source).prDetail(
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
      queries.filter(entry => entry.view === view).map(entry => (entry.query as RowQuery).where);
    expect(where('admin_tasks').map(filter => filter['id'])).toEqual([{ eq: 'next' }, { eq: 'task' }]);
  });
  it('分支行带出接替三列（ADMIN-US-256）：接替自、原起点与只读投影现算的被谁接替，团队页与全部分支的列表里都有', async () => {
    const rows = [
      { ...task('task-a', 1), succeeded_by: 'task-b' },
      { ...task('task-b', 2), succeeded_from: 'task-a', origin_base: 'root' }
    ];
    const { source, queries } = memorySource({ admin_workspaces: [workspaceRow], admin_tasks: rows });
    const reader = new CollaborationReader(() => source);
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
  it('来源链深度上限 100 层（RV-01a239c809df74599b501219fa5b274d）：超过时读到第 100 条来源分支就停、不再逐级读下去，governance 写明来源链过长；正好 100 层照常读完、读到第 100 层上的拦截项；来源分支名下的变更请求按每次 50 个标识分批读', async () => {
    const members = ['alice', 'bob'].map(id => ({
      id,
      email: id,
      permissions: ['read', 'review'] as ('read' | 'review')[],
      generation: 1,
      active: true
    }));
    /** `level-0` 没有来源、名下是 A（有乙的退回修改），`level-i` 另存自 `level-(i-1)`；读最深那一层上 D 的详情。 */
    const deepest = async (depth: number) => {
      const { source, queries } = memorySource({
        admin_tasks: Array.from({ length: depth + 1 }, (_, level) => ({
          ...task(`level-${level}`, level + 1),
          origin_task_id: level ? `level-${level - 1}` : null
        })),
        admin_prs: [
          { ...pr('a', 1, 'level-0'), title: '调价 A' },
          { ...pr('d', 2, `level-${depth}`), title: '最深 D' }
        ],
        admin_reviews: [
          {
            ...scope,
            id: 'r1',
            pr_id: 'a',
            reviewer_id: 'bob',
            source: 's',
            candidate_id: null,
            stage_id: 'review',
            decision: 'request_changes',
            generation: 1,
            revision: 1,
            reason: '价格要再核对',
            at: 1,
            dismissed_reviewer_id: null,
            seq: 1
          }
        ]
      });
      const detail = await new CollaborationReader(() => source).prDetail(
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
      return { governance: detail.governance, where };
    };
    const atLimit = await deepest(100);
    expect(atLimit.governance).not.toHaveProperty('lineageTooLong');
    expect(atLimit.governance.requests).toEqual([
      { id: 'a', title: '调价 A', status: 'review', taskId: 'level-0', branch: 'level-0' }
    ]);
    expect(atLimit.governance.blockers).toEqual([expect.objectContaining({ id: 'r1', prId: 'a' })]);
    expect(atLimit.where('admin_tasks')).toHaveLength(101);
    const originBatches = atLimit
      .where('admin_prs')
      .slice(1)
      .map(filter => (filter['task_id'] as { in: string[] }).in.length);
    expect(originBatches).toEqual([50, 50]);
    const over = await deepest(101);
    expect(over.governance).toMatchObject({ lineageTooLong: true, blockers: [], threads: [], requests: [] });
    expect(over.where('admin_tasks')).toHaveLength(101);
    expect(over.where('admin_tasks').map(filter => filter['id'])).not.toContainEqual({ eq: 'level-0' });
  });
  it('推导内容时核对共享头：服务端的共享头已不是手里的版本就按版本已变化拒绝，读取函数返回 NULL 即无权访问', async () => {
    const shared = vi.fn((args: Row) => ({
      head: 'merge-2',
      records: args['p_record_ids'] === null ? [{ record_id: 'a', entity: 'AssetCategory', fields: { name: 'A' } }] : []
    }));
    const reader = new CollaborationReader(() => memorySource({}, { admin_shared_records: shared }).source);
    await expect(reader.records(workspace, 'merge-1')).rejects.toMatchObject({ code: 'stale' });
    await expect(reader.records(workspace, 'merge-2')).resolves.toEqual({
      head: 'merge-2',
      records: { a: { entity: 'AssetCategory', fields: { name: 'A' } } }
    });
    const denied = new CollaborationReader(() => memorySource({}).source);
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
    // 读取函数的行带出合并预览标识（迁移 202612020275），与提交元数据同一列
    const links: Record<string, { id: string; parent_id: string | null; kind: string; candidate_id: string | null }> = {
      r: { id: 'r', parent_id: null, kind: 'baseline', candidate_id: null },
      m1: { id: 'm1', parent_id: 'r', kind: 'merge', candidate_id: 'k1' },
      m2: { id: 'm2', parent_id: 'm1', kind: 'merge', candidate_id: 'k2' },
      t1: { id: 't1', parent_id: 'm1', kind: 'normal', candidate_id: null }
    };
    /** 与迁移里的 admin_commit_path_page() 一样：从 from 沿第一父走到 until（不含）或满 limit 个。 */
    const walk = (from: string, until: string | null, limit: number) => {
      const rows = [];
      for (
        let cursor: string | null = from;
        cursor && cursor !== until && rows.length < limit;
        cursor = links[cursor].parent_id
      )
        rows.push(links[cursor]);
      return rows;
    };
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
      { admin_commits: commits },
      {
        admin_shared_records: () => ({
          head: 'm2',
          records: [{ record_id: 'a', entity: 'AssetCategory', fields: { name: 'A2' } }]
        }),
        admin_commit_path_page: args =>
          walk(String(args['p_from']), (args['p_until'] as string | null) ?? null, Number(args['p_limit'])),
        admin_commit_lineage: args => [links[String(args['p_id'])], links['m1']],
        admin_commit_changes: args =>
          changes.filter(change => (args['p_commit_ids'] as string[]).includes(change.commit_id))
      }
    );
    const reader = new CollaborationReader(() => source);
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
    const links = Object.fromEntries(
      commits.map(commit => [
        commit.id,
        { id: commit.id, parent_id: commit.parent_ids[0] ?? null, kind: commit.kind, candidate_id: commit.candidate_id }
      ])
    );
    /** 与迁移里的 admin_commit_path_page() 一样：从 from 沿第一父走到 until（不含）或满 limit 个。 */
    const walk = (from: string, until: string | null, limit: number) => {
      const rows = [];
      for (
        let cursor: string | null = from;
        cursor && cursor !== until && rows.length < limit;
        cursor = links[cursor].parent_id
      )
        rows.push(links[cursor]);
      return rows;
    };
    /** 与迁移里的 admin_commit_lineage() 一样：只穿过不带合并预览标识的 normal，含停下的那一个。 */
    const lineage = (id: string) => {
      const rows = [links[id]];
      while (rows.at(-1)!.kind === 'normal' && rows.at(-1)!.candidate_id === null)
        rows.push(links[rows.at(-1)!.parent_id!]);
      return rows;
    };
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
    const { source } = memorySource(
      { admin_commits: commits, admin_candidates: [{ ...scope, id: 'k2', pr_id: 'pr-2' }] },
      {
        admin_shared_records: () => ({
          head: 'q2',
          records: [{ record_id: 'a', entity: 'AssetCategory', fields: { name: 'A2' } }]
        }),
        admin_commit_path_page: args =>
          walk(String(args['p_from']), (args['p_until'] as string | null) ?? null, Number(args['p_limit'])),
        admin_commit_lineage: args => {
          calls.push(String(args['p_id']));
          return lineage(String(args['p_id']));
        },
        admin_commit_changes: args =>
          changes.filter(change => (args['p_commit_ids'] as string[]).includes(change.commit_id))
      }
    );
    const reader = new CollaborationReader(() => source);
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
    expect(lineage('t1').map(link => link.id)).toEqual(['t1', 'q2']);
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
    const reader = new CollaborationReader(() => source);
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
    const hidden = new CollaborationReader(() => memorySource({}, { admin_audit_page: () => null }).source);
    await expect(hidden.audit(workspace, { limit: 2 })).resolves.toEqual({ events: [], nextBefore: null });
    await expect(hidden.recentAudit(workspace)).resolves.toEqual([]);
    await expect(reader.receipt(workspace, 'mine')).resolves.toEqual({ status: 'accepted', value: { head: 'h' } });
    await expect(reader.receipt(workspace, 'theirs')).resolves.toEqual({ status: 'unknown' });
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
    const reader = new CollaborationReader(() => source);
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

describe('命令走平台时要按标识读的几项（ADMIN-US-290 阶段 E2）', () => {
  const candidate = {
    ...scope,
    id: 'c1',
    pr_id: 'pr',
    base: 'b',
    source: 's',
    target: 't',
    schema_version: 1,
    policy_version: 2,
    resolutions: [{ key: 'r/name', choice: 'custom', value: '甲' }],
    conflicts: [],
    checks: [],
    actor_id: 'bob',
    at: '5',
    overrides: [],
    approval_base_id: null,
    changes: '不读'
  };
  const other = { team_id: 'team', app_id: 'other' };
  const tables = {
    rx_team_refs: [
      { ...other, ref: 'tasks/a', head: 'elsewhere', revision: 1 },
      { ...scope, ref: 'tasks/a', head: 'a1', revision: 3 }
    ],
    admin_prs: [{ ...pr('pr', 1, 'a'), ...other, revision: 9 }, pr('pr', 1, 'a')],
    admin_candidates: [candidate],
    admin_tasks: [{ ...task('a', 1), past_owners: ['carol', 'alice'], version_authors: ['dave'] }]
  };

  it('引用此刻的头：读平台的只读投影 rx_team_refs，云端还没有这条引用为 null', async () => {
    const { source, queries } = memorySource(tables);
    const reader = new CollaborationReader(() => source);
    await expect(reader.refHead(workspace, 'tasks/a')).resolves.toBe('a1');
    await expect(reader.refHead(workspace, 'tasks/b')).resolves.toBeNull();
    expect(queries[0]).toEqual({
      view: 'rx_team_refs',
      query: { columns: ['head'], where: { ...scopeFilter, ref: { eq: 'tasks/a' } } }
    });
  });

  it('一条变更请求：团队页窗口之外的也读得到，没有这条或读不到为 null', async () => {
    const reader = new CollaborationReader(() => memorySource(tables).source);
    await expect(reader.pullRequest(workspace, 'pr')).resolves.toEqual(prOf(pr('pr', 1, 'a') as unknown as PrRow));
    await expect(reader.pullRequest(workspace, 'missing')).resolves.toBeNull();
  });

  it('一份合并预览的摘要：不读变更内容；没有这份是 not_found', async () => {
    const { source, queries } = memorySource(tables);
    const reader = new CollaborationReader(() => source);
    const summary = await reader.candidateSummary(workspace, 'c1');
    expect(summary).toMatchObject({ id: 'c1', prId: 'pr', actorId: 'bob', at: 5, resolutions: candidate.resolutions });
    expect(summary).not.toHaveProperty('changes');
    expect((queries[0].query as RowQuery).columns).not.toContain('changes');
    await expect(reader.candidateSummary(workspace, 'c2')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('来源分支的审核资格三项：当前所有者、历任所有者与版本作者；没有这条分支是 not_found', async () => {
    const reader = new CollaborationReader(() => memorySource(tables).source);
    await expect(reader.reviewBranch(workspace, 'a')).resolves.toEqual({
      ownerId: 'alice',
      pastOwners: ['carol', 'alice'],
      versionAuthors: ['dave']
    });
    await expect(reader.reviewBranch(workspace, 'b')).rejects.toMatchObject({ code: 'not_found' });
  });

  describe('一键合并被拒的冲突与检查落在哪几条记录上', () => {
    const named = (name: string) => ({ entity: 'AssetCategory', fields: { name } });
    /**
     * 主干 r → q1（新增 a、b、c、g）→ q2（改 a，删 b、g）；分支从 q1 起步，t1 改 a、删 c，t2 改 b、删 g。`trunk` 是读共享记录那一刻的主干头，
     * 不给时与工作台行上的相同。
     */
    function issueFixture(trunk = 'q2') {
      const link = (id: string, parent: string | null, kind: string, candidate: string | null) => ({
        id,
        parent_id: parent,
        kind,
        candidate_id: candidate
      });
      const links: Record<string, ReturnType<typeof link>> = {
        r: link('r', null, 'baseline', null),
        q1: link('q1', 'r', 'normal', 'k1'),
        q2: link('q2', 'q1', 'normal', 'k2'),
        t1: link('t1', 'q1', 'normal', null),
        t2: link('t2', 't1', 'normal', null)
      };
      let sequence = 0;
      const change = (commit: string, id: string, before: string | null, after: string | null) => ({
        commit_id: commit,
        sequence: ++sequence,
        unit_id: `u-${sequence}`,
        transaction_id: null,
        origin: 'local',
        namespace: 'assets',
        entity: 'AssetCategory',
        entity_id: id,
        operation:
          before === null ? 'insert'
          : after === null ? 'delete'
          : 'update',
        patch: after === null ? null : { name: after },
        inverse_patch: before === null ? null : { name: before }
      });
      const changes = [
        ...['a', 'b', 'c', 'g'].map(id => change('q1', id, null, id)),
        change('q2', 'a', 'a', 'a 主干'),
        change('q2', 'b', 'b', null),
        change('q2', 'g', 'g', null),
        change('t1', 'a', 'a', 'a 分支'),
        change('t1', 'c', 'c', null),
        change('t2', 'b', 'b', 'b 分支'),
        change('t2', 'g', 'g', null)
      ];
      const shared = [
        { record_id: 'a', ...named('a 主干') },
        { record_id: 'c', ...named('c') }
      ];
      return memorySource(
        {
          admin_workspaces: [{ ...workspaceRow, head: 'q2', root: 'r', schema_version: 2 }],
          admin_schemas: [
            { ...scope, version: 1, manifest: { ...assetSchema, schemaVersion: 1 } },
            { ...scope, version: 2, manifest: { ...assetSchema, schemaVersion: 2 } }
          ]
        },
        {
          admin_shared_records: args => ({
            head: trunk,
            records: shared.filter(row => (args['p_record_ids'] as string[]).includes(row.record_id))
          }),
          admin_commit_path_page: args => {
            const rows = [];
            for (let cursor = args['p_from'] as string | null; cursor && cursor !== args['p_until'];) {
              rows.push(links[cursor]);
              cursor = links[cursor].parent_id;
            }
            return rows;
          },
          admin_commit_lineage: args => {
            const rows = [links[String(args['p_id'])]];
            while (rows.at(-1)!.kind === 'normal' && rows.at(-1)!.candidate_id === null)
              rows.push(links[rows.at(-1)!.parent_id!]);
            return rows;
          },
          admin_commit_changes: args =>
            changes.filter(
              row =>
                (args['p_commit_ids'] as string[]).includes(row.commit_id) &&
                (args['p_record_ids'] as string[]).includes(row.entity_id)
            )
        }
      );
    }

    it('每条取第一处有它的整行：分支、主干头、两者的共同起点；都没有为 null，点到的一条不漏；清单是工作台此刻的版本', async () => {
      const { source } = issueFixture();
      const reader = new CollaborationReader(() => source);
      const ids = ['a', 'b', 'c', 'g', 'gone', 'toString'];
      const { schema, records } = await reader.issueRecords(workspace, 't2', ids);
      expect(records).toEqual({
        a: named('a 分支'),
        b: named('b 分支'),
        c: named('c'),
        g: named('g'),
        gone: null,
        toString: null
      });
      expect(Object.keys(records).sort()).toEqual([...ids].sort());
      expect(schema).toEqual({ ...assetSchema, schemaVersion: 2 });
    });

    it('只按点到的标识读：共享记录与变更都带标识，共享记录、工作台与清单各读一次', async () => {
      const { source, queries } = issueFixture();
      await new CollaborationReader(() => source).issueRecords(workspace, 't2', ['a', 'c']);
      expect(callsOf(queries, 'admin_shared_records')).toEqual([
        { p_team_id: 'team', p_app_id: 'assets', p_record_ids: ['a', 'c'] }
      ]);
      const changes = callsOf(queries, 'admin_commit_changes');
      expect(changes).toHaveLength(2);
      for (const args of changes) expect(args).toMatchObject({ p_record_ids: ['a', 'c'] });
      expect(queries.filter(({ view }) => view === 'admin_workspaces').map(({ query }) => query)).toEqual([
        { columns: ['head', 'root', 'schema_version'], where: scopeFilter }
      ]);
      expect(queries.filter(({ view }) => view === 'admin_schemas')).toHaveLength(1);
    });

    it('分支从主干的根起步：起点没有记录，不沿主干往回读', async () => {
      const { source, queries } = memorySource(
        {
          admin_workspaces: [{ ...workspaceRow, head: 'q1', root: 'r' }],
          admin_schemas: [{ ...scope, version: 1, manifest: assetSchema }]
        },
        {
          admin_shared_records: () => ({ head: 'q1', records: [{ record_id: 'a', ...named('主干') }] }),
          admin_commit_lineage: () => [
            { id: 't1', parent_id: 'r', kind: 'normal', candidate_id: null },
            { id: 'r', parent_id: null, kind: 'baseline', candidate_id: null }
          ],
          admin_commit_changes: () => []
        }
      );
      const { records } = await new CollaborationReader(() => source).issueRecords(workspace, 't1', ['a', 'b']);
      expect(records).toEqual({ a: named('主干'), b: null });
      expect(callsOf(queries, 'admin_commit_path_page')).toEqual([]);
    });

    describe('平台报了唯一的几处', () => {
      /**
       * 主干 r → q1（新增 k「电脑」、m「手机」、z「平板」）→ q2（m 改名「耳机」）；分支从 q1 起步，t1 新增 n1、n2、n3 与 n4，m 只改说明。
       */
      function uniqueFixture() {
        const link = (id: string, parent: string | null, candidate: string | null = null) => ({
          id,
          parent_id: parent,
          kind: parent === null ? 'baseline' : 'normal',
          candidate_id: candidate
        });
        const change = (commit: string, id: string, patch: object, before: object | null = null) => ({
          commit_id: commit,
          sequence: 1,
          unit_id: `${commit}-${id}`,
          transaction_id: null,
          origin: 'local',
          namespace: 'assets',
          entity: 'AssetCategory',
          entity_id: id,
          operation: before === null ? 'insert' : 'update',
          patch,
          inverse_patch: before
        });
        const changes = [
          change('q2', 'm', { name: '耳机' }, { name: '手机' }),
          change('t1', 'm', { description: '分支' }, { description: null }),
          ...[
            ['n1', '电脑'],
            ['n2', '平板'],
            ['n3', '平板'],
            ['n4', '耳机']
          ].map(([id, name]) => change('t1', id, { name }))
        ];
        const shared = [
          { record_id: 'k', ...named('电脑') },
          { record_id: 'm', entity: 'AssetCategory', fields: { name: '耳机', description: null } },
          { record_id: 'z', ...named('平板') }
        ];
        const wanted = (args: Record<string, unknown>, id: string) =>
          args['p_record_ids'] === null || (args['p_record_ids'] as string[]).includes(id);
        return memorySource(
          {
            admin_workspaces: [{ ...workspaceRow, head: 'q2', root: 'r' }],
            admin_schemas: [{ ...scope, version: 1, manifest: assetSchema }]
          },
          {
            admin_shared_records: args => ({ head: 'q2', records: shared.filter(row => wanted(args, row.record_id)) }),
            admin_commit_path_page: () => [link('q2', 'q1', 'k2')],
            admin_commit_lineage: () => [link('t1', 'q1'), link('q1', 'r', 'k1')],
            admin_commit_changes: args =>
              changes.filter(
                row => (args['p_commit_ids'] as string[]).includes(row.commit_id) && wanted(args, row.entity_id)
              )
          }
        );
      }
      const nameOf = (entityId: string) => ({ entity: 'AssetCategory', entityId, field: 'name' });
      const readIds = (queries: ReturnType<typeof memorySource>['queries']) =>
        callsOf(queries, 'admin_shared_records').map(args => args?.['p_record_ids']);

      it('没有两条被点到的记录取值相同：每条都报，另一条在主干上没有改到；只按标识读', async () => {
        const { source, queries } = uniqueFixture();
        const reader = new CollaborationReader(() => source);
        const { records, duplicates } = await reader.issueRecords(workspace, 't1', [], [nameOf('n1'), nameOf('n2')]);
        expect(duplicates).toEqual([nameOf('n1'), nameOf('n2')]);
        expect(records).toEqual({ n1: named('电脑'), n2: named('平板') });
        expect(readIds(queries)).toEqual([['n1', 'n2']]);
      });

      it('有取值相同的：再读一次全部主干记录找没有改到的持有者，按标识排在第一的不报，读到的那条带上整行', async () => {
        const { source, queries } = uniqueFixture();
        const reader = new CollaborationReader(() => source);
        const reported = ['n1', 'n2', 'n3'].map(nameOf);
        const { records, duplicates } = await reader.issueRecords(workspace, 't1', ['n1'], reported);
        expect(duplicates).toEqual(['n1', 'n3', 'z'].map(nameOf));
        expect(records).toMatchObject({ n3: named('平板'), z: named('平板') });
        expect(readIds(queries)).toEqual([['n1', 'n2', 'n3'], null, ['z']]);
      });

      it('比的是合并之后的取值：分支只改了 m 的说明，名称取主干改过的', async () => {
        const { source } = uniqueFixture();
        const reader = new CollaborationReader(() => source);
        const { duplicates } = await reader.issueRecords(workspace, 't1', [], [nameOf('m'), nameOf('n4')]);
        expect(duplicates).toEqual([nameOf('n4')]);
      });

      it('没有点到唯一时不交回这一项，也不多读', async () => {
        const { source, queries } = uniqueFixture();
        const found = await new CollaborationReader(() => source).issueRecords(workspace, 't1', ['n1']);
        expect(found.duplicates).toBeUndefined();
        expect(readIds(queries)).toEqual([['n1']]);
      });
    });

    it('从主干头走不到分支的起点：找不到可信共同起点，不拿别的内容顶替', async () => {
      const { source } = memorySource(
        {
          admin_workspaces: [{ ...workspaceRow, head: 'q2', root: 'r' }],
          admin_schemas: [{ ...scope, version: 1, manifest: assetSchema }]
        },
        {
          admin_shared_records: () => ({ head: 'q2', records: [{ record_id: 'a', ...named('主干') }] }),
          admin_commit_lineage: () => [
            { id: 't1', parent_id: 'q1', kind: 'normal', candidate_id: null },
            { id: 'q1', parent_id: 'r', kind: 'normal', candidate_id: 'k1' }
          ],
          admin_commit_path_page: () => [{ id: 'q2', parent_id: 'r', kind: 'normal', candidate_id: 'k2' }],
          admin_commit_changes: () => []
        }
      );
      await expect(new CollaborationReader(() => source).issueRecords(workspace, 't1', ['a'])).rejects.toMatchObject({
        code: 'ancestry',
        message: '找不到可信共同起点'
      });
    });

    it('两次读取之间主干又前进了：版本已变化；无权访问：forbidden', async () => {
      const moved = new CollaborationReader(() => issueFixture('q3').source);
      await expect(moved.issueRecords(workspace, 't2', ['a'])).rejects.toMatchObject({
        code: 'stale',
        message: '版本已变化，请刷新后重试'
      });
      const denied = new CollaborationReader(() => memorySource({}).source);
      await expect(denied.issueRecords(workspace, 't2', ['a'])).rejects.toMatchObject({ code: 'forbidden' });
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
    await source.rows('admin_prs', {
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
    await source.call('admin_shared_records', { p_team_id: 'team', p_app_id: 'assets', p_record_ids: null });
    const [rows, paged, count, call] = requests;
    expect(decodeURIComponent(new URL(rows.url).search)).toBe(
      '?select=id,seq&team_id=eq.team&id=in.(a,b)&seq=lt.9&order=seq.desc&limit=51'
    );
    expect(decodeURIComponent(new URL(paged.url).search)).toBe('?select=user_id&order=seq.asc&offset=500&limit=500');
    expect(count.method).toBe('HEAD');
    expect(count.headers.get('prefer')).toContain('count=exact');
    expect(new URL(call.url).pathname).toBe('/rest/v1/rpc/admin_shared_records');
    expect(await call.json()).toEqual({ p_team_id: 'team', p_app_id: 'assets', p_record_ids: null });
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
    await expect(source.rows('admin_prs', query)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(source.rows('admin_prs', query)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(source.rows('admin_prs', query)).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('成员名下进行中的分支与变更请求（ADMIN-US-241 移除成员的确认框）', () => {
  const owned = (id: string, seq: number, owner = 'dave', extra: Row = {}) => ({ ...task(id, seq, owner), ...extra });
  const request = (id: string, seq: number, taskId: string, status: string, author = 'dave', extra: Row = {}) => ({
    ...pr(id, seq, taskId),
    author_id: author,
    status,
    ...extra
  });

  it('名下进行中的分支是没有已合并变更请求的分支，进行中的变更请求是作者名下未送审或审核中的：已合并的分支不计入', async () => {
    const { source } = memorySource({
      admin_tasks: [
        owned('t1', 1),
        owned('t2', 2),
        owned('t3', 3),
        owned('t4', 4, 'erin'),
        owned('t5', 5, 'dave', { team_id: 'other-team' })
      ],
      admin_prs: [
        request('p1', 1, 't1', 'review'),
        request('p3', 2, 't3', 'merged'),
        request('p4', 3, 't4', 'review', 'erin'),
        request('p5', 4, 't5', 'review', 'dave', { team_id: 'other-team' })
      ]
    });
    expect(await new CollaborationReader(() => source).ownedWork(workspace, 'dave')).toEqual({
      branches: 2,
      requests: 1
    });
  });

  it('被关闭的变更请求不计入进行中，但它的分支没有合并就仍是进行中的分支；未送审的算进行中', async () => {
    const { source } = memorySource({
      admin_tasks: [owned('t1', 1), owned('t2', 2), owned('t3', 3)],
      admin_prs: [request('p1', 1, 't1', 'closed'), request('p2', 2, 't2', 'draft'), request('p3', 3, 't3', 'merged')]
    });
    expect(await new CollaborationReader(() => source).ownedWork(workspace, 'dave')).toEqual({
      branches: 2,
      requests: 1
    });
  });

  it('已被接替的分支不计入进行中（ADMIN-US-256，同已合并是终态）：更新过两次只算接替到最后的一条，已被接替的不再按标识核对是否合并', async () => {
    const { source, queries } = memorySource({
      admin_tasks: [
        owned('t1', 1, 'dave', { succeeded_by: 't2' }),
        owned('t2', 2, 'dave', { succeeded_from: 't1', succeeded_by: 't3' }),
        owned('t3', 3, 'dave', { succeeded_from: 't2' }),
        owned('u1', 4, 'dave', { succeeded_by: 'u2' }),
        owned('u2', 5, 'dave', { succeeded_from: 'u1' })
      ],
      admin_prs: [request('p1', 1, 't1', 'closed'), request('p2', 2, 'u2', 'merged')]
    });
    expect(await new CollaborationReader(() => source).ownedWork(workspace, 'dave')).toEqual({
      branches: 1,
      requests: 0
    });
    const owners = queries.find(item => item.view === 'admin_tasks' && 'columns' in item.query);
    expect(owners?.query).toMatchObject({ columns: expect.arrayContaining(['id', 'seq', 'succeeded_by']) });
    const lookups = queries.filter(item => item.view === 'admin_prs' && 'columns' in item.query);
    expect(lookups.map(({ query }) => ('columns' in query ? query.where['task_id'] : undefined))).toEqual([
      { in: ['t3', 'u2'] }
    ]);
  });

  it('没有分支也没有变更请求时两个数都是 0，不发多余的变更请求查询', async () => {
    const { source, queries } = memorySource({ admin_tasks: [], admin_prs: [] });
    expect(await new CollaborationReader(() => source).ownedWork(workspace, 'dave')).toEqual({
      branches: 0,
      requests: 0
    });
    expect(queries.filter(item => item.view === 'admin_prs' && 'columns' in item.query)).toEqual([]);
  });

  it('名下的分支超过一页时翻页读完，已合并的分支按每批 50 个标识分批核对，分批读的结果合并计数', async () => {
    const total = readPageSize + 70;
    const tasks = Array.from({ length: total }, (_, index) => owned(`t${index}`, index + 1));
    const merged = [3, 60, 120, total - 1].map(index => request(`p${index}`, index + 1, `t${index}`, 'merged'));
    const { source, queries } = memorySource({ admin_tasks: tasks, admin_prs: merged });
    expect(await new CollaborationReader(() => source).ownedWork(workspace, 'dave')).toEqual({
      branches: total - merged.length,
      requests: 0
    });
    const lookups = queries.filter(item => item.view === 'admin_prs' && 'columns' in item.query);
    expect(lookups).toHaveLength(Math.ceil(total / 50));
    for (const { query } of lookups)
      expect(query).toMatchObject({
        columns: ['task_id', 'status'],
        where: { team_id: { eq: 'team' }, app_id: { eq: 'assets' }, status: { in: ['draft', 'review', 'merged'] } }
      });
    const sizes = lookups.map(({ query }) =>
      'columns' in query ? (query.where['task_id'] as { in: string[] }).in.length : 0
    );
    expect(sizes.slice(0, -1).every(size => size === 50)).toBe(true);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(total);
  });

  it('已归档与已删除的分支不计入进行中（ADMIN-US-253，与服务端退出时的口径相同）', async () => {
    const { source } = memorySource({
      admin_tasks: [
        owned('t1', 1),
        owned('t2', 2, 'dave', { archived_at: 1700000000000 }),
        owned('t3', 3, 'dave', { deleted_at: '1700000000000' }),
        owned('t4', 4, 'dave', { archived_at: 1700000000000, deleted_at: 1700000000001 })
      ],
      admin_prs: []
    });
    expect(await new CollaborationReader(() => source).ownedWork(workspace, 'dave')).toEqual({
      branches: 1,
      requests: 0
    });
  });

  it('遗留的工作按同一口径读出行（ADMIN-US-254 AC#16）：进行中的分支与这些分支名下未送审、审核中的变更请求；已合并、已归档、已被接替的分支不列', async () => {
    const { source } = memorySource({
      admin_tasks: [
        owned('t1', 1),
        owned('t2', 2, 'dave', { archived_at: 1700000000000 }),
        owned('t3', 3),
        owned('t4', 4, 'dave', { succeeded_by: 't9' }),
        owned('t5', 5, 'erin')
      ],
      admin_prs: [
        request('p1', 1, 't1', 'review', 'erin'),
        request('p2', 2, 't2', 'draft'),
        request('p3', 3, 't3', 'merged'),
        request('p5', 4, 't5', 'review', 'dave')
      ]
    });
    const found = await new CollaborationReader(() => source).leftover(workspace, 'dave');
    expect(found.tasks.map(task => task.id)).toEqual(['t1']);
    expect(found.prs.map(pr => pr.id)).toEqual(['p1', 'p2']);
  });

  it('变更请求按来源分支的当前所有者计、不按作者（ADMIN-US-254，C09）：移交来的分支上别人发起的变更请求计入，我发起、分支已移交走的不计入；不另发作者计数', async () => {
    const { source, queries } = memorySource({
      admin_tasks: [owned('t1', 1), owned('t2', 2, 'erin')],
      admin_prs: [request('p1', 1, 't1', 'review', 'erin'), request('p2', 2, 't2', 'draft', 'dave')]
    });
    expect(await new CollaborationReader(() => source).ownedWork(workspace, 'dave')).toEqual({
      branches: 1,
      requests: 1
    });
    expect(queries.filter(item => 'count' in item.query)).toEqual([]);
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
    const reader = new CollaborationReader(() => source);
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
    const reader = new CollaborationReader(() => supabaseReadSource(client));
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
  it('每个版本改了几条记录：按每批 50 个标识调读取函数并合并，没有改动的版本不在结果里；读取函数返回 NULL 即无权访问', async () => {
    const calls: string[][] = [];
    const ids = Array.from({ length: 120 }, (_, index) => `c${index}`);
    const { source } = memorySource(
      {},
      {
        admin_commit_change_counts: args => {
          const batch = args['p_commit_ids'] as string[];
          calls.push(batch);
          return Object.fromEntries(batch.filter(id => id !== 'c7').map(id => [id, Number(id.slice(1)) % 3]));
        }
      }
    );
    const counts = await new CollaborationReader(() => source).changeCounts(workspace, [...ids, 'c1']);
    expect(calls.map(batch => batch.length)).toEqual([50, 50, 20]);
    expect(counts.get('c5')).toBe(2);
    expect(counts.has('c7')).toBe(false);
    expect(counts.size).toBe(119);
    await expect(new CollaborationReader(() => source).changeCounts(workspace, [])).resolves.toEqual(new Map());
    const denied = new CollaborationReader(() => memorySource({}).source);
    await expect(denied.changeCounts(workspace, ['c1'])).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('版本来自哪条分支：按合并预览标识读变更请求，再读变更请求的分支名称；读不到的不在结果里', async () => {
    const { source, queries } = memorySource({
      admin_candidates: [
        { ...scope, id: 'k1', pr_id: 'pr-1' },
        { ...scope, id: 'k2', pr_id: 'pr-2' },
        { ...scope, id: 'k3', pr_id: 'pr-gone' }
      ],
      admin_prs: [
        { ...pr('pr-1', 1, 'task-a'), title: '调价' },
        { ...pr('pr-2', 2, 'task-b'), title: '新增分类' }
      ],
      admin_tasks: [{ ...task('task-a', 1, 'bob'), name: '乙的调价' }]
    });
    const origins = await new CollaborationReader(() => source).versionOrigins(workspace, ['k1', 'k2', 'k3', 'k1']);
    expect(Object.fromEntries(origins)).toEqual({
      k1: { candidateId: 'k1', prId: 'pr-1', title: '调价', taskId: 'task-a', branch: '乙的调价' },
      k2: { candidateId: 'k2', prId: 'pr-2', title: '新增分类', taskId: 'task-b', branch: null }
    });
    expect(queries.map(query => query.view)).toEqual(['admin_candidates', 'admin_prs', 'admin_tasks']);
  });
  it('全部已登记的分支：按写入顺序读最近一窗、不按所有者过滤，窗口外的按标识补读', async () => {
    const { source, queries } = memorySource({
      admin_tasks: [task('a', 1, 'alice'), task('b', 2, 'bob'), task('c', 3, 'carol'), task('d', 4, 'alice')]
    });
    const branches = await new CollaborationReader(() => source).branches(workspace, { limit: 2, ids: ['a', 'd'] });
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
    const branches = await new CollaborationReader(() => source).branches(workspace, { limit: 10, ids: [] });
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

  it('分支概览：按每批 50 个标识调读取函数 admin_branch_overview 并合并（同一标识只问一次）；不认识的标识不在结果里；读取函数返回 NULL 即无权访问', async () => {
    const calls: Record<string, unknown>[] = [];
    const ids = Array.from({ length: 120 }, (_, index) => `t${index}`);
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
                  pushedAt: id === 't0' ? null : '2026-12-04T10:00:00.000Z',
                  request: id === 't1' ? { id: 'pr-1', title: '调价', status: 'review' } : null
                }
              ])
          );
        }
      }
    );
    const overview = await new CollaborationReader(() => source).branchOverview(workspace, [...ids, 't1']);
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
    expect(overview.get('t5')).toMatchObject({ behind: 101 });
    expect(overview.get('t0')).toMatchObject({ ahead: 0, pushedAt: null, request: null });
    await expect(new CollaborationReader(() => source).branchOverview(workspace, [])).resolves.toEqual(new Map());
    expect(calls).toHaveLength(3);
    const denied = new CollaborationReader(() => memorySource({}).source);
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
    const { source, queries } = memorySource(
      {},
      {
        admin_shared_records: () => ({
          head: 'm1',
          records: [{ record_id: 'a', entity: 'AssetCategory', fields: { name: 'A1' } }]
        }),
        // 按页读：从 p_from 沿第一父走到 p_until（不含）或满 p_limit 个
        admin_commit_path_page: args => {
          pages.push(args);
          const rows = [];
          const until = (args['p_until'] as string | null) ?? null;
          for (let cursor: string | null = String(args['p_from']); cursor && cursor !== until;) {
            if (rows.length === Number(args['p_limit'])) break;
            rows.push(links[cursor]);
            cursor = links[cursor].parent_id;
          }
          return rows;
        },
        admin_commit_changes: args =>
          changes.filter(change => (args['p_commit_ids'] as string[]).includes(change.commit_id))
      }
    );
    return { source, queries, pages };
  }

  it('分支自己的版本链按页读（每页至多 100 个版本），给出起点到分支头的净改动；不调用不限长度的 admin_commit_path', async () => {
    const { source, queries, pages } = branchFixture();
    const reader = new CollaborationReader(() => source);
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
    const reader = new CollaborationReader(() => source);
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
      new CollaborationReader(() => source).branchChanges(
        workspace,
        { head: 'm1', root: 'r' },
        { base: 'm1', head: 'm1' }
      )
    ).resolves.toEqual({ before: {}, after: {}, changed: 0 });
    expect(queries).toEqual([]);
    const denied = new CollaborationReader(() => memorySource({}).source);
    await expect(
      denied.branchChanges(workspace, { head: 'm1', root: 'r' }, { base: 'm1', head: 't1' })
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('变更请求分页读取（ADMIN-US-265「我发起的」「全部」）', () => {
  /** 读取函数 admin_pr_page 的内存实现：按写入顺序倒序，游标之前、按作者筛选（为 null 时不筛）、取前 p_limit 条。 */
  function pageSource(rows: ReturnType<typeof pr>[]) {
    const calls: Record<string, unknown>[] = [];
    const page = (args: Record<string, unknown>) => {
      calls.push(args);
      return rows
        .filter(row => args['p_before'] === null || row.seq < Number(args['p_before']))
        .filter(row => args['p_author_id'] === null || row.author_id === args['p_author_id'])
        .sort((a, b) => b.seq - a.seq)
        .slice(0, Number(args['p_limit']));
    };
    return { calls, ...memorySource({}, { admin_pr_page: page }) };
  }

  it('经读取函数 admin_pr_page 从新到旧分页：多取一条判断还有没有更早的，游标是本页最旧一条的写入顺序；按作者筛选交给服务端', async () => {
    const rows = [
      { ...pr('a1', 1, 't1'), author_id: 'alice' },
      { ...pr('b1', 2, 't2'), author_id: 'bob' },
      { ...pr('a2', 3, 't3'), author_id: 'alice', status: 'merged' },
      { ...pr('a3', 4, 't4'), author_id: 'alice' }
    ];
    const { source, calls, queries } = pageSource(rows);
    const reader = new CollaborationReader(() => source);
    const first = await reader.prPage(workspace, { authorId: 'alice', before: null, limit: 2 });
    expect(first.prs.map(item => item.id)).toEqual(['a3', 'a2']);
    expect(first.prs[1]).toMatchObject({ status: 'merged', authorId: 'alice', taskId: 't3' });
    expect(first.nextBefore).toBe(3);
    const second = await reader.prPage(workspace, { authorId: 'alice', before: first.nextBefore, limit: 2 });
    expect(second.nextBefore).toBeNull();
    expect(second.prs.map(item => item.id)).toEqual(['a1']);
    const all = await reader.prPage(workspace, { authorId: null, before: null, limit: 50 });
    expect(all.prs.map(item => item.id)).toEqual(['a3', 'a2', 'b1', 'a1']);
    expect(calls).toEqual([
      { p_team_id: 'team', p_app_id: 'assets', p_before: null, p_limit: 3, p_author_id: 'alice' },
      { p_team_id: 'team', p_app_id: 'assets', p_before: 3, p_limit: 3, p_author_id: 'alice' },
      { p_team_id: 'team', p_app_id: 'assets', p_before: null, p_limit: 51, p_author_id: null }
    ]);
    // 只调读取函数，不读团队页的投影
    expect(new Set(queries.map(query => query.view))).toEqual(new Set(['admin_pr_page']));
  });

  it('每页 1～100 条，超出即 invalid、不发请求；读取函数返回 NULL（不可读的工作区）即无权访问', async () => {
    const { source, calls } = pageSource([]);
    const reader = new CollaborationReader(() => source);
    await expect(reader.prPage(workspace, { authorId: null, before: null, limit: 101 })).rejects.toMatchObject({
      code: 'invalid'
    });
    await expect(reader.prPage(workspace, { authorId: null, before: null, limit: 0 })).rejects.toMatchObject({
      code: 'invalid'
    });
    expect(calls).toEqual([]);
    const denied = new CollaborationReader(() => memorySource({}, { admin_pr_page: () => null }).source);
    await expect(denied.prPage(workspace, { authorId: null, before: null, limit: 10 })).rejects.toMatchObject({
      code: 'forbidden'
    });
  });
});
