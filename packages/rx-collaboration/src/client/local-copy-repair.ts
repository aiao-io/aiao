/**
 * 本机副本自检与修复（ADMIN-US-236）：导入被拒与版本图损坏的归类、「本机副本需要修复」条目、停用原因的现场，以及轻修复「搬到新分支」
 * 要写回的修改与修复包的形状。
 *
 * @remarks
 * 只有纯函数与类型，不读写团队库与存储：检测点（`team-tasks.ts` 的拉取与位置自检、`controller.ts` 的失败处理与 ↓N）把平台给出的
 * 成因交进来，归类结果决定报什么错、登记哪一条；修复流程在 `team-tasks.ts` 的独占段里执行。归类只认平台的稳定成因码，界面上的说法
 * 一律是词条原文，平台的英文消息不进条目、提示与技术详情。
 */
import { CommitErrorCode, isCommitErrorCode, type CommitImportResult } from '@aiao/rx-plugin-working-tree';
import { CollaborationError, demand, type CommitPage, type Records, type SchemaManifest } from '../model.js';
import { schemaModel } from '../schema.js';
import { attentionActions, type AttentionItem } from './attention.js';
import type { ReloadPackage } from './local-copy-reload.js';
import { foldPending, readPendingParts, type PendingParts, type PendingUnit } from './pending-rows.js';
import { recordName } from './pending-text.js';
import type { RecordChange, TeamWorkingTree, TreeStatus } from './team-database.js';

/** 本机副本需要修复的两种情形：主干镜像上有本机修改（误写），或本机副本与云端对不上（需要重新载入）。 */
export type LocalCopySubkind = 'mirror' | 'reload';

/** 导入的目标：本机主干镜像（拉取、首次载入、打开分支前的镜像），或一条分支（打开分支、跟上云端）。 */
export type ImportTarget = 'mirror' | 'branch';

/** 平台拒绝导入的结果（`importCommits()` 的 `ok: false` 分支）。 */
export type ImportRejection = Exclude<CommitImportResult, { ok: true }>;

/**
 * 导入被拒的归类：本机副本需要修复（误写或重新载入）；工作树有修改（先处理本机修改）；分叉（ADMIN-US-232）；捕获位过期（期间有并发
 * 动作）；下发内容或数据模式的问题；不归本故事（工作树检出位：Admin 不开工作树，ADMIN-US-260 已撤回）。
 */
export type ImportVerdict =
  | { readonly kind: 'local-copy'; readonly subkind: LocalCopySubkind }
  | { readonly kind: 'dirty' | 'conflict' | 'stale' | 'invalid' | 'unclassified' };

/**
 * 把平台拒绝导入的成因归类（ADMIN-US-236 检测点 2）。
 *
 * @remarks
 * 向主干镜像导入：`dirty_working_tree` 是误写；`conflict`（捕获位对不上）按重读的工作树判定——有条目或在恢复中是误写，否则只是期间有
 * 并发动作（`stale`）；`not_fast_forward`（镜像上有云端不认识的版本）与四种内容成因是需要重新载入。向分支导入：`dirty_working_tree`
 * 仍是「先处理本机修改」，`not_fast_forward` 仍按分叉，只有四种内容成因归重新载入。`invalid_batch`、`unsupported_entity` 是下发内容
 * 或数据模式的问题；`not_main_checkout` 只在工作树里出现、`branch_checked_out` 只出自导入到非激活分支（平台 US-332，Admin 未用），不归本故事。平台新增成因时这里编译不过，不会漏判。
 *
 * @param result - 平台的拒绝结果
 * @param target - 导入的目标
 * @param status - 被拒之后重读的工作树摘要（只在 `conflict` 时参与判定）
 * @returns 归类
 */
export function classifyImportRejection(
  result: ImportRejection,
  target: ImportTarget,
  status: Pick<TreeStatus, 'entryCount' | 'restoring'>
): ImportVerdict {
  const mirror = target === 'mirror';
  switch (result.reason) {
    case 'dirty_working_tree':
      return mirror ? { kind: 'local-copy', subkind: 'mirror' } : { kind: 'dirty' };
    case 'conflict':
      return mirror && (status.entryCount > 0 || status.restoring) ?
          { kind: 'local-copy', subkind: 'mirror' }
        : { kind: 'stale' };
    case 'not_fast_forward':
      return mirror ? { kind: 'local-copy', subkind: 'reload' } : { kind: 'conflict' };
    case 'invalid_batch':
    case 'unsupported_entity':
      return { kind: 'invalid' };
    case 'not_main_checkout':
    case 'branch_checked_out':
      return { kind: 'unclassified' };
    // 本机副本里的内容与云端对不上：任何目标上都归「需要重新载入」
    case 'precondition_mismatch':
    case 'missing_parent':
    case 'commit_id_conflict':
    case 'fingerprint_mismatch':
      return { kind: 'local-copy', subkind: 'reload' };
  }
}

