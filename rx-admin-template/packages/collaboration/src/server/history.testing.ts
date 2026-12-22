import { expect } from 'vitest';
import { checkRecords } from '../checks.js';
import { uuidv7 } from '../commit.js';
import { taskCommit } from '../commit.testing.js';
import type {
  Candidate,
  Commit,
  CommitContent,
  CommitPage,
  DataRow,
  HistoryQuery,
  Identity,
  Records,
  Resolution,
  SharedRecords,
  Value
} from '../model.js';
import { choose, pick, seeded } from '../random.testing.js';
import { canonical, mergeRecords } from '../records.js';
import { systemFieldOf } from '../schema.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import type { ReferenceSummary } from './reference.testing.js';

/** 随机历史测试需要的最小驱动：内存工作区与 PostgreSQL 仓储各自适配，走同一套场景与同一个全量快照对照。 */
export interface HistoryDriver {
  run(command: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** 当前的整页读取结果（成员与 PR 用于驱动场景，共享头在开始时就是共享分支根）。 */
  summary(): Promise<Pick<ReferenceSummary, 'members' | 'prs' | 'head'>>;
  records(): Promise<SharedRecords>;
  commit(id: string): Promise<CommitContent>;
  candidate(id: string): Promise<Candidate>;
  history(query: HistoryQuery): Promise<CommitPage>;
  /**
   * 一条分支压缩合并之后，与它共有提交的其他分支还能不能接着推送与合并：只跑 Admin 引擎时可以（缺省）；ADMIN-US-290 阶段 C 起合并经平台，
   * 平台 US-336 AC#4 拒绝（带着已经压缩合并过的提交，找不到可信的共同起点），回放到这里就不再动这些分支。原分支先合并、另存出的分支被拒
   * 照 D-45 第 1 项；另存出的分支先合并、原分支被拒照 D-56（待产品负责人确认），用例在 `admin-stack.spec.ts`。
   */
  readonly mergesCarriedSquashed?: false;
}
/** 一次回放的统计，供用例确认场景确实覆盖了合并、冲突与长链。 */
export interface HistoryStats {
  commits: number;
  merges: number;
  conflicts: number;
  resolved: number;
  forks: number;
  checks: number;
}

/** 记录之间的依赖：资产依赖分类，维护记录依赖资产；删除一条记录时连同依赖它的记录一起删除，保持结果通过检查。 */
function removeWithDependents(records: Records, id: string): void {
  delete records[id];
  for (const [other, row] of Object.entries(records))
    if (row.fields['categoryId'] === id || row.fields['assetId'] === id) removeWithDependents(records, other);
}
/**
 * 对记录做一次随机的、保持数据有效的编辑：新增分类/资产/维护记录，改名（名称池很小，不同任务容易重名而冲突或不通过检查），
 * 改金额与日期，清空或移除可选字段，删除记录及其依赖。`serial` 保证新增的名称与标识全局唯一。
 */
function validEdit(next: () => number, records: Records, serial: () => number): Records {
  const result = structuredClone(records);
  const ids = Object.keys(result);
  const of = (entity: string) => ids.filter(id => result[id].entity === entity);
  const [categories, assets, events] = [of('AssetCategory'), of('Asset'), of('AssetEvent')];
  const kind = pick(next, 9);
  if (kind === 0 || !categories.length) {
    result[`c${serial()}`] = {
      entity: 'AssetCategory',
      fields: { name: `分类 ${serial()}`, ...(next() < 0.5 ? { description: '说明' } : {}) }
    };
  } else if (kind === 1) {
    result[`a${serial()}`] = {
      entity: 'Asset',
      fields: {
        name: `资产 ${serial()}`,
        categoryId: choose(next, categories),
        purchasePrice: pick(next, 500),
        ...(next() < 0.5 ? { purchaseDate: '2026-01-02' } : {})
      }
    };
  } else if (kind === 2 && assets.length) {
    result[`e${serial()}`] = {
      entity: 'AssetEvent',
      fields: {
        summary: `维护 ${serial()}`,
        assetId: choose(next, assets),
        happenedAt: '2026-02-03',
        cost: pick(next, 90)
      }
    };
  } else if (kind === 3 && ids.length) {
    const id = choose(next, ids);
    result[id].fields[result[id].entity === 'AssetEvent' ? 'summary' : 'name'] = `名称 ${pick(next, 6)}`;
  } else if (kind === 4 && assets.length) {
    result[choose(next, assets)].fields['purchasePrice'] = pick(next, 500);
  } else if (kind === 5 && events.length) {
    result[choose(next, events)].fields['cost'] = pick(next, 90);
  } else if (kind === 6 && categories.length) {
    // 清空一律写 null：客户端改字段写的就是它；平台按补丁合并字段，只从反向补丁里看得出的「删掉字段」不成立（D-45 第 3 项）
    result[choose(next, categories)].fields['description'] = null;
  } else if (kind === 7 && ids.length > 2) {
    removeWithDependents(result, choose(next, ids));
  } else if (assets.length) {
    result[choose(next, assets)].fields['purchaseDate'] = `2026-0${1 + pick(next, 9)}-1${pick(next, 9)}`;
  }
  return result;
}

interface Task {
  id: string;
  base: string;
  head: string;
  content: Records;
  pr: string | null;
}

/**
 * 去掉取值为 null 的字段：回放把 null 与没有这个字段同等看待（D-45 第 3 项）。业务表的列总是在的，平台把之前没有的字段写成 null，
 * 三方合并也不把「没有」改成 null 算作改动。
 */
function withoutNulls(records: Records): Records {
  return Object.fromEntries(Object.entries(records).map(([id, row]) => [id, bareRow(row)]));
}
const bareRow = (row: DataRow): DataRow => ({
  ...row,
  fields: Object.fromEntries(Object.entries(row.fields).filter(([, value]) => value !== null))
});
/** 冲突的三方取值同样处理：字段冲突里 null 的一方当作没有，记录冲突里的整条记录去掉取值为 null 的字段。 */
function conflictsWithoutNulls(conflicts: Candidate['conflicts']) {
  const bare = (side: Value | DataRow | undefined) =>
    typeof side === 'object' && side !== null ? bareRow(side) : (side ?? undefined);
  return conflicts.map(({ base, source, target, ...conflict }) => ({
    ...conflict,
    base: bare(base),
    source: bare(source),
    target: bare(target)
  }));
}

/**
 * 随机回放一段多人协作历史，并在每一步与旧实现的「每个提交存全量快照」算法逐项对照：
 * 多个任务在不同的共享版本上起步、各自多次提交（含从中间提交另存分叉）、先后合并，共享分支因此产生长链；
 * 每次生成候选，都用全量快照上的三方合并算出同一份结果，要求候选记录、冲突与检查完全一致；
 * 每轮结束再核对共享记录与全部提交（任务提交与合并提交）的内容都与各自的全量快照相同。
 */
export async function replayHistory(seed: number, driver: HistoryDriver, rounds = 8): Promise<HistoryStats> {
  const next = seeded(seed);
  let counter = 0;
  const serial = () => ++counter;
  const stats: HistoryStats = { commits: 0, merges: 0, conflicts: 0, resolved: 0, forks: 0, checks: 0 };
  /** 旧实现：每个提交一份全量记录；共享分支根是空记录。 */
  const snapshots = new Map<string, Records>();
  let shared: Records = {};
  const initial = await driver.summary();
  let head: string = initial.head;
  snapshots.set(head, {});
  /** 共享分支上的合并提交，从新到旧（根不在其中）。 */
  const mergeHeads: string[] = [];
  const content = (id: string): Records => snapshots.get(id)!;
  const tasks: Task[] = [];
  const author = initial.members[0].id;
  /** 客户端上传过的每个提交，另存分叉时原样重传其中的已有祖先。 */
  const sealed = new Map<string, Commit>();

  const upload = async (task: Task, count: number) => {
    const commits: Commit[] = [];
    let parent = task.head;
    let current = task.content;
    for (let index = 0; index < count; index++) {
      // 几次编辑可能互相抵消：普通版本至少要有一个单元（平台的批次规则，命令解析时拒绝空版本），抵消了就重来
      let after = current;
      let changes = diffAssets(current, after);
      while (!changes.length) {
        after = Array.from({ length: 1 + pick(next, 3) }).reduce<Records>(
          records => validEdit(next, records, serial),
          current
        );
        changes = diffAssets(current, after);
      }
      const commit = taskCommit({
        id: uuidv7(),
        parent,
        authorId: author,
        message: `提交 ${serial()}`,
        changes
      });
      snapshots.set(commit.commitId, structuredClone(after));
      sealed.set(commit.commitId, commit);
      commits.push(commit);
      parent = commit.commitId;
      current = after;
    }
    await driver.run({ type: 'upload', register: null, taskId: task.id, expectedHead: task.head, commits });
    task.head = parent;
    task.content = current;
    stats.commits += count;
  };
  /**
   * 另存为新任务：从原任务的共同起点出发，原样重传原任务前几个提交（服务端必须认出它们是已有祖先，不重复写入），
   * 再追加一个新提交；新任务与原任务共用这几个提交，各自的头不同。
   */
  const fork = async (origin: Task) => {
    const chain = await chainOf(origin);
    const carried = chain.slice(0, pick(next, chain.length + 1));
    const parent = carried.at(-1) ?? origin.base;
    const before = content(parent);
    const after = validEdit(next, before, serial);
    const commit = taskCommit({
      id: uuidv7(),
      parent,
      authorId: author,
      message: `分叉 ${serial()}`,
      changes: diffAssets(before, after)
    });
    snapshots.set(commit.commitId, structuredClone(after));
    sealed.set(commit.commitId, commit);
    const task: Task = {
      id: `t${serial()}`,
      base: origin.base,
      head: commit.commitId,
      content: after,
      pr: null
    };
    await driver.run({
      type: 'fork',
      id: task.id,
      name: `分叉 ${task.id}`,
      taskId: origin.id,
      expectedHead: origin.base,
      commits: [...carried.map(id => sealed.get(id)!), commit]
    });
    tasks.push(task);
    stats.commits++;
    stats.forks++;
  };
  /** 任务自共同起点以来的提交 ID，由旧到新，按本地记下的父链。 */
  const sealedChain = (task: Task) => {
    const chain: string[] = [];
    for (let cursor = task.head; cursor !== task.base; cursor = sealed.get(cursor)!.parentIds[0]) chain.unshift(cursor);
    return chain;
  };
  /** 任务自共同起点以来的提交 ID，由旧到新：经提交历史分页逐页读取（每页 2 个，顺带覆盖翻页），再与本地记下的父链核对。 */
  const chainOf = async (task: Task) => {
    const chain: string[] = [];
    let before: string | undefined;
    do {
      const page = await driver.history({ taskId: task.id, limit: 2, ...(before ? { before } : {}) });
      chain.unshift(...page.commits.map(commit => commit.id).reverse());
      before = page.nextBefore ?? undefined;
    } while (before);
    expect(chain).toEqual(sealedChain(task));
    return chain;
  };
  const resolutionsFor = (conflicts: Candidate['conflicts']): Resolution[] =>
    conflicts.map(conflict => {
      const choice = choose(next, ['source', 'target', 'custom'] as const);
      if (choice !== 'custom') return { key: conflict.key, choice };
      if (conflict.field === null) return { key: conflict.key, choice, value: null };
      const numeric = typeof conflict.source === 'number' || typeof conflict.target === 'number';
      return { key: conflict.key, choice, value: numeric ? 12.5 : `自定义 ${serial()}` };
    });
  /** 生成候选并与全量快照上的三方合并逐项对照；返回候选。 */
  const candidateFor = async (task: Task, resolutions: Resolution[]) => {
    const revision = (await driver.summary()).prs.find(pr => pr.id === task.pr)!.revision;
    const result = await driver.run({ type: 'candidate', prId: task.pr, expectedRevision: revision, resolutions });
    const candidate = await driver.candidate(String(result['candidateId']));
    const expected = mergeRecords(
      withoutNulls(content(task.base)),
      withoutNulls(content(task.head)),
      withoutNulls(shared),
      resolutions,
      systemFieldOf(assetSchema)
    );
    // 经 HTTP 或 JSONB 往返的结果没有值为 undefined 的键，两边都按 JSON 形态比较
    const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
    expect(canonical(withoutNulls(candidate.records))).toBe(canonical(withoutNulls(expected.records)));
    expect(canonical(wire(conflictsWithoutNulls(candidate.conflicts)))).toBe(
      canonical(wire(conflictsWithoutNulls(expected.conflicts)))
    );
    // 服务端只读改动过的记录做定向检查，这里在全量快照上按同一份清单检查整份结果，两者必须一致
    expect(canonical(candidate.checks)).toBe(canonical(checkRecords(assetSchema, expected.records)));
    expect({ base: candidate.base, source: candidate.source, target: candidate.target }).toEqual({
      base: task.base,
      source: task.head,
      target: head
    });
    return candidate;
  };
  /** 与刚压缩合并的分支共有提交的其他分支，不再推送与合并（见 {@link HistoryDriver.mergesCarriedSquashed}）。 */
  const dropCarriers = (merged: Task) => {
    const squashed = new Set(sealedChain(merged));
    for (const task of tasks.filter(item => sealedChain(item).some(id => squashed.has(id))))
      tasks.splice(tasks.indexOf(task), 1);
  };
  const attempt = async (task: Task) => {
    if (!task.pr) {
      task.pr = `p${serial()}`;
      await driver.run({
        type: 'pr',
        id: task.pr,
        taskId: task.id,
        title: `PR ${task.pr}`,
        description: '',
        target: 'shared'
      });
      await driver.run({ type: 'pr_state', prId: task.pr, status: 'review', expectedRevision: 0 });
    }
    let candidate = await candidateFor(task, []);
    if (candidate.conflicts.length) {
      stats.conflicts += candidate.conflicts.length;
      candidate = await candidateFor(task, resolutionsFor(candidate.conflicts));
      stats.resolved++;
    }
    if (candidate.checks.length) stats.checks++;
    if (candidate.conflicts.length || candidate.checks.length) return;
    const merge = {
      type: 'merge',
      prId: task.pr,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target
    };
    // 合并预览没有改动（分支上的修改已全部在主干上）：压缩合并没有可写的单元，合并被拒，主干不变；关闭这条变更请求（ADMIN-US-275）
    if (canonical(withoutNulls(candidate.records)) === canonical(withoutNulls(shared))) {
      await expect(driver.run(merge)).rejects.toMatchObject({ code: 'empty' });
      const revision = (await driver.summary()).prs.find(pr => pr.id === task.pr)!.revision;
      await driver.run({ type: 'pr_state', prId: task.pr, status: 'closed', expectedRevision: revision });
      tasks.splice(tasks.indexOf(task), 1);
      return;
    }
    const merged = await driver.run(merge);
    head = String(merged['head']);
    mergeHeads.unshift(head);
    shared = structuredClone(candidate.records);
    snapshots.set(head, structuredClone(shared));
    tasks.splice(tasks.indexOf(task), 1);
    stats.merges++;
    if (driver.mergesCarriedSquashed === false) dropCarriers(task);
  };
  /** 共享分支的提交历史（逐页读取，每页 3 个），从新到旧。 */
  const sharedHistory = async () => {
    const ids: string[] = [];
    let before: string | undefined;
    do {
      const page = await driver.history({ branch: 'shared', limit: 3, ...(before ? { before } : {}) });
      ids.push(...page.commits.map(commit => commit.id));
      before = page.nextBefore ?? undefined;
    } while (before);
    return ids;
  };
  /**
   * 共享记录、共享分支的历史与已知的每个提交的内容，都必须等于旧实现里各自存的全量快照与合并顺序。取值为 null 的字段与没有这个字段
   * 同等看待（见 {@link withoutNulls}）。
   */
  const verify = async () => {
    const records = await driver.records();
    expect(records.head).toBe(head);
    expect(canonical(withoutNulls(records.records))).toBe(canonical(withoutNulls(shared)));
    expect(await sharedHistory()).toEqual(mergeHeads);
    for (const [id, snapshot] of snapshots)
      expect(canonical(withoutNulls((await driver.commit(id)).records)), `commit ${id}`).toBe(
        canonical(withoutNulls(snapshot))
      );
  };

  await driver.run({ type: 'policy', stages: [], expectedVersion: 1 });
  for (let round = 0; round < rounds; round++) {
    if (tasks.length < 3 && next() < 0.8) {
      const task: Task = {
        id: `t${serial()}`,
        base: head,
        head,
        content: structuredClone(shared),
        pr: null
      };
      await driver.run({ type: 'task', id: task.id, name: `任务 ${task.id}`, expectedHead: head });
      await upload(task, 1 + pick(next, 3));
      tasks.push(task);
    }
    for (const task of [...tasks]) if (next() < 0.5) await upload(task, 1 + pick(next, 2));
    const forkable = tasks.find(task => task.pr === null && task.head !== task.base);
    if (forkable && next() < 0.3) await fork(forkable);
    const open = tasks.filter(task => task.head !== task.base);
    if (open.length) await attempt(choose(next, open));
    await verify();
  }
  return stats;
}

/** 随机历史用的数据模式：产品的资产清单。 */
export const historySchema = assetSchema;
/** 供内存与 PostgreSQL 用例共用的管理员身份；标识是 UUID，与 Supabase 账号一致（只读投影按 `auth.uid()` 判定成员）。 */
export const historyAdmin: Identity = {
  id: '0193c4e0-0000-7000-8000-00000000a001',
  email: 'history-admin@example.test',
  verified: true
};
