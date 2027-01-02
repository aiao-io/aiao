---
id: ADMIN-US-005
title: 模板在自己的仓库里构建、测试与部署
status: In Progress
priority: High
epic: ADMIN-EPIC-012
created: 2026-12-31
updated: 2027-01-02
tags: [admin, repository, ci, nx]
dependsOn: [ADMIN-US-004, ADMIN-US-293]
capabilities: [rx:US-345, rx:US-605, rx:US-606]
---

# 用户故事：模板在自己的仓库里构建、测试与部署

## 作为/我想要/以便

**作为** 想用这个模板的外部开发者
**我想要** 克隆 aiao-admin-template 就能安装、开发、测试和部署
**以便** 不用先弄懂 aiao 这个大仓库，也不用在它里面开发自己的产品

## 范围边界

### In Scope

- 模板只经协作包与平台包的公开入口取用能力，有检查守着
- 需求门禁、AC 对照表与只看模板的检查，不依赖旁边的 aiao 检出
- 仓库外的独立安装检查与一次完整预演
- 新仓库：公开，MIT，一次导入提交写明来源，产品根提到仓库根
- 新仓库的 CI、版本检查、部署验收，以及每天对着 aiao `main` 的平台回归

### Out of Scope

- 协作包交付什么：归平台 [US-345](../../../../requirements/stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md)
- aiao 仓库里的清理：归平台 [US-605](../../../../requirements/stories/tooling/US-605-monorepo-after-admin-template-split.md)
- 平台 [US-528](../../../../requirements/stories/domain/US-528-admin-consumer-example.md) 的候选 AC：它要求只用公开发布的包，协作包还不是

## 验收标准

| #   | 前置条件                                                   | 操作                                                              | 预期结果                                                                           | 状态 |
| --- | ---------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---- |
| 1   | 模板还在 aiao 里                                           | 新加一条指向协作包源码的引用                                      | 产品检查变红，指出文件                                                             | ✅   |
| 2   | 模板的副本，旁边没有 aiao                                  | 用打包产物安装，跑 lint、类型检查、单测、集成用例、构建与全栈冒烟 | 全绿，没有路径指回 aiao                                                            | ✅   |
| 3   | 一台没有 aiao 的机器                                       | 克隆新仓库，按 README 安装并启动                                  | 三端、用户端与协作服务都能用，测试账号能登录                                       | ⬜   |
| 4   | 新仓库的 `main`                                            | 看 CI                                                             | 32 个 e2e 任务全绿，三端比对一致；集成与浏览器用例数和冻结时相同，单测的增减有说明 | ⬜   |
| 5   | 一个检查没过的 PR                                          | 合并                                                              | 合不进去                                                                           | ⬜   |
| 6   | 混用两个平台版本，或换上未发布的协作包                     | 开 PR                                                             | 版本检查变红                                                                       | ⬜   |
| 7   | 新仓库                                                     | 跑部署验收                                                        | 全绿，包含误授权演练                                                               | ⬜   |
| 8   | aiao 的 `main` 有新提交；另一次在分支上故意改坏 `rx-admin` | 跑平台回归                                                        | 前者绿；后者变红；`main` 没变化时跳过                                              | ⬜   |
| 9   | 新仓库，旁边没有 aiao                                      | 跑需求检查与 AC 对照检查                                          | 通过；协作包去掉一条被引用的用例时变红                                             | ⚠️   |
| 10  | aiao 里的模板目录删除之前                                  | 逐项核对拆分计划的删除条件                                        | 全部满足                                                                           | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1：`pnpm nx run rx-admin-template:boundary-check`（[check-boundary.mjs](../../../scripts/check-boundary.mjs)），产品根的 `test` 带着它，CI 的 test job 跑它。`scripts/check-boundary.spec.mjs`「没登记的文件：指出文件、行号与去处」「比登记的多：列出这个文件里指向同一处的每一行」核对新加的引用会报出来，「产品根的 test 带上检查与它的用例，改任何一个被扫描的文件或协作包的入口都会重跑」核对接线。

还没通过的（任务编号见[拆分计划](../../plans/standalone-repository-tasks.md)）：

