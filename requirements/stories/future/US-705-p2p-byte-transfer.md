---
id: US-705
title: P2P 字节传输
status: Done
priority: High
epic: epic-013-p2p-file-share
created: 2026-10-26
updated: 2026-12-24
tags: [p2p, webrtc, tcp, chunking, integrity]
---

# 用户故事：P2P 字节传输

## 作为/我想要/以便

**作为** 要从同事机器拉取大文件的成员
**我想要** 文件按分块从对端直传、逐块校验，支持中断续传和多源
**以便** 字节流不经过服务器、断外网时局域网照传，且拿到手的文件与清单声明逐字节一致

## 范围边界

### In Scope

- 分块策略：定长块（末块变长），块大小写进清单 `chunkSize`、块 hash 取自清单 `chunkHashes`，写入后不可变——所有 peer 按同一清单字段映射字节区间（清单即契约）
- 传输通道：浏览器 WebRTC DataChannel；桌面（Electron / Tauri）TCP 直连，同一套块协议
- 逐块校验：坏块丢弃并重拉（优先换源）；全部通过后整文件 `contentHash` 复核
- 断点续传：重连后只拉未完成的块
- 多源：多个持有 peer 之间按块调度，每个已完成块只计一次；失败源不阻塞其他源，不承诺任意网络下都快于单源
- 大文件目标：浏览器 ≥256 MiB、桌面 ≥1 GiB；按块读写与背压，发送和接收各至多缓冲 8 个块，不整体载入文件。块大小与 storage 流式写入/续传接口在可行性验证时冻结；缺失的存储能力须先明确交付归属
- 落盘与转正：完成后经 storage 插件落盘（复用 [US-502](../plugin/US-502-storage-plugin.md) 的写入接口），清单更新为持有 → 本机成为新种子

### Out of Scope

- 清单、发现与信令（[US-704](US-704-p2p-manifest-discovery.md)）
- 无 peer 回退服务器、认证与坏 peer 隔离（[US-706](US-706-p2p-fallback-auth.md)）
- 结构化文档的传输（sync 协议负责）

## 验收标准

| #   | 前置条件                                      | 操作                                         | 预期结果                                                                                                                                 | 阶段 | 状态 |
| --- | --------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---- |
| 1   | 两 peer 已建立连接，文件有清单                | 发起拉取                                     | 字节全部经 peer 直传，逐块 hash 全过                                                                                                     | A    | ✅   |
| 2   | 传输中注入一个坏块                            | 拉取                                         | 坏块被丢弃并重拉，最终 `contentHash` 一致                                                                                                | A    | ✅   |
| 3   | 传输 50% 时对端断开                           | 重连                                         | 只重拉未完成块，最终一致                                                                                                                 | A    | ✅   |
| 4   | 同一文件有 2 个持有 peer                      | 拉取                                         | 确定性调度夹具中两个 peer 均提供块；坏源/慢源不阻塞其余源，块不重复计数，结果一致；耗时只作报告                                          | A    | ✅   |
| 5   | 传输完成                                      | 读文件                                       | 经 storage 插件可读，清单更新为持有                                                                                                      | A    | ✅   |
| 6   | 传输进行中                                    | 观察同步流量                                 | 进度不产生同步文档写（进度只进本地事件）                                                                                                 | A    | ✅   |
| 7   | 两个桌面对等方已建立 TCP 连接                 | 拉取                                         | AC#1～#4 同一套块协议在 TCP 通道上全过                                                                                                   | B    | ✅   |
| 8   | 浏览器 256 MiB、桌面 1 GiB 文件及受控慢接收端 | 完成传输，断开后续传，再分别取消与注入写失败 | 字节一致；发送/接收缓冲各≤8块，内存不随整文件大小线性增长；完成前不宣称持有，取消/失败无已发布半文件；报告内存与吞吐，不按不受控墙钟判绿 | A/B  | ✅   |

AC#7 只验通道合同（AC#1～#4 在 TCP 上）。拆分前它还要求 AC#5、#6 在 TCP 上通过：那两条验的是宿主（落盘经文件存储、进度不进同步），没有桌面宿主就无从验起，已移到 [US-714](US-714-p2p-desktop-hosts.md) AC#4，尚未验收。

## 交付阶段