/** 本机副本错误的错误码（{@link localCopyError}）。 */
export const localCopyCode = 'local-copy';

/**
 * 一处本机副本问题：子类、成因码（平台的导入被拒成因、`commit_graph_corrupted`，或本故事的 `mirror-write`、`main-off-chain`），
 * 平台给出的分支与版本标识，以及误写时主干镜像上的条目数。
 */
export interface LocalCopyFault {
  readonly subkind: LocalCopySubkind;
  readonly cause: string;
  /** 平台分支标识（版本图损坏的那条）；没有时为 null */
  readonly branchId: string | null;
  /** 平台给出的版本标识；没有时为 null */
  readonly commitId: string | null;
  /** 误写时主干镜像上的条目数；其余为 null */
  readonly entryCount: number | null;
}

/** 两个子类抛出时的说法（词条原文）。 */
const faultMessages: Readonly<Record<LocalCopySubkind, string>> = {
  mirror: '本机副本需要修复，修改没有丢',
  reload: '本机副本与云端对不上，需要重新载入'
};

/**
 * 本机副本错误：错误码 {@link localCopyCode}，消息是词条原文，`details` 就是这处问题本身（不带平台消息与补丁内容）。
 *
 * @param fault - 这处问题
 * @returns 协作错误
 */
export function localCopyError(fault: LocalCopyFault): CollaborationError {
  return new CollaborationError(localCopyCode, faultMessages[fault.subkind], { ...fault });
}

/**
 * 认出一个错误是不是本机副本问题：{@link localCopyError} 抛出的，或平台的版本图损坏异常（`code` 为 `commit_graph_corrupted`，经
 * `isCommitErrorCode()` 判定；类本身不在平台公开导出里，`branchId` 与 `commitId` 按属性读）。其余错误为 null。
 *
 * @param error - 捕获到的错误
 * @returns 这处问题；不是时为 null
 */
export function localCopyOf(error: unknown): LocalCopyFault | null {
  if (error instanceof CollaborationError) return error.code === localCopyCode ? faultOf(error.details) : null;
  if (!(error instanceof Error)) return null;
  const code: unknown = Reflect.get(error, 'code');
  if (!isCommitErrorCode(code) || code !== CommitErrorCode.commit_graph_corrupted) return null;
  return {
    subkind: 'reload',
    cause: code,
    branchId: text(Reflect.get(error, 'branchId')),
    commitId: text(Reflect.get(error, 'commitId')),
    entryCount: null
  };
}

/**
 * 同 {@link readPendingParts}，只用来数有几条：版本图损坏时没传上去的版本读不出来，`commits` 为 null，工作树条目照样读得到（ADMIN-US-236）；
 * 别的读库错误照常抛出。数的一方拿先前记下的与工作树里的取多的那个，修改还在的分支不会数成 0。
 *
 * @param tree - 团队库的工作树
 * @param after - 从哪个版本之后读起
 */
export async function readCountedParts(
  tree: Pick<TeamWorkingTree, 'diff' | 'exportCommits'>,
  after: string
): Promise<Omit<PendingParts, 'commits'> & { readonly commits: PendingParts['commits'] | null }> {
  try {
    return await readPendingParts(tree, after);
  } catch (error) {
    if (!localCopyOf(error)) throw error;
    const { branchId, entries } = await tree.diff();
    return { branchId, commits: null, entries };
  }
}

