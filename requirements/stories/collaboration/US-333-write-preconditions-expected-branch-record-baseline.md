---
id: US-333
title: 写入前置条件：普通写入口带预期分支与记录基线，落库的同一事务里核对
status: Done
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-06
updated: 2026-12-07
tags: [collaboration, working-tree, branch, write-precondition, concurrency, admin]
---

# 用户故事：写入前置条件：预期分支与记录基线

## 作为/我想要/以便

**作为** 让多个标签页共用同一个库、常驻工作分支编辑共享数据的应用开发者（Admin 共享工作台）
**我想要** 实体创建、更新、删除与批量写能带上两项前置条件——预期分支（分支与激活次数）与记录基线——在落库的同一个事务里核对；对不上就整笔拒绝、什么都不写，返回带类型的错误，写明当前分支、记录当前值与冲突字段
**以便** 保存成功只落在提交时预期的那条分支上，也不静默覆盖基线之后（含另一个标签页）对同一记录的修改，产品不必再靠事后检测与搬运去纠正写错的落点

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 24「写入前置条件：预期分支与记录基线」（不验证，评审后追加）。来源是 Admin 的 [D-29](../../../rxdb-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 1 项与契约 [C13](../../../rxdb-admin-template/requirements/collaboration-contract.md#多标签页写入)「多标签页写入」：多个标签页照常并行编辑，写到别的分支或本机主干镜像是写入错误，不让用户经冲突界面补救；保存不静默覆盖基线之后的修改。落库边界内的核对只有平台做得到，所以本故事是 [ADMIN-US-250](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（本机一致性保护）的发布前置：本故事与 [US-547](../domain/US-547-entity-form-write-conflict.md)（表单一侧的冲突呈现）交付之前，250 的落点与冲突 AC 不转通过，也不降级为同一时刻只有一个标签页可编辑。

与相邻故事的分工：

- [US-323](US-323-switch-branch-writes-never-lost.md)（已交付）保证切换进行中发起的写入整笔落在一条**确定**的分支上：排在切换之前的记在原分支，排在之后的记在新分支。本故事保证那条分支就是提交者**预期**的那条。
- [US-332](US-332-import-into-inactive-branch-or-branch-write-guard.md) 让拉取不必切到主干镜像，缩小窗口；本故事保证不论怎样切换，写入都不落到预期之外的地方。两者互不替代。

## Admin 踩到的症状

取自 ADMIN-US-250 AC#8、AC#9 的验收记录与 D-29：

- **在途保存落到主干镜像。** 拉取先把库临时切到主干镜像、导入、再切回；窗口内经界面发起的保存按「此刻」的当前分支落库，落在主干镜像上。Admin 只能事后由写脏检测发现，再搬到新分支。
- **事后核对读不到真实落点。** Admin 的落点核对在写入之后读库的位置，读到的是「此刻」的位置，不是写入真正落的分支；写入与读取之间另一个标签页切库，就会误报或漏报。
- **甲 → 乙 → 甲漏报。** 库经甲 → 乙 → 甲切换后，当前分支看起来与保存前一样，落到中间那条分支的写入事后认不出来；同一分支上未推送的修改也可能在分支头不变时改了记录。
- **同一记录被后保存的覆盖。** 两个标签页基于同一旧值编辑同一条记录，同一字段被改成不同的值时，后保存的静默覆盖先保存的，没有任何提示（ADMIN-US-250 AC#16 的同一分支双标签页场景）。

## 平台交付前 Admin 的做法

跨标签页锁加遮罩挡住经界面的保存，写脏检测与落点核对事后发现并修复写错的位置（ADMIN-US-230、ADMIN-US-236、ADMIN-US-250）。这是检测，不是保证：对甲 → 乙 → 甲会漏报，也管不到同一记录的后保存覆盖。产品不降级为同一时刻只有一个标签页可编辑（D-29），所以 ADMIN-US-250 的落点与冲突 AC 在本故事与 US-547 交付之前保持未转通过。

## 现状

1. **普通写入口没有前置条件。** [`Repository.create()`、`update()`、`remove()`](../../../packages/rxdb/src/repository/Repository.ts) 与 [`EntityManager.save()`、`saveMany()`、`removeMany()`、`mutations()`](../../../packages/rxdb/src/entity/entity-manager.ts) 只收实体或实体清单，没有地方放预期分支与记录基线。写前判定只有只读实例、实体权限与表集挂载（`assertMountedTableSet()` 拒绝换挂之后的旧实体）。`reorder()` 的邻居目标可带 `expectedGroup`，在事务内拒绝已换组的邻居，是平台里写入时前置条件的先例，只管排序。
2. **落点在写事务里现读。** [`WorkingTreeCaptureRuntime.#capture()`](../../../packages/rxdb-plugin-working-tree/src/working-tree/capture-hook.ts) 在业务写之后读事务里「此刻」的令牌，把变更捕获进当前分支：

   ```ts
   const token = await readActiveBranchToken(executor);
   ```

   随后 [`captureCrudWrite()`](../../../packages/rxdb-plugin-working-tree/src/working-tree/write-entry.ts) 第一步 `assertActiveBranch()` 比的是这个令牌与同一事务里再读的值，两者不会不等，永远不会拒绝。它的 TSDoc 示例里的 `entity.branchToken` 在实体上并不存在：调用方读到实体时的分支令牌没有任何入口能带进写事务。

3. **切换分支已经有前置条件，写入没有。** `versionManager.switchBranch(branchId, { expectedActivationRevision })`（[`RxDBBranchSwitchPreconditions`](../../../packages/rxdb/src/rxdb-plugin-system.ts)）在切换事务里核对激活次数，对不上抛 `StaleActiveBranchError`、业务表零变化；`ActiveBranchToken`、`ExpectedActiveBranch` 与 `StaleActiveBranchError` 都已从 `@aiao/rxdb-plugin-working-tree` 导出。
4. **记录基线只在内存里。** [`EntityStatus`](../../../packages/rxdb/src/entity/entity-status.ts) 持有读出时的 `_origin`；`mergeExternal()` 把外部更新并进基线，同时逐字段保留本地未保存的值。保存时库里不核对基线，所以同一字段被另一个标签页先保存之后，本标签页的保存会静默以本地值覆盖。

## 范围边界

### In Scope

- **预期分支**：写入可带一份预期分支（分支标识加激活次数 `activationRevision`，每次切换加一），在落库的同一个事务里与库里读到的值比对；对不上整笔拒绝，业务表、变更日志、工作树条目都不动，抛带类型的错误，写明预期与当前（含当前分支）。只核对分支标识不够：甲 → 乙 → 甲之后分支标识没变、激活次数已变。只核对分支头也不够：同一分支上未推送的修改在分支头不变时也会改记录。
- **记录基线**：更新与删除可带记录基线（这条记录读出时的各字段值）。基线之后与我要写的字段重合、且被改成不同值的字段是同字段冲突，整笔拒绝，错误列出冲突字段及其基线值、当前值与我要写的值；不重合的字段只写我改的字段，成功。合并后的整行不满足实体的校验或约束时，按普通写入错误拒绝，不当作可安全合并。
- **批量写整笔原子**：`saveMany()`、`removeMany()`、`mutations()` 逐条带基线、整批带预期分支；任何一条不符，整批什么都不写，错误列出全部不符的条目。
- **带类型的错误**：预期分支不符与记录基线已变是两个可辨识的类型，调用方据此分流（比如表单一侧，US-547）。
- 不带任何前置条件时行为与今天逐字节一致（不表态，与 `switchBranch()` 的前置条件同一分工）。
- 三端绑定的前置条件与错误类型对称：Angular / React / Vue 用插件包同一份类型。
- 六个后端与浏览器层跑确定时序的用例，不以增加随机复跑次数作为放行依据。

### Out of Scope

- 拉取不再切到主干镜像：[US-332](US-332-import-into-inactive-branch-or-branch-write-guard.md)，与本故事互不替代。
- 切换进行中的写入落在哪一条分支：[US-323](US-323-switch-branch-writes-never-lost.md) 已交付；本故事在它之上核对「是不是预期的那一条」。
- 实体表单里冲突的呈现与选定：[US-547](../domain/US-547-entity-form-write-conflict.md)。
- 标签页之间的通信与独占（Web Locks、广播）：产品侧只用来同步位置、进度与提示，不证明落点；平台提供落库边界内的核对。
- 既有异常副本的搬运与恢复：Admin 的 ADMIN-US-236。
- 长文本的逐行三方合并：不做，合并只到字段级。
- 撤销与重做同样在事务外算增量，与普通写入交错时的落点（见 US-323 的 Out of Scope）：不在本故事。
- 两个连接争同一个库文件的写锁：[US-241](../adapter/US-241-sqlite-wasm-cross-connection-write-wait.md)；多标签页共用主检出位的浏览器级证据：[US-325](US-325-multi-tab-main-checkout-browser-evidence.md)。
- 可写检出位之间的写入：每个检出位有自己的表集与持有的分支（[US-314](US-314-writable-worktrees.md)），预期分支只核对本实例挂的那一套表。

## 验收标准

| #   | 前置条件                                                                                                            | 操作                                                                                         | 预期结果                                                                                                                                                         | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 启用提交能力的库，主干镜像与工作分支甲都有同一行；调用方在甲上读出这一行，并记下预期分支（甲，激活次数 n）          | 保存之前库切到主干镜像（激活次数 n+1），再带这份预期分支做更新、删除、创建各一遍             | 每一遍都整笔拒绝，错误类型是预期分支不符，写明预期（甲，n）与当前（主干镜像，n+1）；业务表、变更日志与两条分支的工作树条目都与调用前相同，实体上未保存的修改还在 | ✅   |
| 2   | 同 AC#1                                                                                                             | 库经甲 → 乙 → 甲切回甲（当前分支仍是甲，激活次数 n+2）后，带原预期分支保存                   | 拒绝：分支标识相同、只有激活次数不同也被认出，错误写明预期 n、当前 n+2；什么都没写。只核对分支标识的实现在这条用例上为红                                         | ✅   |
| 3   | 启用提交能力的库，甲上有未推送的修改；确定时序可控（做法同 US-323 的切换窗口用例）                                  | 保存已发起，落库的事务排在切换事务之前一遍、之后一遍，都带预期分支（甲，n）                  | 排在切换之前：成功，记录只在甲上、甲的工作树有条目；排在切换之后：拒绝、零写入。两种结局下主干镜像都没有这条记录，也没有「既未写入也未报错」                     | ✅   |
| 4   | 拉取的窗口：库已切到主干镜像、导入进行中；一个带预期分支（甲，n）的保存在窗口里提交                                 | 保存；窗口结束后（库切回甲）用新读出的预期分支保存同一行                                     | 窗口里的保存被拒，主干镜像的工作树为空、头等于导入后的主干头；窗口结束后用新预期分支的保存成功，记录只在甲上                                                     | ✅   |
| 5   | 两个调用方基于同一记录基线读出一行；甲先把字段 F 由 X 改成 Y1 并保存                                                | 乙把 F 改成 Y2，带原基线保存                                                                 | 拒绝，错误类型是记录基线已变，列出冲突字段 F 及其基线值 X、当前值 Y1、乙要写的值 Y2；库里 F 仍是 Y1                                                              | ✅   |
| 6   | 同 AC#5，但乙改的是另一个字段 G                                                                                     | 乙带原基线保存                                                                               | 成功，只写 G：F 仍是甲写的 Y1，G 是乙写的值；不报冲突                                                                                                            | ✅   |
| 7   | 同 AC#6，但 F、G 受同一条检查约束牵连，两处修改合在一起违反它                                                       | 乙带原基线保存                                                                               | 拒绝，按普通写入错误（约束违反）报告，不当作可安全合并；库里不变                                                                                                 | ✅   |
| 8   | 一条记录在基线之后被另一个调用方删除；另一条记录在基线之后被另一个调用方改过一个字段                                | 带基线更新已被删的记录；带基线删除被改过的那条记录                                           | 前者拒绝，错误写明记录已不存在；后者拒绝，错误列出被改过的字段，不静默删掉别人刚改的内容；两种都零写入                                                           | ✅   |
| 9   | 一批 3 条写入（创建、更新、删除各一），都带基线与同一份预期分支；第 2 条的记录基线已变                              | 提交这批；另做一遍：基线都对得上但整批预期分支不符；再做一遍：全部符合                       | 前两遍整批拒绝，三条都没写（含第 1、3 条），错误列出全部不符的条目；第三遍整批成功，在同一个事务里落库                                                           | ✅   |
| 10  | 不带任何前置条件的写入（单条与批量）                                                                                | 跑 US-323 的切换窗口用例与现有写入套件                                                       | 行为与今天逐字节一致：不新增读、不新增拒绝；现有用例不改断言仍通过                                                                                               | ✅   |
| 11  | 任一被拒绝的写入                                                                                                    | 逐项读业务表、变更日志、工作树条目与 `workingTreeRevision`、撤销栈                           | 都与调用前相同；没有自动重试；其他分支与主干镜像不受影响                                                                                                         | ✅   |
| 12  | 批量写 500 行，带前置条件                                                                                           | 数事务里为核对发出的查询                                                                     | 预期分支的令牌读一次、记录基线按批读一次，查询数与批内行数无关                                                                                                   | ✅   |
| 13  | Angular / React / Vue                                                                                               | 经三端绑定带前置条件写入，接住两类错误                                                       | 前置条件与错误类型用插件包同一份类型，三端同名同断言                                                                                                             | ✅   |
| 14  | 六个后端（sqlite、sqlite-wasm、wa-sqlite、sqliteai、electron、pglite）；sqlite-wasm 主线程 + IndexedDB 另开两个页面 | 六个后端跑 AC#1～AC#9 的确定时序用例；两个页面各持一个连接，一方切分支，另一方带预期分支保存 | 各后端结论一致；浏览器层没有写进预期之外的分支，也没有既未写入也未报错                                                                                           | ✅   |
| 15  | Admin 的 ADMIN-US-250 AC#8、AC#9 的可控时序用例（含甲 → 乙 → 甲）                                                   | 三端各跑一遍                                                                                 | 每次写入要么落在预期分支、要么被拒；用例逐分支读实际记录核对落点，不以事后检测与随机复跑为通过条件                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～AC#12：[`workingTreeWritePreconditionsConformanceSuite`](../../../packages/rxdb-plugin-working-tree/src/working-tree/testing/write-preconditions.suite.ts)，六个后端的 `working-tree-commit-conformance.spec.ts` 同库调用。复验：`pnpm nx test rxdb-adapter-<sqlite|sqlite-wasm|wa-sqlite|sqliteai|electron|pglite> src/__tests__/working-tree-commit-conformance.spec.ts`
- 判据的每条分支（分支标识与激活次数、`branchId: null`、同值不算冲突、簿记字段不比、删除比全部字段、`missing`、按实体一次读）：[`write-preconditions.spec.ts`](../../../packages/rxdb-plugin-working-tree/src/__tests__/working-tree/write-preconditions.spec.ts)，`pnpm nx test rxdb-plugin-working-tree`
- 核心写入口（不表态不开事务、核对排在业务写之前且同一个 executor、没启用提交能力时拒绝）：[`write-preconditions.spec.ts`](../../../packages/rxdb/src/__tests__/entity/write-preconditions.spec.ts)，`pnpm nx test rxdb`
- AC#7、AC#11：同一行先后修改不同字段，合并后的值违反双列 CHECK，返回 `RxDBCheckViolationError`。同一套件读回业务行、日志与工作树状态，再实际执行撤销，确认它只撤掉上一笔成功写入。复验命令同上。
- AC#10 另由既有提交、捕获、切换窗口套件不改断言在六个后端通过。
- AC#13：三端 `EntityDetail` 经 `@aiao/rxdb-model` 的 `EntityWriteGuard` 带前置条件写入，接住两类错误；错误类型取自本插件（`import type`，运行时按 `name` 判别），三端同名同断言的组件用例见 [US-547](../domain/US-547-entity-form-write-conflict.md) 的验收证据。
- AC#4：一致性套件从第二个库导出后续提交，在主干镜像窗口先验证旧预期分支令牌被拒，再用真实 `importCommits()` 快进主干。核对镜像无条目、主干头与导入版本相同、回到原分支用新令牌能保存且不改变主干。
- AC#14、AC#15：[Admin 的双标签页用例](../../../rxdb-admin-template/packages/collaboration/e2e/shell/multi-tab-preconditions.spec.ts) 在三端的 sqlite-wasm 主线程 IndexedDB 库上，打开同一账号的两个页面。一方进入拉取、切换或甲 → 乙 → 甲，另一方用旧令牌写入，最后逐分支读取记录，核对成功的只在甲上、被拒的没有落库。复验入口为 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- e2e/shell/multi-tab-preconditions.spec.ts --grep 'AC#8|AC#9'`。

## 技术笔记

- **实现前先定三件事。**
  1. 前置条件怎么带进写入口。一种是每次写入显式带（`create`、`update`、`remove` 与批量写多一个可选形参，与 `switchBranch()` 的前置条件同一分工，不带即不表态）；另一种是读出实体时由平台记下令牌与基线，写入时自动带上。前一种语义清楚，被缓存复用的实例不会带着陈旧令牌；后一种调用方零改动，但「不表态」变成隐式，实例被复用时令牌何时前移要另定。事务入口 `transaction()` 要不要也能带预期分支，一并定。
  2. 核对放在业务写之前，还是留在 `#capture()` 里。两种都在同一个事务里，抛出即整笔回滚；放在业务写之前省掉一次无谓的写与回滚，错误里的「当前值」也就是写之前的现场。`#capture()` 里的令牌随之改为复用这次核对读到的值，不再二次现读。
  3. 记录基线取什么。取读出时各字段的值（规范化后比较），不单靠 `updatedAt`：时间戳证明不了「没人改过」，同一毫秒内的两次写入也分不开。`EntityStatus` 的 `_origin` 是现成的来源，核对只限这次要写的字段。
- **安全合并的判据**：我改过的字段在基线之后没有被改成与我不同的值，且合并后的整行仍满足实体的校验与约束。删除按「基线之后有任何字段变化」判冲突：删除会带走别人刚改的内容。
- **错误不入库、不重试。** 沿用 [`CommitConflict`](../../../packages/rxdb-plugin-working-tree/src/working-tree/commit-conflict.ts) 的原则：冲突是值或错误，自动重试会拿第二次读到的值再打一次，必然成功，盖掉的正是别人刚做完的写入。分支不符沿用 `StaleActiveBranchError`；记录基线已变另立错误类型，名称随实现定。
- **公开面的命名。** `packages/rxdb` 新增公开导出受命名门禁（只许 `Commit*` / `WorkingTree*` 前缀），所以前置条件的含义与错误类型放能力插件；核心只留与 `RxDBBranchSwitchPreconditions` 同一分工的形状：形状在核心，含义在能力插件。
- **覆盖的写入口**：`Repository` 的 `create`、`update`、`remove`，`EntityManager` 的 `save`、`saveMany`、`removeMany`、`mutations`；`reorder()` 已有自己的 `expectedGroup`，不并入。
- 用例照 US-323 的做法放进 `testing/` 下的 conformance 套件，由六个后端的 `working-tree-commit-conformance.spec.ts` 同库调用；确定时序靠测试注入点把写入停在落库边界，不靠随机交错。

## 公开面

- 核心（形状）：`WorkingTreeWritePreconditions { expectedBranch?: WorkingTreeExpectedBranch; baselines?: ReadonlyMap<object, WorkingTreeRecordBaseline> }`，交给钩子的 `WorkingTreeWritePreconditionCheck` / `WorkingTreePreconditionedWrite`；`WorkingTreeCaptureHook.assertWritePreconditions(executor, check)`。
- 写入口的可选末参 `preconditions?: WorkingTreeWritePreconditions`：`Repository.create(entity, p)`、`update(entity, patch, p)`、`remove(entity, p)`，`EntityManager.save(entity, p)`、`create` / `update` / `remove(entity, p)`、`saveMany(entities, p)`、`removeMany(entities, p)`、`mutations(options, p)`。不给或给 `{}` 时写路径不变；给了就只走本地主端，在一个事务里先核对再写；没启用提交能力或主端不在本地时抛 `RxDBError`。
- 能力插件（含义）：预期分支不符抛 `StaleActiveBranchError`；记录基线已变抛 `WorkingTreeRecordBaselineChangedError`（`conflicts: WorkingTreeRecordConflict[]`，每条带 `reason: 'changed' | 'missing'`、`fields: { field, baseline, current, mine }[]` 与记录当前值 `current`）；`captureWorkingTreeWriteBaseline(entity)` 在读出时拍基线；预期分支取 `workingTree.status()` 的 `branchId` 与 `activationRevision`。

## 实现文件

- `packages/rxdb-plugin-working-tree/src/working-tree/capture-hook.ts` —— 在业务写之前核对预期分支，`#capture()` 复用同一令牌
- `packages/rxdb-plugin-working-tree/src/working-tree/write-entry.ts` —— 预期分支沿用 `ExpectedActiveBranch` 与 `StaleActiveBranchError`；记录基线已变的错误类型
- `packages/rxdb/src/repository/Repository.ts`、`packages/rxdb/src/entity/entity-manager.ts`、`packages/rxdb/src/rxdb-plugin-system.ts` —— 写入口接前置条件并交给事务；核心只留形状
- `packages/rxdb-plugin-working-tree/src/working-tree/testing/` —— 确定时序的 conformance 套件
- `packages/rxdb-plugin-working-tree-{angular,react,vue}/`、`packages/rxdb-model-{angular,react,vue}/` —— 三端绑定的类型对称

## References

- [ADMIN-US-226 阶段 0 技术验证与平台缺口立项](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 24
- [Admin D-29](../../../rxdb-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口)、[契约 C13](../../../rxdb-admin-template/requirements/collaboration-contract.md#c13多标签页写入待确认请求与本机库下线)、[需求深度评审](../../../rxdb-admin-template/requirements/plans/requirements-review-2026-12-06.md)
- [ADMIN-US-250 本机一致性保护](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)：发布前置
- [US-323 切换分支进行中发起的写入不静默丢失](US-323-switch-branch-writes-never-lost.md)、[US-332 拉取不再切到主干镜像](US-332-import-into-inactive-branch-or-branch-write-guard.md)、[US-547 实体表单的写入冲突](../domain/US-547-entity-form-write-conflict.md)
