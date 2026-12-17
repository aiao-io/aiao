/**
 * 重修复「重新载入本机副本」（ADMIN-US-236 步骤二）：导出 → 预检 → 移除并重新载入 → 放回 → 核对清单，每步结束把进度记进修复包，
 * 中断之后据修复包继续。
 *
 * @remarks
 * 这里只有纯函数与流程编排：导出时每条分支的净变化（{@link reloadRecords}）、放回时逐条的判定（{@link judgeRestore}）、核对清单
 * 是否收尾（{@link reloadSettled}），以及按端口执行的 {@link LocalCopyReload}。读写团队库、移除副本与首次载入都在端口后面（控制器与
 * `team-tasks.ts`），这里不碰：导出复用 ADMIN-US-234 的清单格式，移除复用 234 的删库，重新载入复用 ADMIN-US-239 的首次载入。
 * 修复全程不发出云端变更命令。
 */
import { demand, type Records, type SchemaManifest, type Value } from '../model.js';
import { canonical } from '../records.js';
import { schemaModel, uniqueValue, type EntityModel } from '../schema.js';
import type { PendingOperation, PendingRow } from './pending-rows.js';
import { recordName } from './pending-text.js';
import type { NameSource } from './task-ledger.js';
import type { RecordChange } from './team-database.js';

/** 本页没有移除副本的入口（账号菜单没给出「此设备上的数据」）时重新载入的停用原因。 */
export const reloadRemovalMissing = '此页面不能移除工作台副本，无法重新载入本机副本';

/** 导出的一条记录：净变化、按清单的记录字段取的改前与改后（改后是导出时读出的当前值，不用补丁原文）。 */
export interface ReloadRecord {
  /** 核对清单里的键：分支（任务标识）、实体与记录标识 */
  readonly key: string;
  readonly entity: string;
  readonly recordId: string;
  /** 显示名（用户内容） */
  readonly name: string;
  readonly operation: PendingOperation;
  /** 参与核对与写回的记录字段（系统字段不在其中） */
  readonly fields: readonly string[];
  /** 改前：修改与删除取补丁里的原值（只含改到的字段）；新增为 null */
  readonly before: Readonly<Record<string, Value>> | null;
  /** 改后：新增是整条记录、修改是改到的字段，取导出时读出的当前值；删除与新增后删除为 null */
  readonly after: Readonly<Record<string, Value>> | null;
}

/** 导出的一条分支：放回时据它重建，记录逐条放回。 */
export interface ReloadBranch {
  /** 本机记录里的任务标识（重建后沿用，位置据它回到原分支） */
  readonly taskId: string;
  /** 分支名（用户内容）；未命名为空串 */
  readonly name: string;
  readonly nameSource: NameSource;
  /** 已推送过（云端登记了）：重建时从云端取回 */
  readonly registered: boolean;
  /** 起点版本 */
  readonly base: string;
  /** 云端已确认的头（已推送的分支从云端取回到这里）；仅在此设备的分支等于起点 */
  readonly remoteHead: string;
  /** 主干镜像上的误写：放回到一条「找回」分支（仅在此设备、系统起名） */
  readonly mirror: boolean;
  readonly records: readonly ReloadRecord[];
}

/** 读不出未推送修改的分支（不是当前分支、版本记录损坏，AC#7）。 */
export interface UnreadableBranch {
  readonly taskId: string;
  readonly name: string;
}

/** 导出一步的结果：各分支的净变化、读不出的分支与修复前的位置。 */
export interface ReloadExport {
  /** 修复前所在的分支（任务标识）；停在主干镜像上（误写遮罩）时为 null */
  readonly origin: string | null;
  readonly branches: readonly ReloadBranch[];
  readonly unreadable: readonly UnreadableBranch[];
  /** 下载用的清单：一条分支一份，与 ADMIN-US-234 的导出同一份格式 */
  readonly lists: readonly { readonly name: string; readonly rows: readonly PendingRow[] }[];
}

/** 核对清单里一条的状态（`repair-check-row` 的 `data-state`）。 */
export type ReloadCheckState = 'restored' | 'in-cloud' | 'needs-review' | 'abandoned';

