---
id: RV-01a271b496bd72f29dceb657fae8760b
title: 'PGlite 唯一约束冲突未归一，模型层无法定位重复字段'
project: 'rxdb-adapter-pglite'
status: Resolved
severity: 'P2'
anchors:
  [
    'packages/rxdb-adapter-pglite/src/repository/PGliteRepository.ts#PGliteRepository.create',
    'packages/rxdb-adapter-pglite/src/repository/PGliteRepository.ts#PGliteRepository.update',
    'packages/rxdb-adapter-sqlite-core/src/repository/SqliteRepository.ts#SqliteRepository.#normalizeWriteError',
    'packages/rxdb-model/src/entity-detail/save-error.ts#saveErrorMessage',
    'requirements/stories/framework/US-105-form-field-error-feedback.md#范围边界'
  ]
affected_projects: ['rxdb-model']
related_findings: []
found_on_branch: 'refs/heads/codex/review-main-2d-20261213'
found_view: commit
found_snapshot: 'f291a9f5978706ad18a54c3488e35c8df93b8057'
found_range: branch
found_base: '04f53175653a98918b585e2093b3fa13c2744880'
created: 2026-12-14
updated: 2026-12-24
pr: https://github.com/aiao-io/aiao/pull/275
---

# RV-01a271b496bd72f29dceb657fae8760b：PGlite 唯一约束冲突未归一，模型层无法定位重复字段

## 问题与影响

PGlite 实体属性声明 `unique: true` 时，重复写入会返回 PGlite 原始错误，错误名为 `error`，SQLSTATE 为 `23505`，消息类似 `duplicate key value violates unique constraint "idx_public_review_unique_notes_slug"`。PGlite 仓储没有把它转换成 `RxDBUniqueViolationError`，因此 `rxdb-model` 无法从统一错误类型中取得命名空间、实体名和属性名。

这会让 PGlite 的唯一冲突落到表单级原始数据库错误，无法按字段显示重复提示。写入本身会被拒绝，当前未观察到数据被覆盖或事务失控，因此定为 P2。它仍然破坏了 SQLite WASM 与 PGlite 应共享的模型层错误契约。

## 证据与根因

代码快照 `f291a9f5978706ad18a54c3488e35c8df93b8057`。

- `packages/rxdb-adapter-pglite/src/repository/PGliteRepository.ts:58-75` 的 `create()` 捕获写入错误后只调用 `toStorageConstraintViolationError()`。
- `packages/rxdb-adapter-pglite/src/repository/PGliteRepository.ts:78-97` 的 `update()` 使用同一条归一化路径。
- `packages/rxdb/src/RxDBError.ts:346-358` 已提供 `RxDBUniqueViolationError`，包含 `namespace`、`entity` 和 `field`。
- `packages/rxdb-adapter-sqlite-core/src/repository/SqliteRepository.ts:133-145` 会从 SQLite 的 `UNIQUE constraint failed: <table>.<column>` 消息解析物理列，核对实体元数据后构造 `RxDBUniqueViolationError`，再处理 CHECK 与排他约束。
- `packages/rxdb-model/src/entity-detail/save-error.ts:28-43` 只对 `RxDBUniqueViolationError` 做字段归因，其他错误只能作为通用保存错误展示。
- `requirements/stories/framework/US-105-form-field-error-feedback.md:50-56` 明确要求 SQLite WASM 与 PGlite 的唯一冲突进行实际写入验收，并要求可归因的唯一冲突走字段级展示。

已用真实内存 PGlite 构造带 `unique: true` 的实体并连续保存相同值。第二次保存得到原始错误，观测到 `constructor.name === 'U'`、`name === 'error'`、`code === '23505'`，且 `error instanceof RxDBUniqueViolationError` 为 `false`。同一条用例若要求 `RxDBUniqueViolationError` 会失败。

## 触发步骤

1. 定义一个字符串属性并设置 `unique: true`。
2. 在 PGlite 适配器上保存第一条实体。
3. 保存另一条具有相同唯一属性值的实体。
4. PGlite 返回 `23505` 原始错误，`PGliteRepository.create()` 原样抛出。
5. 表单层看不到结构化唯一错误，无法把提示定位到冲突属性。

