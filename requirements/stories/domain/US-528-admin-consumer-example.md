---
id: US-528
title: 独立消费接入示例与接入成本记录
status: Done
priority: Low
epic: epic-010-model-driven-admin-framework
created: 2026-10-19
updated: 2026-12-25
tags: [domain, admin-framework, docs, consumer-example]
candidate_acs: [1, 3]
---

# 用户故事：独立消费接入示例与接入成本记录

## 作为/我想要/以便

**作为** 评估本框架的开发者
**我想要** 看到一项真实业务接入 Angular Admin 应用模板时新增的代码、依赖与样式
**以便** 判断「定义实体之后少写了多少 CRUD」是否成立

## 交付阶段

| 阶段      | 内容                                                        | 状态 |
| --------- | ----------------------------------------------------------- | ---- |
| A（候选） | 仓外隔离消费发布产物，跑通录入 / 编辑 / 筛选 / 重开（AC#1） | ⚠️   |
| B         | 一项真实业务的接入成本（AC#2）                              | ✅   |
| C（候选） | 试用者按文档独立重搭（AC#3）                                | ⚠️   |

当前范围只承诺阶段 B 的 AC#2，已经通过，故事按当前范围为 Done。候选 AC#1 / #3 由 `candidate_acs` 登记，不因此算完成；
在协作包有公开的安装方式、并定下独立试用者与隔离环境后重新评审，解锁时移除登记。

## 范围边界

### In Scope

