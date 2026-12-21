---
id: US-912
title: 信令服务抽包：@aiao/rx-signaling
status: Backlog
priority: High
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-08
tags: [p2p, signaling, server, packaging, webrtc]
# 仅登记已明确移出当前承诺范围的候选数字 AC：
candidate_acs: [8]
admission: pending
---

# 用户故事：信令服务抽包

## 作为/我想要/以便

**作为** 要接入 P2P 设备建连的应用维护者（aiao-pool 与闭源企业平台）
**我想要** 把 `dev-rx-p2p` 里已验证的信令服务抽成可复用公共包 `@aiao/rx-signaling`——信令中枢、通用 Durable Object 房间、Ed25519 连接票据、连接池限额与协议类型全部入包，认证校验器、范围裁决与限流存储按接缝注入
**以便** 应用不再各自复制部署一套信令 Worker，认证与发现范围策略由使用方决定

## 解决的问题

信令服务当前只在 `apps/dev-rx-p2p/server/` 内，协议类型在 `apps/dev-rx-p2p/shared/`，要复用只能复制代码。抽包时 `signaling-room.ts` 与池产品耦合（admin 踢人、激活校验、access token 验签都在 room 模块内），需要拆出通用 DO 房间、把产品钩子留在池产品侧。

## 范围边界

### In Scope

- **包结构**：`packages/rx-signaling`（发布名 `@aiao/rx-signaling`），导出信令中枢（hello 认证、presence、实例键寻址、重连替换旧连接、踢下线/满员等关闭码语义）、通用 DO 房间、Ed25519 连接票据签发与验票、连接池限额、信令协议类型
- **接缝注入**：认证校验器 `verifyUser`（现状接缝保留）、范围 resolver（新增：决定发现与转发范围；池产品注入「全员」实现保持现状行为）、限流存储（内存实现与自定义实现互换）
- **协议唯一归属**：协议类型移入包，池产品 `signaling-client.ts` 与 `peer-auth.ts` 改从包导入，仓库内无协议副本
- **池产品改造**：`dev-rx-p2p` 改为依赖该包；admin 踢人、激活校验与验签留在池产品侧或经注入钩子接入；既有 e2e（server-contract、admin、transfer、governance 系列）全部保持通过
- **发布纪律**：TSDoc 补齐、可发布构建、npm `@aiao` 作用域

### Out of Scope

- STUN/TURN 中继与跨公网建连（池产品 D-07 预留，真实跨网需求再立项）
- 客户端会话层 `@aiao/rx-plugin-p2p` 的改动（[US-708](US-708-p2p-peer-session.md) 已交付，保持现状）
- 闭源企业平台的接入与多租户范围裁决验收（企业仓库 US-291）
- 池产品业务件（files / invites / reports / admin-supabase）搬家

## 验收标准

| #   | 前置条件                        | 操作                              | 预期结果                                                                        | 状态 |
| --- | ------------------------------- | --------------------------------- | ------------------------------------------------------------------------------- | ---- |
| 1   | 包构建产物                      | 扫描产物依赖                      | 不含 `dev-rx-p2p` 与池产品模块引用，可独立构建发布                              | ⬜   |
| 2   | 池产品已改为依赖该包            | 运行 `dev-rx-p2p` 全部既有 e2e    | server-contract / admin / transfer / governance 系列全绿，行为与抽包前一致      | ⬜   |
| 3   | 注入接受与拒绝两种 `verifyUser` | 同一客户端依次 hello              | 接受时完成认证并进入 presence；拒绝时按 4401 关闭，认证中记录不泄漏到下一次连接 | ⬜   |
| 4   | 注入「仅同范围可见」的 resolver | 两个不同范围设备互相发现与转发    | 互不可见、信令被拒；同范围设备正常建连                                          | ⬜   |
| 5   | 自定义限流存储                  | 替换内存实现后触发超限            | 超限行为与内存实现一致，其余设备不受影响                                        | ⬜   |
| 6   | 连接票据                        | 复用（换连接 ID）或过期的票据握手 | 端侧验票拒绝，会话不交付业务层；TTL 语义不变                                    | ⬜   |
| 7   | 池产品与包代码                  | 全仓检索协议类型                  | 信令协议类型只从包导入，无副本                                                  | ⬜   |
| 8   | 捕获有效期内、同连接 ID 的票据  | 原会话关闭后重放握手              | 一次性消费记录拒绝重放（候选：待消费状态机制立项后随故事交付）                  | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现 PR 内按 AC 编号补齐（证据规则见 story 模板）。

## 技术笔记

- 接缝现状：`signaling-hub.ts` 已干净（依赖经 `HubSocket` 接口与 `verifyUser` 注入）；`signaling-room.ts` 沿用 `index.ts` 的 DO 导出方式，池产品耦合点集中在 room 模块内，抽包时改为注入钩子
- 票据：Ed25519（WebCrypto），TTL 300 秒，发起/响应方各一张，绑定连接 ID；私钥经 secret 注入。抽包保持现状验票语义（签名 + 连接 ID + 有效期），有效期内同连接 ID 的重放防护是候选 AC#8，不参与当前范围关闭
- 关闭码语义保留：4401 未认证 / 4409 同实例重连替换 / 4403 踢下线 / 4429 满员
- 休眠 WebSocket：状态挂连接附件，中枢不持有会丢失的内存表；compatibility date 约束随包文档声明

## 实现文件

- `packages/rx-signaling/` — 新包：信令中枢、通用 DO 房间、连接票据、连接池限额、协议类型
- `apps/dev-rx-p2p/server/`、`apps/dev-rx-p2p/shared/` — 抽出后删减，改从包导入

## References

- [US-704 设备发现与信令](US-704-p2p-manifest-discovery.md)、[US-708 设备间会话](US-708-p2p-peer-session.md)
- [epic-012 局域网 P2P 立项池](../../epics/epic-012-p2p-lan-collaboration.md)
- [池产品决策 D-07（TURN 预留）](../../../apps/dev-rx-p2p/requirements/decisions.md)
