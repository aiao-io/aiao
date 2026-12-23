---
id: POOL-US-501
product: aiao-pool
title: 断点续传：下载中断后只拉没完成的块
status: Backlog
priority: High
epic: POOL-EPIC-001-aiao-pool-productization
created: 2026-12-21
updated: 2026-12-21
dependsOn: []
capabilities: [rx:US-705, rx:US-706, rx:US-708]
tags: [transfer, resume, download, m1]
---

# 用户故事：断点续传：下载中断后只拉没完成的块

## 作为/我想要/以便

**作为** 在团队文件池里下载大文件的成员
**我想要** 下载被打断（来源设备下线、网络抖动、页面关闭）后重新下载时，只拉还没完成的块
**以便** 大文件不会因为一次中断就从头再来，这是大文件体验的及格线（M1 五项之一，见[路线图](../../roadmap.md#m1-当前任务顺序)）

## 范围边界

### In Scope

- **P2P 路线续传**：下载失败后保留已写入并校验过的块；重试时（同一来源或换来源）把已完成的块交给 `downloadP2PFile` 的 `completedChunks`，并提供 `readChunk` 让协议层复核本机已有的块。
- **页面重开后续传**：已完成的块落在能跨页面重载保留的位置；重开后从传输列表重试，从已完成的块之后继续。
- **服务器回退续传**：回退路线不再从 0 号块重写，只请求未完成的块；加密副本的分块与续传交互在 [POOL-US-101](../ops/POOL-US-101-fallback-content-encryption.md) AC6 一起验收。
- **取消与失败分开**：用户主动「取消下载」丢弃已下载的部分；失败只停下，保留可续传的部分。
- **部分文件的清理与隔离**：本机管理页列出未完成的下载并能删除；退出登录或换账号后，前一个账号的未完成部分不被续用。

### Out of Scope

- 上传侧（回退副本上传）的续传。
- 多设备之间同步「下载到哪一块」的进度（产品范围已排除传输进度上行同步，见[能力矩阵](../../capability-matrix.md)）。
- 桌面宿主（rx:US-714，M2）上的续传验收。

## 验收标准

| #   | 前置条件                                                        | 操作                                     | 预期结果                                                                                     | 状态 |
| --- | --------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------- | ---- |
| 1   | 设备 B 从持有者 A 经 P2P 下载一个多块文件，写完第 k 块后 A 下线 | B 在 A 重新上线后点「重新下载」          | 只向 A 请求第 k 块之后的块；进度条从 k/n 起；完成后 `contentHash` 与清单一致                 | ⬜   |
| 2   | 同 #1，但 A 不再上线，另一持有者 C 在线                         | B 重新下载                               | 从 C 续传未完成的块，不重拉已完成的块；完成后 `contentHash` 一致                             | ⬜   |
| 3   | B 本机已完成的某一块被改坏（e2e 夹具改写其字节）                | B 重新下载                               | 坏块经 `readChunk` 复核不通过，重新拉取；不把坏块当成已完成；最终 `contentHash` 一致         | ⬜   |
| 4   | 下载进行到一半                                                  | 刷新页面（或关闭再打开）后在传输列表重试 | 从已完成的块之后继续，不从 0 号块开始                                                        | ⬜   |
| 5   | 无在线持有者、走服务器回退，下载到一半中断                      | 重新下载                                 | 回退路线只请求未完成的块（Worker 支持按范围读取）；加密副本的续传结果按 POOL-US-101 AC6 判定 | ⬜   |
| 6   | 下载进行到一半                                                  | 用户点「取消下载」                       | 已下载的部分被删除，本机 `p2p-incoming` 下不留该文件；之后重新下载从 0 号块开始              | ⬜   |
| 7   | 存在一个未完成的下载                                            | 在本机管理页删除它                       | 部分文件被删除，传输列表不再提供续传                                                         | ⬜   |
| 8   | 账号甲在本机留下一个未完成的下载                                | 退出登录，账号乙登录后下载同一个文件     | 不续用甲留下的部分（从 0 号块开始，或该部分在退出登录时已被清理）；乙的下载结果正确          | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过。

验收证据：未开始。AC#1～#4、#6～#8 走 `apps/dev-rx-p2p-e2e` 的浏览器双设备真栈用例；AC#5 加 Worker 的单元或集成用例，验证按范围读取。

## 交付阶段

- **A — P2P 路线续传**（AC#1～#3、#6）：只改应用侧，协议层已具备。
- **B — 页面重开后续传与清理**（AC#4、#7、#8）：部分文件的落盘方式要改，见技术笔记。
- **C — 服务器回退续传**（AC#5）：Worker 要支持按范围读取，与 POOL-US-101 AC6 一起关。

## 技术笔记

- 协议层续传已由 rx:US-705 交付：`downloadP2PFile` 接受 `completedChunks` 与 `readChunk`（`packages/rx-plugin-p2p/src/fallback.ts`）。本应用的 `P2PWorkspace.#runDownload()` 两项都不传，失败时 `writer.discard()` 整份丢弃：

  ```ts
  } catch (error) {
    await writer.discard();
  ```

- 本机写入经 `HeldFiles.createWriter()`，写在 OPFS 的 `p2p-incoming` 目录，用 `createWritable()` 写：关闭之前目标文件不变，写入的字节在提交之前读不到，页面关闭后也不保留。阶段 B 要换成按块落盘、或者按块提交的写法，并记下哪些块已完成。
- 回退路线目前从 0 号块起重写（`P2PWorkspace.#fallbackTracking()` 的注释）；Worker（`apps/dev-rx-p2p/server/`）没有处理 `Range` 请求头。
- 证据层级：AC 以浏览器双设备真栈 e2e 为准，协议层单元测试不能代替应用接入的证据。

## 实现文件

- `apps/dev-rx-p2p/src/app/p2p/p2p-workspace.service.ts` — `#runDownload()` 传入 `completedChunks` / `readChunk`，失败不丢弃
- `apps/dev-rx-p2p/src/app/p2p/held-files.ts` — 未完成下载的落盘、列举与清理
- `apps/dev-rx-p2p/src/app/pages/transfers-panel.ts` — 取消与重试的区分
- `apps/dev-rx-p2p/server/` — 回退副本按范围读取

## References

- [需求约定](../../CONVENTIONS.md)
- [rx:US-705 P2P 字节传输](../../../../../requirements/stories/future/US-705-p2p-byte-transfer.md)（分块与续传契约）
- [POOL-US-101 服务器回退内容加密](../ops/POOL-US-101-fallback-content-encryption.md)（AC6：加密分块与续传的交互）
