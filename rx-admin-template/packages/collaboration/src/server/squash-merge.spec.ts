import {
  checkCommitExchangeBatch,
  computeCommitExchangeRecordFingerprint
} from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import { memoryDownload } from '../client/team-server.testing.js';
import { taskCommit, unitsOf } from '../commit.testing.js';
import { onTrunk } from '../derive.js';
import type { Command, Commit, DataRow, Identity, Records } from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import type { MemoryWorkspace } from './memory.testing.js';
import { reviewRevision } from './team-rules.js';
import type { WorkspaceReads } from './workspace-reads.testing.js';

/**
 * 压缩合并（ADMIN-US-275，契约 C12「压缩合并」）：每次合并在主干上只写一个版本——种类 `normal`、唯一的父是事务内读到的主干头、
 * 作者是合并人、单元是合并预览结果相对主干头的增量，版本行带合并预览标识；分支上的版本不进入主干的祖先链，经变更请求追溯。
 * 升级前写下的双父合并版本保持原样，读面对两种形状都成立。
 */
const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
/** 编辑者甲：分支的作者。 */
const jia: Identity = { id: 'jia', email: 'jia@example.test', verified: true };
/** 合并者乙：审核并合并。 */
const yi: Identity = { id: 'yi', email: 'yi@example.test', verified: true };
/** 编辑者丁：分支以合并之前的主干头为起点。 */
const ding: Identity = { id: 'ding', email: 'ding@example.test', verified: true };

let serial = 0;
const env = () => ({
  now: Date.UTC(2026, 11, 2),
  id: () => `0193c4e0-0000-7000-8000-${String(++serial).padStart(12, '0')}`
});
const act = (space: AdminTestStack, command: Record<string, unknown>, actor = admin) =>
  space.run(actor, { operationId: `operation-${++serial}`, ...command } as Command, env());

/** 新工作区：甲、丁是编辑者，乙是合并者；主干保护默认需要审核。 */
function create(protection: 'review' | 'none' = 'review'): AdminTestStack {
  const space = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema, protection },
    env()
  );
  const roles: [Identity, RoleId][] = [
    [jia, 'editor'],
    [yi, 'merger'],
    [ding, 'editor']
  ];
  for (const [user, role] of roles)
    space.state.members[user.id] = { ...user, permissions: [...rolePresets[role]], generation: 1, active: true };
  return space;
}
const content = async (space: AdminTestStack, id: string) => (await space.commit(admin, id)).records;
const category = (name: string, description?: string): DataRow => ({
  entity: 'AssetCategory',
  fields: description === undefined ? { name } : { name, description }
});

/** 去掉取值是 null 的字段：从主干头往回退到更早的版本时，平台把那时还没有的字段写成 null，与没有同等看待（D-45 第 3 项）。 */
const present = (records: Records): Records =>
  Object.fromEntries(
    Object.entries(records).map(([id, { entity, fields }]) => [
      id,
      { entity, fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)) }
    ])
  );

