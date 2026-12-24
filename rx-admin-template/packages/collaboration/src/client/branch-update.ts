/**
 * 更新分支（ADMIN-US-256，契约 C09 的接替、D-20）：把主干的新版本并进分支——以本机主干头为新起点建一条新分支，把原分支的净变更重放上去，
 * 同字段冲突由所有者逐项选择。本文件是三端共用的纯逻辑（三方推导、合并与重放内容、定向检查、确认框与版本说明的文案）与原生 DOM（确认框、
 * 结果提示）；切换分支、写入与发命令在 `team-tasks.ts` 与 `controller.ts`，三端没有各自的代码。
 *
 * @remarks
 * 判定同源：冲突用两端共用的 `records.ts` 的 `mergeRecords()`，重放的内容是「合并结果相对主干头的差」，与服务端生成合并预览的算法相同。
 * 不用平台的 `previewMerge()` 与 `mergeBranch()`：它们是单向覆盖，不做三方合并。
 */
import { revertChanges } from '../changes.js';
import { checkMerged, type MergeView } from '../checks.js';
import {
  demand,
  type ChangeSet,
  type Conflict,
  type DataRow,
  type Records,
  type Resolution,
  type SchemaManifest,
  type Value
} from '../model.js';
import { canonical, mergeRecords, rowAt } from '../records.js';
import { schemaModel, systemFieldOf, uniqueKey, uniqueValue, type EntityModel, type SchemaModel } from '../schema.js';
import type { ThreeWay } from './conflict-plan.js';
import { button, element, modal, modalActions, withUserContent } from './elements.js';
import { fieldText } from './labels.js';
import type { PullSummary } from './pull-summary.js';
import { titleOf } from './records-view.js';
import type { RecordChange } from './team-database.js';
import { tx } from './translate.js';

/**
 * 一项改动（版本里的单元或工作树条目）里三方推导要用的部分：与 `ChangeSet` 同形，补丁取值是平台交出的 JSON 标量（单元的九列已由平台
 * 解析与协作的 `assertUnits()` 核对过）。
 */
export interface UpdateUnit {
  readonly namespace: string;
  readonly entity: string;
  readonly entityId: string;
  readonly operation: ChangeSet['operation'];
  readonly patch: Readonly<Record<string, unknown>> | null;
  readonly inversePatch: Readonly<Record<string, unknown>> | null;
}

/** 按实体分组的记录标识。 */
export type UpdateGroups = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * 计算与确认之间要核对的三项（ADMIN-US-256 技术笔记「锁与输入核对」）：分支的本机头、工作树修订号与本机主干头。第二段开始时任何一项
 * 变了，就不直接完成，重新计算后回到冲突处理。
 */
export interface UpdateSignature {
  readonly branchHead: string;
  readonly workingTree: number;
  readonly mainHead: string;
}

/**
 * 第一段算出的更新计划：分支与新起点、并入的主干版本数、三方内容与冲突、核对用的签名，以及确认框要写明的几项。整个计划只在内存里，
 * 确认时原样交回第二段（{@link mergeUpdate} 按选择重算重放内容）。
 */
