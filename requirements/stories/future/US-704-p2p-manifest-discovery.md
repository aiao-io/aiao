---
id: US-704
title: 文件清单与 P2P 发现
status: Done
priority: High
epic: epic-013-p2p-file-share
created: 2026-10-26
updated: 2026-12-24
tags: [p2p, sync, discovery, manifest]
---

# 用户故事：文件清单与 P2P 发现

## 作为/我想要/以便

**作为** 内网团队里需要共享大文件的成员
**我想要** 看到哪些设备已持有某个文件，并能与其中一台建立点对点连接
**以便** 决定从谁拉取，且「谁有」的答案在断外网时依然可用

## 开工前置

epic-013 已由 owner 解锁（见[解锁记录](../../epics/epic-013-p2p-file-share.md#价值待证)）。
现有 HTTP 示例只检查可选 Bearer header 的格式，不提供身份校验；不能把客户端 auth hook 当成服务端认证。

**认证宿主选型（owner 决定）**：Supabase Auth 负责身份，Cloudflare Worker 负责信令与连接凭据。
参考宿主是独立 demo 项目 `apps/dev-rx-p2p`（见 [US-707](US-707-p2p-cross-runtime-e2e.md#交付形态)）。
当前合同如下：

| 项                   | 合同                                                                                                                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| token 签发者         | Supabase Auth（GoTrue）签发的 access token；认证主体 `principal` 取 `auth.uid()`                                                                                                                                                                                                   |
| 服务端校验位置       | 信令 Durable Object 收到 WebSocket 第一条消息时，带该 token 调 Supabase `/auth/v1/user` 取用户；不采信客户端自报的用户                                                                                                                                                             |
| 用户与设备           | 设备登记在 Supabase 表 `p2p.devices`，RLS 只许本人登记、读取、删除，`deviceId` 即其主键；信令 DO 以该用户身份经 PostgREST 查设备归属，查不到即拒绝（冒用他人设备）                                                                                                                 |
| 清单读写授权         | `p2p.p2p_file_manifest` 开 RLS：已认证用户可读（读范围同部署，见 In Scope）；写、删只许 `holderId` 等于由 `auth.uid()` 与本人登记的某台设备派生的值，派生算法与 `deriveHolderId` 相同，由 SQL 函数实现                                                                             |
| 信令授权             | 信令 DO 只在已认证的连接之间转发 offer / answer / ice；实例键只认登记它的设备（同一用户、同一设备），设备重连替换自己的旧连接，别的身份拿同一个键 hello 一律拒绝；建连时为双方各签一张绑定 `connectionId` 的连接票据（Ed25519，私钥只在 Worker），会话的 `authenticate` 用公钥验签 |
| 信令预算             | hello 各字段有长度上限（access token 16 KiB，设备、实例与连接标识 128 字符），原始消息解析前先按长度挡；每条连接只认证一次；房间至多 256 台在线、每个账号 32 个实例，满员以 4429 关闭、客户端稍后重连；同一来源每分钟至多 600 次信令升级，超出回 429                               |
| 凭据有效期与离线校验 | 连接票据只用于 hello，短期有效；公钥可缓存，验签不依赖服务器在线，签票私钥只在部署时显式要求才换（`deploy-secrets.mjs --new-ticket-key`）。桌面离线凭据沿用同一公钥体系，有效期随 [US-714](US-714-p2p-desktop-hosts.md) 确定。无效凭据一律拒绝，服务器失联不跳过认证               |

## 范围边界

### In Scope

- 内容清单按 `contentHash` 唯一登记 `fileName` / `size` / `chunkSize` / `chunkHashes` / `sourceUrl`（服务器地址）；持有声明单独以 `(contentHash, holderId)` 记录获得/撤回，经 `rx-plugin-sync` 同步。`holderId` 必须关联认证宿主验证过的用户与设备，不能只用同一用户在多设备共用的 userId，也不能由客户端任意自报。与 `rx-plugin-storage` 的 `StorageFileMeta` 走 `SyncType.None`（本地专属、不上行）的路线**相反**，见 [US-502](../plugin/US-502-storage-plugin.md)
- 清单可见范围与所在同步集合的读范围一致；跨租户隔离依赖部署级分离（US-029 只管写权限，不管读），不在本故事内实现读边界
- 「谁曾声明持有 `contentHash=X`」的本地活查询来自持久清单，离线可答；是否当前可连接另由 presence/探测回答，不把缓存声明等同在线保证
- 浏览器对等方信令：SDP / ICE candidate 经服务器**专用信令中转路由**转发（新端点；不复用实体失效通知通道）
- 请求时的持有断言：宣称持有方本地无对应文件（与其清单不一致）→ 拒绝该内容的请求，会话保留给对端确实持有的其它内容（会话层见 [US-708](US-708-p2p-peer-session.md)）；与请求方是否已持有文件无关
- 持有声明只在获得文件或显式删除文件时更新；设备在线状态来自信令 presence 或连接探测，心跳不写同步实体。在线信息失效只使持有者不再确认在线，不删除持久持有声明

### Out of Scope

- 字节传输本身（[US-705](US-705-p2p-byte-transfer.md)）
- 桌面对等方的局域网发现（mDNS）与直连握手、presence TTL 到期后的局域网探测、桌面离线凭据：要桌面宿主，归 [US-714](US-714-p2p-desktop-hosts.md)
- 无 peer 回退服务器、认证与坏 peer 隔离（[US-706](US-706-p2p-fallback-auth.md)）
- 公网发现（STUN / TURN / DHT，见 epic 非目标）

## 验收标准

下表依赖身份的条目必须在选定的认证宿主上验证；协议层单元测试不能替代宿主级证据。编号 4、8 与 7 里 presence TTL 到期的那一半已移到 [US-714](US-714-p2p-desktop-hosts.md)，编号不再复用。

| #   | 前置条件                                                | 操作                                 | 预期结果                                                                                     | 状态 |
| --- | ------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------- | ---- |
| 1   | 两台设备各持有同一 `contentHash` 的文件，清单已同步     | 任一端查询持有者列表                 | 两端互见，条目含对方 `holderId`                                                              | ✅   |
| 2   | 服务器不可达（断外网）                                  | 查询持有者列表                       | 返回本地库持有声明，不误标为已确认在线；不报错                                               | ✅   |
| 3   | 两个浏览器对等方在同一内网                              | 发起连接                             | 经服务器信令完成 WebRTC 握手                                                                 | ✅   |
| 5   | 对端宣称持有 `contentHash=X` 但对端本地无此文件         | 在已建立的会话上请求 X               | 该请求被拒，给出可诊断错误；会话保留，可继续请求对端确实持有的内容                           | ✅   |
| 6   | 清单行写入                                              | 观察同步                             | 走 `rx-plugin-sync` 上行，不新开通道                                                         | ✅   |
| 7   | 持有者显式删除文件                                      | 持有者与另一台设备各自查询持有者列表 | 持有声明被撤回、本机副本删除；另一台设备经同步不再把它列为持有者                             | ✅   |
| 9   | 选定的认证宿主、合法用户的两台设备与伪造 token/设备标识 | 写持有声明、请求信令与握手           | 两设备可分别撤回自己的持有声明；未认证及冒用设备均被服务端拒绝；记录认证入口与服务端交付归属 | ✅   |

## 验收证据

浏览器半边在参考宿主 `apps/dev-rx-p2p` 上验收，运行方式与环境见 [US-707 验收证据](US-707-p2p-cross-runtime-e2e.md#验收证据)。

- **AC#1 / AC#3 / AC#6**：[transfer.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/transfer.spec.ts)「AC#1」。清单行写进本地库后经 `rx-plugin-sync` 与 Supabase 适配器上行，对端经 Realtime 通知拉取；两台设备经信令 Durable Object 完成 WebRTC 握手；下载方登记为持有者后两端互见。
- **AC#9**：[server-contract.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/server-contract.spec.ts)。伪造 token 与冒用他人设备在信令 hello 阶段得到通用的 `unauthorized`；只能撤回自己设备的持有声明。认证入口与服务端交付归属见「开工前置」。
- **AC#2**：[discovery.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/discovery.spec.ts)「AC#2」。下载方先看到持有者在线，再切断它到服务器的全部路由（Worker 的 `/api/**`、Supabase 的全部请求与已建立的信令连接，之后的重连也拒绝）：设备面板显示信令不可达；文件条目与持有者仍在（来自本地库的持有声明），持有者标为「离线」、下载按钮写明持有者离线，没有被当成在线；工作区不报错。
- **AC#5**：同文件「AC#5」。下载方与持有方建好会话后，持有方删掉本机的这份字节、不撤回持有声明（清单里仍写它持有）；下载方在这条会话上请求它被拒，报错写明对端不持有（`does not hold`），本机没有落下字节；会话保留（仍是一条、处于就绪），随后从同一个对端 P2P 拉取它确实持有的另一个文件，哈希与清单一致。请求时的持有断言在 files 协议里（`not_holder`），协议层用例见 [files-protocol.spec.ts](../../../packages/rx-plugin-p2p/src/__tests__/files-protocol.spec.ts)。
- **AC#7**：[interaction.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/interaction.spec.ts)「下载后保存真实文件，清记录保留文件，确认移除只影响本机副本」。下载方下完登记为持有者，原持有者的列表里先出现它的设备名；下载方在管理页确认移除后，两侧各自断言：
  - 移除的这台设备：本机副本删掉、不再有撤回入口，文件仍可从服务器副本下载（[`P2PWorkspaceService.revoke()`](../../../apps/dev-rx-p2p/src/app/p2p/p2p-workspace.service.ts) 删掉清单行与本机副本后推送）；
  - 原持有者：经同步之后，它的持有者列表里不再有那台设备（`not.toContainText(fetcher.name)`），自己的声明与副本不受影响。

  这条用例只在 `dev-rx-p2p-e2e:e2e-remote` 里跑，CI 对应 `e2e (remote: p2p, supabase)`；同名项目的 `e2e` 目标跑的是会话层夹具，不含它。`v0.0.31` 那个提交的[这个 job](https://github.com/aiao-io/aiao/actions/runs/51376704295/job/158736732693) 执行并通过了它，没有跳过或重试。

## 技术笔记

- 复用面：清单同步挂在 [SyncManager](../../../packages/rx-plugin-sync/src/SyncManager.ts) 管理的仓储上；信令走服务器专用中转路由（见 In Scope），不占用实体失效通知通道——`parseNotification()` 只接受带 `entity` 的消息（`packages/rx-adapter-http/src/change-feed.ts` 已核实）
- 可达性：全局 [reachability](../../../packages/rx/src/network/reachability.ts) 只回答「服务器是否可达」（`isNetworkError` 口径）；peer 级可用性由独立 presence、局域网发现与连接超时判定，回退服务器的触发条件是「无可用 peer」而非全局离线信号
- 内容清单确定块划分，持有声明按设备独立更新；字节正确性仍以 `contentHash` 校验（US-705 AC#2）。离线期间可保留失效声明，实际连接时探测；不把服务端失联推断为局域网 peer 离线
- 浏览器没有 mDNS 能力，所以浏览器对等方必须经服务器信令；桌面一侧的局域网发现见 [US-714](US-714-p2p-desktop-hosts.md)

## 实现文件

- `packages/rx-plugin-p2p/src/manifest.ts` — 持有声明、由认证主体与设备派生 `holderId`、撤回与单调墓碑
- `packages/rx-plugin-p2p/src/p2p-file-manifest.entity.ts` / `src/plugin.ts` — 经同步复制的清单实体与插件登记
- `packages/rx-plugin-p2p/src/discovery.ts` — 本地清单发现与信令接口；桌面发现接口 `P2PPeerDiscovery` 的宿主实现归 US-714
- `packages/rx-plugin-p2p/src/files-protocol.ts` — 请求时的持有断言（`not_holder`），会话层见 [US-708](US-708-p2p-peer-session.md)
