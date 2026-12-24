---
id: US-913
title: Supabase JWT 本地验签包：@aiao/supabase-jwt
status: Done
priority: High
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-24
tags: [supabase, jwt, auth, server, packaging]
---

# 用户故事：Supabase JWT 本地验签包

## 作为/我想要/以便

**作为** 要在服务端校验 Supabase 会话身份的应用维护者
**我想要** 把 admin-template 协作命令入口的本地验签抽成公共包 `@aiao/supabase-jwt`——WebCrypto 验 Supabase 签发的 access token，JWKS 与 HS256 显式二选一、启动即校验、运行中不切换，稳态不访问 Auth，Node / Workers / Deno 跑同一份代码
**以便** 每个服务不再各自实现一遍验签，签注方式与残留窗口的语义全仓一致

## 解决的问题

协作命令入口的 `identity.ts`（配合 `encoding.ts` 的验签部分）已交付生产级本地验签：按签名密钥验 Supabase access token，JWKS（生产）与 HS256 共享密钥（本地隔离栈）由部署环境显式二选一，都缺或都给时启动即失败，运行中不在两种方式之间回退；验签只用 WebCrypto。该实现目前在 Admin 的产品私有协作包里（`@rx-admin-template/collaboration`，`private: true`），闭源企业平台与未来产品无法依赖。

## 立项

2026-12-18 owner 拍板：开源发布到 npm `@aiao` 作用域，协作包在同一个 PR 里改用本包、删掉原实现，仓库里不留两份。

## 范围边界

### In Scope

- **包结构**：`packages/supabase-jwt`（发布名 `@aiao/supabase-jwt`），导出创建校验器的工厂；`issuer`、签名方式与密钥经配置注入
- **验签语义**：JWKS 缓存公钥（带 TTL）；ES256 / RS256 与 HS256 按部署环境显式二选一，都缺或都给时启动即失败；密钥已在缓存时零网络调用，kid 未命中允许一次带退避的刷新后重验，刷新后仍未知则按「验签不可用」拒绝
- **残留窗口口径**：本地验签只证明「这是一个有效会话」；账号在 Auth 里被删除后，已签发 token 在过期前仍能通过——作为包的公开语义文档化，与 admin-template 现状一致
- **运行时一致**：只用 WebCrypto 与标准库，Node、Deno 与 Workers（workerd）跑同一组用例
- **发布纪律**：TSDoc 补齐、可发布构建、npm `@aiao` 作用域
- **协作包同 PR 改用**：协作命令入口（Edge Function 与 Node 两个入口）改从本包导入，`identity.ts` 与 `encoding.ts` 的验签实现删掉

### Out of Scope

- GoTrue Admin API 操作与邮箱确认流程（调用方自理）
- 闭源企业平台 `@aiao/platform-jwt` 的改造（在闭源仓库决定改为依赖还是保留）

## 验收标准

