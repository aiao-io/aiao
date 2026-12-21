---
id: US-707
title: P2P 参考应用与浏览器双设备 e2e
status: Done
priority: Medium
epic: epic-013-p2p-file-share
created: 2026-10-26
updated: 2026-12-21
tags: [p2p, demo, e2e, playwright]
inherited_acs:
  - from: US-705
    ac: 8
    note: 浏览器大文件自动化；协议、通道、缓冲上限与清理实现仍由 US-705 负责，Electron 与 Tauri 宿主上的大文件归 US-714
---

# 用户故事：P2P 参考应用与浏览器双设备 e2e

## 作为/我想要/以便

**作为** 维护者
**我想要** 一个可复现的多实例验收环境：两个浏览器上下文模拟两台设备，在真实的认证、信令与服务器回退上互传
**以便** P2P 能力进入 CI 门禁，字节不经服务器这件事有用例守着

## 范围边界

### In Scope

- `apps/` 下 demo 接入（沿用 storage 插件无框架绑定的做法：service 层一次实现，demo 直接调用，见 [US-502](../plugin/US-502-storage-plugin.md)「三框架对称」）
- Playwright 两个 browser context 模拟两台机器：完成一次 ≥ 1 MiB 文件的 P2P 传输，断言字节一致
- 流量隔离断言：中断服务器域路由后传输仍完成（证明字节没经服务器）
- 无 peer 回退服务器用例（US-706 AC#1 的自动化半边）

### Out of Scope

- 性能基线（基准测试另开故事，不进本故事）
- Electron 与 Tauri 宿主上的互传、局域网发现、离线凭据与 1 GiB 大文件：归 [US-714](US-714-p2p-desktop-hosts.md)

## 交付形态

交付形态按 owner 决定冻结：

