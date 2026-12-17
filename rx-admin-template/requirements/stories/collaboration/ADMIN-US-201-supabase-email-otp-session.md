---
id: ADMIN-US-201
title: Supabase 邮箱验证码登录与会话恢复
status: Done
priority: High
epic: ADMIN-EPIC-002
created: 2026-11-16
updated: 2026-11-30
tags: [admin, auth, supabase, session, collaboration]
dependsOn: []
capabilities: []
---

# 用户故事：Supabase 邮箱验证码登录与会话恢复

## 作为/我想要/以便

**作为** Admin 使用者
**我想要** 用 Supabase 邮箱验证码登录整个应用、在顶栏查看与退出账号，并在刷新或离线后恢复会话
**以便** 以真实身份安全使用工作台与团队数据，同时在会话失效时不丢失本机草稿。

## 范围边界

### In Scope

- 首版使用 Supabase 邮箱验证码登录、退出和会话刷新；认证是全局的（[D-10](../../decisions.md#d-10全站登录与全局会话)）：全站必须先登录，未登录访问任何页面都进入外壳之外的全局登录页 `/login`，登录后回到原地址；外壳顶栏的全局账号菜单显示当前账号并提供退出。
- 用真实会话中的用户 ID 替代模板写死的 `userId`，作为所有云端请求和审计记录的身份来源。
- 显示当前用户（AC#2）；会话失效后经在线刷新或重新认证再解锁（AC#6、AC#8）。
- 按共享契约 C01 区分热续作、冷启动、自然过期、主动退出和账号切换；保留草稿但不把保留等同于已解锁。
- 本机工作台与连接前恢复入口保留，但都在登录之后使用；本机库按账号身份派生，见 [ADMIN-US-222](ADMIN-US-222-identity-bound-local-databases.md)；会话由平台会话层提供，见 [ADMIN-US-223](ADMIN-US-223-platform-supabase-session.md)，本故事的 AC 是它的回归基线。

### Out of Scope

- OAuth、企业 SSO、密码登录、账号合并和组织计费；OAuth 作为后续候选，不参与本故事关闭。
- 登录后自动上传匿名旧库、样例数据或未选择的本机数据。

## 验收标准

| #   | 前置条件                               | 操作                                       | 预期结果                                                                                                                                                                                                          | 状态 |
| --- | -------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 未登录                                 | 访问任一页面（含团队协作、本机工作台）     | 进入全局登录页，不查询、同步或合并团队数据；登录后回到原地址（只接受站内路径）                                                                                                                                    | ✅   |
| 2   | 用户输入可用邮箱                       | 请求验证码并输入有效且未过期的验证码       | 建立真实会话并显示当前用户；云端请求和审计使用服务端验证的身份                                                                                                                                                    | ✅   |
| 3   | 验证码错误、过期或重复使用             | 提交验证码                                 | 显示错误并允许重新请求，不产生半登录状态或匿名云端写入                                                                                                                                                            | ✅   |
| 4   | 当前任务曾在线验证并已解锁             | 断网并使会话自然过期，继续编辑和保存       | 当前任务可本地续作，云端暂停，不扩大到未验证上下文；草稿保持原用户归属                                                                                                                                            | ✅   |
| 5   | 离线冷启动且有未过期缓存会话           | 刷新、新开标签页或重新打开应用             | 只恢复上次在线验证且已缓存、未锁定的该用户上下文，不访问云端                                                                                                                                                      | ✅   |
| 6   | 冷启动时会话过期、缺失或无已验证上下文 | 尝试进入团队草稿                           | 保留但锁定草稿且不展示内容；在线刷新会话或重新认证并验证权限后才解锁                                                                                                                                              | ✅   |
| 7   | 当前任务有草稿、队列和在途请求         | 从账号菜单主动退出、切换账号或收到撤权通知 | 主动退出先拦未保存输入，并在确认后清除该账号此设备的工作台副本与本机记录；撤权只锁定并保留副本、账号保持登录。各路径停止原订阅与未发请求，迟到回执不污染新账号，其他账号不能读取或发送原队列（ADMIN-US-234、C01） | ✅   |
| 8   | 原用户恢复在线且有待同步请求           | 刷新或重新认证并恢复任务                   | 先验证身份和当前权限，再按原幂等键查询在途结果和重试；权限不足则继续锁定，草稿不删除                                                                                                                              | ✅   |
| 9   | 应用仍有旧匿名或固定 userId 配置       | 登录并执行团队操作                         | 不继承匿名身份或自动上传旧库；三端按 C01 同一会话矩阵处理，云端主体与真实会话一致                                                                                                                                 | ✅   |

验收证据：协作包单元 `src/client/controller.spec.ts`、`src/client/session.spec.ts` 覆盖冷热离线、退出、跨账号队列、迟到请求及恢复；三端浏览器 `e2e/collaboration.spec.ts` 覆盖真实 verifyOtp、重复验证码、冷启动、退出和服务端撤权后的锁定。#7 的撤权情形由 `controller.spec.ts`「他人被撤权时立即移出在线列表；自己被撤权时立即锁定团队并离开频道，账号保持登录（不退出全局会话）」与 e2e 撤权段（回到团队列表、账号菜单仍在）覆盖；被撤成员同时属于其他团队时那些团队不受影响，没有用例，由 [ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) AC#4 验收。#4 / #5 的「离线打开后再联网」路径：Supabase 客户端始终开启 token 自动刷新，`online` 事件触发 `reconnect()` 主动刷新会话并重新读取团队状态；会话失败锁定前先把编辑器未保存输入存为本机草稿，由 `controller.spec.ts` 的离线冷启动刷新与锁定前 checkpoint 用例覆盖。#2 的验证码投递与 #3 的自然到期按 [D-12](../../decisions.md#d-12验收环境用本地自托管-supabase) 在本地自托管 Supabase 预演栈上验收（[ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md) AC#4）：GoTrue 经 SMTP 按产品模板把验证码发到预演栈的收件服务，三端各用它登录成功；有效期配成 20 秒，到期之后提交被拒、重新请求的码可用；错误验证码与重复使用另有证据。复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration` 与 `pnpm nx run rx-admin-template-fullstack-e2e:e2e`。

接替注记（去向与证据入口以[旧 AC 连续性对照表](../../ac-continuity.md#admin-us-201-supabase-邮箱验证码登录与会话恢复)为准）：AC#8 只被接替一部分（对照表记为保留）：「先验证身份与当前权限、按原幂等键查询在途结果、草稿不删除」继续成立；其中的「重试」由 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md) AC#5～AC#7 接替：联网后只自动查询一次回执、不自动重发，重发由用户在「我的修改」页需要处理条目上的「重试」或「上次未完成上传的版本」里的「重试」发起，按原幂等键续传（契约 C01 修订第 ⑤ 项）。

## 技术笔记

会话与本地上下文采用共享契约 C01 的状态矩阵。缓存身份不提供云端授权；离线设备不能即时获知撤权。自然过期的热续作只保留已解锁任务，冷启动与显式退出必须分别处理。认证接线需要隔离旧用户回执和队列，并覆盖三端同一组状态转换；不得以保留草稿为由跨账号解锁。

连不上 Auth（请求被中断、断网、网关 5xx，即 supabase-js 的 `AuthRetryableFetchError`）不算会话失效：在线确认身份时按离线沿用缓存授权，联网刷新会话时只标为离线、保留已确认的身份，缓存授权都不清；只有 Auth 明确拒绝才按会话失效退出。会话由平台会话层（平台 US-237，见 [ADMIN-US-223](ADMIN-US-223-platform-supabase-session.md)）实现，缓存授权就是它的本机身份记录。

## 实现文件

本故事的产品实现位于私有包 `rx-admin-template/packages/collaboration/`。全局会话、登录页与顶栏账号菜单在轻量入口 `@rx-admin-template/collaboration/auth`：`src/auth.ts`、`src/client/session.ts`、`src/client/login-page.ts`、`src/client/login-view.ts`、`src/client/account-menu.ts`；团队协作跟随全局身份见 `src/client/controller.ts`。三端的登录页、路由守卫与顶栏接线见各应用的 `pages/login-page.*`、`shell/auth-gate.ts`、`shell/account-menu.*`。服务端见 `src/client/api.ts`、`src/server/http.ts`。回归用例：`src/client/session.spec.ts`、`src/client/controller.spec.ts`、`e2e/collaboration.spec.ts`；三端 app e2e 经模拟认证服务预登录（`apps/react-e2e/auth/e2e-auth-server.mjs`、`apps/react-e2e/src/auth.setup.ts`）。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [协作首版共享契约](../../collaboration-contract.md)

- [ADMIN-EPIC-002](../../epics/ADMIN-EPIC-002.md)
- [Supabase 远程适配器能力](../../../../requirements/stories/adapter/US-203-supabase-adapter.md)
