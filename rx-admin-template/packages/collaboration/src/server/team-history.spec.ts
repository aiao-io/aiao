/**
 * 新预览的历史部分在平台的钩子里算（ADMIN-US-290 阶段 E2，构建计划 X9、T20）：接替过的分支「覆盖了主干的更新」的标注，与锚定的记录在新
 * 结果里变了而重新打开的讨论。阶段 C 的命令入口在调平台之前、照引擎的写法算这两样（`lifted-commands.ts` 的 `prepareHistory()` 与
 * `oneStepPreview()`：`previewInputs()` → `preload()` → `generatePreview()`）；这里每个场景的期望（`expected`）都是逐字写出的，在 f3e76ca4 上
 * 与命令入口在同一段历史上算出的逐项核对过一次，那条路径删掉之后不再重录。
 */
import { describe, expect, it } from 'vitest';
import type { PullRequest, Thread } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import {
  adminDesk,
  category,
  commitStoreOf,
  directPolicy,
  headOf,
  historyExtension,
  landOnTrunk,
  loadedState,
  pushBranch,
  regenerate,
  registerBranch,
  submitBranch,
  type AdminDesk
} from './admin-desk.testing.js';
import { preload } from './content.js';
import { generatePreview, previewInputs } from './governance.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { adminKey } from './team-app-store.js';
import { needsHistory, previewHistoryOf, type HistoryReads, type PreviewHistory } from './team-history.js';
import { deskMembers, deskPartition, type TeamUnit } from './team-server.testing.js';

const { owner, merger } = deskMembers;

/** 钩子里算历史部分的扩展：算完重新打开该打开的讨论（命令的收尾由它写，这里只写这一样）。 */
const observed = () =>
  historyExtension({
    after: async ({ app, partition }, _event, histories) => {
      for (const { reopenedThreads } of histories.values()) await app.reopenThreads(partition, reopenedThreads);
    }
  });

/** 阶段 C 的命令入口在调平台之前算的那一份（见文件说明）：`pull` 不在时按即将建出的变更请求算。 */
async function wrapperHistory(
  desk: AdminDesk,
  taskId: string,
  pending: readonly TeamUnit[] = []
): Promise<PreviewHistory> {
  const pullId = `pr-${taskId}`;
  const state = await loadedState(desk, async loader => {
    await loader.task(taskId, 'none');
    await loader.prs([pullId]);
    await loader.prThreads(pullId);
    const anchored = Object.values(loader.state.threads).flatMap(thread => thread.candidateId ?? []);
    const resolved = Object.values(loader.state.threads).flatMap(thread => thread.resolvedCandidateId ?? []);
    await loader.candidates([...anchored, ...resolved]);
  });
  const known: PullRequest | undefined = state.prs[pullId];
  const pr: PullRequest = known ?? {
    id: pullId,
    taskId,
    authorId: owner,
    title: taskId,
    description: '',
    target: 'shared',
    status: 'review',
    revision: 0,
    candidateId: null,
    subscribers: [owner],
    autoMerge: null
  };
  state.prs[pullId] = pr;
  const units = pending as unknown as Parameters<typeof previewInputs>[4];
  const facts = await preload(await commitStoreOf(desk), {
    type: 'inputs',
    ...previewInputs(state, state.tasks[taskId], known, [], units)
  });
  const env = { now: 1000, id: () => 'preview' };
  const user = { id: owner, email: '', verified: true };
  const run = { facts, effects: noEffects(), checks: undefined, quota: defaultQuota };
  const { candidate, reopenedThreads } = generatePreview(state, user, pr, [], env, run);
  return { overrides: candidate.overrides, reopenedThreads };
}

/** 一条已解决、必须处理、锚定到记录的讨论。 */
const anchored = (id: string, candidateId: string, recordId: string, patch: Partial<Thread> = {}): Thread => ({
  id,
  prId: 'pr-a',
  candidateId,
  recordId,
  field: 'name',
  required: true,
  resolved: true,
  resolvedCandidateId: null,
  revision: 1,
  comments: [],
  ...patch
});

/**
 * 主干先有五条分类（原起点），之后三个版本：改名 `cat` 与 `gone` 再删掉 `lost`；再改 `cat` 的说明；更新之后（起点之后）主干又改了一次
 * `cat` 的说明。交回原起点与那几个版本。
 */
