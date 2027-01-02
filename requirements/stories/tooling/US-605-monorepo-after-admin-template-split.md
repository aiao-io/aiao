---
id: US-605
title: Admin 模板搬走之后本仓库的检查与清理
status: In Progress
priority: High
epic: epic-019-collaboration-package-delivery
created: 2026-12-31
updated: 2027-01-02
tags: [tooling, ci, regression, admin-framework]
---

# 用户故事：Admin 模板搬走之后本仓库的检查与清理

## 作为/我想要/以便

**作为** 平台包的维护者
**我想要** Admin 模板搬走之前，本仓库先补上原来只有它在做的检查，搬走之后不留失效的链接、规则和 CI 任务
**以便** 改 `rx-admin` 或协作包时，出错的地方仍在自己的 PR 上变红

## 背景

模板的全栈用例一直在替平台把关。它走了以后，`rx-admin` 与三个框架包没有任何真实浏览器用例，协作包只剩 3 条全栈用例，协作包唯一的密钥扫描也会消失，而且这几样消失时不会有任何检查变红。

## 范围边界

### In Scope

- `rx-admin` 三端的真实浏览器用例，协作包更多的全栈用例，协作包自己的密钥扫描
- 协作包打包进 CI；一条命令打出整个平台的 tgz
- 协作包的两项基准归本仓库的基准工作流；协作包自己的规则文档与编号说明
- 删除 `rx-admin-template/`，清理 CI、脚本、根配置、文档入口与约 340 条链接
- 改写依赖模板在本仓库的规则：领域测试应用、同一 PR、三端分片放行

### Out of Scope

- 模板那一侧的改动与新仓库：归 [ADMIN-EPIC-012](../../../rx-admin-template/requirements/epics/ADMIN-EPIC-012.md)
- 发版前验证所有使用方：归 [US-606](US-606-downstream-verified-before-release.md)

## 验收标准

