---
id: US-914
title: 脱敏错误上报包：@aiao/error-reporting
status: Done
priority: High
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-24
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

2026-12-18 owner 拍板：开源发布到 npm `@aiao` 作用域，协作包在同一个 PR 里改用本包、删掉原实现，仓库里不留两份。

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
| 1   | 构造含敏感字段的错误与请求 | 生成上报载荷           | 负例扫描：载荷不含 access/refresh token、Authorization 头、API key、连接串口令、验证码、邀请令牌摘要、邮箱与查询串 | ✅   |
| 2   | 配置 HTTP 收集器           | 投递                   | 收集器收到脱敏报告；只带错误名、消息、SQLSTATE、详情、堆栈与请求的方法和路径                                       | ✅   |
| 3   | 收集器不可达               | 投递                   | 失败只记一行且不含收集器地址；不抛回业务                                                                           | ✅   |
| 4   | 控制台与 HTTP 两种上报器   | 互换                   | 行为一致，报告内容遵循同一套脱敏规则                                                                               | ✅   |
| 5   | Node 与 Deno 运行时        | 跑同一组用例           | 结果一致（零依赖，只用 fetch 与标准库）                                                                            | ✅   |
| 6   | 协作包改从本包导入         | 跑协作包单测与监控演练 | 全部通过，演练在收集器与函数日志里都找到脱敏后的报告；协作包里不再有上报器实现的副本                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 包：`packages/error-reporting`（`@aiao/error-reporting`，0.0.30，`js-lib`，零依赖，进 Nx release 的 `packages/*`、`requirements/package-graph.json` 与 `requirements/api-baseline/error-reporting.json`）。用例 `src/reporting.spec.ts`；复验：`pnpm nx run-many -t lint test build typecheck -p error-reporting`、`pnpm nx run error-reporting:test-runtimes`。
- AC#1 ✅：「脱敏」与「错误报告」两组用例以负例扫描为门禁：消息、详情、堆栈与路径里的 access token（JWT）、`refresh_token` 键值、`Authorization: Bearer` / `Basic` 凭据、`sb_secret_` key 与 `apikey=` 键值、连接串口令、6 位验证码、明文邀请令牌（`tokenHash` 键值）与它的十六进制摘要、邮箱、查询串，整份载荷 `JSON.stringify` 后一项都不出现；挂在错误对象上的 SQL 文本、绑定参数与请求头不被读取。「未标注的裸串不做猜测替换」作为边界用例钉住，README「边界：不做猜测替换」给出调用方约束与示例。
- AC#2 ✅：「HTTP 上报器以 JSON POST 给收集器」：收集器收到的请求体与 `errorReport` 生成的报告逐字段相同；报告的 `error` 只有 name / message / code / detail / stack 五项，请求只有方法与（去掉查询串的）路径。
- AC#3 ✅：「投递失败只记一行」「HTTP 上报器有超时」：收集器回 500、不可达（错误消息里带收集器地址）与超时三种失败都只记一行 `AIAO_ERROR_DELIVERY_FAILED <状态码或错误名>`，`report()` 正常返回，记录里不含收集器地址与其中的密钥。
- AC#4 ✅：「两种上报器互换时交出的报告一致」：同一份报告交给控制台与 HTTP 两种上报器，控制台行（`AIAO_ERROR <JSON>`）里的 JSON 与收集器收到的 JSON 相同且都不含敏感值；`createErrorReporter` 总是写控制台、给了收集器地址才另发 HTTP（空串等同未配置）。
- AC#5 ✅：`pnpm nx run error-reporting:test-runtimes` 把 `src/reporting.spec.ts` 原样打包，在 Node、Supabase Edge Runtime v1.74（docker，内置 Deno 2.1.4）与 workerd 里各跑一遍，三端全部通过且用例名单一致（超时用例用真实的短超时，不用假计时器）。说明：本机没有独立的 Deno CLI，Deno 一端是 Edge Runtime。
- AC#6 ✅：协作包删掉 `server/monitor.ts` 与 `monitor.spec.ts`，`runtime.ts` 改用 `createErrorReporter` / `errorReport`（收集器地址仍取 `ADMIN_ERROR_REPORT_URL`），`handler.ts`、`runtime.spec.ts` 的类型改从包导入；控制台行标签随包改为 `AIAO_ERROR`，`deploy/scripts/monitor-drill.mjs` 按新标签找函数日志里的行，部署手册、协作包 README 与入口注释同步改名。`pnpm nx run admin-collaboration:test` 与 `admin-collaboration:test-integration` 通过（本机负载很高时，客户端层与读路径的几份用例会撞单用例时限，单独重跑均通过）。监控演练：在一份全新检出上起本地发布预演栈并 `pnpm nx run rx-admin-template:deploy-local` 发布之后，`pnpm nx run rx-admin-template:monitor-drill` 十三项全部通过——健康检查 200 且不含密钥原值；停连接池、停 Auth 各报 503 并写明哪项不可用，恢复后回到 200；人为触发的两次未处理错误回 500 `internal`、响应不带细节，收集器与函数日志（`AIAO_ERROR` 标签）里各有这两次报告，发布 ID 与请求路径正确，敏感值都换成占位、原值一处都没有。结果文件在 `deploy/local/.state/acceptance/`。

后续（追查 Admin 一次原因不明的 500 时补的）：报告的 `request` 多了命令的操作 ID `operationId`（调用方给出，只收至多 128 位的字母、数字与 `_ . : -`，照样脱敏），`error` 多了原错误 `cause` 的错误名、消息、SQLSTATE 与详情（只有包装过的错误才有，`cause` 不是 Error 时不带）；UUID 第一段恰好全是数字时不再被当成验证码。AC#1、AC#2 的负例扫描把这几项也包括在内。

再后来：敏感键名改为拆成词再判断，驼峰（`refreshToken`、`apiKey`、`clientSecret`）、带前后缀（`DB_PASSWORD`、`stripe_secret_key`）与带连字符的写法都算，`tokenCount`、`passwordless` 这类不算；带引号的值整个替换；数据库报错里的 `(列, …)=(值, …)` 有一列敏感就整段替换；每条规则的耗时随文本长度线性增长。规则清单在包 README，用例在 `src/reporting.spec.ts` 的「脱敏」一组；Node 与 workerd 上重跑通过，Edge Runtime（要 docker）与监控演练没有随这次改动重跑。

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
