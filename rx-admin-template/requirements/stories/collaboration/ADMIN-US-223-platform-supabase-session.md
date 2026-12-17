---
id: ADMIN-US-223
title: 全局会话改用平台 Supabase 会话层：登录、离线身份与跨标签页行为不变，协作包不再自带会话实现
status: Done
priority: Medium
epic: ADMIN-EPIC-005
created: 2026-11-28
updated: 2026-11-30
tags: [admin, auth, session, supabase, platform]
dependsOn: [ADMIN-US-201, ADMIN-US-222]
capabilities: [rx:US-237]
---

# 用户故事：全局会话改用平台 Supabase 会话层

## 作为/我想要/以便

**作为** Admin 模板的维护者与使用者
**我想要** 全站登录（D-10）建立在平台 Supabase 会话层之上：邮箱验证码、会话恢复、离线时只信未过期的本机身份、跨标签页退出、未保存输入拦住退出，都由平台提供
**以便** Admin 与 dev-rx-supabase 用同一套会话逻辑，身份与库名的口径天然与 `rx-adapter-supabase` 一致，协作包只保留团队与 PR 相关的部分

## 背景

- 协作包 `@rx-admin-template/collaboration/auth` 的 `AuthSession`（`packages/collaboration/src/client/session.ts`）是三端路由守卫（`shell/auth-gate.ts`）与外壳账号菜单共同订阅的全局会话。
- 平台 [US-237](../../../../requirements/stories/adapter/US-237-supabase-session-layer.md)（Done）提供框架无关的会话层：`@aiao/rx-adapter-supabase/session` 的 `SupabaseSession`，dev-rx-supabase 与 Admin 都用它。本机身份记录是 `{ version, user: { id, email, anonymous }, expiresAt }`，键为 `<前缀>:<scope>:identity`（`storageKey` 设前缀）；登录方式由应用给（`signIn(auth => auth.verifyOtp(...))`），`requireConfirmedEmail` 对应「必须是已验证邮箱」；连不上 Auth 按离线处理，与 ADMIN-US-201 的口径相同；公开配置由应用取来后交给构造参数。行为以 [协作契约 C01](../../collaboration-contract.md#c01身份初始化与邀请) 与 [D-10](../../decisions.md#d-10全站登录与全局会话) 为准，方向见 [D-11](../../decisions.md#d-11supabase-接入走平台标准层)。

## 范围边界

### In Scope

- 协作包 `@rx-admin-template/collaboration/auth` 的对外接口（路由守卫、账号菜单与团队协作所用的身份）改由平台会话层提供；删除协作包里自写的会话、本机身份缓存与跨标签页实现，不保留回退路径。
- 本机工作台与团队库的库名、身份取自会话层，与 [ADMIN-US-222](ADMIN-US-222-identity-bound-local-databases.md) 同口径（按身份分库的验收见该故事 AC#1、AC#5）。
- 一页一个 Supabase 客户端：协作读取（PostgREST / RPC）、Realtime 频道与（[ADMIN-US-224](ADMIN-US-224-team-database-standard-grants.md) 之后的）适配器都用它。
- e2e 模拟认证服务（`apps/react-e2e/auth/e2e-auth-server.mjs`）继续可用；生产代码里没有跳过登录的开关（D-10 第 5 条）。

### Out of Scope

- 新的登录方式（OAuth / SSO 仍是后续候选）。
- 团队上下文的锁定与解锁（C01 的团队部分）：仍由协作包按会话层报告的身份与在线状态判定；账号菜单退出前删除本机副本的顺序与失败处理由 ADMIN-US-234 负责。

## 验收标准

| #   | 前置条件                   | 操作                              | 预期结果                                                                      | 状态 |
| --- | -------------------------- | --------------------------------- | ----------------------------------------------------------------------------- | ---- |
| 1   | 未登录                     | 访问任一页面                      | 进入 `/login`，登录后回到原地址；结果与 ADMIN-US-201 AC#1 一致                | ✅   |
| 2   | 邮箱验证码登录             | 输入正确、错误与重复使用的验证码  | 结果与 ADMIN-US-201 AC#2、#3 一致                                             | ✅   |
| 3   | 热续作中断网，会话自然过期 | 继续编辑当前任务                  | 结果与 ADMIN-US-201 AC#4 一致                                                 | ✅   |
| 4   | 离线冷启动                 | 本机身份未过期 / 已过期各打开一次 | 结果与 ADMIN-US-201 AC#5、#6 一致                                             | ✅   |
| 5   | 两个标签页                 | 在其中一个退出或切换账号          | 另一个随之锁定原上下文，迟到回执不进新账号视图；结果与 ADMIN-US-201 AC#7 一致 | ✅   |
| 6   | 编辑界面有未保存的输入     | 退出账号                          | 被拦住并提示，与 ADMIN-US-205 AC#5 一致                                       | ✅   |
| 7   | 页面运行中                 | 检查 Supabase 客户端与协作包源码  | 页面上只有一个客户端；协作包里不再有自写的建客户端、会话缓存与跨标签页广播    | ✅   |
| 8   | 三端                       | 跑协作 e2e 与三端 app e2e         | 全部通过；交付时一次性核对用例断言不因改用平台而修改                          | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：协作包 [`session.ts`](../../../packages/collaboration/src/client/session.ts) 的 `AuthSession` 改为平台会话层 `SupabaseSession` 之上的一层：建客户端、Auth 确认、本机身份记录、离线沿用、跨标签页退出与退出拦截都由平台提供；协作包只保留从命令入口取公开配置（离线用缓存的那份）、登录提示与 GoTrue 错误的产品词条，以及协作界面用的 `identity` / `change` 事件。平台为此补了快照的 `expiresAt`（C01 离线冷启动按它判定）与 `invalidate()`（命令入口判会话失效时不跑退出拦截），见平台 US-237 的技术笔记。
- AC#1～#6：协作 e2e [`collaboration.spec.ts`](../../../packages/collaboration/e2e/collaboration.spec.ts) 全部通过，覆盖真实 `verifyOtp`、错误与重复使用的验证码、离线冷启动的有效与过期、退出与撤权锁定；三端 app e2e 全部通过（全站登录门禁、跨标签页退出、换号）。协作包单测：[`session.spec.ts`](../../../packages/collaboration/src/client/session.spec.ts)（初始化、验证码登录与错误词条、退出拦截、另一个页面退出、离线冷启动、离线时 supabase-js 恢复出的会话绕不过本机身份、会话自然过期、连不上 Auth、联网确认后派发 `identity`、命令入口判会话失效）与 [`controller.spec.ts`](../../../packages/collaboration/src/client/controller.spec.ts)（离线冷启动、锁定前存草稿与跨账号队列）。
- AC#7：一页一个客户端，由平台会话层建；协作包的浏览器端（`src/client`）不再有 `createClient`、`onAuthStateChange`、`BroadcastChannel` 与本机身份缓存（剩下的 `createClient` 在服务端的初始化脚本里）。
- AC#8：协作 e2e 与三端 app e2e 全部通过。断言没有改；改的只有测试里写死的本机身份记录键——协作 e2e 的 C01 冷启动用例与三端 e2e 的「首屏不知道是谁」用例原先直接改写 `admin-collaboration-grant:/collaboration-api`，现在改写平台会话层的 `admin-collaboration-session:/collaboration-api:identity`（记录里同样是 `user.id` 与 `expiresAt`）。协作包单测里同样只换了这个键；`session.spec.ts` 里「邮箱没有验证的账号不算登录」由初始化抛错改为静默清掉本机会话（平台会话层的口径），结果仍是未登录、不留半登录状态。

复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run rx-admin-template-fullstack-e2e:e2e` 与三端 app e2e（`pnpm nx run-many -t e2e -p rx-admin-template-react-e2e rx-admin-template-angular-e2e rx-admin-template-vue-e2e`）。

## 技术笔记

- 公开配置由命令入口的 `/config` 提供（Supabase URL 与 anon / publishable key），交给会话层建客户端；离线时用缓存的那份。
- 回归基线是现有用例：协作包 `controller.spec.ts` 的离线冷启动、锁定前存草稿与跨账号队列，协作 e2e 的真实 `verifyOtp`、重复验证码、冷启动、退出与撤权锁定。改用平台之后这些用例的断言不改。
- 若平台会话层的离线身份口径与 `restoreGrant()` 不同（例如到期时间的来源），以 C01 为准回到 US-237 修，不在 Admin 里补一层。

## 实现文件

- `rx-admin-template/packages/collaboration/src/client/session.ts` — `AuthSession` 建在平台会话层之上（`auth.ts` 的导出不变）；`package.json` 依赖 `@aiao/rx-adapter-supabase`
- `rx-admin-template/packages/collaboration/src/messages.ts` — 退出失败的英文词条
- `packages/rx-adapter-supabase/src/session/` — 平台补的 `expiresAt` 与 `invalidate()`
- 三端路由守卫（`shell/auth-gate.ts`）与账号菜单不变：它们只用 `AuthSession` 的对外接口

## References

- [平台 US-237 Supabase 会话层](../../../../requirements/stories/adapter/US-237-supabase-session-layer.md)
- [ADMIN-US-201 Supabase 邮箱验证码登录与会话恢复](ADMIN-US-201-supabase-email-otp-session.md)
- [Supabase 接入标准化计划](../../plans/supabase-standardization-tasks.md)
