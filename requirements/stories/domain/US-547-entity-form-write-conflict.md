---
id: US-547
title: 实体表单的写入冲突：保存被拒时保留输入，按字段并排给出原值、当前值与我的修改
status: Done
priority: High
epic: epic-010-model-driven-admin-framework
created: 2026-12-06
updated: 2026-12-24
tags: [domain, admin-framework, rx-model, entity-detail, write-conflict, tri-framework, admin]
---

# 用户故事：实体表单的写入冲突

## 作为/我想要/以便

**作为** 让多个成员或多个标签页编辑同一批记录的应用开发者（Admin 共享工作台），也是在实体表单里改记录的成员
**我想要** 保存因记录基线已变被拒时，表单保留我的输入，按字段并排显示原值、当前值与我的修改，由我逐项选定后带新基线再保存；不冲突的字段能安全合并时自动合并；因预期分支不符被拒时写明原因、保留输入、不进入冲突选择；Angular / React / Vue 同名同断言
**以便** 另一个标签页或另一台设备先改了同一条记录时，我的输入不丢、对方的修改也不被静默覆盖；写到的分支不是我提交时所在的分支时，我看到的是原因，而不是一句原始错误

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 24「写入前置条件：预期分支与记录基线」在表单一侧的部分（不验证，评审后追加；三端对称）。来源是 Admin 的 [D-29](../../../rx-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 1 项与契约 [C13](../../../rx-admin-template/requirements/collaboration-contract.md#多标签页写入)「多标签页写入」：同一字段被改成不同的值是冲突，保留输入，并同时给出原值、当前值与我的修改；同一记录的不同字段只在能安全合并时自动合并；不能安全写入时明确拒绝并保留输入；写错分支是写入错误，不经冲突界面补救。

依赖 [US-333](../collaboration/US-333-write-preconditions-expected-branch-record-baseline.md) 的错误类型：没有写入前置条件，表单就拿不到「基线已变」与「预期分支不符」这两种可辨识的拒绝，也就没有可呈现的冲突。两者一起是 [ADMIN-US-250](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（本机一致性保护）的发布前置。

## Admin 踩到的症状

- **同字段冲突没有任何提示。** 两个标签页基于同一旧值编辑同一条记录，同一字段被改成不同的值：后保存的一方静默覆盖先保存的。表单这一侧没有「冲突」这个概念，用户和对方都看不到发生了什么（ADMIN-US-250 的同一分支双标签页场景，D-29 第 1 项）。
- **被拒只有一行原始错误。** 保存因任何原因被拒，表单只显示「保存失败：」加错误原文；今天只把唯一键冲突译成了字段显示名。写入前置条件交付之后，「分支已经不是提交时的那一条」与「记录已被别人改过」都会以新的错误出现，不译就是两行看不懂的原文。

## 平台交付前 Admin 的做法

没有替代：产品不另写表单，也不在表单外面再叠一层冲突界面。ADMIN-US-250 的同一记录同字段冲突 AC 在本故事与 US-333 交付之前保持未开始。

## 现状

1. **保存失败只显示原文。** React [`EntityDetail`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx) 的 `handleFormSubmitted()` 调 `inst.save()`，被拒时 `setSaveError({ cause })`：对话框不关闭、输入保留，错误行（`data-testid='entity-detail-errors'`）显示 [`formatEntitySaveError()`](../../../packages/rx-model/src/entity-detail/save-error.ts) 的结果。它只把 `AiaoRxUniqueViolationError` 译成表单字段的显示名，其余错误照原文。Angular（`rx-model-angular/src/entity-detail/entity-detail.ts`）、Vue（`rx-model-vue/src/entity-detail/EntityDetail.vue`）同构。
2. **没有冲突的呈现。** 表单没有并排显示原值、当前值与我的修改的位置，也没有逐项选定后带新基线重新保存的路径。
3. **同字段后保存的覆盖来自实体的基线合并。** [`EntityStatus.mergeExternal()`](../../../packages/rx/src/entity/entity-status.ts) 把外部更新并进基线，同时保留仍有本地编辑的字段的本地值；保存时库里不核对基线（见 US-333 的现状）。

## 范围边界

### In Scope

- **被拒原因分三类，分别呈现**：记录基线已变（同字段冲突）、预期分支不符、其他写入错误（唯一键、校验、权限等，沿用现有呈现，不被误判成冲突）。
- **同字段冲突**：表单不关闭，输入原样保留；每个冲突字段并排显示原值、当前值与我的修改（取值按字段类型格式化，与列表和详情里的显示一致）；用户对每个字段逐项选定「保留当前值」或「使用我的修改」；全部选定后带新基线（此刻读到的记录）再保存。选定之前、保存之前记录又被改了，再次被拒时回到冲突选择，显示新的当前值。
- **不同字段安全合并**：我改过的字段在基线之后没有被别人改成不同的值时，保存成功，不出现冲突界面；两处修改都在记录里。
- **预期分支不符**：写明原因（提交时预期的分支与此刻所在的分支，激活次数变了但分支标识相同时写明分支被切换过），表单与输入原样保留，不进入冲突选择，不自动重试，不改写目标分支；新建与编辑都一样。
- 冲突区可键盘操作、读屏读得出：焦点移到第一个待选的字段，每个字段组有字段显示名与三个值的可读标签；中文与英文各一套词条；axe 零违规。
- 三端同名同断言，判定与词条放 `packages/rx-model` 的无头层一份，三端只渲染。

### Out of Scope

- 写入前置条件本身与错误类型：[US-333](../collaboration/US-333-write-preconditions-expected-branch-record-baseline.md)。
- 列表里单元格内联编辑与批量写入被拒时的呈现：不在本故事，需要时另立。
- 长文本的逐行三方合并：不做，选择只到字段级。
- 标签页之间的通信与独占、既有异常副本的修复：Admin 产品侧（ADMIN-US-250、ADMIN-US-236）。
- 外部只读入参、撤销开关与行装饰位：[US-542](US-542-entity-list-external-readonly-undo-row-decoration.md)。

## 验收标准

| #   | 前置条件                                                                                                           | 操作                                                         | 预期结果                                                                                                                                            | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 三端 `EntityDetail` 编辑模式，甲、乙两个标签页都打开了同一条记录；乙先把字段 F 由 X 改成 Y1 并保存；甲把 F 改成 Y2 | 甲点保存                                                     | 保存被拒，对话框不关闭，甲的输入还在；表单出现冲突区，字段 F 并排显示「原值 X、当前值 Y1、我的修改 Y2」；库里 F 仍是 Y1                             | ✅   |
| 2   | 接 AC#1，冲突区里字段 F 待选                                                                                       | 甲选「使用我的修改」后保存；另做一遍：选「保留当前值」后保存 | 前一遍带新基线再保存成功，F 是 Y2，对话框关闭；后一遍 F 保持 Y1，甲在其余字段上的修改照常保存                                                       | ✅   |
| 3   | 甲改了两个字段 F、H，都与乙的修改冲突                                                                              | 只选定 F，不选 H                                             | 保存不可用，并指出还有一个字段待选；选定 F 不影响 H 的选择；两个都选定后保存可用                                                                    | ✅   |
| 4   | 接 AC#2：甲已选定，保存之前乙又把 F 改成 Y3                                                                        | 甲点保存                                                     | 再次被拒，回到冲突选择，当前值显示 Y3，甲的输入与已有的选择不丢；库里 F 仍是 Y3                                                                     | ✅   |
| 5   | 甲改了字段 F，乙在甲打开之后保存了另一个字段 G                                                                     | 甲点保存                                                     | 保存成功，不出现冲突区；记录里 F 是甲的值、G 是乙的值                                                                                               | ✅   |
| 6   | 表单打开时库在分支 A；表单打开期间库被切到分支 B。编辑与新建各一遍                                                 | 点保存                                                       | 保存被拒；提示写明原因：提交时预期的分支是 A，此刻所在的分支是 B；表单与输入原样保留，不出现冲突选择；A、B 与主干镜像上都没有这条修改，没有自动重试 | ✅   |
| 7   | 表单打开期间库经甲 → 乙 → 甲切换，此刻的分支标识与打开时相同，激活次数已变                                         | 点保存                                                       | 同 AC#6：被拒、保留输入、不进入冲突选择；提示写明分支在此期间被切换过，不被当作可以安全保存                                                         | ✅   |
| 8   | 保存因唯一键冲突、字段校验失败或没有写权限被拒                                                                     | 点保存                                                       | 沿用现有呈现（唯一键译成字段显示名，其余按原文；呈现由 US-105 接替，见表下），不进入冲突区，也不被误判成分支不符                                    | ✅   |
| 9   | 冲突区出现，中文与英文界面各一遍                                                                                   | 只用键盘与读屏操作；运行 axe                                 | 焦点移到第一个待选的字段；每个字段组读出字段显示名与三个值的标签；选项可用键盘选定；中文与英文词条齐全；axe 零违规                                  | ✅   |
| 10  | Angular / React / Vue                                                                                              | 跑同名同断言的用例；运行三端对称检查                         | 三端结论一致，冲突区的结构、文案与 testid 一致，判定只有 `packages/rx-model` 无头层一份                                                             | ✅   |
| 11  | Admin 的 ADMIN-US-250 AC#16（同一分支两个标签页同时编辑）的三端双标签页用例                                        | 三端各跑一遍，含同字段冲突与不同字段合并                     | 后保存的一方被拒、输入保留、并排显示原值、当前值与我的修改，选定后保存成功，先保存一方的修改没有被静默覆盖；不同字段都在                            | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

AC#8 的「其余按原文」由 [US-105](../framework/US-105-form-field-error-feedback.md#产品决定) 接替：这些错误显示在字段旁或错误摘要里，用受控文案，不露原文。不进入冲突区、不误判成分支不符这两点不变。

验收证据：

- AC#1～AC#9：三端同名同断言的真实组件用例 `rx-model-{react,angular,vue}/src/__tests__/entity-detail/entity-detail.write-conflict.real.spec.*`。库是内存适配器，写入前置条件能力由同目录 `testing/write-precondition-capability.ts` 装上：预期分支是一枚可切换的令牌，记录基线交给能力插件真实的 `assertWorkingTreeWritePreconditions` 判；「另一个标签页」直接改内存表里的那一行。真实后端上的落库核对由 US-333 的六后端一致性套件覆盖。复验：`pnpm nx test rx-model-react`、`pnpm nx test rx-model-angular`、`pnpm nx test rx-model-vue`
- 判定与词条的无头层（带什么前置条件、拒绝怎么分流、冲突区呈现、选定后带新基线、再次被拒保留选择、分支不符的两种提示）：[`write-conflict.spec.ts`](../../../packages/rx-model/src/__tests__/entity-detail/write-conflict.spec.ts)，`pnpm nx test rx-model`
- AC#10：判定只有 [`EntityWriteGuard`](../../../packages/rx-model/src/entity-detail/write-conflict.ts) 一份；三端冲突区组件结构、文案与 testid 一致（`entity-write-conflict.tsx`、`entity-write-conflict.ts`、`EntityWriteConflict.vue`），用例名与断言逐条相同。
- AC#9、AC#11 另见 Admin 的 [multi-tab-preconditions.spec.ts](../../../rx-admin-template/packages/collaboration/e2e/shell/multi-tab-preconditions.spec.ts)。三端以中文和英文验证两个标签页的写入。冲突时核对输入保留、焦点、字段名和三个值的标签、保存按钮状态、键盘选择与实际落库值，并用 axe 扫描冲突区。复验命令为 `pnpm nx run rx-admin-template-fullstack-e2e:e2e -- e2e/shell/multi-tab-preconditions.spec.ts --grep 'AC#16'`。

## 技术笔记

- **冲突的判定与文案放 `packages/rx-model` 的无头层**，与 `formatEntitySaveError()` 同处：入参是 US-333 的错误与表单字段配置，产出每个冲突字段的显示名与三个格式化后的值、待选状态与「保存是否可用」。三端只渲染，不各算一份。取值用 `formatEntityFieldValue()`（`entity-value.utils.ts`）按字段类型格式化，与列表、详情里的显示一致；关联字段显示目标记录的可读名，取不到时显示标识。
- **选定之后怎么带新基线**：「保留当前值」把该字段的实例值改回当前值并让实体的基线前移；「使用我的修改」保留我的值；全部选定后以此刻读到的记录为新基线再保存。两种都走 US-333 的同一条前置条件，所以保存之前记录又被改了，就再次被拒（AC#4），不会静默覆盖。
- **预期分支不符不进入冲突选择**：它不是字段上的分歧，用户没有可选的字段值。出路（切回原分支后再保存、放弃输入）由宿主页面决定；表单只写明原因并保留输入，宿主可以经入参接管出路的呈现。
- **词条**：新增的冲突区、字段选项与原因提示进 `packages/rx-model` 的消息表，中文与英文各一份，与已有的 `modelText()` 走同一条国际化路径。
- 已有的真实 AiaoRX 组件用例（`rx-model-{react,angular,vue}/src/__tests__/entity-detail/entity-detail.real.spec.*`）是 AC#1～AC#10 的落点；双标签页用两个实例共用一个库模拟，不另起浏览器。

## 公开面

- `@aiao/rx-model`：`EntityWriteGuard(rx, entity, mode: 'create' | 'edit')`（`save(): Promise<EntityWriteOutcome>`、`choose(field, choice)`、`view(formFields, i18n?): EntityWriteConflictView | null`、`hasConflict`、`canSave`）；类型 `EntityWriteOutcome`（`saved` / `conflict` / `rejected`）、`EntityWriteConflictView`、`EntityWriteConflictField`、`EntityWriteConflictChoice`（`'current' | 'mine'`）；判别 `isRecordBaselineChangedError(error)`、`isStaleActiveBranchError(error)`；`formatEntitySaveError()` 增加分支不符与记录已删除的译文。库没启用提交能力时守卫同步调实体自带的 `save()`，与没有本功能时一致。
- 三端 `EntityForm` 多一个输入 `submitDisabled`（冲突还有字段待选时保存不可用，回车也不提交），字段组带 `data-field`；`EntityDetail` 的外部 API 不变。
- 词条（中英文）：`detail.conflict.*`、`detail.branchChanged`、`detail.branchSwitched`、`detail.recordMissing`。

## 实现文件

- `packages/rx-model/src/entity-detail/save-error.ts` 与同目录的新增文件 —— 冲突的判定、字段行与词条
- `packages/rx-model-react/src/entity-detail/entity-detail.tsx`、`packages/rx-model-angular/src/entity-detail/entity-detail.ts` 与 `entity-detail.html`、`packages/rx-model-vue/src/entity-detail/EntityDetail.vue` —— 冲突区的渲染与选定后的重新保存
- `packages/rx-model-{react,angular,vue}/src/__tests__/entity-detail/` —— 三端同名同断言的组件用例

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 24
- [Admin D-29](../../../rx-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口)、[契约 C13](../../../rx-admin-template/requirements/collaboration-contract.md#c13多标签页写入待确认请求与本机库下线)
- [ADMIN-US-250 本机一致性保护](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)：发布前置
- [US-333 写入前置条件](../collaboration/US-333-write-preconditions-expected-branch-record-baseline.md)：错误类型的来源
- [US-542 EntityList 外部只读入参、撤销开关与行装饰位](US-542-entity-list-external-readonly-undo-row-decoration.md)