- AC#9：除了核对链接，两道检查都不再读 aiao 的文件。平台故事只认提交进来的清单（`scripts/check-requirements.spec.mjs`「平台故事只认清单里有的编号」那一条），平台包的用例只认随协作包交付的清单，少了被引用的一条就变红（`scripts/check-ac-continuity.spec.mjs`「平台包的用例、文件与 Nx 目标只认随协作包交付的清单」那一条）。差的是需求检查：文档里还有指向 aiao 的相对链接，旁边没有 aiao 时会逐条报错；T33 改完之后在新仓库里验。
- AC#2：`pnpm nx run rx-admin-template:standalone-check`（[check.mjs](../../../scripts/standalone/check.mjs)）把模板已提交的文件在仓库外写成一个 git 仓库（改写的每一步一个提交），裁好锁文件，克隆一份，用平台打出来的 tgz 按冻结的锁文件安装，再跑 lint、类型检查、构建与单测，都通过之后在同一份克隆上跑订单包与商城服务的集成用例（真 PostgreSQL），以及带 `@edge` 标签的那组全栈用例（名单与理由见 [edge.ts](../../../apps/fullstack-e2e/e2e/support/edge.ts)，只跑 React 一端，Node 与 Edge 两种命令入口各一遍）。CI 的 standalone job 跑它，`gate` 把它算进必过项；合入 main 的内容已经在 PR 上测过时不重跑。
  - 本机复验要 Docker 与 Playwright 的 Chromium，缺了直接报错；`node rx-admin-template/scripts/standalone/check.mjs --without-docker` 只跑不要 Docker 的，报告里逐个列出没跑的，不算通过。
  - 第一个提交里的模板目录与来源提交的逐字相同，要入库的文件没有被忽略规则盖住，安装不改动入库的文件：`scripts/standalone/prepare.spec.mjs`「提交与步骤一一对应」「忽略规则盖住了要带走的文件时停下」「安装改动了入库的文件，报出来」那几条核对少了哪样都会停下或报出。
  - 协作包的 tgz 随新仓库提交在 `vendor/` 里，旁边的登记写着来源提交与 sha256，文件与打包清单对不上就停下；按二进制入库，克隆出来一个字节都不变：`scripts/standalone/platform.spec.mjs`「平台包从哪里装」。其余平台包从仓库旁边的 tgz 装。
  - 装好之后核对每个平台包都来自 tgz、只有一份，类型检查读到的文件都在副本里；`scripts/standalone/installed.spec.mjs`「同号的平台包从 npm 装到、或者装的是另一份 tgz，都报出来」「同一个平台包装出两份、有链接指到副本外面，都报出来」核对这些断言会变红。模板不再引用协作包没有交付的文件（[allowlist.json](../../../scripts/boundary/allowlist.json) 已清空）。
  - 改写之后，配置与脚本里按自己位置找的路径都要落在副本里，起栈之前要的应用产物都要由前置构建写出来：`scripts/standalone/runtime.spec.mjs` 用真的模板核对，缺一项就报出。
  - 文档里指向 aiao 仓库的地址要写完整的提交号。只改需求文档的 PR 不跑这道检查，由 `requirements-check` 拦下：`scripts/check-requirements.spec.mjs`「指向 aiao 仓库的地址要写提交号」那一条。
  - README 与 AGENTS 换成写给新仓库读者的成品，源文件变了而成品没有更新就停下；现在还照着做的文档里留着原来的目录名也报出：`scripts/standalone/documents.spec.mjs`「源文件变了而成品没有跟着更新时停下」与 `scripts/standalone/convert.spec.mjs`「现行文档里留着产品目录名的路径」那两条。
  - 新仓库自己也查有没有路径离开仓库，代码与 Markdown 链接都算：`scripts/standalone/boundary.spec.mjs` 在临时仓库里跑随模板带走的那一版，「加一条离开仓库的引用就变红，目标文件存在也一样」那一条是反例。
  - 模板的每个 Nx 目标都要有下落：跑到，或者在 [pending.json](../../../scripts/standalone/pending.json) 里写明为什么不跑。`dependsOn` 与 `implicitDependencies` 点名的也都要在，Nx 不报的由 `scripts/standalone/targets.spec.mjs`「点名两个项目，少一个也报」那一条守着。部署栈与对着部署地址跑的归 T27 的整体预演。
- 其余还没有开始：AC#3 由 T31～T33 补，AC#4、AC#6、AC#7 由 T34 补，AC#5 由 T29 补，AC#8 由 T35 补，AC#10 在 T38 删除模板之前核对。

## 技术笔记

做法、先后、冻结规则、删除条件与退回办法见[拆分计划](../../plans/standalone-repository-tasks.md)。仓库的名字与可见性由 [D-60](../../decisions.md#d-60模板拆到自己的仓库-aiao-admin-template) 定。Nx 项目名 `rx-admin-template-*` 不变。

需求检查与 AC 对照检查不读 aiao 仓库的文件：平台故事的编号看提交进来的 [rx-platform-stories.json](../../external/rx-platform-stories.json)，平台包的用例与 Nx 目标看随协作包交付的清单。文档里指向 aiao 的相对链接在切换时换成固定提交的地址，AC#9 在新仓库里验。

平台 US-605 只有 AC#1～AC#5 是本故事的前置，AC#6～AC#8 反过来等模板搬走。

## 实现文件

- `rx-admin-template/scripts/` — 越界检查、需求门禁、独立安装检查
- `rx-admin-template/project.json` 与 `apps/*/project.json`
- aiao 的 `scripts/ci/template-root-files.mjs` — 模板目录之外的文件，搬走时各去哪里
- 新仓库的 `.github/workflows/`、`scripts/ci/` 与 `vendor/`

## References

- [D-60](../../decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)
- [ADMIN-EPIC-012](../../epics/ADMIN-EPIC-012.md)