export interface UpdatePlan {
  /** 仅在此设备（本机完成，不发云端请求）或已推送（存成一个版本、发接替登记） */
  readonly kind: 'local' | 'pushed';
  /** 分支的云端标识 */
  readonly taskId: string;
  /** 分支名称（用户内容） */
  readonly name: string;
  /** 原起点（分支此刻的起点） */
  readonly base: string;
  /** 新起点：本机主干头 */
  readonly newBase: string;
  /** 被接替分支的预期头（云端已确认的头）：接替登记的 `expectedHead` */
  readonly expectedHead: string;
  /** 并入的主干版本数：从原起点到新起点的第一父链上的版本数（{@link firstParentChain}） */
  readonly mainVersions: number;
  /** 在线时第一段先取回的云端主干版本（不计一轮拉取）；离线或没取回新的时为 null */
  readonly fetched: PullSummary | null;
  /** 离线：只用此设备已有的主干版本 */
  readonly offline: boolean;
  /** 三方内容（只含分支改过与主干起点之后改过的记录，取值已归一，见 {@link threeWayOf}） */
  readonly records: ThreeWay;
  /** 分支一侧此刻读出的原值（写入新分支用它，见 {@link mergeUpdate}） */
  readonly current: Records;
  /** 三方涉及的记录标识 */
  readonly touched: readonly string[];
  /** 分支改过的记录标识（定向检查据它分出「我的」与「主干的」） */
  readonly mine: readonly string[];
  /** 不带选择时的冲突（冲突处理面板据它列出） */
  readonly conflicts: readonly Conflict[];
  /** 不带选择时重放为空：分支的修改主干上都已有相同取值 */
  readonly empty: boolean;
  /** 核对用的签名 */
  readonly signature: UpdateSignature;
  /** 未推送、只存在于此设备的修改涉及的记录数（确认框写明其中几项） */
  readonly unpushed: number;
  /** 原分支起点之后的版本数（已推送的那种写明收进「更新前的历史」的几个） */
  readonly pushedVersions: number;
}

/** 按所选合并之后：仍未处理的冲突、合并结果（只含三方涉及的记录）与要在新分支上按变更写入的修改。 */
export interface UpdateMerge {
  readonly conflicts: readonly Conflict[];
  readonly merged: Records;
  readonly changes: readonly RecordChange[];
}

/** 定向检查不通过的一项（ADMIN-US-256 AC#6）：哪条记录（标题是用户内容）、哪个字段、规则词条，撞了唯一键时另一条是谁。 */
export interface UpdateProblem {
  readonly recordId: string;
  /** 实体所属的命名空间（跳到记录所在的实体页用） */
  readonly namespace: string;
  readonly entity: string;
  /** 记录显示名：标题字段的取值（用户内容），没有时是实体名加第一个取值 */
  readonly name: string;
  readonly field: string;
  /** 字段标签原文（未翻译） */
  readonly label: string;
  /** 规则的词条原文（`checks.ts` 的 `checkMessage()`） */
  readonly message: string;
  /** 撞了唯一键时同一取值的另一条记录（通常在主干上）；其余规则没有 */
  readonly other?: { readonly recordId: string; readonly name: string };
}

/**
 * 一组改动涉及的记录，按实体分组：分支一侧（起点之后本机版本的单元与工作树条目）并上主干一侧（起点之后主干第一父链上版本的单元）。
 *
 * @param units - 两侧的单元
 * @returns 按实体分组的记录标识
 */
export function touchedOf(units: readonly UpdateUnit[]): Map<string, Set<string>> {
  const groups = new Map<string, Set<string>>();
  for (const unit of units) groups.set(unit.entity, (groups.get(unit.entity) ?? new Set()).add(unit.entityId));
  return groups;
}

/**
 * 从 `head` 沿第一父链走回 `base` 经过的版本（新到旧，不含 `base`）：并入的主干版本数按它计，主干一侧的改动只取这些版本的单元——
 * 升级前合并形状的主干版本带进来的侧枝不算（它们的改动已在合并版本相对第一父的单元里）。走不到 `base` 说明本机主干与分支对不上，
 * 按内部错误拒绝。
 *
 * @param commits - `base` 之后的版本（任意顺序）
 * @param head - 新起点
 * @param base - 原起点
 * @returns 第一父链上的版本标识
 */
export function firstParentChain(
  commits: readonly { readonly commitId: string; readonly parentIds: readonly string[] }[],
  head: string,
  base: string
): string[] {
  const byId = new Map(commits.map(commit => [commit.commitId, commit]));
  const chain: string[] = [];
  for (let id = head; id !== base;) {
    const commit = byId.get(id);
    demand(commit, 'internal', '本机主干与分支的起点对不上，无法更新分支');
    chain.push(id);
    id = commit.parentIds[0]!;
  }
  return chain;
}

