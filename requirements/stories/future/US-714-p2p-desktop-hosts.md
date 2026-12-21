---
id: US-714
title: P2P 桌面宿主：Electron 与 Tauri 经局域网发现与 TLS TCP 互传，断外网时照样可用
status: Backlog
priority: High
epic: epic-013-p2p-file-share
created: 2026-12-21
updated: 2026-12-21
tags: [p2p, desktop, electron, tauri, mdns, tcp, e2e]
inherited_acs:
  - from: US-704
    ac: 4
    note: 桌面 mDNS 发现与 TCP 握手，本故事 AC#1
  - from: US-704
    ac: 7
    note: presence TTL 到期后经局域网探测重新确认，本故事 AC#2；显式删除撤回声明的那一半留在 US-704
  - from: US-704
    ac: 8
    note: 有效离线凭据下服务器断开超过 presence TTL 仍能局域网连接，本故事 AC#3
  - from: US-705
    ac: 7
    note: TCP 通道上的落盘转正与进度不进同步（源故事 AC#5、#6 的桌面半边），本故事 AC#4；源故事 AC#1～#4 的 TCP 半边已在那边验收
  - from: US-707
    ac: 4
    note: Electron 两实例互传，本故事 AC#5
  - from: US-707
    ac: 5
    note: 桌面用例进仓库门禁的那一半，本故事 AC#8
  - from: US-707
    ac: 6
    note: 桌面经局域网新建连接的那一半，并入本故事 AC#3
  - from: US-707
    ac: 7
    note: Tauri 打包宿主两实例互传、续传、取消与写失败，本故事 AC#6
  - from: US-707
    ac: 8
    note: 1 GiB 大文件在 Electron 与 Tauri 宿主上的自动化，本故事 AC#7；协议与通道的有界内存已在 US-705 AC#8 验收
---

# 用户故事：P2P 桌面宿主

## 作为/我想要/以便

**作为** 在桌面应用里共享大文件的团队成员
**我想要** Electron 或 Tauri 应用经局域网发现持有文件的设备，经加密的 TCP 直连拉取
**以便** 同步服务器不可达时仍能在局域网里传，单个文件能到 1 GiB

## 立项

本故事从 [US-704](US-704-p2p-manifest-discovery.md)、[US-705](US-705-p2p-byte-transfer.md)、[US-707](US-707-p2p-cross-runtime-e2e.md) 拆出（owner 2026-12-21 决定），承接这三条里要桌面宿主才能验收的 AC。拆分理由：