更新已有实体把唯一属性改成另一行已经占用的值时，会经过 `update()` 产生同样结果。

## 修复方向

在 PGlite 仓储的写入错误归一化中增加唯一约束识别。应从 PGlite 错误的 `constraint` 字段或稳定的 `23505` 消息取得约束名，再通过实体元数据确认它对应的唯一属性，构造 `RxDBUniqueViolationError`。无法可靠归因时保留原始错误，避免把任意唯一索引误报成单字段属性冲突。补充 create 与 update 的真实 PGlite 回归，并验证 `rxdb-model` 三端字段级反馈。

## 处理记录

### EV-01a271b732bd7423b2dd30177f02b1b4：发现

- 时间：2026-12-14T07:20:53+0800
- 操作：review/incremental
- 执行者：ai；unknown/unknown；会话 unknown
- 输入快照：`f291a9f5978706ad18a54c3488e35c8df93b8057`
- 输出快照：同输入
- 状态：未登记 → Open
- 结论：真实内存 PGlite 重复唯一属性写入返回原始 `23505` 错误，未归一为 `RxDBUniqueViolationError`；SQLite-core 已有对应归一逻辑，模型层依赖该错误类型做字段归因。
- 验证：临时 Vitest 用例通过真实 PGlite 建表并完成首次保存，第二次保存稳定得到原始错误；断言 `RxDBUniqueViolationError` 失败。临时文件已删除，未修改业务代码或现有测试。
- 剩余事项：补 PGlite create/update 唯一冲突归一与回归测试，验证表单字段级展示。

### EV-01a272df7a997d39bcf4feb58137d795：修复

- 时间：2026-12-14T12:49:39+0800
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 0026b0e4-e17d-47eb-ab8a-81f8728aac4a（Claude Code）
- 输入快照：`82970631104b58f85a5e0293dd891b1be3c4c6b7`（提交视图；本问题涉及的源码与文档与 `f291a9f5` 相同）
- 输出快照：工作区树 `10769069cf44752dd6d37effca9f21b9283ade4c`（`ai-review snapshot --worktree`，基于 `82970631`，未提交）
- 状态：Open → Fixed
- 结论：成立。真实内存 PGlite 上新增重复值、把已保存记录改成别人占用的值，都收到 `name` 为 `error` 的原始 `23505` 错误。
- 改动：
  - 新增 `packages/rxdb-adapter-pglite/src/repository/unique-violation.ts` 的 `toUniqueViolationError()`（包内使用，不进公开导出）：从 `23505` 错误的 `constraint` 字段取约束名，worker 模式只剩消息文本时从 `duplicate key value violates unique constraint "…"` 里取。约束名必须等于本实体某个 `unique: true`（非主键）属性的索引名 `idx_<命名空间>_<表名>_<属性名>`，超过 63 字节时按 PG 建索引时的截断规则比对，才构造 `RxDBUniqueViolationError(namespace, entity, field, cause)`；复合、条件唯一（`uq_`）、关系外键等其他唯一索引原样上抛，不误归到单个属性。
  - `PGliteRepository.create()`、`update()` 先做唯一归一，再走原有的 CHECK、区间排他归一，与 `SqliteRepository.#normalizeWriteError()` 同一顺序。`RxDBUniqueViolationError` 沿用原始消息、`cause` 保留原始错误，按 SQLSTATE 或消息识别唯一冲突的调用方（`isUniqueConstraintViolation`、条件唯一套件）不受影响。
- 验证：新增 `PGliteRepository.unique-violation.spec.ts`（真实内存 PGlite：新增重复、改成重复、索引名超过 63 字节被截断）与 `unique-violation.unit.spec.ts`（字段齐全、只有消息、其他索引、非唯一属性的同形索引名、非 `23505`、非 Error）。修复前真实库的 3 个用例全红，修复后全绿。`rxdb-adapter-pglite:test` Chromium 207 个文件、1819 个用例通过，`test-node` 22/22，`lint`、`typecheck`（含上游构建）通过。
- 剩余事项：`rxdb-model` 三端按 `RxDBUniqueViolationError` 归因的逻辑与后端无关、未改；US-105 AC#16 的三端真实表单验收仍属该故事，本次没做。

### EV-01a27310526f76979540026aa6c166ba：修复补充

