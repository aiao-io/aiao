/**
 * @fileoverview 数据 PR 的线上协议（US-322）：客户端与命令入口共用的形状、默认规则与校验。纯模块，没有运行时依赖。
 *
 * @remarks
 * 一个分区（团队 × 应用）登记了工作台（schema 清单与合并规则）之后，清单里的实体就是「仅经 PR」：
 * 主干只经合并命令推进，任务分支经提交交换（US-321）上传，数据 PR 把任务分支合进主干。
 * 合并候选由服务端生成、不可变，绑定共同起点 B、来源头 S、目标头 T、冲突选择、结果摘要、schema 版本与规则版本；
 * 检查、批准与合并都指向同一个候选（Admin 协作契约 C04～C06）。
 */
import type { TeamJsonObject } from './commit-protocol.js';

/**
 * schema 清单里的一个字段。
 *
 * @public
 */
export interface TeamSchemaField {
  /** 字段名（补丁里的键） */
  readonly name: string;
  /** 必填：合并结果里这条记录必须有这个字段，且不是 `null` 或空串 */
  readonly required?: boolean;
  /** 唯一：同一实体的记录之间，这个字段的非空取值不能重复 */
  readonly unique?: boolean;
  /** 引用：非空取值必须是目标实体里一条记录的主键 */
  readonly references?: { readonly namespace: string; readonly entity: string };
  /** 取值：非空取值必须在这个集合里；声明了 `type` 时与唯一同一套规范化比较（布尔的 `1` 当 `true`，日期按时刻，US-340） */
  readonly values?: readonly (string | number | boolean)[];
  /**
   * 取值类型（US-340）：非空取值必须是这种类型，不是即 `type` 发现。`integer` 是有限的整数；`boolean` 也收 SQLite 系后端落库的
   * `0` / `1`；`date` 是以 `YYYY-MM-DD` 开头、日历上存在的日期文本。声明了类型的唯一字段按规范化之后的取值比较：布尔的 `0` / `1`
   * 与 `false` / `true` 相同，有确定时刻的日期文本（只有日期按 UTC 零点，或带 `Z` / `±HH:mm`）按时刻比较
   */
  readonly type?: 'string' | 'number' | 'integer' | 'boolean' | 'date';
  /** 文本格式（US-340）：只能配 `type: 'string'`，不符合即 `format` 发现；规则与 `@aiao/rx` 的字段取值校验相同 */
  readonly format?: 'email' | 'url' | 'phone' | 'uuid';
  /** 下界（US-340）：只能配 `number` / `integer`，小于它即 `range` 发现 */
  readonly min?: number;
  /** 上界（US-340）：只能配 `number` / `integer`，不小于 `min`，大于它即 `range` 发现 */
  readonly max?: number;
  /** 步长（US-340）：只能配 `number` / `integer`，大于 0；取值必须落在以 `min`（缺省 0）为起点的刻度上，否则即 `range` 发现 */
  readonly step?: number;
}

/**
 * schema 清单里的一个实体：它就是这个工作台里「仅经 PR」的实体。
 *
 * @public
 */
export interface TeamSchemaEntity {
  /** 命名空间（变更单元的 `namespace`） */
  readonly namespace: string;
  /** 实体名（变更单元的 `entity`） */
  readonly entity: string;
  /** 业务字段 */
  readonly fields: readonly TeamSchemaField[];
  /**
   * 系统字段：每台设备自己的簿记（主键、审计时间与主体），不参与冲突、不按清单检查；
   * 缺省为 {@link teamSystemFields}
   */
  readonly systemFields?: readonly string[];
}

/**
 * 一个工作台的 schema 清单：版本号只增不减，新版本必须让现有共享数据全部通过检查。
 *
 * @public
 */
export interface TeamSchemaManifest {
  /** 版本号：正整数，每次登记必须大于上一版 */
  readonly version: number;
  /** 仅经 PR 的实体 */
  readonly entities: readonly TeamSchemaEntity[];
  /**
   * 只含空白的文本（`trim()` 之后为空串）怎么算：缺省 `'value'` 当作取值，必填不报，类型、取值集合、格式、唯一与引用照查；
   * `'empty'` 与不存在、`null`、空串同样算空，必填报 `required`，其余规则都不查（US-340 的后续）
   */
  readonly blankText?: 'value' | 'empty';
}

/**
 * 缺省的系统字段：`EntityBase` 的主键与审计字段。
 *
 * @public
 */
