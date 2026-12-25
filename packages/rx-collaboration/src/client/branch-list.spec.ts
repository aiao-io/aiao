import { describe, expect, it } from 'vitest';
import type { Member, PullRequest, Task } from '../model.js';
import type { BranchOverview } from '../reader.js';
import {
  behindLabel,
  branchRows,
  countText,
  divergenceWidth,
  type BranchListFacts,
  type BranchManageAction,
  type BranchRow
} from './branch-list.js';
import { newRequestBlocks, type NewRequestFacts } from './new-request.js';

const me = 'user-me';
const all: readonly BranchManageAction[] = ['rename', 'archive', 'restore', 'delete'];

const task = (id: string, patch: Partial<Task> = {}): Task => ({
  id,
  name: id,
  ownerId: me,
  base: 'm0',
  head: `${id}-head`,
  originTaskId: null,
  succeededFrom: null,
  originBase: null,
  succeededBy: null,
  archivedAt: null,
  deletedAt: null,
  stateRevision: 0,
  stateChangedAt: null,
  stateChangedBy: null,
  pastOwners: [patch.ownerId ?? me],
  versionAuthors: [patch.ownerId ?? me],
  transfer: null,
  ...patch
});

const pr = (
  taskId: string,
  status: PullRequest['status'],
  id = `pr-${taskId}`
): Pick<PullRequest, 'id' | 'taskId' | 'status' | 'title'> => ({
  id,
  taskId,
  status,
  title: `${id} 的标题`
});

const overview = (patch: Partial<BranchOverview> = {}): BranchOverview => ({
  ahead: 0,
  behind: 0,
  pushedAt: null,
  request: null,
  ...patch
});

const facts = (patch: Partial<BranchListFacts> = {}): BranchListFacts => ({
  userId: me,
  local: [],
  tasks: [],
  prs: [],
  newRequest: null,
  overview: new Map(),
  unpushed: new Map(),
  current: null,
  online: true,
  manage: new Set(all),
  team: null,
  transfer: new Set(),
  manager: false,
  members: {},
  fetched: new Set(),
  ...patch
});

const ids = (rows: readonly BranchRow[]) => rows.map(row => row.id);
const actionsOf = (row: BranchRow | undefined) =>
  Object.fromEntries((row?.actions ?? []).map(entry => [entry.action, entry.blocked]));