- 接入载体为 `rx-admin-template/apps/angular`；应用通过包入口接线引擎、模型 UI 与后台外壳
- 业务任务为 [aiao-media](https://github.com/aiao-io/aiao-media) 后台的模板目录工作台，记录它的接入工作
- 候选 AC#1 的消费验证只用公开发布产物，不依赖 workspace 源码、私有包模块或其他应用内部模块，跑通录入 / 编辑 / 筛选 / 刷新重开
- 成本记录回答三件事：新增多少代码（行数按文件列出）、加了哪些依赖、样式怎么接入
  （Tailwind + daisyUI 管线或无样式管线，二选一写清）

### Out of Scope

- 从 schema 自动生成整个应用源码（首版不承诺）
- 用总代码量直接比较最小 CRUD 页面与完整工作台的接入收益
- 模板搬到自己的仓库：归 [ADMIN-EPIC-012](../../../rx-admin-template/requirements/epics/ADMIN-EPIC-012.md)。搬过去之后协作包仍是私有的文件包，所以不解锁 AC#1 / #3，它们仍属候选范围，按交付阶段的准入条件解锁
- 市场推广材料

## 验收标准

| #   | 前置条件           | 操作                                           | 预期结果                                                                                             | 状态 |
| --- | ------------------ | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---- |
| 1   | 发布 tarball 可用  | 在仓库外隔离安装发布产物，按示例搭建并运行     | 录入 / 编辑 / 筛选 / 刷新重开全部可用；依赖、样式与 WASM 资源完整，不使用 workspace 源码或工作台模块 | ⚠️   |
| 2   | 示例应用可运行     | 对照代码清单                                   | 文档列出新增代码行数、依赖清单与样式要求，读者可逐项复验                                             | ✅   |
| 3   | 文档与发布产物可用 | 由试用者按文档在隔离环境重搭，并记录步骤与问题 | 无需额外咨询即可完成 AC#1 的闭环；记录依赖、配置、时间和减少的手工接线，作为接入收益证据             | ⚠️   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

### 验收证据

- AC#2 三项内容：[成本记录](../../../website/docs/entity-model/admin-workbench-cost.md)逐文件列出新增行数，并列出依赖与样式要求；
  「[复算](../../../website/docs/entity-model/admin-workbench-cost.md#复算)」一节的命令在 aiao-media 的公开克隆里运行，得到同样的行数。
- AC#2「示例应用可运行」：在 aiao-media 运行 `pnpm nx run aiao-media-e2e:workbench-e2e`（需要 Docker），用正式构建与真实的 Supabase、
  命令服务走一遍编辑、推送、审核、合并与发布；统计所用提交 `a4edccc7` 的 [CI 运行](https://github.com/aiao-io/aiao-media/actions/runs/51763373579)包含这一步。

## 技术笔记

本故事是 [admin-framework 候选分析](../../domain-research/admin-framework.md) 首版边界第 5 条的落点，
也是成功信号（具名试用者独立完成录入 / 编辑 / 筛选 / 重开）的接入验收落点。
候选分析的成功信号还写了备份与恢复；Admin 的 [D-29](../../../rx-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 3 项之后模板不再提供备份与恢复页，本故事不验收这两步。

应用载体是 [Angular Admin 模板](../../../rx-admin-template/apps/angular/README.md)，当前在本仓库孵化，
应用配置与业务扩展由 [ADMIN 应用故事](../../../rx-admin-template/requirements/README.md) 管理。
工作台副本使用 sqlite-wasm 主线程 IndexedDB（[team-database.ts](../../../rx-admin-template/apps/angular/src/app/rx/team-database.ts)），固定该组合以支持全文搜索。

owner 于 2026-12-24 同意：业务任务用 aiao-media 的模板目录工作台，载体由 React 改为 Angular。aiao-media 的后台是 Angular 应用，
模板目录是它接入模板的第一项业务，有完整的提交历史可以统计。

实测的边界：

- 接入用时没有记录，成本记录照实写明，没有估算。
- 没有用别的办法再做一遍同一项业务，所以数字只说明写了多少，不能直接得出少写了多少。
- 录入 / 编辑 / 筛选 / 刷新重开原来写在当前范围里，现在随候选 AC#1 验收。模板目录的编辑与关闭重开有浏览器用例
  （aiao-media 的 `workbench-templates.spec.mts`、`workbench-user.spec.mts`），列表筛选没有在这项业务上做过浏览器验收。
- 模板依赖的协作包 `@aiao/rx-collaboration` 是私有包，没有发布到 npm。AC#2 只要求列出依赖，不受影响；AC#1 要用公开发布产物安装，现在做不了。

仓库内构建与 e2e 只证明 workspace 接线，aiao-media 的浏览器验收只证明它自己的接入。
AC#1 / #3 仍缺证据，不能由这两者关闭。

## 价值待证

本故事的长期目标已获 [epic-010 授权](../../epics/epic-010-model-driven-admin-framework.md#价值待证整个-epic)，
不新增引擎抽象的首版范围沿用 owner 豁免。模板正在搬到自己的仓库
（[D-60](../../../rx-admin-template/requirements/decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)），搬走之前仍在本仓库推进。实际接入成本已由 AC#2 测得；独立消费留在候选范围，进入实施前需明确公开的发布产物与试用者。

## 实现文件

- `rx-admin-template/apps/angular/` — 应用模板与默认资产场景，当前通过 workspace 接线孵化
- `rx-admin-template/apps/fullstack-e2e/` — 模板的浏览器闭环（用例在 `rx-admin-template/apps/fullstack-e2e/e2e/`），不替代仓外安装验收
- `website/docs/entity-model/admin-workbench-cost.md` — 模板目录接入的新增代码、依赖、样式要求与复算命令；英文版在 `website/i18n/en/` 下的同名文件
- aiao-media 仓库的 `packages/domain/src/workbench/`、`apps/admin/`、`apps/workbench/` 与 `infra/supabase/workbench/` — 被统计的接入代码，本仓库不改

## References

- [epic-010 模型驱动后台管理框架](../../epics/epic-010-model-driven-admin-framework.md)
- [admin-framework 候选分析](../../domain-research/admin-framework.md) — 设计依据（首版边界第 5 条与成功信号）
- [US-526 模型驱动数据工作台](US-526-admin-workbench.md) — 当前模板的默认资产闭环
- [entity-model 文档](../../../website/docs/entity-model/README.md) — 文档写法与示例来源先例