| #   | 前置条件                               | 操作                                   | 预期结果                                                                                               | 状态 |
| --- | -------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 配置 JWKS issuer                       | 用 GoTrue 签发的有效 access token 验签 | 返回身份；签名、过期或受众不符的 token 被拒                                                            | ✅   |
| 2   | 配置 HS256 共享密钥（本地栈）          | 用该密钥签发的 token 验签              | 通过；两种签名方式只能二选一                                                                           | ✅   |
| 3   | 只配其一、都配或都不配                 | 启动校验器                             | 都缺或都给时启动即失败；运行中不切换、不回退                                                           | ✅   |
| 4   | 有效会话与轮换后的 JWKS                | 验签并观测网络调用                     | 密钥已缓存时零网络调用；公钥轮换后新 token 经 kid 未命中刷新路径可验；刷新后仍未知按「验签不可用」拒绝 | ✅   |
| 5   | Node、Deno 与 Workers（workerd）运行时 | 跑同一组用例                           | 结果一致（WebCrypto 同代码）                                                                           | ✅   |
| 6   | 账号已删除、token 未过期               | 验签                                   | 仍通过（按残留窗口口径），包文档写明该语义                                                             | ✅   |
| 7   | 协作包改从本包导入                     | 跑协作包单测、Deno 验签用例与全栈 e2e  | 全部通过；协作包里不再有验签实现的副本                                                                 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 包：`packages/supabase-jwt`（`@aiao/supabase-jwt`，0.0.30，`js-lib`，零依赖，进 Nx release 的 `packages/*`、`requirements/package-graph.json` 与 `requirements/api-baseline/supabase-jwt.json`）。单测 `src/verifier.spec.ts`；真 GoTrue 验收 `scripts/gotrue.mjs`；跨运行时驱动 `scripts/runtimes/run-specs.mjs`（仓库根，与 US-914 共用）。复验：`pnpm nx run-many -t lint test build typecheck -p supabase-jwt`、`pnpm nx run supabase-jwt:test-gotrue`、`pnpm nx run supabase-jwt:test-runtimes`。
- AC#1 ✅：`test-gotrue` 起一次性的 `supabase/postgres` + `supabase/gotrue:v2.189.0`（与 CLI 栈同版本），GoTrue 配 ES256 签名密钥，注册账号拿到的 access token 按它的 `/.well-known/jwks.json` 验签通过、身份取自 sub 与 email；篡改载荷、签发者不符、受众不符与过期的令牌按 `invalid` 被拒。单测另覆盖 RS256、算法混淆（拿公钥当 HS256 密钥）、缺 kid、`none` 头部与格式不对的令牌。
- AC#2 ✅：`test-gotrue` 的第二个 GoTrue 只配共享密钥，签发的 HS256 令牌按 `{ kind: 'secret' }` 规则通过、按 JWKS 规则不通过；单测「HS256 共享密钥（本机隔离栈）的本地验签」覆盖有效期、签发者、受众、角色与 sub 的拒绝面。规则只能是两种之一（类型上是判别联合，工厂对未知 `kind` 按 `configuration` 拒绝）。
- AC#3 ✅：单测「签名方式由部署环境显式二选一」：`supabaseJwtRulesFromEnv` 在都缺、都给（含都为空串）时抛 `configuration`（`reason: 'signing-keys'`，只带变量名、不带变量值）；JWKS 缺签发者、地址不合法同样抛出；`createSupabaseJwtVerifier` 在创建时再校验一遍规则。校验器只按创建时的规则走一条路径，没有运行中切换或回退的分支。
- AC#4 ✅：单测「公钥轮换」「刷新后仍未知的 kid」「并发的未命中只取一次」：缓存命中零网络调用；kid 未命中时 30 秒退避内不刷新、按 `unavailable` 拒绝，退避后刷新一次再验；刷新后仍未知按 `unavailable` 拒绝；JWKS 非 2xx、超时、非 JSON、公钥不可导入同样按 `unavailable`，失败冷却 5 秒。`test-gotrue` 在真 GoTrue 上换签名密钥（同一地址，旧公钥仍发布）复现：轮换前一次 JWKS 请求，新 kid 刷新后通过（共两次），伪造的 kid 刷新后按 `unavailable` 拒绝。
- AC#5 ✅：`pnpm nx run supabase-jwt:test-runtimes` 把 `src/verifier.spec.ts` 原样打成一个产物（`vitest` 换成最小替身），在 Node、Supabase Edge Runtime v1.74（docker，内置 Deno 2.1.4，即 Edge Function 线上运行时）与 workerd（wrangler 本地运行时，`nodejs_compat`）里各跑一遍，三端全部通过且用例名单一致。用例只用 WebCrypto 签测试令牌，不用 `node:crypto` / Buffer。说明：本机没有独立的 Deno CLI，`--runtimes=deno`（`deno test`）未跑，Deno 一端是 Edge Runtime。
- AC#6 ✅：`test-gotrue` 在库里删掉账号后，删除前签发、未过期的令牌仍通过本地验签；单测「残留窗口」同样钉住本包从不访问 Auth。语义写进包 README「公开语义：残留窗口」与 `createSupabaseJwtVerifier` 的 TSDoc。
- AC#7 ✅：协作包 `identity.ts` 只剩接缝（Node / Edge 的变量名、把 `SupabaseJwtError` 换成协作错误码、`confirm` 向 Auth 确认邮箱），验签、JWKS 缓存与 base64url 解码都从本包导入；`encoding.ts` 删掉 `fromBase64Url` / `base64UrlJson`，`config.ts` 读 anon key 角色改用 `unverifiedClaims`。`pnpm nx run admin-collaboration:test` 全部通过；`identity.spec.ts`（`scripts/deno-identity.mjs` 的打包方式）在 Supabase Edge Runtime 里全部通过；`pnpm nx run admin-collaboration:test-integration`（一次性 PG 容器，命令入口的契约用例在 Node 与 Edge Runtime 各跑一遍）全部通过。`pnpm nx run admin-collaboration:test-deno`（本机 Deno 2.9.9 的 `deno test` 与 Edge Runtime v1.74 各跑一遍 `identity.spec.ts`）全部通过、用例名单一致。Admin 三端全栈 e2e 由 PR #12 的 CI 验证（提交 15c6cafe）：`ci / test (admin-collaboration +22)` 里 `admin-collaboration:test` 与 `supabase-jwt:test` 全部通过，`ci / test (integration)` 里 `admin-collaboration:test-integration` 全部通过；Admin 全栈 e2e 的 `ci / e2e (admin angular …)`、`(admin react …)`、`(admin vue …)` 各片、各自的 `-en` 分片、`ci / e2e (admin storefront …)` 与 `(admin storefront-en …)` 各片、`ci / e2e (admin fullflow-angular 1/1)`、`(admin fullflow-react 1/1)`、`(admin fullflow-vue 1/1)` 全部通过，Playwright 汇总只有 passed，没有 flaky 与重试（Admin 全栈配置不重试）。CI 的全栈 e2e 走 Node 命令入口（默认，按 `SUPABASE_JWT_SECRET` 经本包 HS256 验签）；Edge 一端由 `ci / test (integration)` 的 Edge Runtime 契约用例与上面本机 `test-deno` 覆盖，该证据之后 `identity.ts`、`identity.spec.ts`、`scripts/deno-identity.mjs` 与本包实现没有改动。按提交 15c6cafe 的树 grep，协作包里没有 `crypto.subtle.verify` / `importKey`、JWKS 取用与缓存、base64url 解码的实现，用例与脚本里只剩签测试令牌的辅助函数（签发，不是验签）。

