---
id: US-522
title: 三框架 BOM 编辑与展开视图
status: Done
priority: Low
epic: epic-009-bom-domain-model
created: 2026-09-22
updated: 2026-11-07
tags: [domain, bom, angular, react, vue, ui]
---

# 用户故事：三框架 BOM 编辑与展开视图

## 作为/我想要/以便

**作为** 三框架的应用开发者
**我想要** BOM 的编辑与多级展开在 Angular / React / Vue 上同功能同 API
**以便** 不需要为某一端另写一套 BOM 交互

## 范围边界

### In Scope

- 多级展开树视图：懒加载、层级、展开量显示、`truncated` 提示
- `unresolved` 候选集展示：浏览可展示未解析候选（US-508 AC#11 的备选未定、US-512 AC#8 的 manual 未选、US-518 AC#6 的序列 / 批次候选），
  展示不消费——数量、成本与导出遇 `unresolved` 即拒绝（AC#12）
- 行编辑：用量（US-511 阶段 A）、损耗（US-511 阶段 B1）、工序（US-520 与 US-524 阶段 A）、生效期（US-507 阶段 B）——
  各项编辑随其前置阶段交付，前置未交付的编辑项不出现在三端（AC#11）。写入路径服从 [US-507](US-507-bom-graph-skeleton.md) 的发布边界与
  [US-515 写入协议](US-515-bom-change-management.md#已发布头的写入协议)：`draft` 头逐行直接编辑，已发布头只经挂在 `draft` ECN 上的写入（见技术笔记「写入路径」）
- 错误在三端一致：同一错误**契约**——`code`、`payload` 结构与 `message` 相同；不是跨运行时的同一对象引用
- 三端共享同一业务 kernel 与同一份 fixture，框架层只做绑定
- 活查询刷新：依赖 = **查询谓词作用域**（`ResolutionContext` 覆盖的头、类型、组织、日期）+ 结果引用的实体
  （含作用域内发生项所挂 ECN 的状态，[US-508](US-508-bom-view-resolution.md) 的可见性由它裁决）；
  重算范围先取这个保守依赖集保证正确性（AC#6～#9）、再缩小，渲染范围始终受路径身份 key 约束（AC#2）
- 树节点 key 用**路径身份**（行发生项 ID 序列，[US-510](US-510-bom-multilevel-explosion.md)），不用裸 `item_id`

### Out of Scope

- 配置界面（US-517 的配置模型的 UI）——本 Epic 不做，US-517 只提供模型与 API
- 成本卷算结果的报表呈现
- 拖放重排（依赖 US-028 的可排序实体）

## 验收标准

| #   | 前置条件                                                                                                                                                                | 操作                                                          | 预期结果                                                                                                                                                                         | 状态 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 同一份 BOM 数据；AC#2～#12 的用例集                                                                                                                                     | 三端各跑一遍全部用例                                          | 三端暴露同一 API（同一 kernel 同一函数签名）；每条用例三端断言相同的可观察行为（`code` / `payload` / 行集 / 刷新行为），DOM 结构不要求一致；**单端缺失 = 未完成**                | ✅   |
| 2   | 展开树已渲染（所属头均已发布）；`draft` ECN E 截止树内一条不在替代组 / 阶梯组内的 `consume` 行的发生项 o1、引入改量后的 o2，生效日 = 评估日；树内另有路径不含 o1 的节点 | 发布 E                                                        | o1 的节点被 o2 的节点取代，其子树展开量按新用量更新；路径不含 o1 / o2 的已渲染节点，DOM 元素与刷新前是同一引用（任一被销毁重建即判整表重渲染）                                   | ✅   |
| 3   | `draft` 头下试插入成环的行（[US-509](US-509-bom-dag-cycle-detection.md) AC#1 / #17）                                                                                    | 保存                                                          | 三端得到相同的 `code`、`payload` 与 `message`（US-509 的 `BomCycleError`）                                                                                                       | ✅   |
| 4   | 深度超限的 BOM                                                                                                                                                          | 展开                                                          | 显示 `truncated` 提示而非静默截断                                                                                                                                                | ✅   |
| 5   | 同一物料在同一父下 3 行                                                                                                                                                 | 渲染                                                          | 三行独立可见可编辑（多重边在 UI 上不被合并）                                                                                                                                     | ✅   |
| 6   | 订阅已展开的已发布头 H；`draft` ECN E 为 H 新增了逻辑行及其发生项（构造见 [US-515](US-515-bom-change-management.md) AC#21），生效日 = 评估日                            | 发布 E                                                        | 发布前三端都不显示该行（[US-508](US-508-bom-view-resolution.md) AC#12）；发布后三端都刷新出新行（该行写入时对解析不可见、从未参与旧结果，使它可见的是 ECN 状态转移，仍必须命中） | ✅   |
| 7   | 订阅已展开的 H；某行发生项按日期尚未生效                                                                                                                                | 推进上下文日期使其生效                                        | 三端都刷新出该行                                                                                                                                                                 | ✅   |
| 8   | 订阅含 imprecise 子件的展开                                                                                                                                             | 子件发布新修订                                                | 三端都刷新到新修订的结构                                                                                                                                                         | ✅   |
| 9   | 订阅含 phantom 穿透与单位换算的展开（[US-511](US-511-bom-quantity-semantics.md) 阶段 C / A；子件 imprecise 引用）                                                       | 子件发布 `default_phantom` 不同的新修订；或改单位换算率       | 三端都刷新；这些依赖不在任何 `bom_line` 上。已发布修订的 `default_phantom` 不可原地改（US-507 AC#14），刷新来自新修订发布                                                        | ✅   |
| 10  | 同一子装配经两条路径出现                                                                                                                                                | 渲染并编辑其中一处的展开状态                                  | 两个节点独立（key 为路径身份），另一处不受影响                                                                                                                                   | ✅   |
| 11  | `draft` 头下一条行发生项（含其前置阶段已交付的字段）                                                                                                                    | ① 改用量 ② 改组件损耗率 ③ 改 `operation_seq` ④ 改发生项生效期 | ①～④ 保存后按对应 kernel 语义生效，三端同一结果；某项的前置阶段未交付时，该项编辑入口不出现在任何一端（单端缺失 = 未完成）                                                       | ✅   |
| 12  | 备选未定的头（US-508 AC#11），或 manual 替代未选（US-512 AC#8），或序列 / 批次候选未定（US-518 AC#6）                                                                   | 展开                                                          | 三端都展示候选集与「未解析」标注，不擅自挑一个；交给 US-511 / US-514 / US-521 即拒绝                                                                                             | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

## 技术笔记

AC#1 是本仓铁律的直接落地：三框架 API 必须对称，单端缺失即未完成。
因此本故事**不拆成三条按端的故事**——那会让「两端已交付」看起来像进度，而实际上能力不可用。

AC#2 / #6～#9 的机制是活查询的保守依赖集，但**派生视图的额外依赖不在引擎既有推导内**：任务依赖今天由 `where` 关系推导
（[`need_refresh_create.ts`](../../../packages/rxdb/src/query/need_refresh_create.ts) 与
[`QueryTask.relationEntityTypes`](../../../packages/rxdb/src/repository/QueryTask.ts) 的内部通道），
而 ECN 状态转移不是行写入、换算率变化落在 `bom_line` 之外，两类都进不了既有依赖集。
spec020已通过真实依赖spike验证并复用既有QueryManager.createTask、relationEntityTypes及autoCache:false，无需新增派生引擎注册面；完整输入与显示值参与任务身份和指纹。
BOM 侧的额外要求是：展开结果是**派生视图**，它的失效依赖不能只是「哪些 `bom_line` 参与了这次展开」。
ECN 发布使新行可见（AC#6）、失效行变有效（AC#7）、imprecise 子件发布新修订（AC#8）、发布 phantom 默认值不同的新修订或换算率变化（AC#9）都会改变结果，
却都没有命中旧的参与行集合——按参与集过滤事件就会漏刷新。AC#6 尤其：新行写入时挂在 `draft` ECN 上、对解析不可见，
使它进入结果的是 ECN 的状态转移，不是任何 `bom_line` 的写入。所以依赖是两部分：查询谓词覆盖的作用域（任何落进作用域的写入都相关）
与结果引用的实体（物料、修订、换算率，以及作用域内发生项所挂 ECN 的状态）。先用这个保守依赖集把四类用例做绿，再谈缩小重算范围；
这与 [US-510](US-510-bom-multilevel-explosion.md) 的可达性 / 数量分离是同一件事的 UI 面。

**AC#2 约束渲染范围，不约束重算范围。** 保守依赖集下，作用域内任何写入都可能让整棵展开重算一遍，这不允许表现为整表重渲染：
节点 key 是路径身份，重算后路径没变的节点必须在三端都复用原来的 DOM 元素。判据是元素引用，不是渲染函数的调用次数——
三个框架的组件更新机制不同，次数没有可比性：用例在改动前按 key 记下各已渲染节点的 DOM 元素，改动后路径不含 o1 / o2 的节点必须仍是同一个引用。
缩小重算范围是正确性做绿之后的优化，AC#2 不依赖它。

**写入路径（AC#2 / #6）。** 展开树只含 `released` 头（[US-508](US-508-bom-view-resolution.md) AC#5），而已发布头的成员不接受原地改写
（[US-507](US-507-bom-graph-skeleton.md) AC#10）。所以展开树里「改一行用量」「新增一条行」都走
[US-515 写入协议](US-515-bom-change-management.md#已发布头的写入协议)：旧发生项打截止标记，新行与新发生项挂在 `draft` ECN 上，
写入时对解析不可见，ECN 发布后评估日到达其生效日才进入结果（US-508 AC#12）。这两条因此以 US-515 为前置；
ECN 生效日不早于宿主 UTC 当日（禁止追溯生效），评估日取同一天。`draft` 头可以逐行直接编辑，但它不入解析结果，展开树里看不到
（AC#3 的成环行写在 `draft` 头下，原因同此）。ECN 的新建 / 发布 / 取消界面不在本故事内，两条 AC 里的 ECN 操作由测试经 kernel 完成；
当前共享编辑器读取写入权限：`draft` 头可改四类字段，已发布头仅允许编辑挂在 `draft` ECN 上的新发生项；其日期由 ECN 派生，直接修改为其他日期仍被存储层拒绝。已发布的既有发生项只读。

**「同一错误」指同一契约（AC#3）。** 三个运行时各有自己的错误对象，对象引用相等无从谈起；三端断言比的是 `code`、`payload` 与 `message`，
它们来自同一个共享 kernel，框架层不重新拼装。

AC#5 是多重边在 UI 层的验收：后端允许同一 `(parent, child)` 多行，前端若按物料聚合就把它抹平了。
这条与 [US-507](US-507-bom-graph-skeleton.md) AC#1 成对——存储层允许而展示层合并，等于能力不存在。
AC#10 是它在路径维度上的同一要求：同一子装配经两条路径出现是两个结果节点，用 `item_id` 做 key 会把它们的展开状态串在一起。

## 价值待证

已随 [epic-009 解锁记录](../../epics/epic-009-bom-domain-model.md#价值待证整个-epic) 解锁（2026-10-12，owner 决定）。三框架对称铁律不变：单端缺失 = 未完成。

## 实现文件

- `packages/rxdb-plugin-bom/src/view*.ts` — 共享查询、状态、路径投影与编辑合同
- `packages/rxdb-plugin-bom-angular/`、`packages/rxdb-plugin-bom-react/`、`packages/rxdb-plugin-bom-vue/` — 同名绑定与可复用树/行编辑器
- `modules/e2e-parity/bom-view-parity.mjs` — 三端同一份业务与真实DOM引用断言

## 历史验收

以下为 2026-10 的切片记录；当前 YAML 状态仍为 In Review。2026-11-07 的最终集成收尾以[收尾任务](../../../apps/aiao-bom/requirements/plans/bom-completion-tasks.md)为准。

三端绑定/组件Angular15、React17、Vue18全部通过，四项分别99.01/100/100/98.66、89.31/87.30/95.34/92.59、100/97.36/100/100%。React aria-selected、Angular/React叶子Space与disabled submit三处对称性差异经7条增强行为先红后绿后完成最小修复。

最终完整affected为86项目351任务EXIT0、324本地缓存、12m14；Angular203/203（5.8m）、React199/199（5.5m）、Vue182/182有效缓存，三端共享51/51。100节点首屏/输入p95分别1206/15.6、1105.2/42.2、796.3/9.5ms，均通过1500/100ms原预算，三端tree/editor均高468px。

独立demo24/24（2026-10-18时点）、领域886、搜索Node299/browser52真实合并、Tauri及恢复后的PGlite产物通过；8包官方覆盖率审计逐包执行8次全部EXIT0，AC#1及整故事已Done。

各轮真实失败、主动中断、OPFS/搜索修复、Angular1622.6ms失败与1340ms控制及原始报告均保留在[020记录](../../../specs/020-bom-slice-10/quickstart.md)，最终证据见[验收结果](../../../specs/021-bom-closure/closure-map.md)。三端 workers=1、零重试。2026-10-19 曾采用 CI 3600ms 阈值，该历史记录保留；自 2026-10-25 起，现行共享用例在本地与 CI 均断言 `firstDataMs < 1500`、输入至 DOM 更新 `p95 < 100ms`。`firstDataMs` 从种子/数据就绪起计至 100 节点可见，排除数据库连接、WASM 与种子装载，不是冷导航耗时，也不是首屏 p95。输入测量保留 2 次预热和 20 个原始样本。

## References

- [epic-009 BOM 领域模型](../../epics/epic-009-bom-domain-model.md)
- [US-507 BOM 图骨架](US-507-bom-graph-skeleton.md) — 前置；多重边语义（AC#1）；已发布头的成员与已发布修订不可原地改（AC#10 / #14，AC#2 / #6 / #9 的写入路径）
- [US-508 BOM 视图解析](US-508-bom-view-resolution.md) — 前置；`ResolutionContext` 即活查询的谓词作用域；草稿头不入结果（AC#5）、挂 `draft` ECN 的发生项不可见（AC#12）
- [US-509 DAG 约束与环路检测](US-509-bom-dag-cycle-detection.md) — 前置（AC#3）：`draft` 头下成环写入的 `BomCycleError`（AC#1 / #17）
- [US-510 多级展开与 where-used 反查](US-510-bom-multilevel-explosion.md) — 前置；路径身份
- [US-511 展开数量正确性](US-511-bom-quantity-semantics.md) — 前置（AC#9 / #11 ①②）：阶段 A 的单位换算与用量、阶段 B1 的损耗、阶段 C 的 phantom 穿透
- [US-512 替代组与替代策略](US-512-bom-substitute-group.md) — 仅本故事 AC#12 的 manual 替代未选候选展示（其 AC#8）
- [US-515 变更管理](US-515-bom-change-management.md) — 前置（AC#2 / #6）：已发布头的写入协议与 ECN 状态转移
- [US-518 序列与批次有效性](US-518-bom-unit-lot-effectivity.md) — 仅本故事 AC#12 的序列 / 批次候选展示（其 AC#6）
- [US-520 工艺路线挂接与工序投料分摊](US-520-bom-routing-operation.md) — 前置（AC#11 ③）：工序编辑的 `operation_seq` 与分摊
- [US-524 工艺路线本体](US-524-routing-master-model.md) — 前置（AC#11 ③）：工序实体（阶段 A）
