---
id: US-009
title: 跨 Tab 数据同步
status: Done
priority: High
epic: epic-001-core-mvp
created: 2025-12-08
updated: 2026-12-26
tags: [core, sync, broadcast]
---

# 用户故事：跨 Tab 数据同步

## 作为/我想要/以便

**作为** 同时打开多个标签页的用户
**我想要** 在一个标签页修改数据后其他标签页自动更新
**以便** 保持所有标签页的数据一致性

## 验收标准

| #   | 前置条件                         | 操作                       | 预期结果                               | 状态 |
| --- | -------------------------------- | -------------------------- | -------------------------------------- | ---- |
| 1   | 两个标签页打开同一应用           | 在 Tab A 创建数据          | Tab B 自动收到事件并更新 UI            | ✅   |
| 2   | 使用 `BroadcastChannel`          | 消息广播                   | 所有标签页接收                         | ✅   |
| 3   | `LeaderElection` 机制            | 新 tab 发 HELLO            | 仅 leader tab 应答首次连接时间         | ✅   |
| 4   | Leader tab 被关闭                | 重新选举                   | 自动选出新 leader tab 继续应答         | ✅   |
| 5   | Tab A 刚保存完，变更通知还没派出 | 关掉、刷新 Tab A，或它崩溃 | Tab B 的活查询看到那一行，不用重新载入 | ✅   |

## 技术笔记

- 核心类：`AiaoRxTabsGateway`，留在核心包，由连接纪元作用域管理；`multiInstance !== false` 时启用
- 通信机制：`BroadcastChannel`（经 `@aiao/utils` 的 `createBroadcastTopic`），单一频道，按消息 `type` 区分
- Leader 选举（`LeaderElection`）：只用于应答 HELLO 与广播首次连接时间（`firstConnectedAt`）；同步、清理等操作不受 leader 约束
- 事件：复用 `AiaoRxEvent` 体系，本地 CREATE / UPDATE / REMOVE 实体事件跨 tab 广播，接收端标记 `origin: 'cross-tab'` 且不再转发；另有 `CAPABILITY_ENABLED` 消息通知其他 tab 接通刚启用的能力

- 通知比落库晚：变更提交之后先攒批（16ms 起、最多 100ms）再派事件，派出时才广播，`save()` 不等这一步。写入的 tab 在这段空当里没了，就没有谁来通知
- 所以每个连接独占一把以自己 `clientId` 命名的 Web Lock，别的连接排在后面等；排到就说明它走了，派 `PEER_LEFT_EVENT`，核心重跑全部活查询，历史、工作树的 `status$`、搜索与看板搜索各自重读。自己断开时，锁等适配器关完才放
- 代价：每有标签页离开，留着的每个标签页都把正在订阅的查询整个重跑一遍，不管对方写没写过——留着的一头无从知道。100ms 之内离开的并成一次，一次关很多标签页只重跑一遍
- 没有 Web Locks 的环境（非 HTTPS 也非 localhost）不做这一步，上面那段空当照旧存在
- 还没接上 `PEER_LEFT_EVENT` 的：推送之后被清掉的撤销记录，等下一次写入才恢复

## 实现文件

- `packages/rx/src/gateway/` — TabsGateway 核心实现；`peer-presence.ts` 是在场锁
- `packages/rx-adapter-wa-sqlite/src/__tests__/live-query-closing-page.spec.ts` — 真页面保存完马上关掉，活查询与 `status$` 都跟上

## 参考

- 源码：[`isCrossTabEvent`](../../../packages/rx/src/rx-events.ts)