/** 核对清单的一条。 */
export interface ReloadCheck {
  readonly key: string;
  /** 分支名（用户内容） */
  readonly branch: string;
  readonly entity: string;
  readonly recordId: string;
  readonly name: string;
  readonly operation: PendingOperation;
  readonly state: ReloadCheckState;
  readonly fields: readonly string[];
  readonly before: Readonly<Record<string, Value>> | null;
  readonly after: Readonly<Record<string, Value>> | null;
  /** 重新载入后的当前值（只含参与核对的字段）；记录不在时为 null */
  readonly current: Readonly<Record<string, Value>> | null;
}

/** 一条分支放回的计划：核对清单与要写回的修改（先记进修复包再写，中断后不重复写）。 */
export interface ReloadPlan {
  readonly checks: readonly ReloadCheck[];
  readonly changes: readonly RecordChange[];
  /** 写回已完成 */
  readonly written: boolean;
}

/**
 * 重修复的修复包（ADMIN-US-236）：`exported` 时本机副本还在（中断即作废，零变化）；`removing` 起本机副本可能已被移除，导出的修改只在
 * 修复包里，中断后必须继续；`reloaded` 已从云端载入，放回逐条分支进行（`plans`）；`restored` 等核对清单收尾。
 */
export interface ReloadPackage {
  readonly kind: 'reload';
  readonly step: 'exported' | 'removing' | 'reloaded' | 'restored';
  readonly origin: string | null;
  readonly branches: readonly ReloadBranch[];
  readonly unreadable: readonly UnreadableBranch[];
  /** 用户逐一确认放弃的读不出的分支（任务标识，AC#7） */
  readonly released: readonly string[];
  /** 没有编辑权时选了放弃这些修改后继续（AC#10）：不放回，核对清单标「已放弃」 */
  readonly abandoned: boolean;
  /** 各分支的放回计划，键是任务标识 */
  readonly plans: Readonly<Record<string, ReloadPlan>>;
  /** 用户点过「我已核对」的条目 */
  readonly acknowledged: readonly string[];
}

/**
 * 一条分支的净变化（导出）：待推送清单的折叠结果（`foldPending()`，与 ADMIN-US-231 同一个折叠函数）按清单的记录字段取改前与改后。
 * 改后取导出时读出的当前值，新增带整条记录；新增后删除与没有字段差异的修改照列（核对清单里直接标「已放回」，不写）。
 *
 * @param taskId - 分支的任务标识
 * @param rows - 折叠后的待推送清单
 * @param current - 这些记录此刻在分支上的取值（没删除的）
 * @param schema - 数据模式清单
 * @returns 一条记录一项，顺序同清单
 */
export function reloadRecords(
  taskId: string,
  rows: readonly PendingRow[],
  current: Records,
  schema: SchemaManifest
): ReloadRecord[] {
  const model = schemaModel(schema);
  return rows.map(row => {
    const entity = model.entity(row.entity);
    demand(entity, 'invalid', '实体不受支持');
    const now = current[row.recordId]?.fields;
    const fields = recordFields(entity, row);
    const pick = (source: Readonly<Record<string, unknown>> | null | undefined) =>
      source ? Object.fromEntries(fields.map(field => [field, (source[field] ?? null) as Value])) : null;
    const after =
      row.operation === 'delete' || row.operation === 'insert-delete' ? null
      : row.operation === 'insert' ? pick(now)
      : pick(now ?? row.after);
    return {
      key: JSON.stringify([taskId, row.entity, row.recordId]),
      entity: row.entity,
      recordId: row.recordId,
      // 修改没碰标题字段时显示名取读出的当前值
      name: recordName(row, schema, now ? [{ ...row, before: null, after: now }] : []),
      operation: row.operation,
      fields,
      before: row.operation === 'insert' || row.operation === 'insert-delete' ? null : pick(row.before),
      after
    };
  });
}

/** 一条记录参与核对与写回的字段：新增是实体的全部记录字段，其余是改到的记录字段（系统字段不在其中）。 */
function recordFields(entity: EntityModel, row: PendingRow): string[] {
  if (row.operation === 'insert') return entity.fields.map(field => field.name);
  return row.fields.filter(field => entity.field(field) !== undefined);
}