/** 本机副本错误的 `details` 读回这处问题。 */
function faultOf(details: Record<string, unknown>): LocalCopyFault {
  const subkind = details['subkind'];
  demand(subkind === 'mirror' || subkind === 'reload', 'internal', '操作没有完成：发生了未预期的错误，可以再试一次');
  const count = details['entryCount'];
  return {
    subkind,
    cause: String(details['cause']),
    branchId: text(details['branchId']),
    commitId: text(details['commitId']),
    entryCount: typeof count === 'number' ? count : null
  };
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * 一页提交历史（沿第一父链、从新到旧）走到了哪里：`until` 是最旧的一个的第一父；`root` 是读到了头（这一页之后没有更早的）也没遇到
 * `until`，空页（起点云端不认识）同样；`unknown` 是这一页没读完，不下结论。
 *
 * @remarks
 * 本机主干头不在云端主干的第一父链上（ADMIN-US-236 检测点 2）要两头都是 `root` 才算：云端主干头走不到本机主干头，本机主干头也走不到
 * 云端主干头——后者走到了说明只是本页的团队页落后于本机（另一个标签页刚拉取过），不是副本坏了。
 *
 * @param page - `reader.history(工作台, { head, until }, { limit })` 的一页
 * @param until - 终点
 * @returns 走到了哪里
 */
export function chainEnd(page: CommitPage, until: string): 'until' | 'root' | 'unknown' {
  if (page.nextBefore !== null) return 'unknown';
  const oldest = page.commits.at(-1);
  return oldest?.parentIds[0] === until ? 'until' : 'root';
}

/** 没有编辑权时「搬到新分支」的停用原因：写回走实体写入口，没有 `edit` 时被平台拒绝。 */
export const moveForbiddenReason = '没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃';

/**
 * 同一子类再登记一次：以这一次的原因与数量为准，产生时间不变；之前那条挂在当前分支上、拦命令（版本图损坏）而这一次没有时保留它的分支
 * 与拦截；技术详情并列、去重。
 *
 * @param existing - 已有的那条；没有时为 undefined
 * @param next - 这一次的
 * @returns 要登记的条目
 */
export function mergeLocalCopyItem(existing: AttentionItem | undefined, next: AttentionItem): AttentionItem {
  if (!existing) return next;
  const held = existing.blocks && !next.blocks ? existing : next;
  const seen = new Set<string>();
  const details = [...existing.details, ...next.details].filter(detail => {
    const key = `${detail.label}\n${detail.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    ...next,
    createdAt: existing.createdAt,
    branchId: held.branchId,
    branchName: held.branchName,
    blocks: held.blocks,
    details
  };
}

/**
 * 停用原因 `local-copy` 的现场（ADMIN-US-236）：有任一「本机副本需要修复」条目时拉取停用；挂在当前分支上、拦命令的那条（当前分支版本
 * 记录损坏）让推送也停用。
 *
 * @param items - 需要处理的全部条目
 * @param here - 当前分支（任务标识）；没有时为 null
 * @returns 拉取与推送各自是否因此停用
 */
export function localCopyState(
  items: readonly AttentionItem[],
  here: string | null
): { readonly pull: boolean; readonly push: boolean } {
  const own = items.filter(item => item.kind === 'local-copy');
  return { pull: own.length > 0, push: own.some(item => item.blocks && item.branchId === here) };
}

/**
 * 条目上某个动作此刻被拦下的原因（词条原文）：没有编辑权时「搬到新分支」写明放不回分支。重新载入与继续修复不看编辑权：没有编辑权、
 * 又有未推送修改时重修复在导出之后停下给出出路（ADMIN-US-236 AC#10）；此浏览器能不能做由控制器判定（`reloadBlocked`）。
 *
 * @param action - 动作标识
 * @param canEdit - 有编辑权
 * @returns 原因；可用时为 null
 */
export function localCopyActionBlocked(action: string, canEdit: boolean): string | null {
  if (action === attentionActions['move-mirror'].id && !canEdit) return moveForbiddenReason;
  return null;
}

/**
 * 控制器交给同步工作台内核的一次登记（ADMIN-US-236）：`found` 登记或更新一条「本机副本需要修复」条目（同一子类与已有的那条经
 * {@link mergeLocalCopyItem} 合并），`resolved` 移除一条（修复完成）。
 */
export type LocalCopyReport =
  { readonly type: 'found'; readonly item: AttentionItem } | { readonly type: 'resolved'; readonly id: string };

/** `mirror-dirty` 遮罩上列出的一条误写记录：实体与显示名（用户内容）。 */
export interface MirrorRecord {
  readonly entity: string;
  readonly name: string;
}

/**
 * 遮罩上列出的误写记录（ADMIN-US-236 AC#1）：主干镜像工作树的条目按记录折叠（同「我的修改」的清单，一条记录一行），显示名取实体标题
 * 字段（改后优先，删除取改前），没有时取实体名加第一个非空字段；不列记录标识与错误码。
 *
 * @param entries - 主干镜像工作树的条目
 * @param schema - 数据模式清单；还没读到时只能按字段取值起名
 * @returns 每条记录一项，按实体与记录标识排序
 */
export function mirrorRecords(entries: readonly PendingUnit[], schema: SchemaManifest | undefined): MirrorRecord[] {
  return foldPending(entries).map(row => ({ entity: row.entity, name: recordName(row, schema) }));
}

/** 工作树的一个条目（`diff()` 的条目）里写回要用的部分。 */
export type MirrorEntry = Awaited<ReturnType<TeamWorkingTree['diff']>>['entries'][number];

/**
 * 误写搬走时要在新分支上写回的修改（ADMIN-US-236 轻修复）：新增带这条记录此刻的全部记录字段；修改只带补丁里改到的记录字段，取值是
 * 此刻读出的值（日期、布尔与关联都是经仓库读出的记录形态，不用补丁原文）；删除不带字段。补丁里只有系统字段的修改没有可写回的内容，
 * 不交出。补丁里有清单不认识的字段、实体不在清单里、或读不到新增与修改的当前值时整组拒绝，一条都不交出——宁可不搬，不搬一半。
 *
 * @param entries - 主干镜像工作树的条目
 * @param current - 这些记录此刻在主干镜像上的取值（`carry.ts` 的 `readCurrent()`）
 * @param schema - 数据模式清单
 * @returns 按变更写入的修改，顺序同条目
 */
export function mirrorChanges(
  entries: readonly MirrorEntry[],
  current: Records,
  schema: SchemaManifest
): RecordChange[] {
  const model = schemaModel(schema);
  return entries.flatMap((entry): RecordChange[] => {
    const entity = model.entity(entry.entity);
    demand(entity, 'invalid', '实体不受支持');
    const id = entry.entityId;
    if (entry.operation === 'delete') return [{ operation: 'delete', entity: entry.entity, id }];
    const now = current[id];
    demand(now?.entity === entry.entity, 'internal', '没能读出要搬的修改');
    if (entry.operation === 'insert')
      return [{ operation: 'insert', entity: entry.entity, id, fields: { ...now.fields } }];
    const touched = Object.keys(entry.patch ?? {});
    for (const field of touched) demand(entity.accepts(field), 'invalid', '字段不受支持');
    const fields = touched.filter(field => entity.field(field) !== undefined);
    if (!fields.length) return [];
    return [
      {
        operation: 'update',
        entity: entry.entity,
        id,
        fields: Object.fromEntries(fields.map(field => [field, now.fields[field] ?? null]))
      }
    ];
  });
}

/**
 * 工作树里一个条目的身份：实体、记录标识与变更单元标识（JSON 数组）。平台按记录折叠条目，每次写入都把条目的单元标识换成这次写入的，
 * 放弃之后再写同一条记录得到的是新的单元标识。
 *
 * @param entry - 工作树的条目
 * @returns 条目的身份
 */
export const mirrorUnitKey = (entry: MirrorEntry): string =>
  JSON.stringify([entry.entity, entry.entityId, entry.unitId]);

/**
 * 轻修复的修复包（ADMIN-US-236）：存在团队库之外（`repair-store.ts`），按 身份 × 工作台 一份。先复制后放弃：`captured` 时修改还在
 * 主干镜像上（新分支可能建了一半），中断后撤掉新分支即回到误写之前；`written` 时新分支上已有这组修改（条数核对过），中断后核对主干镜像
 * 没有别的写入再放弃它、回到原位置。
 */
export interface MirrorPackage {
  readonly kind: 'mirror';
  readonly step: 'captured' | 'written';
  /** 搬完要回到的平台分支（本页打开着的分支，或拉取前记下的位置）；没有时为 null */
  readonly origin: string | null;
  /** 新分支的本机记录标识与平台分支标识 */
  readonly taskId: string;
  readonly branchId: string;
  /** 新分支的名称（「找回 〈日期时间〉」，系统起名） */
  readonly name: string;
  /** 本机主干头：新分支建在这里 */
  readonly head: string;
  /** 要写回的修改（{@link mirrorChanges}） */
  readonly changes: readonly RecordChange[];
  /**
   * 捕获时主干镜像工作树的条目（{@link mirrorUnitKey}）：续做时据它判断镜像放弃过没有——之后对同一条记录的写入是新的条目，只按记录
   * 比对会把放弃之后的新写入当成没放弃过
   */
  readonly units: readonly string[];
  /** 实体的写入顺序（`writeOrder()`），续做时不必再读数据模式清单 */
  readonly order: readonly string[];
  /** 捕获时主干镜像的两个修订号：放弃之前据它确认期间没有别的写入 */
  readonly revision: { readonly head: number; readonly workingTree: number };
}

/** 修复包：轻修复「搬到新分支」的，或重修复「重新载入本机副本」的（`local-copy-reload.ts`）。 */
export type RepairPackage = MirrorPackage | ReloadPackage;