- 浏览器半边已在参考宿主 `apps/dev-rx-p2p` 上验收并进了 CI；桌面半边还没有宿主，三条故事因此一直停在 In Progress，分不出「还在做」与「等宿主」。
- 桌面宿主有自己的用户价值（断外网可用、1 GiB）、自己的前置（宿主接入、离线凭据）与自己的关闭条件，按 [CONVENTIONS「大故事分阶段」](../../CONVENTIONS.md#大故事分阶段不拆子故事文件硬规则)新开编号。先例是桌面本地库（US-207 / US-210）与桌面文件存储（US-504 / US-505）按运行时拆分。

epic-013 已由 owner 解锁，桌面端是它承诺的运行时，本故事不进立项池。开工时点跟 Aiao Pool 的里程碑 M2（桌面端，排在 M1 之后，见 [Pool 路线图](../../../apps/dev-rx-p2p/requirements/roadmap.md)）。

## 现状

1. **协议与通道已有，宿主没有。** 桌面通道 [`createTcpTransport`](../../../packages/rx-plugin-p2p/src/session/tcp-transport.ts) 已在两个 Node 进程之间经真实 TLS socket 验过块协议与 1 GiB 有界内存（[desktop-tls.spec.ts](../../../apps/dev-rx-p2p-e2e/src/desktop-tls.spec.ts)）。`apps/dev-rx-electron` 与 `apps/dev-rx-tauri` 都没有引用 `@aiao/rx-plugin-p2p`。
2. **局域网发现只有接缝。** [`P2PPeerDiscovery`](../../../packages/rx-plugin-p2p/src/discovery.ts) 是给 mDNS / TCP 运行时留的发现接口，仓库里没有 mDNS 实现；Tauri 一侧要 Rust 实现。
3. **离线凭据未定。** 连接票据由信令 Worker 签发、短期有效；桌面离线凭据沿用同一公钥体系，有效期与签发时机还没有合同（[US-704 开工前置](US-704-p2p-manifest-discovery.md#开工前置)）。

## 范围边界

### In Scope

- Electron 主进程与 Tauri Rust 侧接入 `@aiao/rx-plugin-p2p`：局域网发现（mDNS）、TLS TCP 通道、落盘经各自的本地文件存储（[US-504](../plugin/US-504-electron-local-file-storage.md)、[US-505](../plugin/US-505-tauri-local-file-storage.md)）。
- 桌面离线凭据的合同：有效期、签发时机、过期与吊销时的行为。
- 两实例的真实宿主自动化，进仓库门禁。

### Out of Scope

- 块协议、会话层与 TCP 通道本身（US-705、[US-708](US-708-p2p-peer-session.md) 已交付），本故事不改协议。
- 桌面链路加密（[US-706](US-706-p2p-fallback-auth.md) AC#4 已交付）。
- 公网发现与中继（epic-013 非目标）；安装包、自动更新与产品界面（Aiao Pool 的产品故事）。

## 验收标准

| #   | 前置条件                                                                    | 操作                                         | 预期结果                                                                                                      | 状态 |
| --- | --------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 两个桌面对等方在同一内网                                                    | 发起连接                                     | 经 mDNS 发现完成 TCP 握手                                                                                     | ⬜   |
| 2   | 持有者在线状态的 presence TTL 已到期，文件仍在                              | 查询持有者列表并经局域网探测                 | 持有声明保留、在线信息为未知；探测成功后恢复为可用                                                            | ⬜   |
| 3   | 同步服务器不可达已超过 presence TTL，两个桌面 peer 持有效离线凭据且文件仍在 | 查询并经局域网发现、探测新建连接并拉取       | 持有声明保留，局域网可用 peer 能连接并传完；不依赖服务端心跳续期，不触发同步心跳写入；凭据无效时拒绝连接      | ⬜   |
| 4   | 两个桌面对等方已建立 TCP 连接                                               | 拉取并观察落盘与同步流量                     | 文件经桌面文件存储落盘可读，清单更新为持有；传输进度不产生同步文档写                                          | ⬜   |
| 5   | Electron 应用两实例                                                         | 互传                                         | 传输完成，字节一致                                                                                            | ⬜   |
| 6   | Tauri 打包测试宿主两实例、真实临时目录                                      | 经相同块协议互传、断开续传、取消与注入写失败 | 结果逐字节一致；续传不重拉已完成块，失败与取消无已发布半文件，资源释放；证据经过真实 WebView、Rust 与文件宿主 | ⬜   |
| 7   | Electron 与 Tauri 宿主、1 GiB 文件与受控慢接收端                            | 完成传输，断开后续传，再分别取消与注入写失败 | 字节一致；缓冲上限与清理合同通过，完成前不宣称持有；内存与吞吐归档，不按不受控墙钟判绿                        | ⬜   |
| 8   | AC#5～AC#7 的全部用例                                                       | 入 CI                                        | 进入仓库门禁，不依赖人工环境                                                                                  | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：尚未开工。两个 Node 进程之间的 TLS TCP 用例只证明协议与通道，不充当本故事任何一条 AC 的证据；每条都要 Electron 或 Tauri 宿主上的同层证据。

## 技术笔记

- **推断**（未读源码核实）：Electron 主进程可用 `bonjour` 类包做 mDNS，Tauri 需要 Rust 侧实现；开工时先验证两端在同一内网的互相发现，再接入发现接口。
- 桌面的块存储可以随机写，不必照浏览器参考宿主「交换文件传完再整份交给 storage 插件」的做法；落盘方式在开工时随 US-504 / US-505 的接口定。
- Tauri 验收要真实打包宿主的双实例环境；环境有缺口时写明宿主、命令与待补能力，不拿 Node 夹具代替。

## 实现文件

- `apps/dev-rx-electron/`、`apps/dev-rx-tauri/` — 宿主接入：发现、TCP 通道与落盘
- `packages/rx-plugin-p2p/src/discovery.ts` — 发现接口（已有），桌面实现待做
- `apps/dev-rx-p2p-e2e/` — Electron 与 Tauri 两实例用例

## References

- [epic-013 局域网 P2P 大文件共享](../../epics/epic-013-p2p-file-share.md)
- [Aiao Pool 路线图](../../../apps/dev-rx-p2p/requirements/roadmap.md)：里程碑 M2 桌面端