/** 放回一条记录的判定：状态与要写回的修改（没有时为 null）。 */
export interface RestoreVerdict {
  readonly state: Exclude<ReloadCheckState, 'abandoned'>;
  readonly change: RecordChange | null;
}

/**
 * 放回一条导出的修改（ADMIN-US-236 步骤 4）：比对导出的改前值与重新载入后的当前值。一致则写回、标「已放回」；当前值已等于导出的改后值
 * （那次上传其实已被云端接受）则不写、标「已在云端」；其余情况，或起点版本在重新载入的主干里找不到，标「需核对」且不写。取值按字段
 * 归一后比较（日期、布尔，同唯一键的规范化）。
 *
 * @param record - 导出的一条
 * @param current - 这条记录此刻的取值；不在时为 undefined
 * @param entity - 实体模型
 * @param startFound - 起点版本在重新载入的主干里找得到
 * @returns 判定
 */
export function judgeRestore(
  record: ReloadRecord,
  current: Readonly<Record<string, Value>> | undefined,
  entity: EntityModel,
  startFound: boolean
): RestoreVerdict {
  const review: RestoreVerdict = { state: 'needs-review', change: null };
  if (!startFound) return review;
  const same = (side: Readonly<Record<string, Value>> | null) =>
    !!current && !!side && record.fields.every(field => equalValue(entity, field, current[field], side[field]));
  const { entity: name, recordId: id } = record;
  switch (record.operation) {
    case 'insert-delete':
      return { state: 'restored', change: null };
    case 'insert':
      if (!current)
        return { state: 'restored', change: { operation: 'insert', entity: name, id, fields: record.after! } };
      return same(record.after) ? { state: 'in-cloud', change: null } : review;
    case 'delete':
      if (!current) return { state: 'in-cloud', change: null };
      return same(record.before) ? { state: 'restored', change: { operation: 'delete', entity: name, id } } : review;
    case 'update':
      if (!record.fields.length) return { state: 'restored', change: null };
      if (same(record.after)) return { state: 'in-cloud', change: null };
      return same(record.before) ?
          { state: 'restored', change: { operation: 'update', entity: name, id, fields: record.after! } }
        : review;
  }
}

/** 两个取值按字段归一后是否相同（缺失与 null 相同）。 */
function equalValue(entity: EntityModel, name: string, left: Value | undefined, right: Value | undefined): boolean {
  const field = entity.field(name);
  const normal = (value: Value | undefined) => canonical(field ? uniqueValue(field, value ?? null) : (value ?? null));
  return normal(left) === normal(right);
}

/**
 * 一条分支的放回计划：逐条判定，「需核对」的不写；用户选了放弃（AC#10）时全部标「已放弃」、一条都不写。
 *
 * @param branch - 导出的分支
 * @param current - 重新载入后这些记录在重建的分支上的取值
 * @param schema - 数据模式清单
 * @param options - 起点版本找不找得到、是否已放弃
 * @returns 计划（还没写）
 */
export function planRestore(
  branch: ReloadBranch,
  current: Records,
  schema: SchemaManifest,
  options: { readonly startFound: boolean; readonly abandoned: boolean }
): ReloadPlan {
  const model = schemaModel(schema);
  const checks: ReloadCheck[] = [];
  const changes: RecordChange[] = [];
  for (const record of branch.records) {
    const entity = model.entity(record.entity);
    demand(entity, 'invalid', '实体不受支持');
    const now = current[record.recordId]?.fields;
    const verdict =
      options.abandoned ?
        { state: 'abandoned' as const, change: null }
      : judgeRestore(record, now, entity, options.startFound);
    if (verdict.change) changes.push(verdict.change);
    checks.push({
      key: record.key,
      branch: branch.name,
      entity: record.entity,
      recordId: record.recordId,
      name: record.name,
      operation: record.operation,
      state: verdict.state,
      fields: record.fields,
      before: record.before,
      after: record.after,
      current: now ? Object.fromEntries(record.fields.map(field => [field, now[field] ?? null])) : null
    });
  }
  return { checks, changes, written: !changes.length };
}

