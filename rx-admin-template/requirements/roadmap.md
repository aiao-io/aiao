# Admin 产品路线图

Angular / React / Vue 三端模板现在在 aiao 仓库里，正在拆到自己的仓库（[D-60](decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)）。状态见 [status-overview](status-overview.md)，不在本页维护第二份状态。

## 当前状态：首批 30 条与混合写入 10 条已交付；下一批 51 条交付 46 条，5 条按 D-38 撤回并归档；迁到平台 1 条已交付

首批 30 条 `ADMIN-*` 故事都已 `Done`；下一批见[同步、空间与分支体验重做](#同步空间与分支体验重做)。部署与真实邮件相关的验收按 [D-12](decisions.md#d-12验收环境用本地自托管-supabase) 在本地自托管 Supabase 预演栈上完成，示例实体替换按 [D-13](decisions.md#d-13示例实体替换用-planning-夹具验收) 用 planning 夹具验收。之后要做的不是故事的关闭条件：

- **上云**：产品尚未部署到托管 Supabase。上线复验按 [D-39](decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270) 已在本地预演栈上完成（[ADMIN-US-270](stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md)）；真正部署时只剩托管环境才有的事项，按[部署手册](../deploy/README.md)「上线前在真实环境要做的事」逐项做（托管 SMTP 与发件域名、静态托管、监控告警、备份与 PITR 等），不重开已交付的故事。
- **协作服务端迁到平台**：平台 epic-017 的 US-239 / US-321 / US-322 已交付（[D-41](decisions.md#d-41协作服务端迁到平台)）；迁移由 [ADMIN-US-290](stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 承接，已交付，做法按 [D-42](decisions.md#d-42协作服务端迁到平台的做法)：平台先补十处缺口（根 US-334～US-343），协作包按阶段 A（安装集与授权来源）→ M（成员与邀请）→ C（存储与引擎）→ E1（实时）→ E2（客户端）→ F（收尾）改用平台包，详见下文[协作后端收敛与上线](#协作后端收敛与上线)。验签、错误上报、SQL 模板与开发配套已先抽成公共包（根 epic-018），协作包同 PR 改用。
- **三端放行**：改协作包、三端宿主或全栈用例的 PR，以 CI 上 Angular、React、Vue 三端分片（含 `-en`）与三端比对一起放行（[D-40](decisions.md#d-40恢复三端放行) 第 2 项）。D-30 期间 `Done` 的故事已在 Angular 与 Vue 上补跑全栈用例、三端通过（根 roadmap 批次 23 主线第 1 步），逐条见[验收台账](verification-report.md#三端补验d-40)。
- **混合写入与访客读取**：[D-36](decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 立项的 9 条故事与之后追加的用户端同步优化（ADMIN-US-288）都已交付（其中用户端的 3 条与管理端订单管理的 1 条来自 D-36 在 2026-12-12 的修订），顺序与后续的基准见[混合写入与访客读取](#混合写入与访客读取)。
- **公开商品发布闭环与用户端更新时效**：核心链路已经由 ADMIN-US-282、ADMIN-US-283 与 ADMIN-US-288 交付。后续作为交付后收口候选，先确认工作台数据主干与 Git `main` 的边界、部署环境绑定、公开字段安全和同步失败监控，不因这项候选重开已交付故事；默认 60 秒时效已由产品负责人 2026-12-24 确认够用，访客不接入实时推送。详见[后续方向](future-requirements.md#公开商品发布闭环与用户端更新时效)。

## 进行中：拆到自己的仓库

[ADMIN-EPIC-012](epics/ADMIN-EPIC-012.md) 的 2 条故事，按依赖顺序：

1. [ADMIN-US-293](stories/collaboration/ADMIN-US-293-shop-server-in-template.md)：商城的服务端归模板，已交付。前置是平台 [US-344](../../requirements/stories/collaboration/US-344-application-migrations-in-collaboration-install.md)。
2. [ADMIN-US-005](stories/platform/ADMIN-US-005-standalone-repository.md)：模板在自己的仓库里构建、测试与部署。前置是上一条与平台 [US-345](../../requirements/stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md)、[US-605](../../requirements/stories/tooling/US-605-monorepo-after-admin-template-split.md) 的 AC#1～AC#5（它的其余部分反过来等模板搬走）、[US-606](../../requirements/stories/tooling/US-606-downstream-verified-before-release.md)，只动模板自己的部分不等这些前置，已经先做：越界检查、改用协作包的公开入口、需求检查除核对链接外不再读 aiao 的文件。

39 个任务的先后、完成标准与删除条件见[拆分计划](plans/standalone-repository-tasks.md)。

## 收口计划

2026-12-06 产品负责人要求把本目录里本轮范围内的需求全部收口，当日拍板三项：根需求立项池里挡着 Admin 验收的四条平台前置（[US-333](../../requirements/stories/collaboration/US-333-write-preconditions-expected-branch-record-baseline.md)、[US-547](../../requirements/stories/domain/US-547-entity-form-write-conflict.md)、[US-546](../../requirements/stories/domain/US-546-entity-list-row-actions-keyboard.md)、[US-324](../../requirements/stories/collaboration/US-324-oversized-working-tree-split-commits.md)）排进本轮，排在根 roadmap 的批次 15；下文阶段 2 之后的试用验证点不再拦后续阶段，改为交付之后的反馈环节；按批提交到 PR #228 的分支，三端全栈全量回归由 CI 分片跑，本机只跑受影响的用例。同日收口途中又按 [D-30](decisions.md#d-30本轮收口只以-react-端验收angular-与-vue-不作为放行条件) 改为只以 React 端验收（Angular 与 Vue 不作为放行条件，代码照常同进三端）。本节排顺序、前置与出口，状态与计数以[状态总览](status-overview.md)为准；下面「同步、空间与分支体验重做」的阶段划分保留作故事地图，开工顺序以本节为准。

### 范围

- **收口**：除下列范围调整与暂缓项之外所有未 `Done` 的故事，连同上面四条平台前置。
- **首发范围**按 [D-31](decisions.md#d-31首发无需旧版本升级) 归档两条旧版本升级故事。
- **本轮不做**：按 D-25 不交付的 ADMIN-US-244、261、266、271 与工作树 ADMIN-US-260 已按 [D-38](decisions.md#d-38撤回受阻的五条故事并归档) 撤回并归档。ADMIN-US-270 按 [D-39](decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270) 改为在本地预演栈上验证并已交付。

### 现状要点（2026-12-06 核对）

- **`Done` 卡在一条依赖链上**：227 → 237 → 238、241 → 249 → 250 → 230 → 229 → 其余。237、249 的 AC 已全部通过，239、240、273 也只差硬依赖；链头 227 只差 AC#4、AC#9（D-29 的停用口径）。250 的落点与冲突 AC 等 US-333、US-547，238 AC#3 等 US-546，229 AC#7（超限分批）等 US-324：平台前置是整条链的关键路径，最先开工。
- **D-29 的代码还没跟上**：协作包里待确认请求仍停用命令（`sync-reasons.ts`、`pending-requests.ts` 的 `blocksCommand`、`controller.ts` 的 `demand(…, 'pending')`），对应的单测与全栈用例按旧口径断言停用。受影响的是 227 AC#4/#9、229、232、235 AC#6、256 AC#5/#6、262 AC#2/#12 与 250。
- **AC 勾选落后于代码**：231「我的修改」页（`client/my-changes.ts`）与 232 的需要处理条目（`client/attention.ts`、`attention-card.ts`）已有大半实现，AC 仍全是 ⬜；245 的三端用例 `e2e/shell/invite.spec.ts` 已写好，只有 AC#18 转了通过；272 的 `e2e/shell/leave-workbench.spec.ts` 已写成、尚未运行，账号菜单入口还没合入。这几条以补跑、修失败、补证据为主。
- **还要实现的**：253 分支管理（列表、改名、恢复、删除）、254 团队分支与移交、257 接替已送审的分支并留痕；263 第 3 步（批准并合并与自动合并）与键盘、读屏；265 收件箱、通知铃铛与在线成员进外壳；246 步骤二至四；247、248；268（D-29 收窄为未推送修改的可读导出与从云端重建）与 267；236 重修复步骤三至五；235 步骤二、三；229 步骤三与 256 的超限分批；230 的入口改为同步按钮的拉取态、待拉取清单移到历史页签，以及已推送与冲突两种落地、跨设备与越权读取的用例；228 的停用词走查与英文一遍。
- **CI 基线（提交 00632f331）**：admin 全栈分片里 5 条失败——252 AC#8（angular-en，`offline-start.spec.ts:525`）、252 AC#9（react，`:557`）、234 AC#10（react，`device-only.spec.ts:261`，持久存储申请次数 5≠3）、235 AC#1（react-en，`merge-landing.spec.ts:89`）、250 AC#8（angular，`multi-tab-rounds.spec.ts:143`，旧口径用例，随 D-29 与 US-333 改写）。另有已知的两个标签页同时送审撞上 sqlite-wasm `database is locked`（262 AC#1，随 250）。

### 批次

| 批次                       | 内容                                                                                                                                                                                                                                                                                                                                                             | 前置                             | 出口                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1 解开关键路径             | 三路并行：平台 US-333 → US-547 → US-324（独立检出位）；平台 US-546（另一个独立检出位）；Admin 跟进 D-29（待确认请求不停用任何命令，拉取与同分支下一条云端命令先按原幂等键核对，改单测与全栈用例的旧断言），收 227 AC#4/#9；241 AC#8 把种子与夹具移出一致性测试的豁免清单                                                                                         | 无                               | 227、237、241 `Done`；四条平台前置交付并合进本分支                                                                     |
| 2 同步主路径与「我的修改」 | 238 AC#3（三端键盘用例）→ 249；250 AC#8/#9/#15/#16 改为三端共用的可控时序用例（含甲 → 乙 → 甲）；230 余下的 AC；229 余下的 AC 含 AC#7 超限分批；231 补齐 17 条 AC 的证据；232 接入需要处理（分叉、结果不确定按 D-29 只作提示、会话过期）；252 AC#4 与 CI 上的两条失败；239、240、273 随依赖级联                                                                  | 批次 1                           | 238、249、250、230、229、231、232、252 及级联的三条 `Done`；切换验收表「两个账号的完整闭环」「多标签页编辑」两行有证据 |
| 3 出错路径与本机副本       | 234 AC#8、AC#10；235 步骤二（作者一侧的检测与回到主干）、步骤三（搬迁）与 AC#6；236 重修复步骤三至五与 e2e 注入方式；256 AC#5/#6、AC#9 键盘、超限分批；258 AC#12 与把 `collaboration.spec.ts` 的两条恢复用例改到新入口；262 AC#1（随 250）、AC#2/#12（随 D-29）、AC#10（随 235）                                                                                 | 批次 2                           | 234、235、236、256、258 `Done`；切换验收表「分叉、回执丢失、既有异常副本」一行有证据                                   |
| 4 设置、权限与邀请         | 233（Vue 的实时中断用例、AC#9 浏览器用例）；242 AC#2/#8 补其余角色的「我的修改」入口、AC#6 浏览器层证据；243 AC#3 变更请求页批准与合并同时停用的原因、AC#12 真库并发；245 补跑 `invite.spec.ts`、修两条失败后逐条转通过；272 合入账号菜单入口、运行 `leave-workbench.spec.ts`；259 AC#1/#2/#4                                                                    | 批次 2（233 另等 232、234、235） | 233、242、243、245、272 `Done`                                                                                         |
| 5 分支一等公民             | 253 分支管理：服务端改名、恢复、删除命令与 `/branches` 页；254 团队分支：看见同事的分支与移交；257 接替已送审的分支并留痕；263 AC#3 场景一（等 254）                                                                                                                                                                                                             | 批次 3、4                        | 253、254、257 `Done`                                                                                                   |
| 6 审核与通知               | 263 第 3 步（批准并合并、自动合并）、AC#7、AC#9；265 收件箱、顶栏通知铃铛、变更请求页眉的在线成员，评估「N 人在线」进 Header（D-28 候选）；259 收尾；262、263、265 按依赖级联                                                                                                                                                                                    | 批次 5                           | 259、262、263、265 `Done`                                                                                              |
| 7 工作台增强与本机库下线   | 246 步骤二（客户端判定）、步骤三（部署升级脚本的演练与登记）、步骤四（planning 文档）；248 规模、配额与保留（`/usage`）；247 工作台的搜索、概览与命令面板（开工前核对根 US-326 与缺口 22「搜索存量回填阻塞连接」是否挡路）；268 未推送修改的可读导出与从云端重建；267 撤下 `/local/*` 与账号菜单入口，三端应用用例改跑全栈基座，退役模拟认证服务（D-10 第 5 条） | 批次 2、3（247 另等 256、265）   | 246、247、248、268、267 `Done`；切换验收表「发布改变数据模式的版本」「下线本机工作台库」两行有证据                     |
| 8 收尾                     | 228 停用词走查与英文一遍；三端全量 CI 通过；按依赖链级联 `Done`；ADMIN-EPIC-006～010 改 `Done`；根 US-545 状态栏插槽补齐证据；README、状态总览与验收台账同步                                                                                                                                                                                                     | 批次 1～7                        | 本轮范围内的故事全部 `Done`，产品门禁、根一致性门禁与 CI 全过                                                          |

批次 3～7 在各自前置满足后可以交错进行；同一批里的故事按上表列出的先后。2026-12-08 新增的 ADMIN-US-276（[D-32](decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches)）只改三页的呈现与入口位置，不改规则与数据，随受影响用例的 React 全栈运行收口，排在批次 8 之前；同日新增的 ADMIN-US-277（[D-33](decisions.md#d-33变更请求照-github-的拉取请求改版列表-pulls-与详情-pullid-分三个页签分支页可以新建变更请求)）同理，只改变更请求页的呈现、地址与新建入口。批次 1 的 D-29 改动会动 `controller.ts` 等枢纽文件，它落地之前其他批次不改这些文件。

### 工作方式

- 平台前置在各自的独立检出位实现，按根需求的门禁收集六个后端与三端的证据，完成后合进 PR #228 的分支；Admin 产品改动在主检出做。
- 并行的工作按文件归属切分，同时最多四路；全栈用例在同一检出里一次只跑一套（构建写同一份产物）。
- 每批收口：产品三道门禁（requirements-check、requirements-test、ac-continuity-check）、根一致性门禁、受影响包的 lint 与单测、受影响用例的 React 全栈运行（`react`、`react-en`，`rx-admin-template-fullstack-e2e:e2e:react`，D-30）；推送后以 CI 的 React 分片结果为回归依据，Angular 与 Vue 分片只作参考，失败的用例先单跑复核再定性。
- 验收口径（D-30）：AC 里的「三端」按 React 一端判定，证据写明「按 D-30 只在 React 上验收」；Angular 与 Vue 的补验登记在 [future-requirements](future-requirements.md)。
- AC 转 ✅ 与状态变化同批写进故事、状态总览、Epic 与 README；`Done` 在 AC 全 ✅ 且硬依赖都已 `Done` 时直接标，按依赖链逐级级联。
- 拍板点：能从故事、契约与决策推出的直接定，并写进故事；会改变产品行为的，按 git 与 GitHub 的做法出选择题请产品负责人定。
- 放行：替换旧协作入口的发布、发布改变数据模式的版本、下线本机工作台库，各按[共享工作台切换验收](plans/unified-workbench-tasks.md#共享工作台切换验收)对应的行核对，不以批次做完为准。

## 同步、空间与分支体验重做

方向见 [D-14～D-24](decisions.md#d-14单一数据通道)（「先定的方向」八项已于 2026-11-30 按推荐确认），方案比较、信息架构、旧故事处置、平台缺口与待产品负责人确认的决策见[实施计划](plans/sync-workbench-redesign-tasks.md)，归属 [ADMIN-EPIC-006](epics/ADMIN-EPIC-006.md)～[ADMIN-EPIC-010](epics/ADMIN-EPIC-010.md)。全产品只走提交交换加服务端权威合并一条通道；向 dev-rx-supabase 对齐的是顶栏「拉取 ↓N / 推送 ↑N / 同步中心」的交互形态，不是数据通道。共用规则见[共享契约的下一版规则](collaboration-contract.md#下一版规则)。52 条故事（含 2026-12-01 新增的 ADMIN-US-275 与 2026-12-08 新增的 ADMIN-US-276、ADMIN-US-277，其中 ADMIN-US-244、261、266、271 按 D-25 不交付，这四条与 ADMIN-US-260 已按 [D-38](decisions.md#d-38撤回受阻的五条故事并归档) 撤回并归档）按下面的阶段顺序交付（进度见[状态总览](status-overview.md)）；同一阶段内的先后以[实施计划「分阶段交付」](plans/sync-workbench-redesign-tasks.md#分阶段交付)的依赖序为准，下列各阶段的排列不表示开工顺序。阶段 1～6 不依赖平台新能力，工作树已按 D-38 撤回、Admin 不提供；阶段 0 的技术验证决定各故事按原设计交付、改做法还是改 Blocked，开工以验证为前提的故事在结论出来之前保持 Backlog（D-23）。2026-12-01 的 D-25、D-26 改了这一批的方向：取消空间、个人空间与直接推送，改为压缩合并，外壳减负。受影响故事的处置与新的实施顺序见[统一工作台改动清单](plans/unified-workbench-tasks.md)，下列阶段在故事改写之后再调整。

2026-12-03 确认按线上同步交付共享工作台。实体页减负与撤下本机数据导入排在阶段 1，在线人数进 Header 在阶段 6 评估。相关故事随交付更新。[D-28](decisions.md#d-28线上同步与实体页减负)

### 阶段 0：定案、验收基座与技术验证

- [ADMIN-US-225](stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 三端全栈验收基座、角色预置账号与冲突基线用例
- [ADMIN-US-269](stories/collaboration/ADMIN-US-269-ac-continuity-table-evidence-check.md) 旧 AC 连续性对照表与证据入口校验
- [ADMIN-US-226](stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 阶段 0 技术验证与平台缺口立项

### 阶段 1：新模型最小闭环

- [ADMIN-US-227](stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 同步工作台内核、三端同名绑定与顶栏同步组
- [ADMIN-US-228](stories/collaboration/ADMIN-US-228-terminology-switch-e2e-migration.md) 术语一次切换与协作用例迁移
- [ADMIN-US-237](stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md) 进入共享工作台、路由与上下文恢复
- [ADMIN-US-238](stories/collaboration/ADMIN-US-238-team-space-entity-pages.md) 工作台的实体页，移除旧「工作台」面板与本机数据导入
- [ADMIN-US-249](stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md) 工作分支：保存即有分支与顶栏分支芯片
- [ADMIN-US-250](stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界
- [ADMIN-US-229](stories/collaboration/ADMIN-US-229-explicit-push.md) 顶栏显式推送
- [ADMIN-US-230](stories/collaboration/ADMIN-US-230-explicit-pull-visible.md) 顶栏显式拉取：主干落地并立即可见

ADMIN-US-238 同批验收三端的 `/entities/assets/Asset` 及同类实体页。移除旧「工作台」面板、两处导入入口及预览和批量写入。用仍有本机数据的账号验证工作台首次载入取服务端版本，覆盖列表读写、权限与未保存拦截，并跑通编辑、推送、合并、另一账号拉取可见的闭环。[改动清单](plans/unified-workbench-tasks.md#d-28-的影响面)

### 阶段 2：同步中心与出错路径

- [ADMIN-US-273](stories/collaboration/ADMIN-US-273-carry-pushed-branch-changes-to-new-branch.md) 新建分支时带走已推送分支上的未推送修改
- [ADMIN-US-231](stories/collaboration/ADMIN-US-231-sync-center.md) 我的修改：未推送的记录、待拉取的版本与需要处理
- [ADMIN-US-232](stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md) 需要处理：分叉、结果不确定与会话过期
- [ADMIN-US-234](stories/collaboration/ADMIN-US-234-device-only-content-protection.md) 只在此设备的内容：退出拦截、导出与移除
- [ADMIN-US-235](stories/collaboration/ADMIN-US-235-after-merge-local-landing.md) 合并之后的本机落地
- [ADMIN-US-236](stories/collaboration/ADMIN-US-236-local-copy-self-check-repair.md) 本机副本自检与修复
- [ADMIN-US-239](stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md) 首次载入、重试与离线浏览，按 D-28 收敛验收
- [ADMIN-US-252](stories/collaboration/ADMIN-US-252-offline-start.md) 离线开工

阶段 2 之后设一个试用验证点：请真实用户试用阶段 0～2 的成果，按反馈确认阶段 3～8 的范围与顺序（2026-12-06 产品负责人定：不再拦后续阶段，改为交付之后的反馈环节，见[收口计划](#收口计划)）。ADMIN-US-264 的保留批准开关已交付，默认关闭。ADMIN-US-247、ADMIN-US-267、ADMIN-US-268 随 D-25 成为本机工作台库下线的前提，不再标价值待证，ADMIN-US-266 不交付。

### 阶段 3：不同账号不同功能与团队自助

- [ADMIN-US-241](stories/collaboration/ADMIN-US-241-role-presets-member-management.md) 角色预设与成员管理
- [ADMIN-US-242](stories/collaboration/ADMIN-US-242-role-based-visibility.md) 按角色显隐：菜单、路由、顶栏与页面入口同一口径
- [ADMIN-US-233](stories/collaboration/ADMIN-US-233-permission-change-feedback.md) 权限变化的即时反馈
- [ADMIN-US-243](stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md) 主干保护：三档与审批阶段配置
- [ADMIN-US-244](archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md) 自助创建团队空间（D-25 不交付，D-38 归档）
- [ADMIN-US-271](archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md) 空间改名、归档与恢复（D-25 不交付，D-38 归档）
- [ADMIN-US-272](stories/collaboration/ADMIN-US-272-leave-space-succession.md) 退出工作台与接任
- [ADMIN-US-245](stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md) 邀请：按角色、落地卡片一键加入
- [ADMIN-US-240](stories/collaboration/ADMIN-US-240-first-use-guidance-empty-states.md) 首次使用引导与空态

### 阶段 4：冲突看得懂、分支可更新

ADMIN-US-261 随 D-25 不交付（D-38 归档），无需审核档的一键「合并到主干」并入 ADMIN-US-262。

- [ADMIN-US-255](stories/collaboration/ADMIN-US-255-readable-diff-conflict-resolution.md) 看得懂的差异与冲突处理
- [ADMIN-US-256](stories/collaboration/ADMIN-US-256-update-branch-local-or-unreviewed.md) 更新分支：把主干新版本并进仅在此设备或未送审的分支
- [ADMIN-US-248](stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md) 工作台规模、配额与保留
- [ADMIN-US-261](archive/collaboration/ADMIN-US-261-direct-push-to-main.md) 直接推送到主干（D-25 不交付，D-38 归档）

### 阶段 5：分支与工作树一等公民

ADMIN-US-260 已按 [D-38](decisions.md#d-38撤回受阻的五条故事并归档) 撤回并归档，Admin 不提供工作树，D-22 的三项前置不再适用；其余分支管理照常交付。

- [ADMIN-US-253](stories/collaboration/ADMIN-US-253-branch-management.md) 分支管理：列表、改名、归档、恢复与删除
- [ADMIN-US-254](stories/collaboration/ADMIN-US-254-team-branches-transfer.md) 团队分支：看见同事在改什么，并能移交
- [ADMIN-US-257](stories/collaboration/ADMIN-US-257-succeed-reviewed-branch-with-trace.md) 接替已送审的分支并留痕
- [ADMIN-US-258](stories/collaboration/ADMIN-US-258-version-history-compare-restore.md) 版本历史、对比与恢复
- [ADMIN-US-259](stories/collaboration/ADMIN-US-259-space-audit-log.md) 审计日志
- [ADMIN-US-260](archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md) 工作树：为另一条分支开独立编辑位并集中管理（D-38 撤回并归档）
- [ADMIN-US-276](stories/collaboration/ADMIN-US-276-github-style-collaboration-pages.md) 协作三页照 GitHub Desktop 与 GitHub 改版：我的修改与历史合成一页、审计与分支页（[D-32](decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches)，2026-12-08 新增）

### 阶段 6：审核精简

- [ADMIN-US-262](stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md) 一步送审与请求合并
- [ADMIN-US-263](stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md) 审核一屏完成：合并条件清单、批准并合并与自动合并
- [ADMIN-US-265](stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md) 变更请求收件箱与通知进入外壳，评估把「N 人在线」放到 Header
- [ADMIN-US-264](stories/collaboration/ADMIN-US-264-keep-approvals-on-clean-advance.md) 主干无冲突前进时保留已有批准（空间开关）
- [ADMIN-US-275](stories/collaboration/ADMIN-US-275-squash-merge-single-parent-main.md) 压缩合并：每次合并在主干上只留一个单父版本（开工前先核实服务端现状）
- [ADMIN-US-277](stories/collaboration/ADMIN-US-277-github-style-change-requests.md) 变更请求照 GitHub 的拉取请求：列表 /pulls、详情 /pull/:id 分三个页签，分支页可以新建变更请求（[D-33](decisions.md#d-33变更请求照-github-的拉取请求改版列表-pulls-与详情-pullid-分三个页签分支页可以新建变更请求)，2026-12-08 新增）

### 阶段 7：空间增强

ADMIN-US-247 以 ADMIN-US-226 的 V8 通过为开工前提，不通过时改 Blocked，团队空间侧栏不出现概览与搜索。

- [ADMIN-US-246](stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) 实体接入工作台：声明、启动期校验与数据模式升级
- [ADMIN-US-247](stories/collaboration/ADMIN-US-247-team-space-search-dashboard.md) 工作台的搜索、概览与命令面板
- [ADMIN-US-278](stories/collaboration/ADMIN-US-278-collaboration-controls-ui-sdk.md) 协作界面的下拉、输入框、复选框与开关、模态对话框换成 ui-sdk

### 阶段 8：本机工作台库下线

ADMIN-US-267 在 ADMIN-US-246、ADMIN-US-247 交付与 ADMIN-US-268 收窄后的两项（未推送修改的可读导出、从云端重建）交付后下线本机工作台库，下线后三端应用用例改跑全栈基座。旧本机数据依 D-25 留在原处，不做过渡窗口与旧备份的处置。ADMIN-US-266 随 D-25 不交付。D-29 已定工作台副本不提供从备份文件恢复：ADMIN-US-268 收窄为导出与云端重建，未推送的修改只能凭导出的清单人工补回，V9 不再是它的前提。

- [ADMIN-US-266](archive/collaboration/ADMIN-US-266-personal-space.md) 个人空间：每个账号自带、推送即上云（D-25 不交付，D-38 归档）
- [ADMIN-US-267](stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md) 本机工作台库下线
- [ADMIN-US-268](stories/collaboration/ADMIN-US-268-backup-restore-cloud-reconcile.md) 工作台的导出与云端重建

## 协作首版（已交付）

以下故事按 [协作首版共享契约](collaboration-contract.md) 定义产品行为、并发、权限和验收条件，实现在 `packages/rx-collaboration`。AC 在本地隔离栈与本地自托管 Supabase 预演栈上通过，ADMIN-US-201 的 #2 / #3（验证码投递与自然到期）按 D-12 在预演栈上验收，ADMIN-US-202～216 随它一起关闭。现有插件不替代应用闭环证据。

### 第一阶段：身份、团队与任务草稿

- [ADMIN-US-201](stories/collaboration/ADMIN-US-201-supabase-email-otp-session.md) Supabase 邮箱验证码登录与会话恢复
- [ADMIN-US-202](stories/collaboration/ADMIN-US-202-team-membership-workspace.md) 团队邀请、成员与工作区选择
- [ADMIN-US-203](stories/collaboration/ADMIN-US-203-permission-server-isolation.md) 团队操作权限与服务端隔离
- [ADMIN-US-204](stories/collaboration/ADMIN-US-204-local-context-explicit-import.md) 本地数据上下文隔离与显式导入
- [ADMIN-US-205](stories/collaboration/ADMIN-US-205-task-draft-continuous-editing.md) 任务草稿与连续编辑
- [ADMIN-US-206](stories/collaboration/ADMIN-US-206-draft-sync-offline-recovery.md) 草稿云同步、跨设备续作与离线恢复

### 第二阶段：数据 PR、审核与合并

- [ADMIN-US-207](stories/collaboration/ADMIN-US-207-data-pr-lifecycle.md) 数据变更 PR 创建与生命周期
- [ADMIN-US-208](stories/collaboration/ADMIN-US-208-data-pr-discussion-comments.md) 数据 PR 讨论、评论与变更定位
- [ADMIN-US-210](stories/collaboration/ADMIN-US-210-diff-checks.md) 数据差异展示与合并前检查
- [ADMIN-US-211](stories/collaboration/ADMIN-US-211-three-way-conflict-preview.md) 三方冲突检测与最终候选生成
- [ADMIN-US-209](stories/collaboration/ADMIN-US-209-review-approval.md) 候选审核、批准与要求修改聚合
- [ADMIN-US-212](stories/collaboration/ADMIN-US-212-authorized-atomic-merge.md) 有权限合并与原子提交
- [ADMIN-US-213](stories/collaboration/ADMIN-US-213-history-audit-restore.md) 提交历史、合并审计与版本恢复草稿

### 后续增强

- [ADMIN-US-214](stories/collaboration/ADMIN-US-214-comment-notifications.md) 评论通知与增强讨论协作
- [ADMIN-US-215](stories/collaboration/ADMIN-US-215-presence.md) 在线成员与当前查看状态
- [ADMIN-US-216](stories/collaboration/ADMIN-US-216-multi-level-approval.md) 多级审批与可配置合并规则

## 协作后端收敛与上线

方向见 [D-09](decisions.md#d-09协作后端收敛方向)，切片、平台缺口与预算见 [协作后端收敛实施计划](plans/collaboration-convergence-tasks.md)，统一归属 [ADMIN-EPIC-004](epics/ADMIN-EPIC-004.md)。差量提交、Supabase 原生读取与实时、团队任务草稿落在工作树（ADMIN-US-218 / 219 / 221）已交付，平台前置 US-319、US-320 同样已交付。另外两条按 D-12 在本地自托管 Supabase 预演栈上验收、已交付：

1. [ADMIN-US-220](stories/collaboration/ADMIN-US-220-supabase-only-deployment.md) 命令入口改为 Edge Function，只部署 Supabase：从零建起的预演栈上执行迁移、部署函数、初始化之后，三端协作 e2e 经部署地址全部通过。
2. [ADMIN-US-217](stories/collaboration/ADMIN-US-217-production-deployment-operations.md) 迁移、发布、邮件、部署后三端协作验收与运维护栏：以发布 `r20261129-062347-de83d51` 的代码从零复验，AC#1～#8 全部通过（证据 `deploy/evidence/local-preview-2026-11-29/`）。

上线复验由 [ADMIN-US-270](stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md) 在本地预演栈上完成（D-39）；只有托管环境才有的事项留在部署手册第 10 节的上线清单，不是上面两条的关闭条件。

### 协作服务端迁到平台

[ADMIN-US-290](stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 把成员与邀请、提交交换、数据 PR 与工作台交给 `@aiao/rx-plugin-team`，协作包只留分支登记、转交、接替记录、讨论、通知、配额、审计、目录与订单这些扩展（[D-42](decisions.md#d-42协作服务端迁到平台的做法)）。平台前置在根 epic-017 下，已全部交付；六个阶段都已交付：

| 阶段 | 范围                                                     | 平台前置                | 关闭条件                                           |
| ---- | -------------------------------------------------------- | ----------------------- | -------------------------------------------------- |
| A    | 团队 SQL 并装，Admin 独占 `rx_caller_grants()`，行为不变 | US-335                  | AC#1、AC#2                                         |
| M    | 成员与邀请改走平台 SQL                                   | US-341                  | AC#3、AC#4                                         |
| C    | 存储切到 `rx_team`，上移命令经平台引擎；从零重建         | US-334、US-336～US-340  | AC#5～AC#12，三端全栈 e2e 不改断言                 |
| E1   | 实时改用 `TeamChannel`                                   | US-343                  | AC#13                                              |
| E2   | 客户端改用平台客户端，删上移的命令入口与读取视图         | US-338 的客户端、US-342 | AC#14、AC#15                                       |
| F    | 收尾：删残留、文档、契约改指平台                         | 无                      | AC#16：预演栈从零重建全部演练通过，CI 三端分片放行 |

执行按 D-42：平台 US-334、US-335、US-341 先做，随后阶段 A、M；上传过渡阶段不做（D-42 第 9 项）。改协作包的每个阶段按 [D-40](decisions.md#d-40恢复三端放行) 以三端分片放行。

## Supabase 接入标准化

方向见 [D-11](decisions.md#d-11supabase-接入走平台标准层)，评估、对照与本次合并的影响见 [Supabase 接入标准化计划](plans/supabase-standardization-tasks.md)，统一归属 [ADMIN-EPIC-005](epics/ADMIN-EPIC-005.md)。结论：会话、身份、按身份分库与授权快照走平台标准（`rx-adapter-supabase` 与 AiaoRX 核心），Admin 是这些能力的第一个三端业务验收；团队共享数据仍仅经 PR 合并，不改用日志同步与直写。

1. [ADMIN-US-222](stories/collaboration/ADMIN-US-222-identity-bound-local-databases.md) 本机库按账号隔离：已交付；旧的设备共用库按 owner 决定直接弃用，备份按账号恢复依赖平台 US-040。
2. [ADMIN-US-223](stories/collaboration/ADMIN-US-223-platform-supabase-session.md) 全局会话改用平台会话层：已交付；D-10 与契约 C01 的行为不变。
3. [ADMIN-US-224](stories/collaboration/ADMIN-US-224-team-database-standard-grants.md) 团队库接入标准适配器、按权限显隐：已交付。团队库给 `access: { scope: 'team:<团队>:app:<应用>' }`，克隆实体取 `access: { scope: 'database' }`、增删改要 `edit` 并显式只存本地（US-039）；产品迁移只加授权函数 `rx_caller_grants()`（按成员表、与 `authorize()` 同口径，US-238 的最小安装）；协作 e2e 跑在只装产品迁移的一次性栈上（D-11 第 5 条）。

协作服务端迁到平台的仅经 PR 能力在平台 epic-017（US-321 / US-322 / US-239 已交付，[D-41](decisions.md#d-41协作服务端迁到平台)）；迁移由 ADMIN-US-290 承接，见[协作服务端迁到平台](#协作服务端迁到平台)。

## 混合写入与访客读取

方向见 [D-36](decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 与 [D-37](decisions.md#d-37本地优先订单服务端优先本机可离线)（本地优先：订单服务端优先、本机可离线），规则见[共享契约](collaboration-contract.md#c14写入模式直写实体与公开投影) C14，设计、顺序与按推荐写成待确认的几项见[实施计划](plans/mixed-write-tasks.md)，立项之前的设计验证见[验证记录](plans/mixed-write-verification.md)。十条故事都已交付（ADMIN-US-288 是 2026-12-14 追加的）。服务端先落地：安装清单与安装集核对、读取判定同口径、分区函数、公开投影与发布触发器、订单命令、购物车与下单，迁移 `202612130280`～`202612130286` 都有服务端集成用例，独立安全评审的六条发现都已在独立复核之后关闭。随后是三端订单页、用户端应用与全流程用例，全栈 e2e 在 PR CI 上通过；各条的证据见[状态总览](status-overview.md#admin-epic-011-混合写入与访客读取)所列的故事，落地时与设计的差别见[实施计划的实现记录](plans/mixed-write-tasks.md#实现记录2026-12-13)。管理端三端仍然全站先登录，上一节「不改用日志同步与直写」对仅经 PR 的实体继续成立。

两条安全收口归 [ADMIN-EPIC-004](epics/ADMIN-EPIC-004.md)，不等其余故事：

1. [ADMIN-US-279](stories/collaboration/ADMIN-US-279-read-only-projection-views.md) 只读投影结构上只读：现在只装产品迁移的部署就有这个口子，最先做；它也是 ADMIN-US-281 的前置。
2. [ADMIN-US-280](stories/collaboration/ADMIN-US-280-read-policy-matches-grants.md) 读策略与授权函数同口径：与其余故事没有依赖，单独排期。

其余八条归 [ADMIN-EPIC-011](epics/ADMIN-EPIC-011.md)，按依赖顺序：

1. [ADMIN-US-281](stories/collaboration/ADMIN-US-281-mixed-install-set.md) 安装集加入平台的日志同步 SQL、分区函数与安装集核对，前置 279。
2. [ADMIN-US-282](stories/collaboration/ADMIN-US-282-catalog-via-pr-public-projection.md) 商品仅经变更请求进主干，公开商品随合并发布到公开投影，前置 281。
3. [ADMIN-US-283](stories/collaboration/ADMIN-US-283-visitor-public-catalog-page.md) 用户端应用：独立的 Angular 应用、一个页面，访客看公开商品，内容自动更新，前置 282。
4. [ADMIN-US-284](stories/collaboration/ADMIN-US-284-direct-write-orders.md) 订单服务端优先：订单与订单项只经服务端命令写入，本机照常离线操作，前置 281，可以与 282、283 并行。
5. [ADMIN-US-287](stories/collaboration/ADMIN-US-287-admin-order-management.md) 管理端订单管理：订单的状态与处理备注，成员按状态筛选并处理用户下的订单；订单不分分支，前置 284。
   - [ADMIN-US-289](stories/collaboration/ADMIN-US-289-orders-entity-list.md) 三端订单库以数据源接入标准实体列表，前置 287。
6. [ADMIN-US-285](stories/collaboration/ADMIN-US-285-storefront-login-cart.md) 用户端的登录与购物车：购物车直写在用户的个人分区，跨设备自动同步，前置 283。
7. [ADMIN-US-286](stories/collaboration/ADMIN-US-286-storefront-checkout-my-orders.md) 用户下单（离线也能发起）、订单进工作台、处理结果回到用户端，带管理端三端各配用户端的全流程串联用例，前置 285 与 287。
8. [ADMIN-US-288](stories/collaboration/ADMIN-US-288-storefront-scoped-auto-sync.md) 用户端按时机选同步范围：只改了购物车时这一轮只同步购物车，前置 285 与 286。P0～P3 已把单次加购稳定到 12 次 RPC，P5 分区批读再降到 7 次，远端身份核对并进请求（根 US-245）后为 3 次；订阅之后的待拉校验由批读结清（根 US-246）后，登录后重载 7 次、回访 5 次；条件写入与写入带回读取（根 US-247、US-044）后加购 1 次，公开目录按版本共享快照（根 US-248）后访客库每一轮只取一次能被 CDN 缓存的清单；P4 实时通知只刷新用户库，公开目录不重复拉取。验证与请求预算见[标准化计划](plans/supabase-standardization-plan.md)和[Storefront 同步优化计划](plans/storefront-sync-optimization.md)。

用户端一条线（283、285）与管理端一条线（284、287）可以并行，在 286 汇合。用户端只做 Angular 一端，管理端三端仍然全站先登录。ADMIN-US-281、282、284、285、286、287 以独立安全评审通过为交付前提。根 epic-015 与 epic-017 的措辞修订随 D-36 起草，产品负责人与平台负责人签字后生效。

### Supabase 同步与缓存优化路线

当前交付状态以两份产品计划为准：

- [Supabase 第二轮标准化计划](plans/supabase-standardization-plan.md)记录实体写入模式、安装集、服务端职责与 P0～P3 请求优化。
- [Storefront 同步与缓存优化计划](plans/storefront-sync-optimization.md)记录 P4～P8 的实测结果、协议边界和后续解锁条件。

| 阶段     | 状态   | 路线结论                                                                                                         |
| -------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| P0～P3   | 已交付 | 消除重复补跑、限定实体分区、合并轮内元数据查询、无待推修改时跳过空推送                                           |
| P4       | 已交付 | 实时通知只拉用户库，完整同步仍由联网、前台、定时和失败恢复触发                                                   |
| P5       | 已交付 | `rx_sync_exchange` 合并远端身份、实体登记、权限范围与分区增量读取                                                |
| 身份核对 | 已交付 | 根 US-245：批读与写入在请求里核对远端身份，加购一轮 3 次、结算一轮 3 次                                          |
| 订阅校验 | 已交付 | 根 US-246：批读等实时订阅有了结局再发，覆盖了就不再统计待拉数；不做 RLS 自检。登录后重载 7 次、回访 5 次         |
| P6       | 已交付 | 根 US-044：`rx_mutations_reconcile` 写完在同一个事务里带回推后对账的那一段，推后拉取用它落库、不再请求           |
| P7       | 已交付 | 根 US-247：条件写入代替推前读取，远端有别的设备的新改动时一行不写、交回那一段；结算与它取同一把分区锁。加购 1 次 |
| P8       | 已交付 | 根 US-248：访客库先看商城服务上的版本清单（共享缓存 30 秒），第一次打开取按版本共享的快照；基线改为上线后记录    |

P6～P8 不阻挡已交付的用户端和 Admin 功能。只有达到各阶段计划中的重新解锁条件，才进入新的实现 PR。

### 交付后收口候选：公开商品发布闭环与用户端更新时效

这项候选不新增故事，不计入当前交付统计。核心能力已经交付，收口目标是把业务数据合并、公开投影、用户端同步和部署环境串成可验证的发布闭环。

- 工作台数据合并到主干后，公开商品投影与合并事务一起提交或一起回滚。
- `http://127.0.0.1:4210/` 的本地页面必须连接到与管理端相同的协作后端和部署工作台。Git `main` 的代码合并需要另行部署，不承担商品数据发布职责。
- 在线且页面可见时，默认在一个 60 秒同步周期内看到新增、改价、公开范围切换和撤下结果。访客不接入实时通知。
- 部署验收覆盖迁移顺序、同步登记、RLS、公开字段边界、多工作台选择和回滚。
- 运行观察覆盖合并时间、公开投影更新时间、用户端最近一次完整同步、同步失败和部署版本。
- 商品目录的实时推送、通用发布框架、库存与支付留到业务确认低于一个同步周期的时效要求之后再立项。

具体范围、风险和立项门槛见[后续方向](future-requirements.md#公开商品发布闭环与用户端更新时效)。

### 后续验证与优化：日志游标与全库锁

平台的分区同步以日志 id 为拉取游标（`id > 上次拉到的 id`）；id 在写入时分配、提交时才可见，为了不漏掉先拿 id、后提交的事务，所有写日志的事务排同一把全库咨询锁（[02-rx-sync-functions.sql](../../docker/sql/02-rx-sync-functions.sql) 的 `rx_change_serialize_append()`），从写第一条日志一直持有到提交。购物车的推送、下单与取消、订单的写入、发布公开商品的合并都排这一把锁，它是整套设计吞吐的上限。

1. 验证（结论与数据见[并发基准记录](plans/append-lock-benchmark-verification.md)，复验 `pnpm nx run rx-admin-template-shop-server:benchmark-append-lock`）：锁罩住每个写事务从写日志到提交的尾段，一个不停写入的客户端就让锁约三成的时间被占（26%～39%，视操作而定），再多的并发也只能把吞吐提到单连接的约两倍。混合负载（购物车、结算、成员建单，另有每秒一次的发布合并）下 3～4 个同时在途的写事务就饱和：本机 560～660 次写入/秒，每次写入平均占锁 1.5～1.8 毫秒，再加并发吞吐不升反略降，每多一个在途事务就多等约 1.7 毫秒（64 个时 p95 150 毫秒、排锁占耗时 96%）；瓶颈是这把锁，库只用了 8 核里的不到 2 核。一次改 20 件公开商品的发布合并持锁约 12 毫秒（锁里 11 次往返）。这个饱和点相当于几千到上万个同时在改购物车的用户，Admin 模板面向的部署（一个用户端、一个团队）到不了；线上的 WAL 落盘与 Edge Function 到库的往返比本机慢，饱和点会更低（推断）。
2. 优化（未立项）：在平台层缩小锁的范围。拉取游标本来按实体与分区分开（`rx_pull_bucket_changes` 每次只取一个实体、一个分区的日志），顺序只需在同一个实体、同一个分区里成立，锁可以按分区加，一个事务写多个分区时按固定顺序加锁以免死锁；另一种做法是拉取只读到最老的未提交事务之前，写入方不再排队。两种都改平台 SQL。线上写日志的事务长期超过每秒一两百次、发布合并变得频繁或很大、或要承接集中下单时，在根 requirements 立项；候选登记在[后续方向](future-requirements.md#平台能力候选来自混合写入)。

## 模板扩展（已交付）

[ADMIN-US-101](stories/domain/ADMIN-US-101-replace-sample-domain.md) 示例实体替换：按 D-13 用 planning 夹具（项目 → 里程碑）接入三端，新业务的增删改、关联筛选、搜索与命令面板、Dashboard、刷新重开与备份恢复都通过，默认资产回归照旧通过；接入路径写在[产品 README](../README.md#接入一组新业务)。Dashboard 已验证非 CRUD 页面路径，自定义页面不再依赖另找实例。

[优化清单 T04 / T05](plans/nexus-template-optimization-tasks.md) 已完成本地验证：大日志量查询的预算与九组前后结果见 [性能记录](plans/dashboard-performance-verification.md)，首屏体积及仍存第三方告警见 [构建记录](plans/bundle-size-verification.md)。复验入口已区分旧基线与当前布局；更大规模预算或第三方告警消除需要另行确认范围。

## 长期目标

OAuth/企业 SSO、桌面宿主和跨产品通知见 [future-requirements](future-requirements.md)，具备具体使用场景后另行立项。
