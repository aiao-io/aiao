---
id: US-914
title: 脱敏错误上报包：@aiao/error-reporting
status: Backlog
priority: Medium
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-08
tags: [observability, error-reporting, masking, server, packaging]
---

# 用户故事：脱敏错误上报包

## 作为/我想要/以便

**作为** 要在服务端上报运行时错误的应用维护者
**我想要** 把 admin-template 协作命令入口的脱敏错误上报抽成公共包 `@aiao/error-reporting`——先脱敏再上报，控制台与 HTTP 收集器两种上报器，零依赖，Node 与 Edge 跑同一份代码
**以便** 上报载荷不会泄漏令牌、密钥与个人信息，脱敏口径全仓一致

## 解决的问题

admin-template 的 `monitor.ts` 已交付可插拔上报器：报告先脱敏再交出——不含 access/refresh token、Authorization 头、API key、连接串口令、验证码、邀请令牌摘要、邮箱与查询串；只带错误名、消息、SQLSTATE、详情、堆栈与请求的方法和路径；投递失败只记一行且不带收集器地址。该实现目前随 admin-template 私有包，闭源企业平台与未来产品无法依赖。

## 范围边界

### In Scope

- **包结构**：`packages/error-reporting`（发布名 `@aiao/error-reporting`），导出上报器工厂与脱敏规则；请求上下文只收方法与路径（查询串在生成报告时去掉）
- **两种上报器**：控制台（结构化单行格式）与 HTTP 收集器（JSON POST，带超时）；投递失败只记一行、不带收集器地址，不抛回业务
- **脱敏规则**：已标注字段（令牌、密钥、验证码、邀请令牌摘要、邮箱、查询串等）一律不出现；未标注的裸字符串不做猜测替换——包文档公开此边界，调用方不得把秘密写进错误消息、详情与堆栈
- **运行时一致**：只用 fetch 与标准库（零依赖），Node 与 Deno 跑同一组用例
- **发布纪律**：TSDoc 补齐、可发布构建、npm `@aiao` 作用域

### Out of Scope

- 业务错误与请求日志采集（本包只做错误上报；访问日志另立）
- 收集器服务端本身（消费方接自己的监控服务）
- 闭源企业平台的接入验收（企业仓库 US-275 链路）

## 验收标准

| #   | 前置条件                   | 操作         | 预期结果                                                                                                           | 状态 |
| --- | -------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 构造含敏感字段的错误与请求 | 生成上报载荷 | 负例扫描：载荷不含 access/refresh token、Authorization 头、API key、连接串口令、验证码、邀请令牌摘要、邮箱与查询串 | ⬜   |
| 2   | 配置 HTTP 收集器           | 投递         | 收集器收到脱敏报告；只带错误名、消息、SQLSTATE、详情、堆栈与请求的方法和路径                                       | ⬜   |
| 3   | 收集器不可达               | 投递         | 失败只记一行且不含收集器地址；不抛回业务                                                                           | ⬜   |
| 4   | 控制台与 HTTP 两种上报器   | 互换         | 行为一致，报告内容遵循同一套脱敏规则                                                                               | ⬜   |
| 5   | Node 与 Deno 运行时        | 跑同一组用例 | 结果一致（零依赖，只用 fetch 与标准库）                                                                            | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现 PR 内按 AC 编号补齐（证据规则见 story 模板）。

## 技术笔记

- 来源：admin-template 协作命令入口 `rx-admin-template/packages/collaboration/src/server/monitor.ts`。**该代码当前在 `admin-template` 分支，尚未合入 main**：抽包以该分支的已交付实现为准，开工前置是该代码合入 main（或抽包 PR 直接基于 `admin-template` 分支先行）
- 控制台行格式的标签随包改名（如 `AIAO_ERROR`），不再沿用 admin-template 的 `ADMIN_ERROR` 前缀
- 脱敏清单以负例用例为门禁，新增字段需同时补负例
- 不做猜测替换是有意的边界（admin-template 现状口径）：任意裸串与普通标识无从区分；合同要求调用方不在错误文本里放秘密，包文档写明该约束与示例

## 实现文件

- `packages/error-reporting/` — 新包
- `rx-admin-template/packages/collaboration/src/server/monitor.ts` — 抽出后删减，改从包导入

## References

- [US-704 设备发现与信令](US-704-p2p-manifest-discovery.md)（信令限流的诊断记录脱敏口径同源）