/** 修复包里的全部核对条目，按分支导出的顺序。 */
export function reloadChecks(pack: ReloadPackage): ReloadCheck[] {
  return pack.branches.flatMap(branch => pack.plans[branch.taskId]?.checks ?? []);
}

/**
 * 核对清单收尾了没有：每一条都是「已放回」「已在云端」「已放弃」，或「需核对」的已逐条点过「我已核对」。
 *
 * @param pack - 修复包
 * @returns 可以删修复包、撤条目
 */
export function reloadSettled(pack: ReloadPackage): boolean {
  const acknowledged = new Set(pack.acknowledged);
  return (
    pack.step === 'restored' &&
    reloadChecks(pack).every(check => check.state !== 'needs-review' || acknowledged.has(check.key))
  );
}

/** 导出的修改条数（记录数，同 ↑N 的口径）。 */
export const reloadRecordCount = (pack: Pick<ReloadPackage, 'branches'>): number =>
  pack.branches.reduce((sum, branch) => sum + branch.records.length, 0);

/** 预检的结果：拦下的原因（词条原文与取值），或可以开始时确认框要写的事实。 */
export type ReloadPrecheck =
  | { readonly ok: false; readonly reason: string; readonly values?: Readonly<Record<string, string | number>> }
  | {
      readonly ok: true;
      /** 另外开着此工作台的标签页数：修复期间它们被遮住、完成后不刷新即恢复 */
      readonly others: number;
    };

/** 重新载入停下来的地方，或可以开始（界面据它画修复对话框的当前一步）。 */
export type ReloadStage =
  /** 有读不出的分支还没逐一确认放弃（AC#7） */
  | { readonly kind: 'unreadable'; readonly branches: readonly UnreadableBranch[]; readonly records: number }
  /** 没有编辑权、又有未推送的修改：放不回原分支（AC#10） */
  | { readonly kind: 'forbidden'; readonly records: number }
  /** 预检没过：不在线、会话失效、没有查看权、另一个标签页有未保存的输入等 */
  | {
      readonly kind: 'blocked';
      readonly reason: string;
      readonly values?: Readonly<Record<string, string | number>>;
      readonly records: number;
    }
  /** 可以开始：确认框写明另外开着的标签页数与将保留的修改条数 */
  | { readonly kind: 'ready'; readonly others: number; readonly records: number; readonly branches: readonly string[] };

/** 执行中的一步（`repair-step` 的 `data-step`）。 */
export type ReloadStepName = 'export' | 'precheck' | 'reload' | 'restore' | 'finish';

/** 执行的结果：核对清单收尾了（修复完成），或还有「需核对」的条目等用户逐条确认。 */
export type ReloadOutcome =
  | { readonly kind: 'done'; readonly checks: readonly ReloadCheck[] }
  | { readonly kind: 'review'; readonly checks: readonly ReloadCheck[] };

/** 重修复用到的一切（控制器组装，单测换替身）。 */
export interface ReloadPorts {
  /** 这个工作台的修复包 */
  readonly store: {
    get(): Promise<ReloadPackage | { readonly kind: 'mirror' } | undefined>;
    put(value: ReloadPackage): Promise<void>;
    delete(): Promise<void>;
  };
  /** 导出：在独占段里逐条分支读出净变化，读完回到原位置 */
  exportBranches(): Promise<ReloadExport>;
  /** 下载可读的修改清单（ADMIN-US-234 的导出格式） */
  download(lists: ReloadExport['lists']): void;
  /** 预检：在线、会话有效、对工作台仍有查看权、结果不确定的请求已确认、没有任何标签页有未保存的输入 */
  precheck(): Promise<ReloadPrecheck>;
  /** 有编辑权（放回走实体写入口） */
  canEdit(): boolean;
  /** 移除本机副本：其他标签页关库并遮住，本页关库、删库，清掉本机分支记录与最近活动；修复包与本条目保留 */
  remove(): Promise<void>;
  /** 按首次载入从云端重新载入 */
  reload(progress: (loaded: number, total: number | null) => void): Promise<void>;
  /** 重建一条分支（已推送的从云端取回，其余在原起点建），读出当前值并算出放回计划；不写 */
  plan(branch: ReloadBranch, abandoned: boolean): Promise<ReloadPlan>;
  /** 写回一条分支的修改（可重入：已写过的不再写） */
  write(branch: ReloadBranch, changes: readonly RecordChange[]): Promise<void>;
  /** 收尾：回到修复前的位置，其他标签页不刷新即恢复，登记条目已解决 */
  finish(origin: string | null): Promise<void>;
}