export const teamSystemFields: readonly string[] = Object.freeze([
  'id',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy'
]);

/**
 * 一个审批阶段：至少 `minimum` 名合格审核者批准当前候选。
 *
 * @remarks
 * 标识与前置（US-337）要么都带、要么都不带。都不带的是旧形状（US-337 之前登记的规则，平台默认规则也是）：按先后推出，
 * 标识取阶段名、前置是前一个阶段（{@link teamApprovalStagesOf}），行为与之前相同。
 *
 * @public
 */
export interface TeamApprovalStage {
  /** 阶段标识（规则里唯一，1～128 位、不含 NUL）；旧形状不带 */
  readonly id?: string;
  /** 阶段名（工作台里唯一） */
  readonly name: string;
  /** 所需的批准人数（1～100） */
  readonly minimum: number;
  /**
   * 指定的审核人；空数组表示有审核权的成员都合格。经改规则的命令设定时必须都是持有 review 的有效成员；之后失去 review 的人
   * 批准不计数，规则本身不失效
   */
  readonly reviewers: readonly string[];
  /** 前置阶段的标识：只能引用排在它前面的阶段、不重复；空数组表示不等任何阶段（与别的阶段同时入座）。旧形状不带 */
  readonly after?: readonly string[];
}

/**
 * 读出的审批阶段（US-337）：标识与前置都在；旧形状的由 {@link teamApprovalStagesOf} 推出。
 *
 * @public
 */
export interface TeamResolvedApprovalStage extends TeamApprovalStage {
  readonly id: string;
  readonly after: readonly string[];
}

/**
 * 合并的形状（US-336）：
 * - `merge`（默认）：双父合并提交，第一父是原主干头、第二父是来源头，来源分支上的提交随合并进主干、随主干下发；
 * - `squash`：压缩合并，主干上只写一个单父版本（父是事务内读到的主干头、作者是合并人、单元是候选结果相对主干头的增量、
 *   带候选引用），来源分支上的提交不进主干的祖先链、不随主干下发；来源引用合并之后是终态（不收上传、不能再作 PR 的来源）。
 *
 * @public
 */
export type TeamMergeMethod = 'merge' | 'squash';

/**
 * 合并规则：平台给默认（{@link teamDefaultMergePolicy}），应用按工作台配置。
 *
 * @remarks
 * 配置的有审批阶段、「保留已有批准」开关与合并的形状（US-336）；主干保护档位由阶段推出（{@link teamProtectionOf}）。以下几条不可配置：
 * 候选绑定 B / S / T、冲突选择、结果与规则版本，任一变化候选、检查与批准一起过期；未解除的要求修改阻塞合并；
 * 不能批准自己的 PR（作者、来源提交的作者与当前候选上手动填写取值的人）；批准随审核者的权限代次失效；
 * 共享数据、主干头与合并审计只在合并事务里写（Admin 协作契约 C04～C06）。
 *
 * @public
 */
export interface TeamMergePolicy {
  /**
   * 审批阶段（至多 20 个）：一份批准只能归入前置都已凑齐的阶段，没有前置的阶段同时入座（US-337）；旧形状按先后排列，后一阶段要等
   * 前一阶段凑齐。零个阶段即「直接合并」档
   */
  readonly stages: readonly TeamApprovalStage[];
  /**
   * 保留已有批准（默认关）：主干前进而来源要改的内容逐项不变时，新候选沿用旧候选上的批准。
   * 零个阶段时不能打开；规则版本、schema 版本、共同起点、来源头或冲突选择任一不同都不沿用。
   */
  readonly keepApprovals: boolean;
  /**
   * 合并的形状（US-336）：不带即 `merge`（双父合并提交，与之前相同）。经改规则的命令修改，要 manage、规则版本加一并写审计；
   * 已经写下的合并提交不改写，双父与单父的版本可以混存在同一条主干上
   */
  readonly mergeMethod?: TeamMergeMethod;
}

/**
 * 合并规则的合并形状（US-336）：没带 `mergeMethod` 的是 `merge`。
 *
 * @param policy - 合并规则
 * @returns 合并的形状
 *
 * @example
 * ```ts
 * teamMergeMethodOf(teamDefaultMergePolicy); // 'merge'
 * teamMergeMethodOf({ ...teamDefaultMergePolicy, mergeMethod: 'squash' }); // 'squash'
 * ```
 *
 * @public
 */
