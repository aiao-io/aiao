---
id: US-706
title: 服务器兜底与认证
status: Done
priority: Medium
epic: epic-013-p2p-file-share
created: 2026-10-26
updated: 2026-12-24
tags: [p2p, fallback, auth, security]
---

# 用户故事：服务器兜底与认证

## 作为/我想要/以便

**作为** 部署这套系统的团队
**我想要** 没有 peer 在线时文件仍可从服务器获取，且信令、连接与内容都经过认证和完整性校验
**以便** 可用性不低于「纯服务器下载」的基线，安全性不低于现有同步

## 开工前置

epic-013 已由 owner 解锁；认证部分依赖 US-704 选定的真实认证宿主、用户/设备标识与服务端授权合同。
缺少签发/校验与授权入口时不得把本故事描述成“只做选路”；必要服务端实现必须列出归属与验收。

## 范围边界

### In Scope

- 无持有 peer 在线时自动回退服务器直下（复用 [US-502](../plugin/US-502-storage-plugin.md) 的 `fetch(opfsPath, { url })` 远程缓存路径或 HTTP 适配器）
- 信令、握手、清单写入与服务器下载使用 US-704 选定的认证宿主；服务端验证 token 与用户/设备标识并授权，未认证或冒用身份的请求拒绝
- 坏 peer 隔离：逐块校验拦截坏块（校验本身在 US-705），本故事负责「坏 peer 不影响其他源」的退避
- 链路安全：浏览器走 WebRTC DTLS（平台自带）；桌面 TCP 明确加密方案（TLS 或等价握手加密，实现时定）

### Out of Scope

- 落盘加密（[US-803](US-803-local-encryption.md) 已覆盖）
- 公网中继（epic 非目标）

## 验收标准

| #   | 前置条件                                 | 操作          | 预期结果                                                                         | 状态 |
| --- | ---------------------------------------- | ------------- | -------------------------------------------------------------------------------- | ---- |
| 1   | 无持有 peer 在线                         | 拉取文件      | 回退服务器下载成功，字节对照清单 `contentHash` 复核后落盘，与 P2P 结果逐字节一致 | ✅   |
| 2   | 未认证对等方                             | 发起信令/连接 | 被拒，不泄露清单细节                                                             | ✅   |
| 3   | 一个 peer 持续发坏块                     | 多源拉取      | 该 peer 被退避，其余源正常完成                                                   | ✅   |
| 4   | 桌面两 peer 之间                         | 抓包          | 数据面密文，无明文块                                                             | ✅   |
| 5   | 服务器返回字节与清单不符，或缓存命中过期 | 拉取          | 报错不落盘，不返回错误文件                                                       | ✅   |
| 6   | 客户端自报他人 `holderId` 的清单行       | 同步          | 写入口按认证身份派生/校验 `holderId`，伪造行被拒                                 | ✅   |

## 验收证据