/**
 * 重修复的流程（ADMIN-US-236 步骤二）：{@link LocalCopyReload.prepare} 导出并停在要用户决定的地方（读不出的分支、没有编辑权、预检没过），
 * 或交回可以开始；{@link LocalCopyReload.run} 从修复包记下的那一步执行到核对清单；{@link LocalCopyReload.acknowledge} 逐条确认「需核对」，
 * 都确认了即收尾。中断之后再调 `run` 从记下的那一步继续，结果与一次做完相同。
 */
export class LocalCopyReload {
  /**
   * 修复包里停在导出那一步的那份是这一次导出的（同一次引导里再点不重复导出）；别的会话留下的、或预检拦下之后的视为过时，重新导出。
   */
  #exported = false;

  constructor(private readonly ports: ReloadPorts) {}

  /** 进行中的重修复（本机副本可能已被移除）：有修复包、已过了导出那一步。 */
  async pending(): Promise<ReloadPackage | null> {
    const pack = await this.ports.store.get();
    return pack?.kind === 'reload' && pack.step !== 'exported' ? pack : null;
  }

  /**
   * 导出并预检：还没有修复包时导出（有修改时下载清单）并记进修复包；之后依次检查读不出的分支是否都已确认放弃、没有编辑权时是否选了放弃、
   * 预检是否通过。停下来的地方本机副本都没有被移除。
   *
   * @param step - 进到哪一步时报告（导出、预检）
   * @returns 停下来的地方，或可以开始
   */
  async prepare(step: (name: ReloadStepName) => void = () => undefined): Promise<ReloadStage> {
    step('export');
    const pack = await this.exported();
    const records = reloadRecordCount(pack);
    const unreadable = pack.unreadable.filter(branch => !pack.released.includes(branch.taskId));
    if (unreadable.length) return { kind: 'unreadable', branches: unreadable, records };
    if (records > 0 && !pack.abandoned && !this.ports.canEdit()) return { kind: 'forbidden', records };
    step('precheck');
    const checked = await this.ports.precheck();
    if (!checked.ok) {
      // 拦下期间别的标签页可能保存了修改（AC#8：乙保存那处输入后再点）：这份导出已不全，再点时重新导出、重新下载清单，不按旧导出移除
      this.#exported = false;
      return { kind: 'blocked', reason: checked.reason, values: checked.values, records };
    }
    const branches = pack.branches.filter(branch => branch.records.length).map(branch => branch.name);
    return { kind: 'ready', others: checked.others, records, branches };
  }

  /**
   * 逐一确认放弃一条读不出的分支（AC#7）：它的修改将无法保留。
   *
   * @param taskId - 读不出的分支
   */
  async release(taskId: string): Promise<void> {
    const pack = await this.exported();
    if (!pack.released.includes(taskId)) await this.ports.store.put({ ...pack, released: [...pack.released, taskId] });
  }

  /** 没有编辑权时放弃这些修改后继续（AC#10，调用方已二次确认）：核对清单把它们标为「已放弃」，下载的清单文件仍在。 */
  async abandon(): Promise<void> {
    const pack = await this.exported();
    await this.ports.store.put({ ...pack, abandoned: true });
  }

  /** 取消：还在导出那一步（本机副本没动过）时删掉修复包，零变化；已经开始移除的不能取消。 */
  async cancel(): Promise<void> {
    const pack = await this.ports.store.get();
    if (pack?.kind === 'reload' && pack.step === 'exported') await this.ports.store.delete();
  }