export function teamMergeMethodOf(policy: TeamMergePolicy): TeamMergeMethod {
  return policy.mergeMethod ?? 'merge';
}

/**
 * 主干保护档位：`direct` 零个审批阶段（合并仍要候选、检查与无阻塞意见）；`review` 一个阶段、一人批准、不指定审核人；
 * `staged` 其余配置（多个阶段，或一个阶段但所需人数大于 1、指定了审核人）。
 *
 * @public
 */
export type TeamProtection = 'direct' | 'review' | 'staged';

/**
 * 平台默认的合并规则（Admin 现行规则）：一个阶段、一名非作者的审核者批准当前候选，不保留已有批准。
 *
 * @public
 */
export const teamDefaultMergePolicy: TeamMergePolicy = Object.freeze({
  stages: Object.freeze([Object.freeze({ name: 'review', minimum: 1, reviewers: Object.freeze([]) })]),
  keepApprovals: false
});

/**
 * 审批阶段的读出形状（US-337）：带了标识与前置的阶段原样交回；旧形状的阶段按先后推出——标识取阶段名，前置是前一个阶段
 * （第一个阶段没有前置），与之前「后一阶段等前一阶段」的行为相同。
 *
 * @param policy - 合并规则
 * @returns 每个阶段都带标识与前置，按规则里的顺序
 *
 * @example
 * ```ts
 * teamApprovalStagesOf(teamDefaultMergePolicy);
 * // [{ id: 'review', name: 'review', minimum: 1, reviewers: [], after: [] }]
 * ```
 *
 * @public
 */
export function teamApprovalStagesOf(policy: TeamMergePolicy): TeamResolvedApprovalStage[] {
  const resolved: TeamResolvedApprovalStage[] = [];
  for (const stage of policy.stages) {
    const previous = resolved.at(-1);
    const derived = previous === undefined ? [] : [previous.id];
    const { name, minimum, reviewers } = stage;
    resolved.push({ id: stage.id ?? name, name, minimum, reviewers, after: stage.after ?? derived });
  }
  return resolved;
}

/**
 * 由审批阶段推出主干保护档位。
 *
 * @param policy - 合并规则
 * @returns 档位
 *
 * @public
 */
export function teamProtectionOf(policy: TeamMergePolicy): TeamProtection {
  const [first] = policy.stages;
  if (first === undefined) return 'direct';
  const single = policy.stages.length === 1 && first.minimum === 1 && first.reviewers.length === 0;
  return single ? 'review' : 'staged';
}

/**
 * 工作台：一个分区的主干名、schema 清单与合并规则。
 *
 * @public
 */
export interface TeamWorkbench {
  /** 主干引用名：只经合并命令推进 */
  readonly trunk: string;
  /** 当前的 schema 清单 */
  readonly schema: TeamSchemaManifest;
  /** 当前的合并规则 */
  readonly policy: TeamMergePolicy;
  /** 规则版本：每次修改合并规则加一 */
  readonly policyRevision: number;
  /** 由阶段推出的主干保护档位 */
  readonly protection: TeamProtection;
}

/**
 * 一条记录的位置：命名空间、实体与主键。
 *
 * @public
 */
export interface TeamRecordKey {
  readonly namespace: string;
  readonly entity: string;
  readonly entityId: string;
}

/**
 * 一个冲突的位置：`field` 为 `null` 时是整条记录（一侧删除、另一侧修改，或两侧插入了不同的记录）。
 *
 * @public
 */
export interface TeamConflictLocation extends TeamRecordKey {
  readonly field: string | null;
}

/**
 * 三方合并里的一个冲突：共同起点、来源与目标三处的取值。缺少的一侧（记录或字段不存在）不出现在对象上。
 *
 * @public
 */
export interface TeamConflict extends TeamConflictLocation {
  readonly base?: unknown;
  readonly source?: unknown;
  readonly target?: unknown;
}

/**
 * 一个冲突的选择：取来源、取目标，或手动填写（`custom`，`value` 是字段的值；整条记录时是字段对象，`null` 表示删除）。
 *
 * @public
 */
export interface TeamResolution extends TeamConflictLocation {
  readonly choice: 'source' | 'target' | 'custom';
  readonly value?: unknown;
}

