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
- 所以每个连接独占一把以自己 `clientId` 命名的 Web Lock，别的连接排在后面等；排到就说明它走了，派 `PEER_LEFT_EVENT`，核心重读全部活查询，历史、工作树的 `status$`、搜索与看板搜索各自重读。自己断开时，锁等适配器关完才放
- 这次重读谁也没有要求，所以不能弄坏手上的结果：读失败（离线、加密库锁着）保留原来的结果与订阅，等下一次正常的更新；平常的重跑失败照旧报错。搜索按已加载的页数读，不经过 `loading`，结果变了才发
- QueryCache 的列表与单行查询这时只读本机那一份，不去远端；`count` 仍问远端——本机只有查询过的行，数出来会偏少
- 适配器用 `seesPeerCommits` 说明别的标签页提交的内容自己读不读得到，默认读不到。读不到的不派 `PEER_LEFT_EVENT`：每个标签页各有一份内存副本的存储（PGlite 的 `idb://` 与内存、各 SQLite 适配器不走 SharedWorker 的内存库），重读只会让靠转发看到的行消失
- 代价：每有标签页离开，留着的每个标签页都把正在订阅的查询整个重读一遍，不管对方写没写过——留着的一头无从知道。100ms 之内离开的并成一次，一次关很多标签页只重读一遍
- 没有 Web Locks 的环境（非 HTTPS 也非 localhost）与读不到对方内容的存储不做这一步，上面那段空当照旧存在
- 还没接上 `PEER_LEFT_EVENT` 的：
  - 推送之后被清掉的撤销记录，等下一次写入才恢复
  - 协作包（`packages/rx-collaboration`）的订单列表与 `TeamDatabase.onWrite`，只听实体事件，对方最后几笔要等下一次写入才看得到

## 实现文件

- `packages/rx/src/gateway/` — TabsGateway 核心实现；`peer-presence.ts` 是在场锁
- `packages/rx-adapter-wa-sqlite/src/__tests__/live-query-closing-page.spec.ts` — 真页面保存完马上关掉，活查询与 `status$` 都跟上
- `packages/rx-adapter-wa-sqlite/src/__tests__/live-query-peer-left.spec.ts`、`packages/rx-adapter-pglite/src/__tests__/live-query-peer-left.spec.ts` — 加密库锁着、每个标签页各有一份内存副本时，别的标签页离开不弄坏列表；`seesPeerCommits` 说的与真实两个连接读到的一致
- `packages/rx-plugin-querycache/src/__tests__/querycache-production-path.spec.ts` — 离线时别的标签页离开，联网后照常更新

## 参考

- 源码：[`isCrossTabEvent`](../../../packages/rx/src/rx-events.ts)