/** 三方推导的输入。 */
export interface ThreeWayInput {
  /** 分支一侧：三方涉及的记录此刻在分支上的取值（实体读出的形态；分支上没有的不出现） */
  readonly current: Records;
  /** 主干一侧：三方涉及的记录在本机主干头上的取值（主干上没有的不出现） */
  readonly main: Records;
  /** 分支一侧的单元，旧到新：起点之后本机版本的单元，再是工作树条目 */
  readonly branchUnits: readonly UpdateUnit[];
}

/**
 * 三方内容（ADMIN-US-256 技术笔记「净变更与重放」第 1 项）：S 是分支此刻的取值，B 是把分支一侧的单元从 S 上倒着撤回得到的起点
 * （分支没动过的记录 B 就是 S），T 是本机主干头的取值。三方只取记录字段并按 `uniqueValue()` 归一（布尔的 0 / 1、日期文本的不同写法
 * 归为一种，与带走同一口径）；系统字段（审计时间与主体）不参与，也就不产生冲突、不进重放。
 *
 * @param schema - 数据模式清单
 * @param input - 分支与主干两侧的取值、分支一侧的单元
 * @returns 归一后的三方内容
 */
export function threeWayOf(schema: SchemaManifest, input: ThreeWayInput): ThreeWay {
  const model = schemaModel(schema);
  // 单元的补丁取值是 JSON 标量（见 UpdateUnit），按 ChangeSet 交给两端共用的撤回
  const base = revertChanges(structuredClone(input.current), input.branchUnits as readonly ChangeSet[]);
  return {
    base: comparableRecords(model, base),
    source: comparableRecords(model, input.current),
    target: comparableRecords(model, input.main)
  };
}

/** 记录表里每条换成只含记录字段、取值归一的形态（{@link threeWayOf}）。 */
function comparableRecords(model: SchemaModel, records: Records): Records {
  return Object.fromEntries(
    Object.entries(records).map(([id, row]) => {
      const entity = model.entity(row.entity);
      demand(entity, 'invalid', '实体不受支持');
      return [id, comparable(entity, row)] as const;
    })
  );
}

/** 一条记录的可比较形态：只取记录字段，没有取值记为 null，再按 `uniqueValue()` 归一。 */
function comparable(entity: EntityModel, row: DataRow): DataRow {
  return {
    entity: entity.entity,
    fields: Object.fromEntries(
      entity.fields.map(field => [field.name, uniqueValue(field, row.fields[field.name] ?? null)])
    )
  };
}

/**
 * 按所选合并（ADMIN-US-256 技术笔记第 2 项）：`mergeRecords(B, S, T, 选择)`；冲突为空或每处都有选择之后，合并结果相对主干头的差就是
 * 要在新分支上重放的修改——主干头上没有的记录整条新增，有的只写取值不同的字段，合并结果里没有、主干头上还在的删除。写入的取值与分支
 * 一侧相同时用分支上读出的原值（实体读出的形态），否则用合并结果里的（手动填写的值）。选择与此刻的冲突对不上时由 `mergeRecords()`
 * 以 `stale` 拒绝。
 *
 * @param schema - 数据模式清单
 * @param records - 三方内容（{@link threeWayOf}）
 * @param current - 分支一侧读出的原值
 * @param resolutions - 冲突的选择
 * @returns 仍未处理的冲突、合并结果与重放的修改
 */
export function mergeUpdate(
  schema: SchemaManifest,
  records: ThreeWay,
  current: Records,
  resolutions: readonly Resolution[]
): UpdateMerge {
  const model = schemaModel(schema);
  const result = mergeRecords(records.base, records.source, records.target, [...resolutions], systemFieldOf(schema));
  const ids = [...new Set([...Object.keys(result.records), ...Object.keys(records.target)])].sort();
  const changes = ids.flatMap(id => changeOf(model, id, result.records, records, current));
  return { conflicts: result.conflicts, merged: result.records, changes };
}