async function moved(desk: AdminDesk) {
  const origin = await landOnTrunk(desk, 'seed', [
    category('insert', 'cat', { name: '办公', description: '旧' }),
    category('insert', 'gone', { name: '家具' }),
    category('insert', 'lost', { name: '耗材' }),
    category('insert', 'still', { name: '图书' }),
    category('insert', 'other', { name: '车辆' })
  ]);
  const renamed = await landOnTrunk(desk, 'rename', [
    category('update', 'cat', { name: '主干的' }, { name: '办公' }),
    category('update', 'gone', { name: '家具二' }, { name: '家具' }),
    category('delete', 'lost', null, { name: '耗材' })
  ]);
  const described = await landOnTrunk(desk, 'describe', [
    category('update', 'cat', { description: '主干的说明' }, { description: '旧' })
  ]);
  return { origin, renamed, described };
}

/** 接替过的分支上的改动：主干改过的名称换回自己的、删掉主干改过的一条、重新建出主干删掉的一条；另有两处与主干的更新无关。 */
const succeeded: readonly TeamUnit[] = [
  category('update', 'cat', { name: '我的' }, { name: '主干的' }),
  category('delete', 'gone', null, { name: '家具二' }),
  category('insert', 'lost', { name: '耗材二' }),
  category('update', 'still', { name: '图书二' }, { name: '图书' }),
  category('insert', 'fresh', { name: '新的' })
];

/** {@link succeeded} 的三处覆盖：主干在版本 `renamed`（`Merge rename`）里改过、分支又改了的。 */
const overridden = (renamed: string): PreviewHistory['overrides'] => {
  const version = { id: renamed, message: 'Merge rename', authorId: merger };
  return [
    { recordId: 'cat', entity: 'AssetCategory', field: 'name', origin: '办公', main: '主干的', version },
    {
      recordId: 'gone',
      entity: 'AssetCategory',
      field: null,
      origin: { entity: 'AssetCategory', fields: { name: '家具' } },
      main: { entity: 'AssetCategory', fields: { name: '家具二' } },
      version
    },
    {
      recordId: 'lost',
      entity: 'AssetCategory',
      field: null,
      origin: { entity: 'AssetCategory', fields: { name: '耗材' } },
      main: null,
      version
    }
  ];
};