| 阶段 | 交付闭环                      | 主要内容                                                 | 承接的 AC             | 状态 |
| ---- | ----------------------------- | -------------------------------------------------------- | --------------------- | ---- |
| A    | 浏览器两上下文互传 → 校验一致 | WebRTC DataChannel、分块协议、校验、续传、多源、落盘转正 | #1～#6、#8 浏览器半边 | ✅   |
| B    | 桌面双进程互传 → 校验一致     | TLS TCP 直连通道，复用阶段 A 块协议                      | #7、#8 桌面半边       | ✅   |

本故事验收的是块协议与两条通道（DataChannel、TLS TCP）的缓冲、续传和清理合同。宿主级验收另有归属，能力实现与宿主验收不能相互替代：浏览器参考宿主由 [US-707](US-707-p2p-cross-runtime-e2e.md) 承接；Electron 与 Tauri 宿主上的落盘转正、进度不进同步（AC#5、#6 的桌面半边）与 1 GiB 自动化由 [US-714](US-714-p2p-desktop-hosts.md) 承接。

阶段 B 依赖阶段 A 冻结的块协议，以 [US-706](US-706-p2p-fallback-auth.md) 的桌面链路加密（AC#4）为前置；阶段 A 可独立验收。

## 验收证据

阶段 A 的 AC#1～#4 在浏览器验收夹具上验收：两个（多源时三个）浏览器上下文经真实 WebRTC DataChannel 建立 [US-708](US-708-p2p-peer-session.md) 会话，块经 files 协议请求并按清单逐块校验，SDP 由用例在上下文之间搬运、不经信令服务器（夹具见 [harness.ts](../../../apps/dev-rx-p2p-e2e/src/browser/harness.ts)）。复验：`pnpm nx e2e dev-rx-p2p-e2e -- --project=browser-webrtc`；`nx e2e` 有用例失败时也可能返回 0，以 `test-output/playwright/output/.last-run.json` 为准。

- **AC#1**：[browser-webrtc.spec.ts](../../../apps/dev-rx-p2p-e2e/src/browser-webrtc.spec.ts)「US-705 阶段 A」下的「AC#1」。三 MiB 多、按 48 KiB 分块的文件整份由对端供出：供块端每块只读一次，接收端每块只落盘一次，整文件 SHA-256 等于清单 `contentHash`。
- **AC#2**：同文件「AC#2」。供块端把第 7 块的首字节取反一次：接收端校验不过、丢弃后向同一对端重拉，供块端比块数多读一次，落盘仍是每块一次，结果一致，会话照常。把每块的尝试次数改成 1 时传输在第 7 块失败。
- **AC#3**：同文件「AC#3」。供块端每块读盘前停 100 毫秒，接收端落盘过半时关掉供块端的页面（掉线，不是会话层的正常结束），拉取失败；同一台设备重新上线后接收端重新拨号续传：已落盘的块按清单复核后跳过，新的供块端只被问到没落盘的块，结果一致。续传忽略已完成块时这条用例失败。
- **AC#4**：同文件「AC#4」。carol 同时从 alice 与 bob 拉同一个文件，bob 每块读盘前停 200 毫秒：两边都送达过有效块，两边读块次数之和等于块数（没有块被要两次），慢的 bob 只分到少数块、其余由 alice 供出；耗时记进用例注解，不参与判定。选源不看在途请求数时 bob 一块也分不到，这条用例失败。持续发坏块的来源被隔离见 [US-706](US-706-p2p-fallback-auth.md) AC#3。
- **AC#5**：参考宿主 dev-rx-p2p 上的 [byte-transfer.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/byte-transfer.spec.ts)「AC#5」两个用例，复验：`pnpm nx run dev-rx-p2p-e2e:e2e-remote`（运行方式见 [US-707 验收证据](US-707-p2p-cross-runtime-e2e.md#验收证据)）。宿主的本地库装了 storage 插件，持有文件落在插件目录 `held/` 下、以 `contentHash` 命名（[held-files.ts](../../../apps/dev-rx-p2p/src/app/p2p/held-files.ts)）：乱序到达的块先各自写进宿主自己的 OPFS 目录 `p2p-incoming/`（[partial-downloads.ts](../../../apps/dev-rx-p2p/src/app/p2p/partial-downloads.ts)），整文件复核之后经插件的 `upload` 落盘，再登记持有，登记成功才删掉这些块；交给插件失败时下载按失败结束，插件里没有半个文件，也不登记持有，块留在 `p2p-incoming/` 供续传（见 [POOL-US-501](../../../apps/dev-rx-p2p/requirements/stories/transfer/POOL-US-501-resumable-download.md)）。
  - 传输完成：1 MiB 文件经 P2P 下载完成，下载方 OPFS 里插件目录下的文件 SHA-256 等于清单 `contentHash`，`p2p-incoming/` 为空；「保存到下载目录」经插件读回的字节同样一致。清单更新为持有：下载方这一行可以撤回，原持有者经同步看到它是持有者；原持有者下线后，第三台设备只从它这里 P2P 拉到同一份字节（本机成为新种子）。
  - 升级前持有的文件：旧版本把字节直接存在 OPFS 的 `p2p-files/<contentHash>`。用例把一台持有设备退回旧版本的盘面（字节只在旧目录，本地库与插件目录清空，持有记录在远端），重开应用后文件已迁进插件、旧目录删掉，另一台设备照样从它 P2P 拉到同一份字节。迁移排在上线供块之前，同源几个标签页经 Web Locks 只由一个来迁；逐个文件先进插件再删旧文件，中途失败时旧文件留着、启动报错，下次启动重迁（覆盖成同一份，不重复登记）。
  - 单元测试，复验：`pnpm nx test dev-rx-p2p`。[held-files.spec.ts](../../../apps/dev-rx-p2p/src/app/p2p/held-files.spec.ts) 在真实的 storage 服务（内存 OPFS、内存 metadata 仓储）上验落盘与读回、交给插件失败时没有半个文件、记录在而字节不在读作本机没有，以及迁移的原样搬运、重入与失败不丢；[partial-downloads.spec.ts](../../../apps/dev-rx-p2p/src/app/p2p/partial-downloads.spec.ts) 验块的按块落盘、放弃后不留文件、写失败时已写的块还在；[p2p-database.spec.ts](../../../apps/dev-rx-p2p/src/app/db/p2p-database.spec.ts) 验插件的 metadata 在本应用的同步配置下不推不拉；[p2p-workspace.service.spec.ts](../../../apps/dev-rx-p2p/src/app/p2p/p2p-workspace.service.spec.ts) 验迁移完成之前不上线、迁移失败不上线、交给插件失败时不登记持有。