- **独立 demo 项目** `apps/dev-rx-p2p`，用 Angular 实现。三框架对称约束的是库 API；这个项目不进三个 dev 应用，也不另做 React / Vue 版。
- **服务端**：Cloudflare Worker 承载前端静态资源、信令 Durable Object（在线状态、转发 SDP、签发连接票据）与 R2 服务器回退；Supabase 承载认证与清单同步（`rx-plugin-sync` + Supabase 适配器）。认证合同见 [US-704 开工前置](US-704-p2p-manifest-discovery.md#开工前置)。
- **验收环境**：`apps/dev-rx-p2p-e2e` 新增 demo 用例。Playwright 起 `wrangler dev`（本地 workerd 模拟 Durable Object 与 R2）和本 checkout 专属的隔离 Supabase 栈（`docker/supabase-ci-up.sh`），不依赖 Cloudflare 账号，也不依赖外网。

## 交付阶段

| 阶段 | 交付                                 | 前置                                    | 关闭条件             | 状态 |
| ---- | ------------------------------------ | --------------------------------------- | -------------------- | ---- |
| A    | 参考应用、浏览器双上下文与服务器回退 | US-704/705/706 对应能力，认证宿主已选定 | AC#1～#3、#5、#6、#8 | ✅   |

拆分前的阶段 B（Tauri 双进程、离线局域网与桌面大文件）连同 Electron 双进程整段移到 [US-714](US-714-p2p-desktop-hosts.md)。
US-705 负责块协议、浏览器与 TCP 通道及有界内存实现；本故事负责把这些能力放进浏览器参考宿主的自动化，不另行实现传输协议。

## 验收标准

编号 4、7 与 5、6、8 的桌面半边已移到 [US-714](US-714-p2p-desktop-hosts.md)，编号不再复用；下表是浏览器参考宿主的承诺。

| #   | 前置条件                                                         | 操作                                 | 预期结果                                                                             | 状态 |
| --- | ---------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------ | ---- |
| 1   | demo 运行中，两个 browser context                                | 一方向另一方拉取 ≥ 1 MiB 文件        | 传输完成，字节一致                                                                   | ✅   |
| 2   | 同上，连接建立后服务器域路由被中断                               | 拉取                                 | 传输仍完成（流量隔离：验证字节不经服务器）                                           | ✅   |
| 3   | 两个 context 均无持有 peer                                       | 拉取                                 | 回退服务器下载成功                                                                   | ✅   |
| 5   | 本故事的全部用例                                                 | 入 CI                                | 进入仓库门禁，不依赖人工环境                                                         | ✅   |
| 6   | 浏览器已建立直连；另一台没连过的浏览器设备；同步服务器与信令断开 | 继续浏览器传输；没连过的设备发起下载 | 既有连接继续传完；未连过的浏览器在信令不可达时明确报连接前置不满足，不伪装可离线新建 | ✅   |
| 8   | US-705 AC#8 的浏览器文件大小、受控慢接收端                       | 运行大文件与多源调度夹具             | 缓冲上限与清理合同通过；内存/吞吐归档，多源正确性不使用“比单源更快”墙钟断言          | ✅   |

## 验收证据

复验：`pnpm nx run dev-rx-p2p-e2e:e2e-remote`（配置 [playwright.demo.config.ts](../../../apps/dev-rx-p2p-e2e/playwright.demo.config.ts)）。
demo 的构建产物经 wrangler 起 Worker（静态资源、信令 Durable Object、本地 R2），认证与清单同步走真实 Supabase；
两个浏览器上下文各登录一台设备，字节一致以两端 OPFS 里落盘文件（storage 插件目录 `files/held/`）的 SHA-256 等于清单 `contentHash` 为准，直接读盘，不经应用代码。
`nx e2e` 有用例失败时也可能返回 0，以 `test-output/playwright/output/.last-run.json` 为准。

- **AC#1**：[transfer.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/transfer.spec.ts)「AC#1」，1 MiB 经 P2P 直传。
- **AC#2**：同文件「AC#2」。先建会话，再断开两端的信令连接（`routeWebSocket` 代理后主动关闭并拒绝重连），拦截 Worker 的 `/api/**` 与 Supabase 的全部请求，传输仍经 P2P 完成。
- **AC#3**：同文件「AC#3」。持有方上传服务器副本后关闭，下载走 R2 回退。
- **AC#5**：用例都在仓库门禁里，不依赖人工环境。`e2e-remote` 由 CI 编入 e2e 矩阵的 `ci / e2e (remote: p2p, supabase)`（拉起 supabase action），`dev-rx-p2p-e2e:e2e` 的浏览器 WebRTC 夹具与桌面 Node 双进程夹具在 `ci / e2e (light: …)`；分组见 [`E2E_GROUPS`](../../../scripts/ci/plan-e2e-jobs.mjs)。CI 的 `gate` 作业依赖整个 e2e 矩阵，任一行不是通过或跳过就失败（`.github/workflows/ci-template.yml`）。
- **AC#6**：已建立的会话在信令断开后继续传（AC#2 用例）；没连过的设备在信令不可达时显示「信令不可达」，下载按钮为「持有者离线」（同文件「AC#6」用例）。
- **AC#8**：不在 demo 上跑，在浏览器 WebRTC 夹具里（[browser-webrtc.spec.ts](../../../apps/dev-rx-p2p-e2e/src/browser-webrtc.spec.ts)，`pnpm nx e2e dev-rx-p2p-e2e -- --project=browser-webrtc`，随 `dev-rx-p2p-e2e:e2e` 进 CI）：大文件是 US-705 AC#8 那组 256 MiB 用例，块存储由夹具扮演宿主（IndexedDB）；多源是 US-705 AC#4 的用例，说明见 [US-705 验收证据](US-705-p2p-byte-transfer.md#验收证据)。缓冲上限与取消、写失败的清理按块数与块存储状态判定；内存与吞吐只写进报告，归档在 [US-705 验收记录](US-705-evidence.md)；多源判的是各来源分到的块数与结果一致，耗时只记进注解，没有「比单源更快」的墙钟断言。Electron 与 Tauri 宿主上的 1 GiB 归 [US-714](US-714-p2p-desktop-hosts.md) AC#7。

## 技术笔记

- 新用例形态：现有 e2e 是单应用内交互；本故事新增「两台机器之间字节流 + 流量隔离」形态（复验口径见 epic-013「为什么单列一个 Epic」）。流量隔离断言中断的是**已建立连接之后**的服务器路由；浏览器断外网**新建**连接的信令边界见 [US-704](US-704-p2p-manifest-discovery.md)
- 三框架对称只约束 UI 部分（如传输进度组件）；service 层无框架绑定，三端 demo 同 US-502 直接调用
- 浏览器双 context 的 WebRTC 握手在同一个 Chromium 实例里可行：[US-708](US-708-p2p-peer-session.md) 的验收夹具 `apps/dev-rx-p2p-e2e` 由用例搬运整份 SDP，启动参数关掉 mDNS 主机候选、允许回环地址。本故事的用例在该项目上扩展：接入 demo、认证宿主与服务器回退
