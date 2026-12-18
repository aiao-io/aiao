/**
 * @fileoverview 工作树（working tree）—— 可变的一面
 *
 * @remarks
 * 本目录承载 epic-006 v1 中**每次写入都在变**的那一半：未提交变更单元的捕获与折叠、
 * `status` / `diff` / `commit` / `discard` 操作面、恢复会话，以及目标分支物化 staging。
 *
 * 与之相对的不可变一面在 `../commit/`。
 *
 * v1 只有**一条 diff 轴**：`HEAD ↔ 工作树`。没有 `HEAD ↔ index` 的第二条轴，
 * 因为没有 index。详见 `git show f9528e8f:specs/001-working-tree-commits/spec.md` 硬裁决 2。
 */
export * from './activation-state.js';
export * from './working-tree-facade.js';
export * from './working-tree-patch-codec.js';
// 写入面（US-306 阶段 A）：判定、门禁、捕获、折叠与冷重放不变量。
// **适配器不从这里取 raw 判定**：它们调核心的 `gateRawWrite(sql, ctx, execute)`（6 处引用，
// 分布在 pglite 与 sqlite-core 两个包），由核心按能力位转交到 `applyRawWriteJudgment`。
// 这一份实现因此仍然只有一份——adapter-contract.md §2 的要求落在「核心只做分派」这一句上，
// 而不是落在「大家都 import 同一个模块」上。判定本身仍要导出：一致性套件与后续插件侧的
// 调用点都要叫得出 `judgeRawWrite` 的名字，而只能靠结论形状反推的判定等于没有契约。
export * from './bulk-write-gate.js';
// 从提交建分支（US-314 阶段 A）：只出结果与选项类型。判定与查重是门面里那两笔受管事务的接缝，
// 调用方拿到手也没有能安全使用它们的事务。
export type {
  WorkingTreeBranchFromCommitCheck,
  WorkingTreeBranchFromCommitOptions,
  WorkingTreeBranchFromCommitRejection,
  WorkingTreeCreateBranchFromCommitResult
} from './branch-from-commit.js';
// `writeUncapturedChangeRows` 是导入到非激活分支（US-332）与捕获运行时之间的包内接缝，不出公开面
export {
  WorkingTreeCaptureRuntime,
  createWorkingTreeCaptureRuntime,
  type WorkingTreeCaptureRuntimeOptions
} from './capture-hook.js';
export * from './capture-mount-points.js';
export * from './capture-runtime.js';
export * from './cold-replay.js';
// 操作面（US-306 阶段 B）：status / diff / commit / discard 与它们的诊断类型。
// `CommitConflict` 必须在公开面上：它是 commit / discard 的**返回值**，调用方不 import
// 它就只能靠 `result.ok === false` 之后的鸭子类型读 kind——而那正是漂移的起点（T082）。
// 三端入口共用的异步状态契约（US-306 阶段 C）：命令 loading/success/error，
// 查询多一个 empty。放在核心而不是三个框架包里，是因为「commit 有没有空成功」这种问题
// 一旦有三份答案，分歧只在用户那里暴露（tri-framework-api.md §1/§4）。
export * from './async-state.js';
export type { WorkingTreeCommitBatch, WorkingTreeCommitLimit } from './commit-batches.js';
// 命令体本身点名导出：`runCommitWorkingTree` / `CommitRun` 是门面发 `commits$` 用的接缝，
// 调用方拿到它只会绕开门面的门禁与事务（US-909 阶段 C）。
export { commitWorkingTree, type CommitOptions, type CommitResult } from './commit-command.js';
export * from './commit-conflict.js';
export * from './diff.js';
export * from './discard-command.js';
export * from './external-notify-gate.js';
// 导入远端提交（US-319）：只出入参与结果类型。命令体 `importWorkingTreeCommits` 要调用方自带事务执行器与导入环境，
// 那是门面的职责；被拒成因的两个枚举必须在公开面上——调用方不 import 它们，就只能在 `reason` 之后靠字符串比对认成因。
export type {
  CommitImportBatchProblem,
  CommitImportEntityProblem,
  CommitImportOptions,
  CommitImportResult,
  CommitShallowBase,
  CommitShallowImportOption
} from './import-command.js';
// 导入到非激活分支（US-332）：只出入参类型，命令体同 `importWorkingTreeCommits` 由门面调
export type { CommitBranchImportOptions } from './import-to-branch-command.js';
export * from './raw-write-judgment.js';
// 恢复（US-307）：命令体与它的预检各占一个模块，两个都在公开面上。
// 预检要导出，是因为 `RestoreIncompatibility` 是 `restore()` 失败出口的**载荷**——调用方不 import
// 它就只能在 `reason === 'incompatible_schema'` 之后靠鸭子类型读字段，而那正是漂移的起点。
export * from './restore-command.js';
// 逐个点名而不是 `export *`：`readReplayPathChangeSets` 是 restore 命令体与预检共用的包内读法，不上公开面
export {
  checkRestoreCompatibility,
  findFirstReplayIncompatibility,
  selectRestoreReplayPath,
  type RestoreCompatibility,
  type RestoreIncompatibility,
  type RestoreReplayDirection,
  type RestoreVersionManifest,
  type WorkingTreeRestoreEntityRef,
  type WorkingTreeRestoreTarget
} from './restore-precheck.js';
export * from './status.js';
// 切换分支的两道前置（US-308）。选项类型与 `WorkingTreeDirtyError` 必须在公开面上：
// 前者是 `switchBranch(id, options)` 的**入参**，后者是它唯一的失败出口——调用方 import
// 不到就只能靠 `error.message` 认这件事。那条 CAS 语句本身（`activation-cas.ts`）不在
// 公开面上，与 `working-tree-state-sql.ts` / `restore-session-transitions.ts` 同一条线：
// 语句形状是实现细节，调用方拿到手也没有能安全使用它的事务。
export * from './switch-branch-options.js';
// 目标分支物化（US-309 / FR-044/049）：**只出失败出口，不出原语**。
// 来源契约（`BranchMaterializationSource` 与页指纹）住在核心 `@aiao/rx`：实现方是同步插件，
// 它与本包互不依赖，接缝只能落在两者共同的下游。编排本身由插件的 `takeOverBranchSwitch`
// 接线，调用方经 `versionManager.switchBranch()` 触发，用不到它。
//
// `branch-materialization.js` 的四段原语（开头行 / 追页 / 封口 / 屏障）拿到手也没有能安全使用
// 它们的事务——页序、续用判定与屏障里那几件事的次序缺一不可，散着调等于让调用方自己重写
// 一遍流水线。挑出来的两样是**契约载荷**：失败出口那个错误类与它的成因枚举——少一样，
// 调用方就只能靠 `error.message` 认成因。
export { BranchNotMaterializedError, type BranchNotMaterializedReason } from './branch-materialization.js';
export type { WorkingTreeBranchSummary, WorkingTreeBranchSummaryEntry } from './branch-summary.js';
export type { WorkingTreeEntityCount, WorkingTreeLiveStatus } from './live-status.js';
export * from './status-feed.js';
export * from './trusted-callsite-capture.js';
export * from './versioned-domain.js';
export * from './working-tree-branches.js';
export * from './working-tree-commands.js';
export * from './working-tree-commit-event.js';
export * from './write-entry-matrix.js';
export * from './write-entry.js';
export * from './write-preconditions.js';