describe('分支页的行（ADMIN-US-253）', () => {
  it('AC#1：「我的分支」先列仅在此设备的（新建的在上），再列已登记的（登记先后新的在上）；同事的分支与已删除的不列', () => {
    const rows = branchRows(
      facts({
        local: [
          { id: 'a-old', name: 'A0', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null },
          { id: 'a', name: 'A', createdAt: 5, unpushed: 3, behind: 1, archivedAt: null }
        ],
        tasks: [
          task('b'),
          task('peer', { ownerId: 'someone-else' }),
          task('c'),
          task('gone', { deletedAt: 9, stateRevision: 2 })
        ],
        prs: [pr('c', 'review')],
        overview: new Map([
          ['b', overview({ ahead: 2, behind: 1, pushedAt: '2026-01-01T00:00:00.000Z' })],
          ['c', overview({ ahead: 1, request: { id: 'pr-c', title: 'C 送审', status: 'review' } })]
        ]),
        current: 'b'
      })
    );
    expect(ids(rows.mine)).toEqual(['a', 'a-old', 'c', 'b']);
    expect(rows.archived).toEqual([]);
    const [a, , c, b] = rows.mine;
    expect(a).toMatchObject({ state: 'local', registered: false, unpushed: 3, ahead: null, behind: 1, pushedAt: null });
    expect(b).toMatchObject({ state: 'pushed', current: true, ahead: 2, behind: 1 });
    expect(b?.pushedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(c).toMatchObject({ state: 'in-review', request: { id: 'pr-c', status: 'review' } });
  });

  it('已登记分支在此设备的未推送项数取本机记录；当前分支取内核现算的数', () => {
    const rows = branchRows(
      facts({
        tasks: [task('b'), task('d')],
        unpushed: new Map([
          ['b', 2],
          ['d', 4]
        ]),
        current: 'd',
        currentUnpushed: 7
      })
    );
    expect(rows.mine.map(row => [row.id, row.unpushed])).toEqual([
      ['d', 7],
      ['b', 2]
    ]);
  });

  it('AC#3：已合并与已被接替的分支进「已归档」，状态写明；没有改名、归档、恢复、删除与切换，只能查看改动', () => {
    const rows = branchRows(
      facts({
        tasks: [task('d'), task('c'), task('e', { succeededBy: 'e2' }), task('e2')],
        prs: [pr('c', 'merged'), pr('d', 'merged')]
      })
    );
    expect(ids(rows.mine)).toEqual(['e2']);
    expect(rows.archived.map(row => [row.id, row.state])).toEqual([
      ['e', 'succeeded'],
      ['c', 'merged'],
      ['d', 'merged']
    ]);
    for (const row of rows.archived) expect(actionsOf(row)).toEqual({ changes: null });
  });

  it('行内动作按状态（技术笔记的转换表）：仅在此设备能切换、改名、归档、删除；已推送另能查看改动；审核中的归档与删除停用并写明先撤回', () => {
    const rows = branchRows(
      facts({
        local: [{ id: 'a', name: 'A', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null }],
        tasks: [task('b'), task('c')],
        prs: [pr('c', 'review')]
      })
    );
    const [a, c, b] = rows.mine;
    expect(actionsOf(a)).toEqual({ switch: null, rename: null, archive: null, delete: null });
    expect(actionsOf(b)).toEqual({ switch: null, rename: null, archive: null, delete: null, changes: null });
    const withdraw = '这条分支有进行中的变更请求：先撤回变更请求';
    expect(actionsOf(c)).toEqual({ switch: null, rename: null, archive: withdraw, delete: withdraw, changes: null });
  });

  it('升级前遗留、未送审的变更请求：状态仍是已推送，归档与删除同样停用', () => {
    const [b] = branchRows(facts({ tasks: [task('b')], prs: [pr('b', 'draft')] })).mine;
    expect(b?.state).toBe('pushed');
    expect(actionsOf(b)['archive']).toBe('这条分支有进行中的变更请求：先撤回变更请求');
    expect(actionsOf(b)['delete']).toBe('这条分支有进行中的变更请求：先撤回变更请求');
  });

  it('AC#8：当前所在的分支不能归档与删除，出路是先切到别的分支；没有「切换」', () => {
    const [a] = branchRows(
      facts({ local: [{ id: 'a', name: 'A', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null }], current: 'a' })
    ).mine;
    expect(a?.current).toBe(true);
    expect(actionsOf(a)).toEqual({
      rename: null,
      archive: '这是当前所在的分支：先切到别的分支',
      delete: '这是当前所在的分支：先切到别的分支'
    });
  });

  it('AC#8、AC#4：我归档的分支（已登记的与仅在此设备的）进「已归档」，状态为已归档，只能恢复、删除（已登记的另能查看改动）', () => {
    const rows = branchRows(
      facts({
        local: [{ id: 'g', name: 'G', createdAt: 1, unpushed: 1, behind: 0, archivedAt: 5 }],
        tasks: [task('b', { archivedAt: 3, stateRevision: 1 })]
      })
    );
    expect(rows.mine).toEqual([]);
    expect(rows.archived.map(row => [row.id, row.state, row.revision])).toEqual([
      ['g', 'archived', 0],
      ['b', 'archived', 1]
    ]);
    expect(actionsOf(rows.archived[0])).toEqual({ restore: null, delete: null });
    expect(actionsOf(rows.archived[1])).toEqual({ restore: null, delete: null, changes: null });
  });

  it('AC#13：离线时仅在此设备的分支照常管理；已登记分支的四个入口保留、停用并写明需要联网', () => {
    const rows = branchRows(
      facts({
        online: false,
        local: [{ id: 'a', name: 'A', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null }],
        tasks: [task('b'), task('h', { archivedAt: 1 })]
      })
    );
    const offline = '需要联网：恢复联网后可用';
    expect(actionsOf(rows.mine[0])).toEqual({ switch: null, rename: null, archive: null, delete: null });
    expect(actionsOf(rows.mine[1])).toEqual({
      switch: null,
      rename: offline,
      archive: offline,
      delete: offline,
      changes: null
    });
    expect(actionsOf(rows.archived[0])).toEqual({ restore: offline, delete: offline, changes: null });
  });

  it('AC#12：没有编辑权（功能权限表的四行不可用）时管理入口一律不出现，只剩切换与查看改动', () => {
    const rows = branchRows(
      facts({
        manage: new Set(),
        local: [{ id: 'a', name: 'A', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null }],
        tasks: [task('b'), task('h', { archivedAt: 1 })]
      })
    );
    expect(actionsOf(rows.mine[0])).toEqual({ switch: null });
    expect(actionsOf(rows.mine[1])).toEqual({ switch: null, changes: null });
    expect(actionsOf(rows.archived[0])).toEqual({ changes: null });
  });

  it('查看改动只给已登记的分支（云端有版本可读）：仅在此设备的分支无论进行中还是已归档都没有，已登记的我的分支与同事的分支都有', () => {
    const rows = branchRows(
      facts({
        local: [
          { id: 'a', name: 'A', createdAt: 2, unpushed: 0, behind: 0, archivedAt: null },
          { id: 'g', name: 'G', createdAt: 1, unpushed: 0, behind: 0, archivedAt: 5 }
        ],
        tasks: [task('b'), task('h', { archivedAt: 1 })],
        team: [task('p', { ownerId: 'someone-else' })]
      })
    );
    const withChanges = (list: BranchRow[]) => list.map(row => [row.id, 'changes' in actionsOf(row)]);
    expect(withChanges(rows.mine)).toEqual([
      ['a', false],
      ['b', true]
    ]);
    expect(withChanges(rows.archived)).toEqual([
      ['g', false],
      ['h', true]
    ]);
    expect(withChanges(rows.team)).toEqual([['p', true]]);
  });

  it('本机标为已删除的分支（有子分支、平台还删不掉）不列', () => {
    const rows = branchRows(
      facts({
        local: [
          { id: 'a', name: 'A', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null, deleted: true },
          { id: 'f', name: 'F', createdAt: 2, unpushed: 1, behind: 0, archivedAt: null }
        ]
      })
    );
    expect(ids(rows.mine)).toEqual(['f']);
  });
});

describe('团队分支与移交（ADMIN-US-254）', () => {
  const member = (id: string, permissions: Member['permissions'] = ['read', 'edit']): Member => ({
    id,
    email: `${id}@example.test`,
    permissions,
    generation: 1,
    active: true
  });
  const members = Object.fromEntries(
    [member(me), member('jia'), member('yi'), member('viewer', ['read'])].map(m => [m.id, m])
  );
  const transfers = new Set(['transfer', 'transfer-cancel', 'transfer-accept'] as const);

  it('AC#1：同事名下已推送、审核中的进「团队分支」，带所有者，只有查看改动；已归档、已合并、已被接替的只在全部成员筛选里；已删除的与我自己的不列', () => {
    const rows = branchRows(
      facts({
        members,
        prs: [pr('q', 'review'), pr('m', 'merged')],
        tasks: [task('mine')],
        team: [
          task('p', { ownerId: 'jia' }),
          task('q', { ownerId: 'jia' }),
          task('s', { ownerId: 'jia', archivedAt: 1 }),
          task('m', { ownerId: 'jia' }),
          task('gone', { ownerId: 'jia', deletedAt: 1 }),
          task('mine')
        ]
      })
    );
    expect(ids(rows.mine)).toEqual(['mine']);
    expect(ids(rows.team)).toEqual(['q', 'p']);
    expect(rows.team.map(row => [row.state, row.ownerId, row.partition])).toEqual([
      ['in-review', 'jia', 'team'],
      ['pushed', 'jia', 'team']
    ]);
    expect(actionsOf(rows.team[1])).toEqual({ changes: null });
    expect(ids(rows.teamArchived)).toEqual(['m', 's']);
    expect(rows.archived).toEqual([]);
  });

  it('AC#4：我发起、待对方接收的行标 outgoing，有撤回；待我接收的同事分支标 incoming，有接收与拒绝；没有移交时所有者可以发起', () => {
    const rows = branchRows(
      facts({
        members,
        transfer: transfers,
        tasks: [task('out', { transfer: { toId: 'yi', byId: me, at: 1 } }), task('free')],
        team: [task('in', { ownerId: 'jia', transfer: { toId: me, byId: 'jia', at: 2 } })]
      })
    );
    const [free, out] = rows.mine;
    expect([out.transferPending, out.transferTo]).toEqual(['outgoing', 'yi']);
    expect(actionsOf(out)).toMatchObject({ 'transfer-cancel': null });
    expect(actionsOf(out)).not.toHaveProperty('transfer');
    expect(actionsOf(free)).toMatchObject({ transfer: null });
    expect(rows.team[0].transferPending).toBe('incoming');
    expect(actionsOf(rows.team[0])).toEqual({ changes: null, 'transfer-accept': null, 'transfer-decline': null });
  });

  it('AC#4：我接收移交得到的分支在「我的分支」里带上一任所有者；此设备还没有它时标未取回，取回之后不标', () => {
    const rows = branchRows(
      facts({
        members,
        fetched: new Set(['own']),
        tasks: [
          task('handed', { pastOwners: ['jia', me] }),
          task('back', { pastOwners: [me, 'yi', me] }),
          task('own', { pastOwners: [me] })
        ]
      })
    );
    const byId = Object.fromEntries(rows.mine.map(row => [row.id, row]));
    expect(byId['handed']).toMatchObject({ transferredFrom: 'jia', fetched: false });
    expect(byId['back']).toMatchObject({ transferredFrom: 'yi', fetched: false });
    expect(byId['own']).toMatchObject({ transferredFrom: null, fetched: true });
    // 仅在此设备的分支总在此设备上；同事的分支不标
    const local = branchRows(
      facts({ local: [{ id: 'l', name: 'L', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null }] })
    );
    expect(local.mine[0]).toMatchObject({ transferredFrom: null, fetched: true });
  });

  it('AC#8：接收方失去编辑权后移交作废，行上不再标待接收，所有者可以重新发起；管理员可以替同事发起', () => {
    const demoted = { ...members, yi: member('yi', ['read']) };
    const rows = branchRows(
      facts({
        members: demoted,
        transfer: transfers,
        manager: true,
        tasks: [task('out', { transfer: { toId: 'yi', byId: me, at: 1 } })],
        team: [task('p', { ownerId: 'jia' })]
      })
    );
    expect(rows.mine[0].transferPending).toBeNull();
    expect(actionsOf(rows.mine[0])).toMatchObject({ transfer: null });
    expect(actionsOf(rows.team[0])).toEqual({ changes: null, transfer: null });
  });

  it('AC#3：离线时移交的动作保留、停用并写明需要联网；功能权限表不放行时不出现', () => {
    const offline = branchRows(
      facts({
        members,
        transfer: transfers,
        online: false,
        team: [task('in', { ownerId: 'jia', transfer: { toId: me, byId: 'jia', at: 2 } })]
      })
    );
    expect(actionsOf(offline.team[0])).toMatchObject({ 'transfer-accept': '需要联网：恢复联网后可用' });
    const hidden = branchRows(facts({ members, tasks: [task('free')] }));
    expect(actionsOf(hidden.mine[0])).not.toHaveProperty('transfer');
  });
});

describe('新建变更请求的入口（D-33，照 GitHub 的 New pull request）', () => {
  /** 判定现场：变更请求、联网与行上的同一份（生产里都取自团队页与控制器）；`request` 覆盖其中几样。 */
  const withRequest = (patch: Partial<BranchListFacts>, request: Partial<NewRequestFacts> = {}): BranchListFacts =>
    facts({
      ...patch,
      newRequest: {
        protection: 'review',
        allowed: true,
        userId: me,
        online: patch.online ?? true,
        prs: patch.prs ?? [],
        ...request
      }
    });
  const flags = (rows: readonly BranchRow[]) => Object.fromEntries(rows.map(row => [row.id, row.newRequest !== null]));

  it('我的已登记、已推送、没有进行中的变更请求的分支有入口：送审；主干保护为无需审核时是请求合并', () => {
    const [b] = branchRows(withRequest({ tasks: [task('b')] })).mine;
    expect(b?.state).toBe('pushed');
    expect(b?.newRequest).toEqual({ mode: 'submit', draftId: null, blocked: null });
    const [free] = branchRows(withRequest({ tasks: [task('b')] }, { protection: 'none' })).mine;
    expect(free?.newRequest).toEqual({ mode: 'request-merge', draftId: null, blocked: null });
  });

  it('上一条已撤回的：状态仍是已推送，照样可以新建；升级前未送审的那一条：原地送审它，入口带它的标识', () => {
    const [closed] = branchRows(withRequest({ tasks: [task('b')], prs: [pr('b', 'closed')] })).mine;
    expect(closed?.state).toBe('pushed');
    expect(closed?.newRequest).toEqual({ mode: 'submit', draftId: null, blocked: null });
    const [draft] = branchRows(withRequest({ tasks: [task('b')], prs: [pr('b', 'draft')] })).mine;
    expect(draft?.state).toBe('pushed');
    expect(draft?.newRequest).toEqual({ mode: 'submit', draftId: 'pr-b', blocked: null });
  });

  it('其余的行都没有入口：仅在此设备的、同事的（团队分支）、审核中的、已合并的、已被接替的、已归档的；没有这项权限、没有团队页的现场时我的分支也没有', () => {
    const scene: Partial<BranchListFacts> = {
      local: [{ id: 'a', name: 'A', createdAt: 1, unpushed: 0, behind: 0, archivedAt: null }],
      tasks: [task('b'), task('r'), task('m'), task('h', { archivedAt: 1 }), task('s', { succeededBy: 'b' })],
      team: [task('p', { ownerId: 'jia' })],
      prs: [pr('r', 'review'), pr('m', 'merged')]
    };
    const listed = (given: BranchListFacts) => {
      const rows = branchRows(given);
      return flags([...rows.mine, ...rows.archived, ...rows.team]);
    };
    expect(listed(withRequest(scene))).toEqual({ a: false, b: true, r: false, m: false, h: false, s: false, p: false });
    expect(Object.values(listed(withRequest(scene, { allowed: false }))).some(Boolean)).toBe(false);
    expect(Object.values(listed(facts(scene))).some(Boolean)).toBe(false);
  });

  it('没有推送过版本时入口保留、停用并写明先推送；离线时停用并写明需要联网', () => {
    const [empty] = branchRows(withRequest({ tasks: [task('b', { head: 'm0' })] })).mine;
    expect(empty?.newRequest).toEqual({ mode: 'submit', draftId: null, blocked: newRequestBlocks.empty });
    const [offline] = branchRows(withRequest({ tasks: [task('b')], online: false })).mine;
    expect(offline?.newRequest).toEqual({ mode: 'submit', draftId: null, blocked: newRequestBlocks.offline });
    expect(newRequestBlocks.offline).toBe('需要联网：恢复联网后可用');
  });
});

describe('变更请求一列跟上团队页（D-33：在分支页新建之后回到分支页）', () => {
  it('概览读到之后才有的变更请求、概览里那条后来的状态取团队页（按写入顺序最新的一条）；概览里那条不在团队页的窗口里时照旧用概览的', () => {
    const rows = branchRows(
      facts({
        tasks: [task('b'), task('c'), task('d'), task('e')],
        team: [task('peer', { ownerId: 'other' })],
        prs: [
          pr('c', 'closed', 'pr-c1'),
          pr('d', 'merged'),
          pr('c', 'review', 'pr-c2'),
          pr('b', 'review'),
          pr('peer', 'review')
        ],
        overview: new Map([
          // b 与同事的分支：读概览时还没有变更请求
          ['b', overview()],
          ['peer', overview()],
          // c：读概览时最近的是 c1（审核中），之后 c1 被关闭、又新建了 c2
          ['c', overview({ request: { id: 'pr-c1', title: 'pr-c1 的标题', status: 'review' } })],
          // d：概览里还是审核中，团队页里已合并
          ['d', overview({ request: { id: 'pr-d', title: 'pr-d 的标题', status: 'review' } })],
          // e：概览里那条早就不在团队页的窗口里
          ['e', overview({ request: { id: 'pr-e', title: '较早的', status: 'closed' } })]
        ])
      })
    );
    const request = (id: string) =>
      [...rows.mine, ...rows.archived, ...rows.team, ...rows.teamArchived].find(row => row.id === id)?.request;
    expect(request('b')).toEqual({ id: 'pr-b', title: 'pr-b 的标题', status: 'review' });
    expect(request('peer')).toEqual({ id: 'pr-peer', title: 'pr-peer 的标题', status: 'review' });
    expect(request('c')).toEqual({ id: 'pr-c2', title: 'pr-c2 的标题', status: 'review' });
    expect(request('d')).toEqual({ id: 'pr-d', title: 'pr-d 的标题', status: 'merged' });
    expect(request('e')).toEqual({ id: 'pr-e', title: '较早的', status: 'closed' });
  });

  it('没有概览（离线冷启动、还没读到）时也取团队页里的；团队页与概览都没有时为 null', () => {
    const rows = branchRows(facts({ tasks: [task('b'), task('f')], prs: [pr('b', 'review')] }));
    expect(rows.mine.map(row => [row.id, row.request?.id ?? null])).toEqual([
      ['f', null],
      ['b', 'pr-b']
    ]);
  });
});

describe('计数的写法（AC#6）', () => {
  it('超过 100 时显示「100+」，读屏读出「超过 100 个」', () => {
    expect(countText(0)).toBe('0');
    expect(countText(100)).toBe('100');
    expect(countText(101)).toBe('100+');
    expect(behindLabel(1)).toBe('落后 1 个主干版本');
    expect(behindLabel(101)).toBe('落后超过 100 个主干版本');
  });
});

describe('落后与领先的双向细条（GitHub 分支页）', () => {
  it('长度占半边的百分比：没有版本时没有细条，有版本时至少 15%，随版本数成比例增长、到 20 个版本占满，再多也一样长', () => {
    expect([0, -1].map(divergenceWidth)).toEqual([0, 0]);
    expect([1, 2, 3].map(divergenceWidth)).toEqual([15, 15, 15]);
    expect([4, 10, 15, 20].map(divergenceWidth)).toEqual([20, 50, 75, 100]);
    expect([21, 100, 101].map(divergenceWidth)).toEqual([100, 100, 100]);
  });
});