- 时间：2026-12-14T13:39:45+0800
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 0026b0e4-e17d-47eb-ab8a-81f8728aac4a（Claude Code）
- 输入快照：`668dec59cd2bb3eca34ba5f18fb6109b9a8a755a`（提交视图，上一事件的修复已提交）
- 输出快照：工作区树 `49c611deafb4e3a8b3ab8d272d65a1fd1a2faee9`（`ai-review snapshot --worktree`，基于 `668dec59`，未提交）
- 状态：Fixed → Fixed
- 结论：上一事件的实现在 `code` 存在且不是 `23505` 时直接放弃识别，被再包装的错误（桌面端 host 转发时 `code` 换成自己的错误码，如 `statement_failed`）即使消息就是唯一冲突也不归一。改成与 CHECK、区间排他的解析同口径：`code` 为 `23505` 时取 `constraint` 字段，否则一律从消息里取约束名。
- 改动：`packages/rxdb-adapter-pglite/src/repository/unique-violation.ts` 的 `violatedUniqueConstraint()`；`unique-violation.unit.spec.ts` 新增「再包装后 `code` 换成转发方错误码」用例，原先人为拼的「`23514` 配唯一冲突消息」换成真实的 CHECK 违约消息。
- 验证：`unique-violation.unit.spec.ts` 7/7、`PGliteRepository.unique-violation.spec.ts` 3/3 通过；改动文件的 eslint、prettier 通过。新用例在上一事件的实现上会失败（`code` 不为空即返回原错误）。
- 剩余事项：无。

### EV-01a2a710889a74d59f50a4d6ab02bb3e：复核（未完成）

- 时间：2026-12-24T09:00:06+0100
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-6；会话 164da6cb-0797-4d29-b39d-a092c0186efc（工作流 wmjrtduf7：一人核对，另一人独立复核，两人结论一致）
- 输入快照：`892c8a674bf9bf923291317899dfabd0e61e24c3`（提交视图）
- 输出快照：同输入（只写评审记录）
- 状态：Fixed（不变）
- 结论：顺读新代码，原问题不再成立：单条、批量与适配器自己的写入都走同一个归一函数。但归一实现在 US-105 第 1 步里重写过（`packages/rx-adapter-pglite/src/repository/unique-violation.ts` 与核心的 `packages/rx/src/system/unique-violation.ts`），重写之后还没有 CI 结果，旧实现的通过不能替它作证。口径也变了：联合唯一、条件唯一与关系外键现在同样归一。
- 验证：没有可用的 CI：输入快照的工作流运行数为 0。
- 剩余事项：含 US-105 第 1 步的 CI 通过，日志里 `PGliteRepository.unique-violation.spec.ts`、`unique-violation.unit.spec.ts`、`unique-violation-contract.spec.ts` 都绿之后改 Resolved；三端表单验收在 US-105 AC#16。

### EV-01a2a8ae18067d28a0012dc0f1e989c4：复核

- 时间：2026-12-24T16:31:51+0100
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-6；会话 164da6cb-0797-4d29-b39d-a092c0186efc
- 输入快照：`d37557ddd55e6c69e72c093a1cb3dfa6aea61099`（提交视图，[PR #38](https://github.com/aiao-io/aiao/pull/38) 的头；合入 main 的 `caf36dfac648298bd8da1d2bfdf79dbb5af6d8f9` 与它内容相同）
- 输出快照：同输入（只写评审记录）
- 状态：Fixed → Resolved
- 结论：上次复核只差 CI 证据，现在补齐。重写后的归一实现通过了自己的单元用例、真实 PGlite 的写入用例，以及和 SQLite 共用的唯一冲突契约。
- 验证：CI 运行 [51591716136](https://github.com/aiao-io/aiao/actions/runs/51591716136) 的 `ci / test (rx-adapter-pglite 2/2)`（Chromium）日志里，`unique-violation.unit.spec.ts` 13 条、`PGliteRepository.unique-violation.spec.ts` 3 条、`unique-violation-contract.spec.ts` 37 条全部通过；同一轮里 `rx` 的 `unique-violation.spec.ts` 14 条、`rx-adapter-sqlite-wasm` 的同名契约 42 条也通过。
- 剩余事项：三端表单的字段级验收在 US-105 AC#16，不属于本记录。