/**
 * 一条检查结果：
 * - `unknown_entity`：实体不在清单里；
 * - `unknown_field`：字段不在清单里（系统字段除外）；
 * - `required`：必填字段缺失或为空；
 * - `unique`：唯一字段的取值与同实体的另一条记录重复；
 * - `reference`：引用指向不存在的记录，或删掉的记录仍被引用；
 * - `value`：取值不在允许的集合里；
 * - `type`：取值不是字段声明的类型（US-340）；
 * - `format`：文本不符合字段声明的格式（US-340）；
 * - `range`：数值越过上下界，或不在步长的刻度上（US-340）。
 *
 * 一个字段的取值规则至多给一条发现，按类型、取值集合、格式、范围的顺序取第一条不满足的。
 *
 * @public
 */
export interface TeamCheckFinding extends TeamRecordKey {
  readonly problem:
    'unknown_entity' | 'unknown_field' | 'required' | 'unique' | 'reference' | 'value' | 'type' | 'format' | 'range';
  readonly field: string | null;
}

/**
 * 一个候选至多改动的记录数（US-339）：候选结果相对主干头新增、修改与删除的记录合计超过它时，生成候选、一步送审、一键合并与合并的
 * 重算都以 `limit`（`too_many_records`，`details.count` 是条数、`details.limit` 是上限）拒绝，不写候选；取值同 Admin 单个版本的
 * 变更数上限。
 *
 * @public
 */
export const teamCandidateRecordLimit = 10_000;

/**
 * 候选结果的摘要：相对目标头新增、修改与删除的记录数。
 *
 * @public
 */
export interface TeamCandidateSummary {
  readonly inserted: number;
  readonly updated: number;
  readonly deleted: number;
}

/**
 * 合并候选：服务端生成、不可变。检查、批准与合并都指向它；B / S / T、冲突选择、结果、schema 版本或规则版本任一变化，
 * 它就不再是当前候选，检查与批准随之过期。
 *
 * @public
 */
export interface TeamCandidate {
  readonly candidateId: string;
  readonly pullId: string;
  /** 共同起点 B：来源分支第一父链上最近的主干提交 */
  readonly base: string;
  /** 来源头 S */
  readonly source: string;
  /** 目标头 T（主干头） */
  readonly target: string;
  /** 生成时提交的冲突选择 */
  readonly resolutions: readonly TeamResolution[];
  /** 没有被选择覆盖的冲突；不为空时不能批准、不能合并 */
  readonly conflicts: readonly TeamConflict[];
  /** 结果摘要 */
  readonly summary: TeamCandidateSummary;
  /** 结果的摘要指纹（相对目标头的增量，SHA-256）：合并时重算，不一致即拒绝 */
  readonly digest: string;
  /** 按 schema 清单检查合并结果的发现；为空即检查通过 */
  readonly findings: readonly TeamCheckFinding[];
  /** 生成时的 schema 版本 */
  readonly schemaVersion: number;
  /** 生成时的规则版本 */
  readonly policyRevision: number;
  /** 批准归属的候选：保留已有批准时沿用旧候选的这一项，否则是自己 */
  readonly approvalBase: string;
  /** 来源提交（B 之后到 S）的作者：他们不能批准 */
  readonly sourceAuthors: readonly string[];
  /** 生成者 */
  readonly createdBy: string;
  /** 生成时间（ISO 8601） */
  readonly createdAt: string;
}

/**
 * 数据 PR 的状态。
 *
 * @public
 */
export type TeamPullState = 'open' | 'closed' | 'merged';

/**
 * 一个 PR 上开启着的自动合并（US-338）：开启者、他开启时的权限代次与来源头。之后某次批准写入时，审核事务的末尾复核——开启者仍是
 * 有效成员、持有 read 与 merge、权限代次未变、来源头未变——都满足且合并条件全部满足就以开启者的身份合并；复核不过即清掉。
 *
 * @public
 */
export interface TeamAutoMerge {
  /** 开启者：自动合并时的合并人与主干提交的作者 */
  readonly enabledBy: string;
  /** 开启时开启者的权限代次：之后任何针对他的成员命令都让它变，改回原来的权限也不恢复 */
  readonly generation: number;
  /** 开启时来源引用的头：来源在开启之后推进过即失效 */
  readonly sourceHead: string;
  /** 开启时间（ISO 8601） */
  readonly enabledAt: string;
}

/**
 * 一个数据 PR：把来源引用（任务分支）合进主干。
 *
 * @public
 */
