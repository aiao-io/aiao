---
id: US-916
title: Supabase 开发配套包：@aiao/supabase-dev
status: Backlog
priority: High
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-18
tags: [supabase, dev-tooling, bootstrap, e2e, server, packaging]
---

# 用户故事：Supabase 开发配套包

## 作为/我想要/以便

**作为** 在本地搭 Supabase 开发与验收环境的产品维护者
**我想要** 把 admin-template 的开发配套沉淀成公共包 `@aiao/supabase-dev`——迁移 + 稳定键幂等初始化（预置账号/角色口令，重复执行保留已有数据）、一次性隔离栈 e2e（起栈 → 装迁移 → 跑验收 → 删除）与开发导航（服务状态、测试账号与验证码、常用命令，只监听 127.0.0.1）
**以便** 每个 Supabase 产品的本地联调不再各写一套初始化与验收脚本

## 解决的问题

Admin 协作包的 `bootstrap.ts`（幂等初始化）与 `scripts/e2e-own-stack.sh`（一次性隔离栈）、产品根的 `scripts/dev/services.mjs` 与开发导航已验证了本地整套开发环境的组织方式。这些脚本散在产品目录里，新产品与闭源企业平台需要同样的能力时只能复制改造。

## 立项

2026-12-18 owner 拍板：开源发布到 npm `@aiao` 作用域，Admin 在同一个 PR 里改用本包、删掉原脚本，仓库里不留两份。排在 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 2 步。

## 范围边界

### In Scope

- **包结构**：`packages/supabase-dev`（发布名 `@aiao/supabase-dev`），导出初始化、隔离栈与导航三块工具，预置数据经参数/夹具注入
- **幂等初始化**：迁移 + 服务角色口令 + 稳定键初始化（工作台/账号/权限），以唯一约束/原子 upsert 落库；重复或并发执行保留已有数据、不产生重复记录
- **一次性隔离栈**：起栈 → 按调用方给的安装集装 SQL（Admin 是平台日志同步 SQL 加产品迁移，Admin D-36）→ 跑验收 → 删除；失败路径同样清理（exit/signal 处理），不依赖共享测试库，跑完无残留
- **开发导航**：服务状态、测试账号与最新验证码、连接信息、常用命令；只监听 127.0.0.1 并校验 Host 头（拒绝非本地主机名，防 DNS rebinding），不进入构建产物
- **固定端口**：端口登记一处，被占用时报错不换号
- **Admin 同 PR 改用**：协作包的初始化与一次性隔离栈、产品根的开发服务脚本改从本包导入，原实现删掉；三端全栈用例照常经一次性栈运行

### Out of Scope

- 生产部署与发布预演流水线（deploy/ 相关留在各产品）
- 托管 Supabase 项目的账号与密钥管理
- 三端前端开发服务器（各产品自带）

## 验收标准

| #   | 前置条件           | 操作                                                | 预期结果                                                                                   | 状态 |
| --- | ------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---- |
| 1   | 干净环境           | bootstrap 连续执行两次，并同时启动两个 bootstrap    | 结果一致：迁移幂等，稳定键初始化不产生重复账号/组织/权限；修改已预置数据后重跑，修改被保留 | ⬜   |
| 2   | 一次性隔离栈脚本   | 起栈 → 装迁移 → 验收 → 删除；另跑一次迁移失败的路径 | 成功与失败两条路径都跑完即删、无残留；共享测试库不受影响                                   | ⬜   |
| 3   | 开发导航           | 启动，并用非本地 Host 头访问                        | 只监听 127.0.0.1 且拒绝非本地 Host 头；展示服务状态、测试账号与验证码、常用命令            | ⬜   |
| 4   | 全新 checkout      | 从零执行整套                                        | 可跑通；端口被占用时报错不换号                                                             | ⬜   |
| 5   | 生产构建产物       | 扫描产物                                            | 开发导航与其测试账号/验证码数据不在产物中                                                  | ⬜   |
| 6   | Admin 改从本包导入 | 跑 Admin 的开发脚本单测与三端全栈用例（一次性栈）   | 全部通过；协作包与产品根 `scripts/` 里不再有初始化、隔离栈与开发导航实现的副本             | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现 PR 内按 AC 编号补齐（证据规则见 story 模板）。

## 技术笔记

- 来源：`rx-admin-template/packages/collaboration/src/server/bootstrap.ts`、`rx-admin-template/packages/collaboration/scripts/e2e-own-stack.sh`、`rx-admin-template/scripts/dev/services.mjs` 与开发导航（同目录的 `dashboard.mjs`、`dashboard.html`），已在 main
- 依赖 Supabase CLI 本地栈；收件服务（inbucket）与 Studio 由 CLI 栈自带，不要求自托管栈
- 导航页数据只走 127.0.0.1，验证码从本地收件服务读取，不进构建产物

## 实现文件

- `packages/supabase-dev/` — 新包
- `rx-admin-template/scripts/dev/`、`rx-admin-template/packages/collaboration/scripts/e2e-own-stack.sh`、`rx-admin-template/packages/collaboration/src/server/bootstrap.ts` — 抽出后删减，改从包导入

## References

- [US-708 设备间会话](US-708-p2p-peer-session.md)（一次性隔离栈 e2e 的先例口径）
