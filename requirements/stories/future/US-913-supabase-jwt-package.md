---
id: US-913
title: Supabase JWT 本地验签包：@aiao/supabase-jwt
status: Backlog
priority: Medium
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-08
tags: [supabase, jwt, auth, server, packaging]
---

# 用户故事：Supabase JWT 本地验签包

## 作为/我想要/以便

**作为** 要在服务端校验 Supabase 会话身份的应用维护者
**我想要** 把 admin-template 协作命令入口的本地验签抽成公共包 `@aiao/supabase-jwt`——WebCrypto 验 Supabase 签发的 access token，JWKS 与 HS256 显式二选一、启动即校验、运行中不切换，稳态不访问 Auth，Node / Workers / Deno 跑同一份代码
**以便** 每个服务不再各自实现一遍验签，签注方式与残留窗口的语义全仓一致

## 解决的问题

协作命令入口的 `identity.ts`（配合 `encoding.ts` 的验签部分）已交付生产级本地验签：按签名密钥验 Supabase access token，JWKS（生产）与 HS256 共享密钥（本地隔离栈）由部署环境显式二选一，都缺或都给时启动即失败，运行中不在两种方式之间回退；验签只用 WebCrypto。该实现目前随 admin-template 私有包，闭源企业平台与未来产品无法依赖。

## 范围边界

### In Scope

- **包结构**：`packages/supabase-jwt`（发布名 `@aiao/supabase-jwt`），导出创建校验器的工厂；`issuer`、签名方式与密钥经配置注入
- **验签语义**：JWKS 缓存公钥（带 TTL）；ES256 / RS256 与 HS256 按部署环境显式二选一，都缺或都给时启动即失败；密钥已在缓存时零网络调用，kid 未命中允许一次带退避的刷新后重验，刷新后仍未知则按「验签不可用」拒绝
- **残留窗口口径**：本地验签只证明「这是一个有效会话」；账号在 Auth 里被删除后，已签发 token 在过期前仍能通过——作为包的公开语义文档化，与 admin-template 现状一致
- **运行时一致**：只用 WebCrypto 与标准库，Node、Deno 与 Workers（workerd）跑同一组用例
- **发布纪律**：TSDoc 补齐、可发布构建、npm `@aiao` 作用域

### Out of Scope

- GoTrue Admin API 操作与邮箱确认流程（调用方自理）
- 闭源企业平台 `@aiao/platform-jwt` 的改造（在闭源仓库决定改为依赖还是保留）
- admin-template 协作包回采本包（后续单独评估）

## 验收标准

| #   | 前置条件                               | 操作                                   | 预期结果                                                                                               | 状态 |
| --- | -------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 配置 JWKS issuer                       | 用 GoTrue 签发的有效 access token 验签 | 返回身份；签名、过期或受众不符的 token 被拒                                                            | ⬜   |
| 2   | 配置 HS256 共享密钥（本地栈）          | 用该密钥签发的 token 验签              | 通过；两种签名方式只能二选一                                                                           | ⬜   |
| 3   | 只配其一、都配或都不配                 | 启动校验器                             | 都缺或都给时启动即失败；运行中不切换、不回退                                                           | ⬜   |
| 4   | 有效会话与轮换后的 JWKS                | 验签并观测网络调用                     | 密钥已缓存时零网络调用；公钥轮换后新 token 经 kid 未命中刷新路径可验；刷新后仍未知按「验签不可用」拒绝 | ⬜   |
| 5   | Node、Deno 与 Workers（workerd）运行时 | 跑同一组用例                           | 结果一致（WebCrypto 同代码）                                                                           | ⬜   |
| 6   | 账号已删除、token 未过期               | 验签                                   | 仍通过（按残留窗口口径），包文档写明该语义                                                             | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现 PR 内按 AC 编号补齐（证据规则见 story 模板）。

## 技术笔记

- 来源：admin-template 协作命令入口 `rx-admin-template/packages/collaboration/src/server/identity.ts` 与 `encoding.ts` 的验签部分。**该代码当前在 `admin-template` 分支，尚未合入 main**：抽包以该分支的已交付实现为准，开工前置是该代码合入 main（或抽包 PR 直接基于 `admin-template` 分支先行）
- 配置校验放工厂（启动路径），运行中零分支切换；错误码区分「验签不通过」与「验签不可用」（调用方可映射 401 / 503）

## 实现文件

- `packages/supabase-jwt/` — 新包
- `rx-admin-template/packages/collaboration/src/server/` — 抽出后删减，改从包导入

## References

- [US-203 Supabase 适配器](../adapter/US-203-supabase-adapter.md)
- [US-706 服务器兜底与认证](US-706-p2p-fallback-auth.md)