| #   | 前置条件             | 操作                                                                                         | 预期结果                                                                          | 状态 |
| --- | -------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---- |
| 1   | 模板不在             | 在协作包里放一个假密钥，跑协作包的测试                                                       | 变红                                                                              | ✅   |
| 2   | 三端的 `rx-admin`    | 跑真实浏览器用例；再撤掉 [#14](https://github.com/aiao-io/aiao/pull/14) 的修复跑一次         | 三端用例标题相同并通过；撤掉修复后变红                                            | ✅   |
| 3   | 干净检出，有 Docker  | 跑协作包的全栈用例                                                                           | 约 8 条全部执行，覆盖两人冲突合并、两个标签页、旧应用遇到新数据模式、降权、非成员 | ✅   |
| 4   | 弄坏协作包的一个入口 | 开 PR                                                                                        | 打包或仓库外试装的任务变红                                                        | ✅   |
| 5   | `main` 的任一提交    | 执行打包整个平台的命令                                                                       | 得到全部发布包与协作包的 tgz，附提交号与校验和，产物里没有 `workspace:`           | ✅   |
| 6   | 模板已搬走           | 从协作包 README 查代码里的 `ADMIN-US-*`、`D-*`、`C*`                                         | 每种编号都写明指什么，能打开任意一条；现行规则只有协作包里的一份                  | ⚠️   |
| 7   | 模板已搬走           | 搜 `rx-admin-template`；跑 `audit:requirements`、`audit:i18n`、`test-scripts` 与 `main` 全量 | 只剩固定到标签的链接、新仓库地址、历史说明与读旧标签的路径；全绿                  | ⬜   |
| 8   | 模板已搬走           | 对照约定、治理办法与排期约束里提到的检查                                                     | 每一项都能执行；协作包与模板要一起改时，有写明的跨仓库流程                        | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1：`pnpm nx run rx-collaboration:secrets-check`，`rx-collaboration:test` 先跑它，CI 的 test job 因此也跑它。它扫协作包与 `apps/rx-collaboration-e2e` 里被 git 跟踪的文件，不用模板的任何文件。反例与接线见 `packages/rx-collaboration/tests/check-secrets.spec.ts`「任一目录里有密钥就失败，写明文件与行号，不打出密钥」「test 目标先跑密钥扫描，范围是协作包与它自己的全栈用例项目，不用缓存的结果」。
- AC#2：`pnpm nx run-many -t test-browser -p rx-admin-angular,rx-admin-react,rx-admin-vue --parallel=1`，CI 的 test (browser) job 跑它。标题只有一份，三端登记的都等于它、也没有跳过，由 `scripts/audit/admin-shell-cases.spec.mjs` 核对。#14 出错的是「拖动顶栏部件停在抽屉顶边：抽屉自动滚动，放手照样排到最前」；撤掉那次修复，三端都只有这一条变红，记录在 [#89](https://github.com/aiao-io/aiao/pull/89)。
- AC#3：`pnpm nx run rx-collaboration-e2e:e2e`，CI 的 e2e (rx-collaboration) job 跑它，没有跳过的用例。冲突合并与两个标签页在 `apps/rx-collaboration-e2e/e2e/concurrent.spec.ts`，旧应用遇到新数据模式在 `schema-rollout.spec.ts`，降权与非成员在 `access.spec.ts`，完整流程、断网与退出账号在 `workbench.spec.ts`。
- AC#4：`pnpm nx run rx-collaboration:pack-consumer`，CI 的 extras job 跑它，它红了 `gate` 就红。它真的打一个包，装进仓库外的空项目，逐个入口载入。改了协作包的入口就会选中它，见 `scripts/ci/affected-inputs.spec.mjs`「协作包的打包试装只在包的内容、它要的平台包或试装脚本变了时跑」。
- AC#5：命令是 `pnpm pack:platform --out=<目录>`，CI 的 standalone job 在检查模板之前跑整条命令，它红了 `gate` 就红；模板装的就是它打出的 tgz。提交号、校验和与「产物里没有 `workspace:`」的规则在 `scripts/pack-platform.spec.mjs`，发布包的范围在 `scripts/audit/lib/release-tarballs.spec.mjs`。

还没通过的：

- AC#6：README「[编号说明](../../../packages/rx-collaboration/README.md#编号说明)」与[协作包自己的契约](../../../packages/rx-collaboration/docs/contract.md)已经写好，指向模板的链接固定在一次提交，CI 的 setup job 用 `packages/rx-collaboration/scripts/check-doc-links.mjs` 逐条核对。原契约还在本仓库，C14 里商城的条文仍以它为准，所以「现行规则只有一份」要等模板搬走；T38 收口时把链接换成标签再验。
- AC#7：还没有开始，由 T36～T38 补。
- AC#8：还没有开始，由 T37 补。

## 技术笔记

做法与先后见[拆分计划](../../../rx-admin-template/requirements/plans/standalone-repository-tasks.md)的 T18、T20～T23、T25 与 T36～T38。AC#1～AC#5 要在模板搬走之前就通过，AC#6～AC#8 在搬走时收口。

协作包的两项基准（`benchmark-growth`、`benchmark-edge`）从部署验收移到基准工作流 `.github/workflows/admin-benchmark.yml` 的 `collaboration` job，报告在制品 `admin-collaboration-benchmark` 里；部署验收与收集证据的脚本都不再要它们。这改写了已交付的 [ADMIN-US-270](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md) AC#7 在哪里跑，规模、限额与预期结果不变。

`rx-admin` 三端的浏览器用例都在包内跑（`test-browser`），没有动 `dev-rx-*` 应用。用例本体与标题只有一份，在内部模块 [`modules/admin-shell-cases`](../../../modules/admin-shell-cases/README.md)，三个包各自只写怎么挂载。

## 实现文件

- `packages/rx-admin-{angular,react,vue}/`、`modules/admin-shell-cases/`、`apps/rx-collaboration-e2e/`
- `packages/rx-collaboration/project.json`、`packages/rx-collaboration/README.md`、`packages/rx-collaboration/docs/contract.md`
- `packages/rx-collaboration/scripts/check-secrets.mjs`、`check-doc-links.mjs`
- `scripts/pack-platform.mjs`、`scripts/audit/collaboration-consumer.mjs`、`scripts/audit/lib/release-tarballs.mjs`
- `.github/workflows/ci-template.yml`、`.github/workflows/admin-benchmark.yml`、`scripts/ci/`、`scripts/audit/`
- `requirements/CONVENTIONS.md`、`requirements/application-governance.md`、`requirements/roadmap.md`

## References

- [epic-019](../../epics/epic-019-collaboration-package-delivery.md)
- [epic-010](../../epics/epic-010-model-driven-admin-framework.md) — 后台框架，模板是它的领域测试应用