- **AC#6**：参考宿主 dev-rx-p2p 上的 [byte-transfer.spec.ts](../../../apps/dev-rx-p2p-e2e/src/demo/byte-transfer.spec.ts)「AC#6」，运行方式见 [US-707 验收证据](US-707-p2p-cross-runtime-e2e.md#验收证据)。1 MiB 文件按 48 KiB 分块经 P2P 下载，整次下载期间下载方经同步适配器发出的写入（`rx_mutations`）只有一行新增：完成后登记本机持有的那条 `p2p_file_manifest`，没有修改也没有删除；逐块推进的进度不进同步实体，经 storage 插件落盘写下的 metadata（`SyncType.None`）也不进。
- **AC#8（浏览器半边）**：[browser-webrtc.spec.ts](../../../apps/dev-rx-p2p-e2e/src/browser-webrtc.spec.ts)「US-705 AC#8 浏览器半边」四个用例，复验：`pnpm nx e2e dev-rx-p2p-e2e -- --project=browser-webrtc -g "US-705 AC#8"`。文件 256 MiB、按默认 48 KiB 分块；供块端按种子随取随算内容，不把整份文件放进内存；接收端把块写进 IndexedDB 块存储，夹具扮演宿主：传完并整文件复核之后才登记发布。
  - 完成传输：接收端每块落盘前停 1 毫秒、请求并发开到 8，第 2000 块晚到 1.5 秒；传到一半时还没发布，传完整文件哈希等于清单。接收端在途与到了等着按序写入的块合计至多 8 块；供块端每块只读一次，已读出、尚未交给 DataChannel 的块至多 8 块，交出之后还在排队的应答受接收端的在途上限约束；两端强制回收之后的存活内存（JS 堆加 ArrayBuffer 底层存储）比开始时多出的峰值低于 32 MiB，即文件的八分之一。
  - 断开后续传：传到一半关掉供块端的页面，已落盘的块留在块存储里、没有发布；同一台设备重新上线后只拉其余的块，新的供块端只被问到这些块，结果一致，持有块数与存活内存同样受限。
  - 取消与写失败：取消之后至多再写完窗口里已经到手的块；写失败按存储故障结束，不再重拉。两种结局都清掉已落盘的块、没有发布，供块端被要过的块不超过当时的窗口，会话照常。
  - 耗时、吞吐与内存只作报告，记在 [US-705 验收记录](US-705-evidence.md)；改坏接收窗口或接收缓冲时用例失败，见同一记录。「完成前不宣称持有」这里由夹具扮演的宿主验证；参考宿主在传完复核、落盘提交之后才登记持有，下载失败时不落盘也不登记（见 US-706 AC#5）。