浏览器半边在参考宿主 `apps/dev-rx-p2p` 上验收，运行方式与环境见 [US-707 验收证据](US-707-p2p-cross-runtime-e2e.md#验收证据)。

- **AC#1**：[transfer.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/transfer.spec.ts)「AC#3」。持有方离线后下载走 R2 回退，落盘文件的 SHA-256 等于清单 `contentHash`；R2 写入时也按 `contentHash` 校验。
- **AC#2**：[server-contract.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/server-contract.spec.ts)。未认证的信令 hello 得到不带细节的 `unauthorized`；回退文件接口无 token 返回 401。
- **AC#6**：同文件。清单表 RLS 只放行由 `auth.uid()` 与本人登记设备派生的 `holderId`，伪造行返回 403。
- **AC#4**：[desktop-tls.spec.ts](../../../apps/dev-rx-p2p-e2e/src/desktop-tls.spec.ts)「US-706 AC#4」。两个桌面对端进程（与 [US-708](US-708-p2p-peer-session.md) AC#10 同一套夹具，各自经 `createTcpTransport` 跑在真实 TLS socket 上）之间插一个 TCP 转发器（[wire-tap.ts](../../../apps/dev-rx-p2p-e2e/src/desktop/wire-tap.ts)），它不参与握手、拿不到密钥，按方向记下线上全部字节。拉完三个文件后：两个方向都切得成首尾相接的 TLS 记录，切换密钥之后只有加密的 Finished 与应用数据，供块端发出的应用数据多于三个文件的总字节数；每个文件的明文探针、清单 `contentHash` 与两端凭据都不在线上。探针取文件开头 32 字节，内容以 251 字节为周期，任何不短于 282 字节的明文都含有它。复验：`pnpm nx e2e dev-rx-p2p-e2e -- --project=desktop-tls`。把对端进程改成明文 TCP（`node:net` 加 `requireEncryption: false`）时这条用例按 TLS 记录切分即失败；跳过记录检查时，三个文件的探针、清单哈希与凭据都在线上被找到。
- **AC#3**：[browser-webrtc.spec.ts](../../../apps/dev-rx-p2p-e2e/src/browser-webrtc.spec.ts)「US-706 AC#3」，在浏览器验收夹具上跑（三个浏览器上下文经真实 DataChannel 建会话，夹具与复验方式见 [US-705 验收证据](US-705-p2p-byte-transfer.md#验收证据)）。carol 同时从 alice 与 bob 拉同一个文件，bob 供出的每一块首字节都被取反：bob 被问过、连续失败几次后不再被选中，读块次数不到块数的四分之一，其余块都由 alice 供出；整文件哈希与清单一致，两条会话照常。把来源的失败计数改成空操作时 bob 分到约一半的块，这条用例失败。
- **AC#5**：[fallback-integrity.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/fallback-integrity.spec.ts)。持有方上传两个文件的服务器副本（密文，见 POOL-US-101）后下线，下载方只能走服务器回退；用例在下载方的浏览器上下文里拦下回退请求，取到 Worker 的真实响应后，一次把中间一个字节取反（传输或存储损坏），一次整份换成另一个文件的服务器副本（缓存命中了别的对象）。两次下载都失败，报错写明哪一块没通过认证（`failed authentication`）；没通过认证的块不落盘，storage 插件里没有这份内容，也没有登记为持有者，可以重新下载；出错之前已通过校验的块留在本机供续传（整份换掉时一块也不留）。明文回退的逐块校验（坏块不落盘、长度与清单不符报错）由 [fallback.spec.ts](../../../packages/rx-plugin-p2p/src/__tests__/fallback.spec.ts) 覆盖。

## 技术笔记

- 服务器下载复用 US-502 远程缓存或 HTTP 传输；选路之外仍须验证认证、内容校验、流式落盘和失败清理。局域网探测到可用 peer 时优先直连，不能仅因同步服务器离线而排除 peer
- 不自造密码或账号体系；在开工前冻结认证宿主、token 校验位置、设备标识和授权范围，并记录必要服务端改动。客户端能带 header 不代表服务器能验证身份
- 回退请求携带 sync 认证凭据：storage 的 `fetch(opfsPath, { url })` 参数里没有凭据位，需扩展其 options 或改走 HTTP 适配器的认证路径（实现时定）
- 「回退服务器」是显式选路（有 peer → P2P，无 peer → 服务器），不是实现层静默兜底；与 CLAUDE.md「无 fallback 兜底」约束不冲突，失败仍显式报错

## 实现文件

- `packages/rx-plugin-p2p/src/fallback.ts` — 显式选路与服务器回退：响应字节流按清单逐块校验后落盘，不整体载入文件
- `packages/rx-plugin-p2p/src/transfer.ts` — 坏块换源与坏 peer 退避
- `packages/rx-plugin-p2p/src/session/session.ts` / `src/files-protocol.ts` — 会话级认证（hello 阶段对未认证方只回通用拒绝）与 files 协议的逐请求授权
- `packages/rx-plugin-p2p/src/session/tcp-transport.ts` — 桌面通道默认拒绝非 TLS socket
- `apps/dev-rx-p2p/server/` 与 `supabase/` — 认证宿主采用 US-704 的 Supabase Auth + Cloudflare Worker；身份、设备绑定、信令授权与连接凭据按其「开工前置」合同接入，桌面离线凭据仍须宿主级验证