/** 一条记录要重放的修改（{@link mergeUpdate}）；与主干头相同时没有。 */
function changeOf(
  model: SchemaModel,
  id: string,
  merged: Records,
  records: ThreeWay,
  current: Records
): RecordChange[] {
  const row = rowAt(merged, id);
  const target = rowAt(records.target, id);
  if (!row) return target ? [{ operation: 'delete', entity: target.entity, id }] : [];
  const entity = model.entity(row.entity);
  demand(entity, 'invalid', '实体不受支持');
  const source = rowAt(records.source, id);
  const now = rowAt(current, id);
  const fields = entity.fields
    .map(field => field.name)
    .filter(field => !target || canonical(row.fields[field]) !== canonical(target.fields[field]));
  if (!fields.length) return [];
  const value = (field: string): Value => {
    const merged = row.fields[field] ?? null;
    const fromBranch = source && now && canonical(source.fields[field]) === canonical(merged);
    return fromBranch ? (now.fields[field] ?? null) : merged;
  };
  const written = Object.fromEntries(fields.map(field => [field, value(field)]));
  return [{ operation: target ? 'update' : 'insert', entity: entity.entity, id, fields: written }];
}

/**
 * 合并结果引用、却不在三方涉及的记录里的记录（单值关联的外键），按目标实体分组：定向检查要先在本机主干头上读它们（读不到的就是主干上
 * 已没有）。
 *
 * @param schema - 数据模式清单
 * @param merged - 合并结果
 * @param touched - 三方涉及的记录标识
 * @returns 要读的记录
 */
export function referencedIds(
  schema: SchemaManifest,
  merged: Records,
  touched: readonly string[]
): Map<string, Set<string>> {
  const model = schemaModel(schema);
  const inside = new Set(touched);
  const groups = new Map<string, Set<string>>();
  for (const row of Object.values(merged)) {
    const entity = model.entity(row.entity);
    demand(entity, 'invalid', '实体不受支持');
    for (const field of entity.fields) {
      const value = row.fields[field.name];
      if (field.target === undefined || typeof value !== 'string' || !value || inside.has(value)) continue;
      groups.set(field.target, (groups.get(field.target) ?? new Set()).add(value));
    }
  }
  return groups;
}

/** 定向检查的输入（{@link updateProblems}）。 */
export interface UpdateCheckInput {
  /** 合并结果（三方涉及、合并后仍在的记录） */
  readonly merged: Records;
  /** 三方涉及的记录标识 */
  readonly touched: readonly string[];
  /** 本机主干头上读到的、合并结果引用的其余记录 */
  readonly related: Records;
  /** 在本机主干头上查过的其余记录标识（含没读到的） */
  readonly known: readonly string[];
  /** 分支改过的记录：撞了唯一键时据它写「我的」那条 */
  readonly mine: ReadonlySet<string>;
}

/**
 * 重放之前的定向检查（ADMIN-US-256 AC#6）：按数据模式清单检查合并结果（`checks.ts` 的 `checkMerged()`，与服务端生成合并预览同一套
 * 规则），不通过就零变化、写明哪一项与主干的哪条记录撞了。唯一键只在三方涉及的记录之间比：两侧在起点之后都没动过的记录在分支与主干上
 * 取值相同，分支上本机库的唯一约束与主干上服务端的检查都已放行过它们，撞不上；关联的对方不在三方里时按本机主干头上读到的判断。
 *
 * @param schema - 数据模式清单
 * @param input - 合并结果、涉及的记录、主干头上读到的其余记录与分支改过的记录
 * @returns 不通过的项；为空即可以重放
 */