  /**
   * 执行（调用方已确认）：移除并重新载入、逐条分支放回，最后看核对清单收尾了没有。从修复包记下的那一步开始，可重入。
   *
   * @param step - 进到哪一步时报告
   * @param progress - 重新载入的进度
   * @returns 修复完成，或还有「需核对」的条目
   */
  async run(
    step: (name: ReloadStepName) => void = () => undefined,
    progress: (loaded: number, total: number | null) => void = () => undefined
  ): Promise<ReloadOutcome> {
    let pack = await this.current();
    if (pack.step === 'exported' || pack.step === 'removing') {
      step('reload');
      pack = await this.save({ ...pack, step: 'removing' });
      await this.ports.remove();
      await this.ports.reload(progress);
      pack = await this.save({ ...pack, step: 'reloaded' });
    }
    if (pack.step === 'reloaded') {
      step('restore');
      for (const branch of pack.branches) pack = await this.restoreBranch(pack, branch);
      pack = await this.save({ ...pack, step: 'restored' });
    }
    return this.settle(pack, step);
  }

  /**
   * 「我已核对」一条「需核对」的条目；都确认了即收尾。
   *
   * @param key - 条目的键
   * @returns 修复完成，或还有「需核对」的条目
   */
  async acknowledge(key: string): Promise<ReloadOutcome> {
    const pack = await this.current();
    demand(pack.step === 'restored', 'state', '修复还没有做到核对这一步');
    const next =
      pack.acknowledged.includes(key) ? pack : await this.save({ ...pack, acknowledged: [...pack.acknowledged, key] });
    return this.settle(next, () => undefined);
  }

  /** 已有的重修复包；没有时导出一份（有修改时下载清单）。 */
  private async exported(): Promise<ReloadPackage> {
    const existing = await this.ports.store.get();
    if (existing?.kind === 'reload' && (existing.step !== 'exported' || this.#exported)) return existing;
    // 轻修复的修复包还在（「搬到新分支」没做完）：不覆盖它，进入时续做完再来
    demand(existing?.kind !== 'mirror', 'running', '上一次搬到新分支还没做完：重新打开工作台会接着做完，之后再试');
    const result = await this.ports.exportBranches();
    const pack: ReloadPackage = {
      kind: 'reload',
      step: 'exported',
      origin: result.origin,
      branches: result.branches,
      unreadable: result.unreadable,
      released: [],
      abandoned: false,
      plans: {},
      acknowledged: []
    };
    await this.ports.store.put(pack);
    this.#exported = true;
    if (result.lists.some(list => list.rows.length)) this.ports.download(result.lists);
    return pack;
  }

  private async current(): Promise<ReloadPackage> {
    const pack = await this.ports.store.get();
    demand(pack?.kind === 'reload', 'missing', '没有进行中的修复');
    return pack;
  }

  private async save(pack: ReloadPackage): Promise<ReloadPackage> {
    await this.ports.store.put(pack);
    return pack;
  }

  /** 放回一条分支：先算计划并记下，再写；已写过的跳过。读不出又已确认放弃的分支没有记录，不在导出里。 */
  private async restoreBranch(pack: ReloadPackage, branch: ReloadBranch): Promise<ReloadPackage> {
    let plan = pack.plans[branch.taskId];
    if (plan?.written) return pack;
    if (!plan) {
      plan = await this.ports.plan(branch, pack.abandoned);
      pack = await this.save({ ...pack, plans: { ...pack.plans, [branch.taskId]: plan } });
      if (plan.written) return pack;
    }
    await this.ports.write(branch, plan.changes);
    return this.save({ ...pack, plans: { ...pack.plans, [branch.taskId]: { ...plan, written: true } } });
  }

  /** 核对清单收尾了就回到原位置、删修复包；否则交回清单等逐条确认。 */
  private async settle(pack: ReloadPackage, step: (name: ReloadStepName) => void): Promise<ReloadOutcome> {
    const checks = reloadChecks(pack);
    if (!reloadSettled(pack)) return { kind: 'review', checks };
    step('finish');
    await this.ports.finish(pack.origin);
    await this.ports.store.delete();
    return { kind: 'done', checks };
  }
}
