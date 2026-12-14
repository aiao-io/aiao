---
id: RV-01a2711b6e2d733296e4a1800a6f081f
title: '未决 AI 分支没有绑定或阻止模型切换，跨模型操作会写入错误分支并一起合并'
project: 'aiao-model-design-web'
status: Fixed
severity: 'P1'
anchors:
  [
    'aiao-model-design/apps/web/src/app/model-designer/services/agent-conversation.service.ts#AgentConversationService.#ensureBranch',
    'aiao-model-design/apps/web/src/app/model-designer/services/ai-branch.service.ts#AiBranchService.forkAiBranch',
    'aiao-model-design/apps/web/src/app/model-designer/designer.component.ts#DesignerComponent.onModelSelected',
    'aiao-model-design/apps/web/src/app/model-designer/services/ai-operation-guard.service.ts#AiOperationGuardService'
  ]
affected_projects: ['aiao-model-design']
related_findings: []
found_on_branch: 'refs/heads/codex/review-main-2d-20261213'
found_view: commit
found_snapshot: 'f291a9f5978706ad18a54c3488e35c8df93b8057'
found_range: branch
found_base: '04f53175653a98918b585e2093b3fa13c2744880'
created: 2026-12-14
updated: 2026-12-14
pr: https://github.com/aiao-io/rxdb/pull/275
---

# RV-01a2711b6e2d733296e4a1800a6f081f：未决 AI 分支没有绑定或阻止模型切换，跨模型操作会写入错误分支并一起合并

## 问题与影响

AI 首次写入会把整个 RxDB 版本管理器切到一个全局 AI 分支，但服务只在内存里记录一份 `#aiBranch`，没有把分支与 `modelDesignId` 绑定校验，也没有在模型切换时阻止或清理未决分支。用户在模型 A 产生 AI 预览后切到模型 B，再发起一轮 AI 操作时，B 的操作会沿用 A 创建的分支。随后合并该分支会把跨模型的操作一起合入父分支，造成模型数据污染。定为 P1，因为普通的模型切换操作即可触发跨实体数据写入和错误合并。

## 证据与根因

代码快照 `f291a9f5978706ad18a54c3488e35c8df93b8057`。

- `aiao-model-design/apps/web/src/app/model-designer/services/agent-conversation.service.ts:385-395` 的 `#ensureBranch(designId)` 只判断全局 `this.#aiBranch()` 是否存在。已有任意 AI 分支时直接返回，不核对分支记录里的 `modelDesignId`。
- 同文件 `:365-377` 随后调用 `AgentModelStore.write(designId, output.ops)`。写入器通过 RxDB 当前版本分支写入，当前分支由全局 `versionManager` 管理。
- `aiao-model-design/apps/web/src/app/model-designer/services/ai-branch.service.ts:35-42` 的 `forkAiBranch(modelDesignId)` 完全忽略 `modelDesignId`，直接创建并切换全局分支。
- `aiao-model-design/apps/web/src/app/model-designer/designer.component.ts:205-207` 的 `onModelSelected()` 无条件调用 `modelDesign.load(id)`，未决 AI 分支存在时没有拒绝、确认或丢弃流程。
- `aiao-model-design/apps/web/src/app/model-designer/services/ai-operation-guard.service.ts:17-30` 只提供 `canStartAiOperation` 和 `blockingReason`，当前服务与模型切换入口没有调用它来阻断切换或发送。
- `#loadRecords()` 在模型改变时清理会话列表和当前会话，但没有清理 `#aiBranch` 或核对持久化分支记录，分支状态仍然保留。

触发步骤：

1. 在模型 A 打开 AI 会话，让工具输出成功写入，创建 `ai-*` 分支。
2. 不合并、不丢弃，直接从左侧切换到模型 B。
3. 在 B 创建 AI 会话并让工具返回模型操作。
4. `#ensureBranch('B')` 看到已有 `#aiBranch` 后复用 A 的分支，写入器将 B 的操作写入当前 AI 分支。
5. 点击合并时，`mergeAiBranch()` 将这条全局分支合并回父分支，A 与 B 的操作无法再按模型隔离。

## 修复方向

在模型切换和所有 AI 操作入口统一执行未决分支守卫。最小方案是未决分支存在时拒绝切换，要求用户先合并或丢弃。若产品必须允许切换，则持久化并校验 `modelDesignId`，切换前先恢复父分支，并为每个模型维护独立的分支上下文。补充“模型 A 有未决分支时切换到 B”的集成测试，断言切换被拒绝或 B 创建独立分支，且合并不会跨模型。