export function updateProblems(schema: SchemaManifest, input: UpdateCheckInput): UpdateProblem[] {
  const model = schemaModel(schema);
  const holders: Record<string, string[]> = {};
  const byKey = new Map<string, string[]>();
  for (const [id, row] of Object.entries(input.merged)) {
    const entity = model.entity(row.entity);
    demand(entity, 'invalid', '实体不受支持');
    for (const field of entity.fields.filter(item => item.descriptor.unique)) {
      const key = uniqueKey(entity.entity, field, row.fields[field.name] ?? null);
      holders[key] = [];
      byKey.set(key, [...(byKey.get(key) ?? []), id]);
    }
  }
  const view: MergeView = {
    touched: input.touched,
    merged: input.merged,
    related: input.related,
    known: input.known,
    suspects: [],
    holders
  };
  return checkMerged(schema, view).map(check => {
    const row = input.merged[check.recordId]!;
    const entity = model.entity(row.entity)!;
    const field = entity.field(check.field);
    const key = field?.descriptor.unique ? uniqueKey(entity.entity, field, row.fields[check.field] ?? null) : null;
    const peers = key ? (byKey.get(key) ?? []).filter(id => id !== check.recordId) : [];
    const pair = orient(check.recordId, peers[0], input.mine);
    const problem: UpdateProblem = {
      recordId: pair.mine,
      namespace: entity.namespace,
      entity: entity.entity,
      name: titleOf(entity, pair.mine, input.merged[pair.mine]!),
      field: check.field,
      label: fieldText(schema, entity.entity, check.field),
      message: check.message
    };
    if (pair.other === undefined) return problem;
    return {
      ...problem,
      other: { recordId: pair.other, name: titleOf(entity, pair.other, input.merged[pair.other]!) }
    };
  });
}

/** 撞了唯一键的两条里哪条是「我的」：分支改过的那条；两条都是或都不是时按检查报出的那条。 */
function orient(reported: string, peer: string | undefined, mine: ReadonlySet<string>) {
  if (peer !== undefined && !mine.has(reported) && mine.has(peer)) return { mine: peer, other: reported };
  return { mine: reported, other: peer };
}

/**
 * 已推送分支更新后存成的那个版本的说明（作者是我，ADMIN-US-256 AC#3）：写明并入了主干的几个版本。
 *
 * @param versions - 并入的主干版本数
 * @returns 已翻译的说明
 */
export function successionMessage(versions: number): string {
  return tx('更新分支：并入主干的 {v0} 个版本', { v0: versions });
}

/** 确认框要写明的几项（{@link updateConfirmLines}）。 */
export interface UpdateCopyInput {
  readonly kind: UpdatePlan['kind'];
  /** 分支名称（用户内容） */
  readonly name: string;
  readonly mainVersions: number;
  /** 重放为空：更新后这条分支没有修改 */
  readonly empty: boolean;
  readonly offline: boolean;
  /** 未推送、只存在于此设备的修改涉及的记录数 */
  readonly unpushed: number;
  /** 原分支起点之后的版本数 */
  readonly pushedVersions: number;
  /**
   * 更新后的净变更要拆成几个版本（只对已推送的分支有意义，`push-limits.ts` 里 `batchCount()` 的口径）：超过 1 时写明拆成几个版本、一个请求
   * 装得下的随更新发出、其余由之后的推送续传（C02 修订第 ④ 项）
   */
  readonly batches: number;
  /** 分支名下有进行中的变更请求（审核中，或升级前留下的未送审，ADMIN-US-257）：它会跟到更新后的分支 */
  readonly request: boolean;
}

/**
 * 确认框的各行（已翻译；分支名是用户内容，按原样嵌进去）。仅在此设备：主干的 N 个新版本将并进分支、不会推送；离线时写明只并入此设备
 * 已有的主干版本。已推送：会一并推送、推送到哪条分支、谁能看到、其中几项是未推送的修改、原来几个版本收进「更新前的历史」。重放为空时都写明
 * 更新后这条分支没有修改。
 *
 * @param input - 分支、版本数与几项计数
 * @returns 各行
 */
