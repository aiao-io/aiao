---
id: US-240
title: 换号不整页刷新：三端绑定支持把注入的 AiaoRX 实例换成另一个身份的库
status: Backlog
priority: Low
epic: epic-015-identity-scoped-sync
created: 2026-11-29
updated: 2026-12-01
tags: [framework, angular, react, vue, identity]
admission: pending
---

# 用户故事：换号不整页刷新

## 作为/我想要/以便

**作为** 用会话层（[US-237](../adapter/US-237-supabase-session-layer.md)）管理登录的应用开发者
**我想要** 换号之后不整页重新载入，页面上注入的 AiaoRX 实例直接换成新身份的库
**以便** 换号不打断页面上与数据无关的状态（打开的面板、未提交的表单之外的界面状态）

## 立项

2026-11-29 owner 定：US-237 的换号保持整页重新载入（Admin 与 dev-rx-supabase 现在都这么做），不整页刷新的热切换登记到立项池，价值待证。

## 现状

- 三端绑定里注入的 AiaoRX 实例在应用的生命周期内固定：Angular 的 `provideAiaoRx()` 只解析一次（[`rx.provider.ts`](../../../packages/rx-angular/src/rx.provider.ts)），Vue 的 `provide` 同样固定；React 的 `AiaoRxProvider` 可以由应用换 `key` 重挂。
- 应用里拿到实例的地方都在构造时取一次：dev-rx-supabase 有 14 个文件这样用，仓储、活查询与订阅都绑在那一个实例上。

## Admin 场景的验证：在路由子树里换绑

Admin [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 的 V1（平台缺口 15）验证了三端在**路由子树**里覆盖注入的实例，结论是通过、三端一致，平台缺口 15 只在这里登记证据：

- 三端各在本机库与两个空间库之间往返 20 次，列表、详情对话框、关联选择器与保存都读写该路由对应的库，另两个库不变；切走后旧空间库已 `destroy()`（再连接即被拒）；每次进入都克隆出一套新的实体类，不报重复注册。
- 做法不改三端绑定：React 嵌套 `AiaoRxProvider`，Angular 在组件级 providers 里重新提供 `AiaoRx` 与 `Dialog`，Vue 由以空间为 key 的包裹组件调 `provideAiaoRx()`。
- 对本故事的意义：子树级换绑今天就能做，Admin 的 ADMIN-US-237、ADMIN-US-238 按原设计交付，不受本故事阻塞。本故事要的「应用根注入的实例不整页刷新地换成另一个身份的库」（含构造时取一次实例的服务）不在 V1 覆盖之内，仍按下方解锁条件留在立项池。

复验：三端各一份同名组件用例，`pnpm nx run rx-admin-template-<端>:test`（文件 `apps/<端>/src/app/validation/space-rebind.validation.spec.*`）；数据与结论见 Admin 的[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md)。

## 解锁条件

出现明确的需求：整页重新载入在某个应用里造成了可描述的损失（例如换号频繁、页面状态重建代价高）。解锁时先定实例替换的边界：旧实例的活查询、订阅与在途请求怎么收尾，三端绑定的 API 怎么保持对称。

## 范围边界

### In Scope

- 三端绑定支持替换注入的实例，API 对称；替换时旧实例的订阅与活查询收尾，新实例连接完成之前页面不读到半初始化的库。
- 会话层提供换库步骤：断开远端、销毁旧实例、按新身份打开新库、重连。

### Out of Scope

- 会话层本身（US-237）。

## 验收标准

| #   | 前置条件                     | 操作                   | 预期结果                                                             | 状态 |
| --- | ---------------------------- | ---------------------- | -------------------------------------------------------------------- | ---- |
| 1   | 三端应用以账号 A 打开工作台  | 不整页刷新地换成账号 B | 页面换到 B 的库并重连；A 那一代的迟到回调与在途响应都没有写进 B 的库 | ⬜   |
| 2   | Angular / React / Vue 同一组 | 跑同一组换号用例       | 三端行为一致，绑定 API 对称                                          | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：随实现补齐。

## References

- [US-237 Supabase 会话层](../adapter/US-237-supabase-session-layer.md)
- [US-035 每个身份一个本地库](../core/US-035-identity-bound-local-database.md)