describe('覆盖了主干的更新（原起点 → 起点之间主干改过、分支又改了的）', () => {
  it('送审：字段、整条删除与重新建出各一处，与命令入口今天算的逐项相同；起点之后主干再前进不影响', async () => {
    const { extension, historyOf } = observed();
    const { desk } = await adminDesk(extension, directPolicy);
    const { origin, renamed } = await moved(desk);
    await registerBranch(desk, owner, 'a', succeeded, origin);
    await landOnTrunk(desk, 'later', [
      category('update', 'cat', { description: '起点之后的' }, { description: '主干的说明' })
    ]);
    const expected = { overrides: overridden(renamed), reopenedThreads: [] };
    expect(await wrapperHistory(desk, 'a')).toEqual(expected);
    const { candidate } = await submitBranch(desk, owner, 'a');
    expect(historyOf(candidate.candidateId)).toEqual(expected);
  });

  it('审核中推送：新版本带来的覆盖也算上（命令入口按还没入库的单元算，钩子里它们已在分支上）', async () => {
    const { extension, historyOf } = observed();
    const { desk } = await adminDesk(extension, directPolicy);
    const { origin, described } = await moved(desk);
    await registerBranch(desk, owner, 'a', succeeded.slice(3), origin);
    const first = await submitBranch(desk, owner, 'a');
    expect(historyOf(first.candidate.candidateId).overrides).toEqual([]);
    const units = [category('update', 'cat', { description: '我的说明' }, { description: '主干的说明' })];
    const expected = {
      overrides: [
        {
          recordId: 'cat',
          entity: 'AssetCategory',
          field: 'description',
          origin: '旧',
          main: '主干的说明',
          version: { id: described, message: 'Merge describe', authorId: merger }
        }
      ],
      reopenedThreads: []
    };
    expect(await wrapperHistory(desk, 'a', units)).toEqual(expected);
    await pushBranch(desk, owner, 'a', units);
    const { candidateId } = desk.database.state.pulls[`${deskPartition.teamId}|${deskPartition.appId}|pr-a`];
    expect(historyOf(candidateId ?? '')).toEqual(expected);
  });

  it('一键合并：平台那一步已把主干推进、来源分支已压缩进主干，标注仍按预览的起点算', async () => {
    const { extension, historyOf } = observed();
    const { desk, admin } = await adminDesk(extension, directPolicy);
    const { origin, renamed } = await moved(desk);
    const expectedSourceHead = await registerBranch(desk, merger, 'a', succeeded, origin);
    const expected = { overrides: overridden(renamed), reopenedThreads: [] };
    expect(await wrapperHistory(desk, 'a')).toEqual(expected);
    const { candidate } = await desk.post<{ candidate: { candidateId: string } }>(merger, 'pulls/merge-branch', {
      sourceRef: 'tasks/a',
      title: 'a',
      expectedSourceHead
    });
    expect(historyOf(candidate.candidateId)).toEqual(expected);
    const stored = admin().candidateMeta[adminKey(deskPartition, candidate.candidateId)];
    expect(stored.overrides).toEqual(expected.overrides);
  });

  it('原起点不在起点往回的主干上：不标注（同现行）', async () => {
    const { extension, historyOf } = observed();
    const { desk, admin } = await adminDesk(extension, directPolicy);
    await moved(desk);
    const head = await registerBranch(desk, owner, 'a', succeeded);
    const later = await landOnTrunk(desk, 'later', [category('insert', 'n', { name: '晚于起点' })]);
    for (const originBase of [head, later]) {
      admin().tasks[adminKey(deskPartition, 'a')].originBase = originBase;
      const expected = { overrides: [], reopenedThreads: [] };
      expect(await wrapperHistory(desk, 'a')).toEqual(expected);
      const candidateId =
        originBase === head ?
          (await submitBranch(desk, owner, 'a')).candidate.candidateId
        : await regenerate(desk, owner, 'pr-a');
      expect(historyOf(candidateId)).toEqual(expected);
    }
  });
});