后续：公钥缓存有了有效期 `jwksMaxAgeMs`（默认 10 分钟）。到期后的下一次校验先重新取 JWKS，换成新公布的那一组公钥；取失败时继续用手上的公钥，从取到时算起最多两个有效期，再往后按 `unavailable` 拒绝；并发的校验只取一次。单测「公钥缓存的有效期」覆盖到期重取、撤下的公钥停用、取失败时的沿用与上限、并发、可配置与不合规的配置值；`src/verifier.spec.ts` 在 Node 与 workerd 上重跑通过，Edge Runtime 与 `test-gotrue`（都要 docker）没有随这次改动重跑，上面 AC#7 说的「没有改动」只到这次改动之前。

## 技术笔记

- 来源：协作命令入口 `rx-admin-template/packages/collaboration/src/server/identity.ts` 与 `encoding.ts` 的验签部分，已在 main；回归基线是同目录的 `identity.spec.ts` 与 `scripts/deno-identity.mjs`
- 配置校验放工厂（启动路径），运行中零分支切换；错误码区分「验签不通过」与「验签不可用」（调用方可映射 401 / 503）
- 行为变化（随本故事落到 Admin）：原实现把「刷新后仍找不到的 kid」与「退避期内的未知 kid」按 `unauthenticated`（401）拒绝，本包按 AC#4 改为「验签不可用」，协作入口随之回 503 `unavailable`；其余拒绝面不变
- 接口：`createSupabaseJwtVerifier({ rules, jwksMaxAgeMs?, fetch?, timeoutMs?, now? })` → `verify(token)` 返回 `{ sub, email, claims }`；`supabaseJwtRulesFromEnv(env, variables)` 的变量名由调用方给（Edge Function 不能用 `SUPABASE_` 前缀）；`SupabaseJwtError` 的 `code` 为 `invalid` / `unavailable` / `configuration`，配置错误另带 `reason` 与 `variables`；`unverifiedClaims` 只解码不验签，供启动时检查 API key 角色

## 实现文件

- `packages/supabase-jwt/` — 新包
- `rx-admin-template/packages/collaboration/src/server/` — 抽出后删减，改从包导入

## References

- [US-203 Supabase 适配器](../adapter/US-203-supabase-adapter.md)
- [US-706 服务器兜底与认证](US-706-p2p-fallback-auth.md)