/** 分支：作者在 `base`（默认此刻的主干头）上建分支，依次推送若干版本，`edits` 是每个版本之后的整份记录。 */
async function branch(space: AdminTestStack, author: Identity, id: string, edits: Records[], base = space.state.head) {
  await act(space, { type: 'task', id, name: id, expectedHead: base }, author);
  let before = await content(space, base);
  let parent = base;
  const commits: Commit[] = [];
  for (const [index, after] of edits.entries()) {
    const commit = taskCommit({
      id: `${id}-${index + 1}`,
      parent,
      authorId: author.id,
      message: `${id} 第 ${index + 1} 版`,
      changes: diffAssets(before, after)
    });
    commits.push(commit);
    before = after;
    parent = commit.commitId;
  }
  await act(space, { type: 'upload', register: null, taskId: id, expectedHead: base, commits }, author);
  return { id, base, commits: commits.map(commit => commit.commitId), head: parent };
}
/** 变更请求：作者送审并生成合并预览，返回变更请求标识。 */
async function request(space: AdminTestStack, author: Identity, taskId: string, title: string) {
  const prId = `${taskId}-pr`;
  await act(space, { type: 'pr', id: prId, taskId, title, description: '', target: 'shared' }, author);
  await act(space, { type: 'pr_state', prId, status: 'review', expectedRevision: 0 }, author);
  await act(space, { type: 'candidate', prId, expectedRevision: 1, resolutions: [] }, author);
  return prId;
}
/** 重新生成合并预览（主干前进之后）。 */
async function regenerate(space: AdminTestStack, prId: string, actor: Identity, resolutions: unknown[] = []) {
  const pr = space.state.prs[prId];
  await act(space, { type: 'candidate', prId, expectedRevision: pr.revision, resolutions }, actor);
  return space.state.candidates[space.state.prs[prId].candidateId!];
}
/** 批准当前的合并预览。 */
function approve(space: AdminTestStack, prId: string, reviewer: Identity) {
  const pr = space.state.prs[prId];
  return act(
    space,
    {
      type: 'review',
      prId,
      candidateId: pr.candidateId,
      expectedSource: space.state.tasks[pr.taskId].head,
      decision: 'approve',
      reason: '',
      expectedRevision: reviewRevision(space.state, prId, reviewer.id)
    },
    reviewer
  );
}
/** 合并命令（按当前的合并预览），不等结果。 */
function mergeCommand(space: AdminTestStack, prId: string, merger: Identity, candidateId?: string) {
  const candidate = space.state.candidates[candidateId ?? space.state.prs[prId].candidateId!];
  return act(
    space,
    {
      type: 'merge',
      prId,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target
    },
    merger
  );
}
/** 合并并返回新的主干头。 */
async function merge(space: AdminTestStack, prId: string, merger: Identity) {
  return String((await mergeCommand(space, prId, merger))['head']);
}
/**
 * 合并并写下一个升级前形状的版本（AC#6 的旧数据），返回新的主干头：种类 `merge`，第一父是主干头、第二父是来源分支的头，版本行带合并预览标识。
 * 平台的合并规则没有写明压缩合并时写的就是这种版本，只是版本行不带合并预览标识。Admin 的命令写不出这条规则，直接改平台里的行。
 */
async function legacyMerge(space: AdminTestStack, prId: string, merger: Identity) {
  const { candidateId } = space.state.prs[prId];
  const rows = () => space.database.state;
  const { policy } = rows().workbenches['team|assets'];
  Object.assign(rows().workbenches['team|assets'], { policy: { ...policy, mergeMethod: 'merge' } });
  const head = await merge(space, prId, merger);
  Object.assign(rows().workbenches['team|assets'], { policy });
  Object.assign(rows().trunk[`team|assets|${head}`], { candidateId });
  return head;
}
/** 另一台设备的下载；替身只读状态与提交，参数的类型还写着只跑引擎的那一种。 */
const downloadOf = (space: WorkspaceReads) => memoryDownload(space as MemoryWorkspace);
/** 从版本出发沿全部父（不只第一父）能走到的版本，含它自己。 */
function ancestors(space: AdminTestStack, id: string): Set<string> {
  const seen = new Set<string>();
  const visit = (node: string) => {
    if (seen.has(node)) return;
    seen.add(node);
    space.store.record(node)!.parentIds.forEach(visit);
  };
  visit(id);
  return seen;
}
/** 主干：起步一次合并，之后甲的分支在它上面有 3 个版本、已送审并获乙批准，合并预览没有冲突。 */
async function approvedThreeVersions(protection: 'review' | 'none' = 'review') {
  const space = create(protection);
  const start: Records = { c: category('电脑') };
  const early = await branch(space, admin, 'early', [start]);
  const earlyPr = await request(space, admin, 'early', '起步');
  if (protection === 'review') await approve(space, earlyPr, yi);
  const first = await merge(space, earlyPr, yi);
  const v1: Records = { ...start, d: category('显示器') };
  const v2: Records = { ...v1, c: category('电脑', '办公用') };
  const v3: Records = { ...v2, d: category('显示屏') };
  const work = await branch(space, jia, 'jia', [v1, v2, v3]);
  const prId = await request(space, jia, 'jia', '调价');
  if (protection === 'review') await approve(space, prId, yi);
  return { space, early, first, work, prId, result: v3 };
}