- **AC#7**：桌面验收夹具上的 [desktop-tls.spec.ts](../../../apps/dev-rx-p2p-e2e/src/desktop-tls.spec.ts)「US-705 AC#7」，复验：`pnpm nx e2e dev-rx-p2p-e2e -- --project=desktop-tls`。两个（多源时三个）独立 Node 进程经真实 TLS socket 建立会话，通道是包着 Node `tls.TLSSocket` 的 `createTcpTransport`（Electron 主进程跑的也是 Node）；块经同一个 files 协议请求，写进接收端磁盘上的半成品文件（夹具见 [peer.ts](../../../apps/dev-rx-p2p-e2e/src/desktop/peer.ts)）。AC#1～#4 四条用例与浏览器版同口径：每块只读一次、只落盘一次；第 7 块坏一次被丢弃重拉，读块数比块数多一；落盘过半时结束供块端进程（掉线），重新拨号后只拉没落盘的块；两个持有者同时供块、慢的每块停 200 毫秒，两边读块数之和等于块数，慢源分到的少。AC#5、#6 要宿主才能验（落盘经文件存储、进度不进同步），不属于通道合同：浏览器宿主见上面两条，桌面宿主归 [US-714](US-714-p2p-desktop-hosts.md) AC#4。
- **AC#8（桌面半边）**：同文件「US-705 AC#8 桌面半边」四个用例，复验：`pnpm nx e2e dev-rx-p2p-e2e -- --project=desktop-tls -g "US-705 AC#8"`。文件 1 GiB、按默认 48 KiB 分块，口径与浏览器半边相同：慢接收端、第 2000 块晚到、掉线续传、取消与写失败。传到一半时磁盘上只有半成品文件（`.part`），传完整文件复核之后才改名为正式文件；取消与写失败删掉半成品文件、没有正式文件。接收端持有的块、供块端已读出尚未交给 socket 的块各至多 8 块，存活内存比开始时多出的峰值低于 32 MiB；socket 写缓冲的排队字节只作报告：传输层写入之后超过高水位就等 `drain`，排队的应答都对应接收端还没收到的请求。耗时、吞吐、内存与改坏接收窗口时的结果记在 [US-705 验收记录](US-705-evidence.md)。

## 技术笔记

- 通道基线：WebRTC DataChannel 自带 DTLS 链路加密；桌面 TCP 经 [US-706](US-706-p2p-fallback-auth.md) 的 TLS 链路加密
- 内容校验以可信清单为基准；清单本身的来源与访问授权由认证宿主保证。块 hash 拦截传输损坏，不能代替清单授权或 peer 身份校验
- 进度语义：进度走 RxJS Subject / 本地事件，**不进同步实体**（**推断**：没有读者依赖「传输中 63%」的历史值，同步进度只会写放大）
- **推断**（未实测）：WebRTC DataChannel 的大消息由实现内部分段，块大小需要按浏览器实测；TCP 无此约束，两者取交集写进清单
- 落盘接口（owner 定：宿主改接 storage 插件，AC#5 原文不变）：storage 插件的写入只能顺序追加，下载按块乱序、多源写入，宿主先把块写进自己的目录，整文件复核之后再经 `upload` 整份交给插件；插件不为此新增随机写或续传接口。代价是完成时多一次本地拷贝、峰值多占一份文件大小的空间

## 实现文件

- `packages/rx-plugin-p2p/src/` — 传输层所在包
  - `chunking.ts` / `session/frame.ts` — 分块、逐块校验与会话帧格式（阶段 A 冻结，阶段 B 复用）
  - `transfer.ts` / `files-protocol.ts` — 续传、多源调度，以及会话上的双向块请求（files 协议，会话层见 [US-708](US-708-p2p-peer-session.md)）
  - `session/webrtc-transport.ts` — 浏览器 DataChannel 通道与分片重组（阶段 A）
  - `session/tcp-transport.ts` — 桌面 TLS TCP 通道（阶段 B）
- `apps/dev-rx-p2p/src/app/p2p/held-files.ts` — 参考宿主的落盘：经 storage 插件存取持有文件、旧目录 `p2p-files/` 的一次性迁移（AC#5）；下载中的块由同目录的 `partial-downloads.ts` 落盘
