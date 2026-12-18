---
id: US-914
title: 脱敏错误上报包：@aiao/error-reporting
status: Backlog
priority: High
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-18
tags: [observability, error-reporting, masking, server, packaging]
---

# 用户故事：脱敏错误上报包

## 作为/我想要/以便

**作为** 要在服务端上报运行时错误的应用维护者
**我想要** 把 admin-template 协作命令入口的脱敏错误上报抽成公共包 `@aiao/error-reporting`——先脱敏再上报，控制台与 HTTP 收集器两种上报器，零依赖，Node 与 Edge 跑同一份代码
**以便** 上报载荷不会泄漏令牌、密钥与个人信息，脱敏口径全仓一致

## 解决的问题

admin-template 的 `monitor.ts` 已交付可插拔上报器：报告先脱敏再交出——不含 access/refresh token、Authorization 头、API key、连接串口令、验证码、邀请令牌摘要、邮箱与查询串；只带错误名、消息、SQLSTATE、详情、堆栈与请求的方法和路径；投递失败只记一行且不带收集器地址。该实现目前在 Admin 的产品私有协作包里（`@rx-admin-template/collaboration`，`private: true`），闭源企业平台与未来产品无法依赖。

## 立项

2026-12-18 owner 拍板：开源发布到 npm `@aiao` 作用域，协作包在同一个 PR 里改用本包、删掉原实现，仓库里不留两份。排在 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 2 步。

## 范围边界

### In Scope

- **包结构**：`packages/error-reporting`（发布名 `@aiao/error-reporting`），导出上报器工厂与脱敏规则；请求上下文只收方法与路径（查询串在生成报告时去掉）
- **两种上报器**：控制台（结构化单行格式）与 HTTP 收集器（JSON POST，带超时）；投递失败只记一行、不带收集器地址，不抛回业务
- **脱敏规则**：已标注字段（令牌、密钥、验证码、邀请令牌摘要、邮箱、查询串等）一律不出现；未标注的裸字符串不做猜测替换——包文档公开此边界，调用方不得把秘密写进错误消息、详情与堆栈
- **运行时一致**：只用 fetch 与标准库（零依赖），Node 与 Deno 跑同一组用例
- **发布纪律**：TSDoc 补齐、可发布构建、npm `@aiao` 作用域
- **协作包同 PR 改用**：协作命令入口改从本包导入，`monitor.ts` 删掉；Admin 按控制台行标签过滤函数日志的地方（`rx-admin-template/deploy/scripts/monitor-drill.mjs` 按 `ADMIN_ERROR` 前缀找行、部署手册）同 PR 改成新标签

### Out of Scope

- 业务错误与请求日志采集（本包只做错误上报；访问日志另立）
- 收集器服务端本身（消费方接自己的监控服务）
- 闭源企业平台的接入验收（企业仓库 US-275 链路）

## 验收标准

| #   | 前置条件                   | 操作                   | 预期结果                                                                                                           | 状态 |
| --- | -------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 构造含敏感字段的错误与请求 | 生成上报载荷           | 负例扫描：载荷不含 access/refresh token、Authorization 头、API key、连接串口令、验证码、邀请令牌摘要、邮箱与查询串 | ⬜   |
| 2   | 配置 HTTP 收集器           | 投递                   | 收集器收到脱敏报告；只带错误名、消息、SQLSTATE、详情、堆栈与请求的方法和路径                                       | ⬜   |
| 3   | 收集器不可达               | 投递                   | 失败只记一行且不含收集器地址；不抛回业务                                                                           | ⬜   |
| 4   | 控制台与 HTTP 两种上报器   | 互换                   | 行为一致，报告内容遵循同一套脱敏规则                                                                               | ⬜   |
| 5   | Node 与 Deno 运行时        | 跑同一组用例           | 结果一致（零依赖，只用 fetch 与标准库）                                                                            | ⬜   |
| 6   | 协作包改从本包导入         | 跑协作包单测与监控演练 | 全部通过，演练在收集器与函数日志里都找到脱敏后的报告；协作包里不再有上报器实现的副本                               | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现 PR 内按 AC 编号补齐（证据规则见 story 模板）。

## 技术笔记

- 来源：协作命令入口 `rx-admin-template/packages/collaboration/src/server/monitor.ts`，已在 main；回归基线是同目录的 `monitor.spec.ts` 与部署演练 `rx-admin-template/deploy/scripts/monitor-drill.mjs`
- 控制台行格式的标签随包改名（如 `AIAO_ERROR`），不再沿用 admin-template 的 `ADMIN_ERROR` 前缀
- 脱敏清单以负例用例为门禁，新增字段需同时补负例
- 不做猜测替换是有意的边界（admin-template 现状口径）：任意裸串与普通标识无从区分；合同要求调用方不在错误文本里放秘密，包文档写明该约束与示例

## 实现文件

- `packages/error-reporting/` — 新包
- `rx-admin-template/packages/collaboration/src/server/monitor.ts` — 抽出后删减，改从包导入

## References

- [US-704 设备发现与信令](US-704-p2p-manifest-discovery.md)（信令限流的诊断记录脱敏口径同源）