describe('压缩合并：每次合并在主干上只写一个单父版本（ADMIN-US-275）', () => {
  it('需要审核：乙合并甲已获批准的 3 个版本，主干只多出 1 个版本——唯一的父是合并前的主干头、作者是合并人，内容与合并预览逐字段一致，沿父回溯只经过主干上的版本（AC#1）', async () => {
    const { space, early, first, work, prId, result } = await approvedThreeVersions();
    const before = (await space.history(admin, { branch: 'shared' })).commits.map(commit => commit.id);
    const candidate = space.state.candidates[space.state.prs[prId].candidateId!];
    const head = await merge(space, prId, yi);
    expect((await space.history(admin, { branch: 'shared' })).commits.map(commit => commit.id)).toEqual([
      head,
      ...before
    ]);
    const record = space.store.record(head)!;
    expect(record).toMatchObject({ kind: 'normal', parentIds: [first], authorId: yi.id, message: 'Merge 调价' });
    expect(record.contentFingerprint).toBe(computeCommitExchangeRecordFingerprint(record));
    // 单元就是合并预览存储的变更（相对主干头的增量），由平台合成：按分支上第一次写下的先后排，标识各不相同、整次合并共用一个事务标识，
    // 之前没有的字段在反向补丁里是 null（D-45 第 2、3 项）
    const [c, d] = unitsOf(candidate.changes, head);
    const made = { unitId: expect.any(String), transactionId: record.units[0].transactionId };
    expect(record.units).toEqual([
      { ...d, ...made },
      { ...c, ...made, inversePatch: { description: null } }
    ]);
    expect(new Set(record.units.map(unit => unit.unitId)).size).toBe(2);
    expect(made.transactionId).toEqual(expect.any(String));
    // 内容与当时的合并预览结果逐字段一致，也就是甲第 3 个版本的数据
    expect((await space.commit(admin, head)).records).toEqual((await space.candidate(admin, candidate.id)).records);
    expect((await space.records(admin)).records).toEqual(result);
    // 沿全部父回溯只经过主干上的版本：甲分支上的 3 个版本与更早那条分支上的版本都不在其中
    expect([...ancestors(space, head)].sort()).toEqual([head, first, space.state.root].sort());
    for (const id of [...work.commits, ...early.commits]) expect(ancestors(space, head).has(id), id).toBe(false);
    // 版本行带合并预览标识，主干上的版本据此认出
    const meta = (await space.store.commits([head])).get(head)!;
    expect(meta.candidateId).toBe(candidate.id);
    expect(onTrunk(meta)).toBe(true);
  });

  it('历史读到的合并版本带合并预览、作者是合并人乙；经合并预览找回变更请求，变更请求列出分支上的 3 个版本与作者甲；审计记下来源分支、合并时的来源头与合并预览（AC#2）', async () => {
    const { space, first, work, prId } = await approvedThreeVersions();
    const candidateId = space.state.prs[prId].candidateId!;
    const head = await merge(space, prId, yi);
    const [version] = (await space.history(yi, { branch: 'shared' })).commits;
    expect(version).toEqual({
      id: head,
      parentIds: [first],
      kind: 'normal',
      authorId: yi.id,
      message: 'Merge 调价',
      createdAt: expect.any(String),
      candidateId
    });
    // 追溯：主干版本 → 合并预览 → 变更请求 → 来源分支上的各版本与作者
    expect(space.state.candidates[version.candidateId!].prId).toBe(prId);
    const versions = await space.history(yi, { prId });
    expect(versions.commits.map(commit => [commit.id, commit.authorId])).toEqual(
      [...work.commits].reverse().map(id => [id, jia.id])
    );
    expect(versions.nextBefore).toBeNull();
    // 审计：合并人是乙，详情带来源分支、合并时的来源头与合并预览
    const audit = space.state.audit.filter(event => event.action === 'merge').at(-1)!;
    expect(audit.actorId).toBe(yi.id);
    expect(audit.details).toMatchObject({
      prId,
      candidateId,
      expectedSource: work.head,
      result: { head, prId, taskId: 'jia', candidateId, source: work.head }
    });
  });

  it('无需审核时同样写单父版本：父是事务内读到的主干头，审计记下合并人；需要审核与无需审核走同一条合并写入（AC#3）', async () => {
    const { space, first, work, prId } = await approvedThreeVersions('none');
    const head = await merge(space, prId, admin);
    expect(space.store.record(head)).toMatchObject({ kind: 'normal', parentIds: [first], authorId: admin.id });
    expect(ancestors(space, head).has(work.head)).toBe(false);
    expect(space.state.audit.at(-1)).toMatchObject({ action: 'merge', actorId: admin.id });
    // 再合一次：父是此刻的主干头，不是更早的版本
    const next = await branch(space, admin, 'next', [{ ...(await content(space, head)), e: category('键盘') }]);
    const nextPr = await request(space, admin, next.id, '再合一次');
    const second = await merge(space, nextPr, admin);
    expect(space.store.record(second)).toMatchObject({ kind: 'normal', parentIds: [head], authorId: admin.id });
  });

  it('合并之后来源分支是终态：推送、重开变更请求、以它为起点新建分支都被服务端拒绝，云端数据不变（AC#4）', async () => {
    const { space, work, prId } = await approvedThreeVersions();
    await merge(space, prId, yi);
    const before = structuredClone(space.state);
    const shared = await space.records(admin);
    const late = taskCommit({
      id: 'late',
      parent: work.head,
      authorId: jia.id,
      message: '合并之后',
      changes: diffAssets(await content(space, work.head), {
        ...(await content(space, work.head)),
        x: category('合并之后')
      })
    });
    // 推送到已合并的分支
    await expect(
      act(space, { type: 'upload', register: null, taskId: work.id, expectedHead: work.head, commits: [late] }, jia)
    ).rejects.toMatchObject({ code: 'state', message: '此分支已合并，请新建分支' });
    // 重开它的变更请求
    for (const status of ['review', 'draft'] as const)
      await expect(
        act(space, { type: 'pr_state', prId, status, expectedRevision: space.state.prs[prId].revision }, jia)
      ).rejects.toMatchObject({ code: 'state', message: '已合并的变更请求不能重开' });
    // 绕过界面在它上面另建一条变更请求（终态，C09、C12）
    await expect(
      act(
        space,
        { type: 'pr', id: 'again', taskId: work.id, title: '再合一次', description: '', target: 'shared' },
        jia
      )
    ).rejects.toMatchObject({ code: 'state', message: '此分支已合并，请新建分支' });
    // 以它为起点新建分支：首次推送登记的起点不在主干的第一父链上，建分支要求起点是此刻的主干头
    await expect(
      act(
        space,
        {
          type: 'upload',
          register: { name: '接着改', base: work.head },
          taskId: 'after',
          expectedHead: work.head,
          commits: [{ ...late, commitId: 'after-1' }]
        },
        jia
      )
    ).rejects.toMatchObject({ code: 'ancestry', message: '分支的起点不在主干的历史上' });
    await expect(
      act(space, { type: 'task', id: 'after', name: '接着改', expectedHead: work.head }, jia)
    ).rejects.toMatchObject({ code: 'stale' });
    expect(space.state).toEqual(before);
    expect(await space.records(admin)).toEqual(shared);
    expect(space.store.record('late')).toBeUndefined();
  });

  it('另一台设备从合并前的主干头拉取：只下发这一个单父版本，过得了平台导入的批次规则，父是前一个主干版本（AC#5 的下发部分）', async () => {
    const { space, first, prId } = await approvedThreeVersions();
    const head = await merge(space, prId, yi);
    const page = await downloadOf(space)({ branch: 'shared' }, first);
    expect(page).toMatchObject({ head, more: false });
    expect(page.commits.map(commit => [commit.commitId, commit.kind, commit.parentIds])).toEqual([
      [head, 'normal', [first]]
    ]);
    expect(checkCommitExchangeBatch(page.commits)).toBeUndefined();
    // 从零下发：只有主干上的版本，分支上的版本不再随合并带下来
    const all = await downloadOf(space)({ branch: 'shared' }, null);
    expect(all.commits.map(commit => commit.commitId)).toEqual([space.state.root, first, head]);
    expect(checkCommitExchangeBatch(all.commits)).toBeUndefined();
  });

  it('升级前的双父合并版本与压缩合并版本同在主干上：历史分页、内容、对比与从更早的主干头下发都照常，旧版本的父与标识不变（AC#6）', async () => {
    const space = create('none');
    const root = space.state.root;
    // 升级前：A 分支经旧形状合并（两个父，第二父是分支头）
    const afterA: Records = { c: category('电脑') };
    const a = await branch(space, admin, 'a', [afterA]);
    const aPr = await request(space, admin, 'a', '旧合并');
    const legacy = await legacyMerge(space, aPr, admin);
    const legacyRecord = space.store.record(legacy)!;
    expect(legacyRecord).toMatchObject({ kind: 'merge', parentIds: [root, a.head] });
    // 升级后：B 分支以旧合并版本为起点，经压缩合并
    const afterB1: Records = { ...afterA, d: category('显示器') };
    const afterB2: Records = { ...afterB1, c: category('电脑', '办公用') };
    const b = await branch(space, jia, 'b', [afterB1, afterB2]);
    const bPr = await request(space, jia, 'b', '新合并');
    const squash = await merge(space, bPr, admin);
    // 旧版本没有被改写
    expect(space.store.record(legacy)).toEqual(legacyRecord);
    expect((await space.store.commits([legacy])).get(legacy)?.candidateId).toBe(space.state.prs[aPr].candidateId);
    // 历史沿第一父跨两种形状分页
    const firstPage = await space.history(admin, { branch: 'shared', limit: 1 });
    expect(firstPage.commits.map(commit => commit.id)).toEqual([squash]);
    const secondPage = await space.history(admin, { branch: 'shared', limit: 1, before: firstPage.nextBefore! });
    expect(secondPage.commits.map(commit => [commit.id, commit.kind])).toEqual([[legacy, 'merge']]);
    expect(secondPage.nextBefore).toBeNull();
    expect((await space.history(admin, { prId: aPr })).commits.map(commit => commit.id)).toEqual([a.head]);
    expect((await space.history(admin, { prId: bPr })).commits.map(commit => commit.id)).toEqual(
      [...b.commits].reverse()
    );
    // 内容：两种主干版本与两条分支上的版本都按各自的时刻推导
    const atLegacy = present(await content(space, legacy));
    expect(atLegacy).toEqual(afterA);
    expect(await content(space, squash)).toEqual(afterB2);
    expect(await content(space, a.head)).toEqual(afterA);
    expect(present(await content(space, b.commits[0]))).toEqual(afterB1);
    expect(await content(space, b.head)).toEqual(afterB2);
    // 对比跨越新旧两种版本：差异就是 B 分支带来的改动
    expect(diffAssets(atLegacy, await content(space, squash))).toEqual(diffAssets(afterA, afterB2));
    // 另一台设备从更早的主干头拉取：旧版本连同它带进来的侧枝、压缩合并版本，一页过得了平台导入的批次规则
    const download = downloadOf(space);
    const fromRoot = await download({ branch: 'shared' }, root);
    expect(fromRoot.commits.map(commit => commit.commitId)).toEqual([a.head, legacy, squash]);
    expect(checkCommitExchangeBatch(fromRoot.commits)).toBeUndefined();
    // 从旧合并版本之后拉取：只有压缩合并版本，B 分支上的版本不下发
    expect((await download({ branch: 'shared' }, legacy)).commits.map(commit => commit.commitId)).toEqual([squash]);
  });

  it('以合并前的主干头为起点的分支：合并预览以压缩合并版本为目标照常三方合并，同字段修改报冲突，选择之后合并到主干；接替分支以最新主干为起点登记（AC#7 的服务端部分）', async () => {
    const { space, first, prId } = await approvedThreeVersions();
    // 丁在合并之前的主干头上起步，改了甲也改了的那个字段
    const start = await content(space, first);
    const d = await branch(space, ding, 'ding', [{ ...start, c: category('电脑', '丁的说明') }], first);
    const head = await merge(space, prId, yi);
    const dPr = await request(space, ding, d.id, '丁的修改');
    const candidate = space.state.candidates[space.state.prs[dPr].candidateId!];
    expect(candidate).toMatchObject({ base: first, source: d.head, target: head });
    expect(candidate.conflicts.map(conflict => conflict.key)).toEqual(['c/description']);
    // 选择之前主干与原分支都不变
    expect(space.state.head).toBe(head);
    expect(space.state.tasks[d.id].head).toBe(d.head);
    // 接替分支以最新主干为起点：首次推送登记的起点在主干的第一父链上，血缘截断在压缩合并版本上
    const latest = await content(space, head);
    const replayed = taskCommit({
      id: 'ding-next-1',
      parent: head,
      authorId: ding.id,
      message: '重放丁的修改',
      changes: diffAssets(latest, { ...latest, c: category('电脑', '丁的说明') })
    });
    await act(
      space,
      {
        type: 'upload',
        register: { name: '丁的修改', base: head },
        taskId: 'ding-next',
        expectedHead: head,
        commits: [replayed]
      },
      ding
    );
    expect(space.state.tasks['ding-next']).toMatchObject({ base: head, head: replayed.commitId });
    expect((await space.store.lineage(replayed.commitId)).anchor.id).toBe(head);
    expect(await content(space, replayed.commitId)).toEqual({ ...latest, c: category('电脑', '丁的说明') });
    // 原分支的冲突逐项选择之后照常合并：父是此刻的主干头
    const chosen = await regenerate(space, dPr, ding, [{ key: 'c/description', choice: 'source' }]);
    expect(chosen.conflicts).toEqual([]);
    await approve(space, dPr, yi);
    const merged = await merge(space, dPr, yi);
    expect(space.store.record(merged)).toMatchObject({ kind: 'normal', parentIds: [head] });
    expect((await space.records(admin)).records['c']).toEqual(category('电脑', '丁的说明'));
    expect((await space.records(admin)).records['d']).toEqual(category('显示屏'));
  });

  it('两条都已获批准：合并第一条后第二条的合并预览过期、合并被拒，重算并重新批准后才能合并；主干依次多出两个单父版本，第一条带来的数据没有被覆盖（AC#8 的服务端部分）', async () => {
    const space = create();
    const base = space.state.head;
    const one = await branch(space, jia, 'one', [{ c: category('电脑') }]);
    const two = await branch(space, ding, 'two', [{ d: category('显示器') }], base);
    const onePr = await request(space, jia, one.id, '第一条');
    const twoPr = await request(space, ding, two.id, '第二条');
    await approve(space, onePr, yi);
    await approve(space, twoPr, yi);
    const stale = space.state.prs[twoPr].candidateId!;
    const first = await merge(space, onePr, yi);
    await expect(mergeCommand(space, twoPr, yi, stale)).rejects.toMatchObject({ code: 'stale' });
    expect(space.state.head).toBe(first);
    const fresh = await regenerate(space, twoPr, ding);
    expect(fresh.target).toBe(first);
    // 新的合并预览要重新批准
    await expect(mergeCommand(space, twoPr, yi)).rejects.toMatchObject({ code: 'approval' });
    await approve(space, twoPr, yi);
    const second = await merge(space, twoPr, yi);
    expect(space.store.record(first)).toMatchObject({ kind: 'normal', parentIds: [base] });
    expect(space.store.record(second)).toMatchObject({ kind: 'normal', parentIds: [first] });
    expect((await space.records(admin)).records).toEqual({ c: category('电脑'), d: category('显示器') });
  });

  it('合并预览没有改动（分支上的修改已全部在主干上）时合并被拒并写明原因，先于审批报出，主干不变；这条变更请求可以关闭', async () => {
    const space = create();
    const base = space.state.head;
    const same: Records = { c: category('电脑') };
    const one = await branch(space, jia, 'one', [same]);
    const two = await branch(space, ding, 'two', [same], base);
    const onePr = await request(space, jia, one.id, '第一条');
    await approve(space, onePr, yi);
    const head = await merge(space, onePr, yi);
    const twoPr = await request(space, ding, two.id, '同样的修改');
    const candidate = space.state.candidates[space.state.prs[twoPr].candidateId!];
    expect(candidate).toMatchObject({ conflicts: [], checks: [], changes: [] });
    // 还没有批准：报的是没有改动，不是缺少批准——等批准也合不进去
    await expect(mergeCommand(space, twoPr, yi)).rejects.toMatchObject({
      code: 'empty',
      message: '合并预览没有改动：分支上的修改已全部在主干上，可以关闭这条变更请求'
    });
    await approve(space, twoPr, yi);
    await expect(mergeCommand(space, twoPr, yi)).rejects.toMatchObject({ code: 'empty' });
    expect(space.state.head).toBe(head);
    expect(space.state.prs[twoPr].status).toBe('review');
    await act(
      space,
      { type: 'pr_state', prId: twoPr, status: 'closed', expectedRevision: space.state.prs[twoPr].revision },
      ding
    );
    expect(space.state.prs[twoPr].status).toBe('closed');
  });

  it('分支血缘截断在压缩合并版本上：读分支版本的内容只走分支上的版本与它的起点，不随主干上的版本数增长；主干版本的内容不走血缘', async () => {
    const space = create('none');
    let records: Records = {};
    for (const index of [1, 2, 3, 4, 5]) {
      records = { ...records, [`c${index}`]: category(`分类 ${index}`) };
      const work = await branch(space, admin, `t${index}`, [records]);
      await merge(space, await request(space, admin, work.id, `合并 ${index}`), admin);
    }
    const head = space.state.head;
    const t = await branch(space, jia, 'tail', [
      { ...records, x: category('分支一') },
      { ...records, x: category('分支二') }
    ]);
    space.store.resetStats();
    const lineage = await space.store.lineage(t.head);
    expect(lineage.anchor).toMatchObject({ id: head, kind: 'normal' });
    expect(lineage.links.map(link => link.id)).toEqual([...t.commits].reverse());
    // 只读了两个分支版本加它的起点，与主干上已有 5 个合并版本无关
    expect(space.store.stats.rows).toBe(3);
    expect(await content(space, t.head)).toEqual({ ...records, x: category('分支二') });
    space.store.resetStats();
    expect(await content(space, head)).toEqual(records);
    expect(space.store.stats.calls).not.toContain('lineage');
  });

  it('历史分页的游标按同一判定分边：主干上的压缩合并版本不能当分支历史的游标，分支上的版本不能当主干历史的游标', async () => {
    const { space, first, work, prId } = await approvedThreeVersions();
    const head = await merge(space, prId, yi);
    await expect(space.history(admin, { prId, before: head })).rejects.toMatchObject({ code: 'not_found' });
    await expect(space.history(admin, { branch: 'shared', before: work.head })).rejects.toMatchObject({
      code: 'not_found'
    });
    expect((await space.history(admin, { branch: 'shared', before: head })).commits.map(commit => commit.id)).toEqual([
      first
    ]);
  });
});
