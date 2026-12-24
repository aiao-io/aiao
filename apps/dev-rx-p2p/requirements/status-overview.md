# 状态概览

> **真相源**：`stories/*/POOL-US-*.md` 的 YAML `status`。本页按该字段派生，有冲突以 YAML 为准并修正本页。排期见[路线图](roadmap.md)，能力范围见[能力矩阵](capability-matrix.md)，证据分层见[验收记录](verification-report.md)。

当前产品范围：M1 的产品化增量（回退内容加密、速率限制与举报）已实现并合入，剩余验收见下方「未完成验收与关闭条件」。本目录只统计 POOL-US-* 故事；底座故事（rx:US-704～US-708、rx:US-713）的状态在根 `requirements/stories/`，见下方「技术底座」指针。

| 状态           |  数量 | 说明                                              |
| -------------- | ----: | ------------------------------------------------- |
| ✅ Done        |     2 | M1 断点续传、限流与举报：POOL-US-501、POOL-US-102 |
| 🚧 In Progress |     1 | M1 回退内容加密：POOL-US-101                      |
| 👀 In Review   |     0 | 无                                                |
| ⬜ Backlog     |     0 | 无                                                |
| 🚫 Blocked     |     0 | 无                                                |
| **合计**       | **3** | 不含模板和底座故事                                |

## 按 Epic 索引

### [Aiao Pool 产品化与 MVP](epics/POOL-EPIC-001-aiao-pool-productization.md)

- 🚧 [POOL-US-101 服务器回退内容加密](stories/ops/POOL-US-101-fallback-content-encryption.md)
- ✅ [POOL-US-102 速率限制、举报与邀请制 beta](stories/ops/POOL-US-102-rate-limit-report-invite.md)
- ✅ [POOL-US-501 断点续传：下载中断后只拉没完成的块](stories/transfer/POOL-US-501-resumable-download.md)

## 技术底座（指针，非本目录状态）

技术底座的故事与 epic-012 立项池的状态以根 requirements 为准，这里只做指针，不复制状态。

- [rx:US-704 文件清单与 P2P 发现](../../../requirements/stories/future/US-704-p2p-manifest-discovery.md)、[rx:US-705 P2P 字节传输](../../../requirements/stories/future/US-705-p2p-byte-transfer.md)、[rx:US-706 服务器兜底与认证](../../../requirements/stories/future/US-706-p2p-fallback-auth.md)、[rx:US-707 P2P 参考应用与浏览器双设备 e2e](../../../requirements/stories/future/US-707-p2p-cross-runtime-e2e.md)
- [rx:US-708 P2P 会话层](../../../requirements/stories/future/US-708-p2p-peer-session.md)、[rx:US-713 P2P demo 管理后台](../../../requirements/stories/future/US-713-p2p-admin-console.md)、[rx:US-714 P2P 桌面宿主](../../../requirements/stories/future/US-714-p2p-desktop-hosts.md)
- epic-012 立项池（US-709～US-712）见[根 epic-012](../../../requirements/epics/epic-012-p2p-lan-collaboration.md)；排期与准入见[根 roadmap 立项池](../../../requirements/roadmap.md#立项池待-owner-决策未进任何批次)

## 未完成验收与关闭条件

- [POOL-US-101](stories/ops/POOL-US-101-fallback-content-encryption.md)：AC1～AC10 已关闭（AC1/3/4/5/7/8/9/10 本地真栈 e2e，AC2 代码级证据 + 三轮真栈日志复核，AC6 随 [POOL-US-501](stories/transfer/POOL-US-501-resumable-download.md) 在 GitHub Actions 上的 e2e）；阶段 D（正式环境复验）未开始，故事不关；步骤见[上线清单](plans/launch-checklist.md)第 8 步。
- [POOL-US-102](stories/ops/POOL-US-102-rate-limit-report-invite.md)：AC1～AC8 已在本地真栈 e2e 关闭（governance / governance-gated / governance-limits）；AC9 在 GitHub Actions 的真栈上关闭（governance-privacy）。正式环境还没部署，上线由 owner 决定。
- [POOL-US-501](stories/transfer/POOL-US-501-resumable-download.md)：八条 AC 已全部关闭；正式环境还没部署，上线由 owner 决定。
- 底座故事的剩余验收以根故事为准；桌面宿主（rx:US-714：Electron 与 Tauri 互传、离线局域网、1 GiB 大文件）归 M2。

## 范围说明

- POOL-US-101 只承诺服务器回退路径的内容加密；P2P 直传链路加密（DTLS/TLS）在 rx:US-706，本地落盘加密在 rx:US-803，文件名/大小/hash 等元数据保持明文（隐私叙事限于内容字节）。
- POOL-US-102 只承诺限流、举报与邀请制的运营闭环；内容自动审查、版权扫描、审计日志与计费归 M3 商业化范围。
