---
id: US-349
title: 协作包分清服务端、客户端数据与界面的边界
status: Backlog
priority: Medium
epic: epic-019-collaboration-package-delivery
created: 2026-12-31
updated: 2026-12-31
tags: [collaboration, package-boundary, architecture, server, ui]
---

# 用户故事：协作包分清边界

## 作为/我想要/以便

**作为** 用协作包做自己应用的开发者
**我想要** 能只用它的服务端命令、只用它的本机数据层，或连现成界面一起用
**以便** 想换掉界面的应用不必带上整套页面，部署服务端时也不必带上浏览器代码

## 今天的症状

- **一个包装了三样东西。** [`src/client/`](../../../packages/rx-collaboration/src/client/mount.ts) 里既有本机库、同步与任务，也有工作台页面；[`src/server/`](../../../packages/rx-collaboration/src/server/index.ts) 是服务端命令引擎；两边共用的契约散在 `src/` 根目录。同一份[依赖清单](../../../packages/rx-collaboration/package.json)里既有界面组件库 `@ui-sdk/web`，也有数据库驱动 `pg`。
- **数据与界面没有分开的入口。** [主入口](../../../packages/rx-collaboration/src/index.ts)同时导出登录、本机库与全部页面的挂载函数，只想要数据层的应用没有别的入口可用。
- **边界靠自觉。** 客户端与服务端目前没有互相引用，但没有规则拦着，协作包的 [ESLint 配置](../../../packages/rx-collaboration/eslint.config.mjs)只继承了仓库默认。

## 范围边界

### In Scope

- 每个源文件归到四处之一：共用契约、服务端、客户端数据、界面；归属写成规则由 lint 拦
- 客户端数据层单独的入口，不带任何界面模块
- 界面只经数据层的公开入口取数据
- 各入口的公开符号进基线，改名与移除看得见

### Out of Scope

- 拆成几个 npm 包、发布到 npm：边界立住之后再评审，见 [epic-019 非目标](../../epics/epic-019-collaboration-package-delivery.md#非目标)
- 界面改成三框架各一份：协作界面仍是框架无关的一份
- 改服务端命令的契约、数据库结构或交互
- 模板仓库自己的页面

## 验收标准

| #   | 前置条件                   | 操作                                                 | 预期结果                                                                                 | 状态 |
| --- | -------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---- |
| 1   | 协作包的全部源文件         | 按归属规则跑 lint                                    | 每个文件恰好归一处；客户端引服务端、服务端引客户端、数据层引界面、契约引任何一处，都报错 | ⬜   |
| 2   | 构建后的 `./server` 入口   | 列出它带进来的全部模块                               | 没有客户端与界面模块，没有访问 DOM 的代码；在 Node 与 Edge 函数里都能加载                | ⬜   |
| 3   | 构建后的数据层入口         | 列出它带进来的全部模块                               | 没有界面模块、`@ui-sdk/*` 与 `pg`                                                        | ⬜   |
| 4   | 一个不用现成界面的最小应用 | 只经数据层入口登录、打开团队库、改一条、推送、看任务 | 跑通并进 CI；全程没有引用界面入口                                                        | ⬜   |
| 5   | 各入口的公开符号           | 改名或删掉一个导出                                   | 基线检查变红                                                                             | ⬜   |
| 6   | Admin 模板与其他使用方     | 装上新包，跑各自的检查                               | 不用改，或只改导入路径；要改的逐条写进变更说明                                           | ⬜   |
| 7   | 改动前后                   | 比较首屏下载体积与页面数                             | 不变大；页面行为与用例不变                                                               | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- **排在模板搬走之后**（[US-605](../tooling/US-605-monorepo-after-admin-template-split.md)）：两件事改的是同一批文件，一起做分不清是谁弄坏的。
- 先只移动文件、加规则，不顺手改实现。移动与改名分两个提交，方便评审。
- [`domain-free.spec.ts`](../../../packages/rx-collaboration/src/domain-free.spec.ts) 守的是「不认识应用的业务」，与本故事的边界互不替代。

## 实现文件

- `packages/rx-collaboration/src/`、`packages/rx-collaboration/package.json`、`packages/rx-collaboration/eslint.config.mjs`

## References

- [US-344 协作包的安装支持应用自己的迁移](./US-344-application-migrations-in-collaboration-install.md)
- [US-345 协作包交付测试入口、全栈环境命令与 Edge 函数](./US-345-collaboration-package-test-and-deploy-delivery.md)