export function updateConfirmLines(input: UpdateCopyInput): string[] {
  if (input.kind === 'local')
    return [
      tx('主干的 {v0} 个新版本将并进分支「{v1}」', { v0: input.mainVersions, v1: input.name }),
      tx('不会推送，修改仍只存在于此设备'),
      ...(input.offline ? [tx('当前离线：只并入此设备已有的主干版本')] : []),
      ...(input.empty ? [tx('更新后这条分支没有修改')] : [])
    ];
  return [
    tx('会把主干的 {v0} 个版本并进分支并一并推送', { v0: input.mainVersions }),
    tx('推送到「{v0}」', { v0: input.name }),
    tx('本工作台有查看权的成员都能看到'),
    ...(input.unpushed ? [tx('其中 {v0} 项是未推送、只存在于此设备的修改', { v0: input.unpushed })] : []),
    historyLine(input),
    ...(input.empty ? [tx('更新后这条分支没有修改')] : []),
    ...(!input.empty && input.batches > 1 ?
      [tx('修改超过单个版本的上限：一个请求装得下的版本随更新发出，其余留在此设备、计入未推送，之后点推送续传')]
    : []),
    // 审核中的分支（ADMIN-US-257 AC#1）：变更请求跟到接替分支，原来的批准不再计入；更新后没有修改时还要撤回
    ...(input.request ? [tx('变更请求会跟到更新后的分支，已有的批准需要重新给出')] : []),
    ...(input.request && input.empty ? [tx('审核中的变更请求需要撤回')] : [])
  ];
}

/** 已推送分支的确认框里「更新前的历史」那一行：更新后的分支从几个版本开始（超限分批时是批数）。 */
function historyLine(input: UpdateCopyInput): string {
  if (input.empty) return tx('原来的 {v0} 个版本收进「更新前的历史」', { v0: input.pushedVersions });
  if (input.batches > 1)
    return tx('原来的 {v0} 个版本收进「更新前的历史」，更新后的分支拆成 {v1} 个版本', {
      v0: input.pushedVersions,
      v1: input.batches
    });
  return tx('原来的 {v0} 个版本收进「更新前的历史」，更新后的分支从 1 个版本开始', { v0: input.pushedVersions });
}

/**
 * 打开更新分支的确认框（`branch-update-confirm`，原生 `dialog` 的模态对话框）：逐行写明会发生什么，确认才更新，取消与 Esc 零变化。
 *
 * @param input - 确认框要写明的几项
 * @returns 确认为 true，取消、Esc 或别的方式关闭为 false
 */
export function confirmBranchUpdate(input: UpdateCopyInput): Promise<boolean> {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const { dialog, box, close } = modal('更新分支', { icon: 'git-merge' });
  dialog.dataset['testid'] = 'branch-update-confirm';
  dialog.dataset['kind'] = input.kind;
  const list = element('ul', '', 'list-disc space-y-1 ps-5 text-sm');
  list.dataset['testid'] = 'branch-update-lines';
  for (const line of updateConfirmLines(input)) {
    const item = element('li', line, '', true);
    list.append(item);
  }
  box.append(list);
  return new Promise<boolean>(resolve => {
    let settled = false;
    const finish = (answer: boolean) => {
      if (settled) return;
      settled = true;
      close();
      opener?.focus();
      resolve(answer);
    };
    dialog.addEventListener('cancel', () => finish(false));
    // 标题栏的「关闭」与协作界面卸载时的 closeModals() 只有 close
    dialog.addEventListener('close', () => finish(false));
    box.append(
      modalActions(
        button('取消', () => finish(false), false, { tone: 'ghost', testid: 'branch-update-cancel' }),
        button(input.kind === 'pushed' ? '更新并推送' : '更新分支', () => finish(true), false, {
          tone: 'primary',
          testid: 'branch-update-accept'
        })
      )
    );
    dialog.showModal();
  });
}

/**
 * 更新分支的结果（ADMIN-US-256，内核状态键 `branchUpdate`）：不是一轮推送或拉取——不改轮次、不进最近活动，下一轮开始时清除。
 * `done` 写明并入了几个主干版本、仅在此设备或已推送到哪条分支；`refused` 逐项写明定向检查不通过的项，分支、列表与 ↑N 都不变。
 */