## 处理记录

### EV-01a2711e74247a2faeb63130e62b3d77：发现

- 时间：2026-12-14T04:32:22+0800
- 操作：review/incremental
- 执行者：ai；unknown/unknown；会话 unknown
- 输入快照：f291a9f5978706ad18a54c3488e35c8df93b8057
- 输出快照：同输入
- 状态：未登记 → Open
- 结论：分支对象由全局 version manager 管理，模型切换入口不受守卫约束，已有分支复用路径不校验 `designId`，可以把 B 的操作带进 A 的 AI 分支并一起合并。
- 验证：静态复核 `agent-conversation.service.ts`、`ai-branch.service.ts`、`designer.component.ts`、`ai-operation-guard.service.ts`、模型操作写入器与对应服务测试；未修改业务代码，未将跨模型场景假设为已覆盖。
- 剩余事项：补模型切换守卫或实现按模型隔离的分支生命周期，并新增跨模型回归测试。

### EV-01a272df7a0b76e8913bb86c17229dd7：修复

- 时间：2026-12-14T12:49:39+0800
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 0026b0e4-e17d-47eb-ab8a-81f8728aac4a（Claude Code）
- 输入快照：`82970631104b58f85a5e0293dd891b1be3c4c6b7`（提交视图；本问题涉及的源码与文档与 `f291a9f5` 相同）
- 输出快照：工作区树 `10769069cf44752dd6d37effca9f21b9283ade4c`（`ai-review snapshot --worktree`，基于 `82970631`，未提交）
- 状态：Open → Fixed
- 结论：成立。服务级用例在原实现上复现：模型 A 的 AI 写入 fork 出 `ai-1` 后切到模型 B，B 的这一轮照常发出、`error` 为 `null`，B 的 `addEntity` 写进同一条 `ai-1`，`forkAiBranch` 只调用一次；重开 B 的旧会话补写，同样写进 `ai-1` 并把该输出登记为已写入。
- 改动：
  - `aiao-model-design/apps/web/src/app/model-designer/services/agent-conversation.service.ts`：AI 分支状态带上 fork 时所属的模型（fork 时取写入的模型，刷新恢复时取 `AgentBranch.modelDesignId`），公开为 `aiBranchDesignId`。已有 AI 分支属于别的模型时，`#prepareTurn()`（发送、回答、重试共用）与 `#ensureBranch()` 都拒绝并说明原因：别的模型不发出这一轮，补写的输出不写入、也不登记为已写入。新增 `blocksModelSwitch(target)`：当前显示的正是 AI 分支所属的模型时，切到别的模型或新建模型返回 `true`。刷新后恢复 AI 分支时，显示的不是它所属的模型就切回去。
  - `aiao-model-design/apps/web/src/app/model-designer/designer.component.ts`：`onModelSelected()`、`onModelCreated()` 先问 `blocksModelSwitch()`；被拦时在设计器错误横幅说明原因（中英文案 `ai.pendingBranchBlocksSwitch`）并打开 AI 面板，等用户合并或丢弃。版本管理器切的是整个库的分支，切走后对别的模型的手动修改同样会进这条 AI 分支、丢弃时一起丢掉，所以按修复方向的最小方案在切换入口拦下，不只拦 AI 写入。
  - 没做「每个模型独立的分支上下文」：同一时刻库只能检出一个分支，要做得重新设计分支生命周期，超出本问题。
- 验证：`agent-conversation.service.spec.ts` 新增 4 个用例：B 的发送被拒且不复用 A 的分支；B 补写的输出不写入、不登记；A 预览期间切换与新建被拦，显示的不是 A 或丢弃之后放行；刷新后切回 AI 分支所属的模型。修复前 4 个全红，修复后全绿。`aiao-model-design-web` 全量 67 个文件、705 个用例通过，覆盖率语句 87.83%、分支 82.31%、函数 83.97%、行 89.55%；`lint`、`typecheck` 通过（`--exclude-task-dependencies`，上游用本检出位已有构建）。
- 剩余事项：设计器没有组件级测试装置，`onModelSelected()`、`onModelCreated()` 的接线只经类型检查与读码确认，被拦时的横幅与打开 AI 面板未在浏览器里点过。