describe('重新打开已解决的必须处理讨论（锚定的记录在新结果里变了）', () => {
  /** 主干有三条分类，分支改了其中一条的名称并送审；交回第一份预览的标识。 */
  async function submitted() {
    const { extension, historyOf } = observed();
    const { desk, admin } = await adminDesk(extension, directPolicy);
    await landOnTrunk(desk, 'seed', [
      category('insert', 'cat', { name: '办公', description: '旧' }),
      category('insert', 'other', { name: '车辆', description: '旧' }),
      category('insert', 'still', { name: '图书' })
    ]);
    await registerBranch(desk, owner, 'a', [category('update', 'cat', { name: '我的' }, { name: '办公' })]);
    const { candidate } = await submitBranch(desk, owner, 'a');
    const put = (...threads: Thread[]) => {
      for (const thread of threads) admin().threads[adminKey(deskPartition, thread.id)] = thread;
    };
    return { desk, admin, historyOf, first: candidate.candidateId, put };
  }

  it('推送改了锚定的字段：只打开字段或整条记录变了的；没变的、不是必须处理的、没解决的不动', async () => {
    const { desk, admin, historyOf, first, put } = await submitted();
    put(
      anchored('field', first, 'cat'),
      anchored('row', first, 'cat', { field: null }),
      anchored('same-field', first, 'cat', { field: 'description' }),
      anchored('same-row', first, 'still', { field: null }),
      anchored('optional', first, 'cat', { required: false }),
      anchored('open', first, 'cat', { resolved: false }),
      anchored('loose', first, 'cat', { recordId: null, field: null })
    );
    const units = [category('update', 'cat', { name: '我的二' }, { name: '我的' })];
    const expected = { overrides: [], reopenedThreads: ['field', 'row'] };
    expect(await wrapperHistory(desk, 'a', units)).toEqual(expected);
    await pushBranch(desk, owner, 'a', units);
    const { candidateId } = admin().pullMeta[adminKey(deskPartition, 'pr-a')];
    expect(historyOf(candidateId ?? '')).toEqual(expected);
  });

  it('主干前进之后重新生成：只有主干改过的、分支没碰的记录同样比；与解决时的那份预览比，不是锚定时的', async () => {
    const { desk, historyOf, first, put } = await submitted();
    await pushBranch(desk, owner, 'a', [category('update', 'cat', { name: '我的二' }, { name: '我的' })]);
    const second = await regenerate(desk, owner, 'pr-a');
    put(
      anchored('trunk-only', first, 'other', { field: 'description' }),
      anchored('trunk-name', first, 'other'),
      anchored('resolved-later', first, 'cat', { resolvedCandidateId: second }),
      anchored('resolved-early', first, 'cat', { resolvedCandidateId: first }),
      anchored('trunk-row', second, 'other', { field: null, resolvedCandidateId: second })
    );
    await landOnTrunk(desk, 'later', [
      category('update', 'other', { description: '新' }, { description: '旧' }),
      category('update', 'cat', { description: '新' }, { description: '旧' })
    ]);
    const expected = { overrides: [], reopenedThreads: ['trunk-only', 'resolved-early', 'trunk-row'] };
    expect(await wrapperHistory(desk, 'a')).toEqual(expected);
    const third = await regenerate(desk, owner, 'pr-a');
    expect(historyOf(third)).toEqual(expected);
  });

  it('锚定的记录在新结果里删掉了、或原来没有现在有了：打开', async () => {
    const { desk, admin, historyOf, first, put } = await submitted();
    put(
      anchored('deleted', first, 'other', { field: null }),
      anchored('deleted-field', first, 'other'),
      anchored('added', first, 'late', { field: null }),
      anchored('never', first, 'nowhere', { field: null })
    );
    const units = [
      category('delete', 'other', null, { name: '车辆', description: '旧' }),
      category('insert', 'late', { name: '晚到' })
    ];
    const expected = { overrides: [], reopenedThreads: ['deleted', 'deleted-field', 'added'] };
    expect(await wrapperHistory(desk, 'a', units)).toEqual(expected);
    await pushBranch(desk, owner, 'a', units);
    const { candidateId } = admin().pullMeta[adminKey(deskPartition, 'pr-a')];
    expect(historyOf(candidateId ?? '')).toEqual(expected);
  });

  it('锚定的预览读不到：按内部错误失败，不当成没有变化', async () => {
    const { desk, put } = await submitted();
    put(anchored('broken', 'gone', 'cat'));
    await expect(
      pushBranch(desk, owner, 'a', [category('update', 'cat', { name: '我的二' }, { name: '我的' })])
    ).rejects.toMatchObject({ code: 'internal' });
  });
});

describe('不用读历史的预览', () => {
  it('从未更新过的分支、没有已解决的锚定讨论：两样都空，平台的历史一样都不读', async () => {
    const { extension, historyOf } = observed();
    const { desk, admin } = await adminDesk(extension, directPolicy);
    await moved(desk);
    await registerBranch(desk, owner, 'a', succeeded);
    const expected = { overrides: [], reopenedThreads: [] };
    expect(await wrapperHistory(desk, 'a')).toEqual(expected);
    const { candidate } = await submitBranch(desk, owner, 'a');
    expect(historyOf(candidate.candidateId)).toEqual(expected);
    const task = admin().tasks[adminKey(deskPartition, 'a')];
    expect(needsHistory(task, [])).toBe(false);
    expect(needsHistory({ ...task, originBase: task.base }, [])).toBe(false);
    expect(needsHistory({ ...task, originBase: 'earlier' }, [])).toBe(true);
    expect(needsHistory(task, [anchored('t', candidate.candidateId, 'cat')])).toBe(true);
    expect(headOf(desk, 'tasks/a')).toBe(candidate.source);
    const made = {
      via: 'candidate' as const,
      pullId: 'pr-a',
      previous: null,
      candidate,
      delta: { inserts: [], updates: [], deletes: [] },
      sideCommitIds: []
    };
    const scope = { reads: {} as HistoryReads, partition: deskPartition };
    expect(await previewHistoryOf(scope, { task, threads: [], schema: assetSchema }, made)).toEqual({
      overrides: [],
      reopenedThreads: []
    });
  });
});