export interface BranchUpdateResult {
  readonly outcome: 'done' | 'refused';
  readonly kind: UpdatePlan['kind'];
  /** 分支名称（用户内容） */
  readonly branch: string;
  readonly versions: number;
  /** 重放为空：更新后这条分支没有修改 */
  readonly empty: boolean;
  readonly offline: boolean;
  /** 已推送分支更新后被接替的原分支（「更新前的历史」的范围）；仅在此设备与被拒时为 null */
  readonly priorTaskId: string | null;
  /** 第一段取回的云端主干版本数 */
  readonly fetched: number;
  /** `refused` 时不通过的项 */
  readonly problems: readonly UpdateProblem[];
}

/**
 * 结果提示（`branch-update-result`，`data-outcome` 为 `done` 或 `refused`）：完成时写明并入了主干的几个版本与去向，已推送的给「更新前的
 * 历史」入口（`branch-prior-history`，由调用方接上打开动作）；被拒时逐项写明哪一项与主干的哪条记录撞了、改掉其中一方后再更新，每项可跳到
 * 那条记录。播报区域（`role`）由外面的提示容器给，这里不另设，免得嵌套的活动区域重复播报。
 *
 * @param result - 更新分支的结果
 * @param actions - 打开「更新前的历史」与跳到记录的动作；不给时不出现对应的按钮
 * @returns 提示元素
 */
export function branchUpdateResult(
  result: BranchUpdateResult,
  actions: {
    readonly priorHistory?: (taskId: string) => void;
    readonly gotoRecord?: (problem: UpdateProblem) => void;
  } = {}
): HTMLElement {
  const node = element('div', '', 'space-y-2 text-sm');
  node.dataset['testid'] = 'branch-update-result';
  node.dataset['outcome'] = result.outcome;
  node.dataset['kind'] = result.kind;
  if (result.outcome === 'refused') {
    node.append(element('p', '更新分支没有完成：合并之后有检查不通过，分支与修改都没有变', 'font-medium'));
    const list = element('ul', '', 'list-disc space-y-1 ps-5');
    for (const problem of result.problems) list.append(problemItem(problem, actions.gotoRecord));
    node.append(list, element('p', '改掉其中一方后再更新分支'));
    return node;
  }
  node.append(
    element('p', tx('已并入主干的 {v0} 个版本', { v0: result.versions }), 'font-medium', true),
    result.kind === 'pushed' ?
      withUserContent('已推送到「{v0}」', { v0: result.branch }, 'v0')
    : element('p', '修改仍只存在于此设备，没有推送'),
    ...(result.empty ? [element('p', '更新后这条分支没有修改')] : []),
    ...(result.offline ? [element('p', '当前离线：只并入了此设备已有的主干版本')] : []),
    ...(result.fetched ? [element('p', tx('先取回了云端主干的 {v0} 个新版本', { v0: result.fetched }), '', true)] : [])
  );
  const prior = result.priorTaskId;
  const open = actions.priorHistory;
  if (prior && open)
    node.append(
      button('更新前的历史', () => open(prior), false, { size: 'xs', tone: 'ghost', testid: 'branch-prior-history' })
    );
  return node;
}

/** 被拒结果里的一项：哪条记录的哪个字段、规则，撞了唯一键时另一条是谁；可跳到那条记录。 */
function problemItem(problem: UpdateProblem, goto?: (problem: UpdateProblem) => void): HTMLElement {
  const item = element('li', '', 'space-x-2');
  item.dataset['testid'] = 'branch-update-problem';
  item.dataset['recordId'] = problem.recordId;
  const text =
    problem.other ?
      withUserContent(
        '「{v0}」的「{v1}」与主干上的「{v2}」撞了：{v3}',
        { v0: problem.name, v1: tx(problem.label), v2: problem.other.name, v3: tx(problem.message) },
        ['v0', 'v2']
      )
    : withUserContent(
        '「{v0}」的「{v1}」：{v2}',
        { v0: problem.name, v1: tx(problem.label), v2: tx(problem.message) },
        'v0'
      );
  item.append(text);
  if (goto) item.append(button('转到这条记录', () => goto(problem), false, { size: 'xs', tone: 'ghost' }));
  return item;
}