export interface TeamPull {
  readonly pullId: string;
  /** 来源引用：建 PR 时定下，可由改指来源的命令换成另一条（US-339，PR 标识与审核历史保留） */
  readonly sourceRef: string;
  readonly title: string;
  /** 描述（US-339）：建 PR 时可带、掌舵人可以改；没有描述时不出现 */
  readonly description?: string;
  /** 作者：建 PR 的成员 */
  readonly authorId: string;
  readonly state: TeamPullState;
  /**
   * 草稿（US-339）：打开着的 PR 可以是草稿，草稿不能审核、不能合并、不能开启自动合并，审核中推送也不为它重算候选；转为待审核之后
   * 照常。不是草稿时不出现
   */
  readonly draft?: true;
  /**
   * PR 修订号：生成候选、关闭、重开、合并、开关自动合并（US-338）、改标题与描述、转草稿或待审核、改指来源与审核中推送重算候选
   * （US-339）各加一；改动 PR 时带预期值
   */
  readonly revision: number;
  /** 当前候选；还没生成时为 `null` */
  readonly candidateId: string | null;
  /** 合并提交；没合并时为 `null` */
  readonly mergeCommitId: string | null;
  /** 合并人 */
  readonly mergedBy: string | null;
  /** 开启着的自动合并（US-338）；没开启为 `null`。合并与关闭 PR 都清掉它 */
  readonly autoMerge: TeamAutoMerge | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * 审核结论：`approve` 批准某个候选、`request_changes` 要求修改（阻塞合并，直到他本人批准或被撤销）、
 * `dismiss` 撤销别人的要求修改（须有 manage 与 review，记在撤销者名下，不产生批准）。
 *
 * @public
 */
export type TeamReviewVerdict = 'approve' | 'request_changes' | 'dismiss';

/**
 * 一条审核记录：服务端按接受顺序编号，只追加。
 *
 * @public
 */
export interface TeamReview {
  readonly seq: number;
  readonly reviewerId: string;
  readonly verdict: TeamReviewVerdict;
  /** 批准与要求修改针对的候选（要求修改可以没有） */
  readonly candidateId: string | null;
  /** 审核者当时的权限代次：代次变了，这条批准就不再计数 */
  readonly generation: number;
  /** 撤销的是谁的要求修改 */
  readonly dismissedReviewerId: string | null;
  readonly reason: string;
  readonly createdAt: string;
}

/**
 * 一个审批阶段此刻的进度。
 *
 * @remarks
 * 标识、前置与在等的阶段（US-337）跟着规则：规则的阶段带标识时才有。服务端读 PR 时按读出形状（{@link teamApprovalStagesOf}）
 * 聚合，所以 {@link TeamPullView.stages} 总是带着它们。
 *
 * @public
 */
export interface TeamStageProgress {
  /** 阶段标识 */
  readonly id?: string;
  readonly name: string;
  readonly minimum: number;
  /** 前置阶段的标识 */
  readonly after?: readonly string[];
  /** 计入这个阶段的批准者，按接受顺序 */
  readonly approverIds: readonly string[];
  readonly complete: boolean;
  /** 在等的阶段：直接或间接的前置里还没凑齐的，按规则里的顺序；为空即批准可以归入这个阶段 */
  readonly waiting?: readonly string[];
}

/**
 * 合并的阻塞原因：
 * - `closed`：PR 不是打开状态（关闭或已合并；这时只有这一个原因）；
 * - `draft`：PR 是草稿（US-339），转为待审核之前不能审核、不能合并；
 * - `no_candidate`：还没有候选；
 * - `stale`：当前候选已过期（来源头、主干头、schema 版本或规则版本变了），要重新生成；
 * - `conflicts`：候选里有没选择的冲突；
 * - `checks_failed`：合并结果没通过检查；
 * - `empty`：当前候选相对主干没有改动（US-339），合并以 `empty` 拒绝，这个 PR 可以关闭；
 * - `changes_requested`：有未解除的要求修改；
 * - `approvals_missing`：审批阶段没凑齐有效批准；
 * - `extension`：命令入口的扩展给出了阻塞（US-334，细节见 {@link TeamPullView.extensionBlockers}），排在最后。
 *
 * @public
 */
export type TeamMergeBlocker =
  | 'closed'
  | 'draft'
  | 'no_candidate'
  | 'stale'
  | 'conflicts'
  | 'checks_failed'
  | 'empty'
  | 'changes_requested'
  | 'approvals_missing'
  | 'extension';

/**
 * 命令入口的扩展给出的一个合并阻塞（US-334）：原因带 `ext:` 前缀（`ext:` 加小写字母开头的至多 63 位小写字母、数字与下划线），
 * 细节是 JSON 对象。
 *
 * @public
 */
export interface TeamExtensionBlocker {
  readonly reason: `ext:${string}`;
  readonly details: TeamJsonObject;
}

/**
 * 调用者此刻在这个 PR 上能用的入口（服务端按同一份规则判定，三端照着显示或隐藏）。
 *
 * @public
 */
export interface TeamPullEntries {
  /** 生成候选、提交冲突选择：PR 作者（有 edit）或有 merge 的成员 */
  readonly generateCandidate: boolean;
  /** 批准当前候选：不是草稿、有 review、不在回避名单上、候选可批准，且他合格的阶段里有前置都已凑齐的（US-337） */
  readonly approve: boolean;
  /** 要求修改：不是草稿、有 review、不是作者或来源提交的作者 */
  readonly requestChanges: boolean;
  /**
   * 撤销别人的要求修改：PR 打开着或已关闭（未合并，US-339）、有 manage 与 review、不在回避名单上，且有未解除的要求修改
   */
  readonly dismiss: boolean;
  /** 合并：有 merge，且没有任何阻塞原因 */
  readonly merge: boolean;
  /** 关闭：PR 作者（有 edit）或有 merge 的成员 */
  readonly close: boolean;
  /** 重开：同上 */
  readonly reopen: boolean;
  /** 批准并合并（US-338）：能批准、有 merge，且记下这份批准之后没有任何阻塞原因 */
  readonly approveAndMerge: boolean;
  /** 开启自动合并（US-338）：打开着、不是草稿的 PR，有 merge、主干保护不是 `direct`、还没开启 */
  readonly enableAutoMerge: boolean;
  /** 关闭自动合并（US-338）：打开着的 PR、有 merge、已开启 */
  readonly disableAutoMerge: boolean;
  /**
   * 刷新过期的候选（US-339，不带冲突选择）：当前候选已过期，调用者能生成候选；或者 PR 不是草稿、调用者持有 review（只有 review
   * 的成员只能这样刷新，候选仍是当前的时被拒）
   */
  readonly refreshCandidate: boolean;
  /** 改标题与描述（US-339）：打开着的 PR，掌舵人（PR 作者，或扩展给的；带 edit）或带 merge 的成员 */
  readonly edit: boolean;
  /** 转为草稿（US-339）：同上，PR 还不是草稿 */
  readonly convertToDraft: boolean;
  /** 转为待审核（US-339）：同上，PR 是草稿 */
  readonly markReady: boolean;
  /** 改指来源（US-339）：打开着的 PR，掌舵人（带 edit）或持有 manage 的成员 */
  readonly retarget: boolean;
}

/**
 * 读一个数据 PR 的结果：PR、当前候选、审核历史、阶段进度、阻塞原因与调用者的入口。
 *
 * @public
 */
export interface TeamPullView {
  readonly pull: TeamPull;
  readonly candidate: TeamCandidate | null;
  /** 当前候选是否仍是当前的（来源头、主干头、schema 版本与规则版本都没变） */
  readonly current: boolean;
  readonly reviews: readonly TeamReview[];
  /** 各阶段的进度，按规则里的顺序：总带标识、前置与在等的阶段（旧形状的规则按先后推出，US-337） */
  readonly stages: readonly TeamStageProgress[];
  /** 仍生效的要求修改的审核者 */
  readonly changesRequestedBy: readonly string[];
  readonly blockers: readonly TeamMergeBlocker[];
  /** 扩展给出的阻塞（US-334）：只对打开着的 PR 求值；关闭的 PR 与没装扩展时为空 */
  readonly extensionBlockers: readonly TeamExtensionBlocker[];
  readonly protection: TeamProtection;
  readonly viewer: {
    readonly userId: string;
    readonly permissions: readonly string[];
    /** 调用者在这个 PR 上的审核修订号：审核时作为预期值传回 */
    readonly reviewRevision: number;
    readonly can: TeamPullEntries;
  };
}

/**
 * 主干上的一个压缩合并版本与它的候选引用（US-336）：合并回执与主干下载的页都带着它，客户端据来源引用与合并时的来源头认出
 * 本机被合并的分支。
 *
 * @public
 */
export interface TeamSquashMerge {
  /** 主干上的单父版本（`kind: 'normal'`，父是合并前的主干头） */
  readonly commitId: string;
  readonly pullId: string;
  /** 候选引用：合并的是哪个候选 */
  readonly candidateId: string;
  /** 来源引用（合并之后是终态） */
  readonly sourceRef: string;
  /** 合并时的来源头：分支上的提交与作者经它追溯 */
  readonly sourceHead: string;
}

/**
 * 合并成功的回执；同一幂等键重发时原样返回。
 *
 * @public
 */
export interface TeamMergeReceipt {
  readonly pullId: string;
  readonly candidateId: string;
  /**
   * 服务端写下的合并提交：双父合并时第一父是原主干头、第二父是来源头；压缩合并（US-336）时只有一个父（原主干头）
   */
  readonly mergeCommitId: string;
  /** 主干引用 */
  readonly trunk: string;
  /** 主干的新修订号 */
  readonly revision: number;
  /** 压缩合并（US-336）时带：候选引用、来源引用与合并时的来源头；双父合并不带 */
  readonly squash?: TeamSquashMerge;
}

/**
 * 自动合并复核不过（US-338）：批准照常记下、不合并，开启状态清掉。
 *
 * @public
 */
export interface TeamAutoMergeLapse {
  /** 开启者 */
  readonly enabledBy: string;
  /**
   * 失效原因：`permission` 开启者不再是有效成员、没有 read 或 merge，或权限代次变了；`source_updated` 来源引用在开启之后推进过
   */
  readonly reason: 'permission' | 'source_updated';
}

/**
 * 审核命令的结果：记下的审核；这份批准触发了自动合并（US-338）时另带合并的回执，复核不过时另带失效原因。
 *
 * @public
 */
export interface TeamReviewResult extends TeamReview {
  /** 这份批准触发的自动合并的回执：合并人与主干提交的作者是开启者 */
  readonly autoMerged?: TeamMergeReceipt;
  /** 复核不过：开启状态已清掉 */
  readonly autoMergeLapsed?: TeamAutoMergeLapse;
}

/**
 * 一步送审的结果（US-338）：建出的 PR（已带候选）与候选；候选可以带冲突，等作者裁决。
 *
 * @public
 */
export interface TeamSubmitResult {
  readonly pull: TeamPull;
  readonly candidate: TeamCandidate;
}

/**
 * 一键合并的结果（US-338）：已合并的 PR、合并的候选与合并的回执。
 *
 * @public
 */
export interface TeamMergeBranchResult {
  readonly pull: TeamPull;
  readonly candidate: TeamCandidate;
  readonly merge: TeamMergeReceipt;
}

/**
 * 批准并合并的结果（US-338）：记下的批准与合并的回执。
 *
 * @public
 */
export interface TeamApproveMergeResult {
  readonly review: TeamReview;
  readonly merge: TeamMergeReceipt;
}

/**
 * 一步转到的目标状态（US-338、US-339 的后续，Admin ADMIN-US-290 E2 的平台后续 P-E5）：`review` 打开着、待审核，`draft` 打开着、是草稿，
 * `closed` 已关闭。已合并是终态，不在其中。
 *
 * @public
 */
export type TeamPullTransitionTarget = 'review' | 'draft' | 'closed';

/**
 * 一步转到目标状态的结果（P-E5）：转完之后的 PR，以及这条命令生成的候选。
 *
 * @public
 */
export interface TeamPullTransitionResult {
  /** 转完之后的 PR；目标就是此刻的状态时原样是没改过的 PR */
  readonly pull: TeamPull;
  /** 转到待审核时生成的候选（可以带冲突）；没有生成候选（转为草稿、关闭，或已经是目标状态）时为 `null` */
  readonly candidate: TeamCandidate | null;
}

/**
 * PR 标识：字母、数字、下划线与连字符，至多 128 位（服务端生成 UUID；建 PR 与一步送审也可以由客户端选定，Admin ADMIN-US-290 阶段 C
 * 的平台后续 P1）。命令入口的 PR 路径、列表的游标与审计的筛选都按它。
 */
const pullIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * PR 标识合不合规。
 *
 * @param pullId - PR 标识
 * @returns 合规时为 `true`
 *
 * @public
 */
export const isTeamPullId = (pullId: string): boolean => pullIdPattern.test(pullId);
