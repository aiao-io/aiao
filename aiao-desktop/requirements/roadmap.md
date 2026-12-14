# Aiao Desktop 路线图

状态只见[状态总览](status-overview.md)，原始结果见[验收台账](verification-report.md)与证据索引；未立项方向留在[后续方向](future-requirements.md)。本文件只写顺序与依赖，不复制故事状态与阈值。

## 当前顺序（2026-12-06）

[ADESK-US-132 界面多语言](stories/desktop/ADESK-US-132-desktop-i18n.md)与 [ADESK-US-212 文件简介与打开方式](stories/desktop/ADESK-US-212-file-info-and-open-with.md)已按 AC 关闭，结果见[状态总览](status-overview.md)与[验收台账](verification-report.md)。往后按下面的顺序推进，前一项不阻塞后一项的地方单独写明：

1. **下一次 Web 发布**：2026-12-06 14:44 起[只读复验](evidence/2026-12-06/web-production-75112ae0-readback.json)发现生产已是 `75112ae0`（Pages 报告分支 `main`、源码 `e7e2450`），不是本机最新候选。用事前冻结的 `main-PTWH67XJ.js` 取独立入口摘要：独立部署地址及两个生产域的普通、Chromium 请求头响应均通过；旧生产摘要仍被正确拒绝。本轮未再观察到自定义域 HTML 改写，不代表其配置永久修复。真实 Chromium 双域入口 6/6、数据隔离 14/14、PWA 两域断网重载和线上 Aiao Code 9/9 通过。与本机冻结候选严格对账：独立地址 **642/643**（首轮 636/643；两次重试补齐超时资源），两个别名 PWA 版本文件 **4/6**；三个线上 `ngsw.json` 字节相同，和本机候选仅差生成时间。严格字节对账未通过，不能从浏览器运行通过推断上传字节一致。另在三地址、两种请求头的 6 次首页响应中都实测到 `Cache-Control: no-transform`；不据此推定边缘配置的来源。下一次发布须先完成同候选的产品与全仓复验，通过 [D-16](decisions.md#d-16发布到-cloudflare-pages一键发布命令) 单独放行；发布前用独立摘要重查当时生产和回滚点，发布后逐文件核对独立地址，再复验双域、PWA 和线上 Aiao Code。旧 `fc005f99` 的[自定义域改写](evidence/2026-12-06/web-production-entry-current-readonly.json)与[634/635 文件对账](evidence/2026-12-06/web-production-asset-readback.json)保留为历史，不作当前部署结论。回滚见 [US-106](stories/desktop/ADESK-US-106-database-upgrade-path.md)。
2. **[US-108](stories/desktop/ADESK-US-108-accessibility.md) VoiceOver 实际播报**：只剩 AC#6 的人工验收（V01～V14），需要用户在真实 VoiceOver 下执行，按 2026-11-15 的指示延期。
3. **A06 内置应用验收**已完成 B03～B08。A07 冷启动门槛 2026-12-04 达成（独立复测 P95 2988 ms），12 月 5 日的[合并版严格复测](evidence/2026-12-05/launch-latency-integrated-candidate.json)测得 P95 2974 ms；更新产物 `main-63QY7E5C.js` 的[严格复测](evidence/2026-12-05/launch-latency-responsive-merge-candidate.json)也通过。A08 全仓门禁和 A09 证据复核均已于 12 月 4 日归档，自动完成计划关闭。当前 `main-6JRYQMC3.js` 的[独立 Brotli 冷启动门禁](evidence/2026-12-06/launch-latency-current-web-candidate.json)通过（P95 2810 ms、30 次）；产品聚合见第 1 项，当前提交的全仓门禁另验。[逐应用台账](plans/2026-11-17-builtin-workflows.md) · [自动完成计划](plans/2026-11-17-autonomous-completion.md)
4. **[远程编码](epics/ADESK-EPIC-006.md)**：US-213 阶段 A 已完成。[US-213/214/215 的四段延迟套件已在本机回环跑通](evidence/2026-12-05/lan-latency-loopback-onrender.json)，终端使用 xterm 实际渲染回调，超标对照会失败。Aiao Code [独立访问回归](evidence/2026-12-05/aiao-code-standalone-overlay-boundary.json)已补验。下一步是在真实授权设备上验收连接、恢复与局域网延迟；[编辑器刷新延迟](plans/lan-acceptance-kit.md#单独取证us-413-编辑器局域网延迟)已有独立 30 次取样工具，不用桌面工作区行替代；最新 [HEAD 历史复用 A/B/B/A](evidence/2026-12-06/aiao-code-editor-head-history-qualification.json)的两轮候选同机回环 P95 为 443.36 / 440.31 ms（各 30 次），通过 500 ms 门槛；异机档继续验收。[ADESK-US-218 cladue 记住配对](stories/application/ADESK-US-218-cladue-remember-pairing.md)依赖 US-217 的设置弹窗与断开入口（其实现已随「整合 Gateway 与编码设置」合入），2026-12-08 起实现，口径按 [D-33](decisions.md#d-33cladue-记住本机配对码)；2026-12-09 两条故事 AC 全部关闭（含备份归档排除的浏览器验收，见[验收台账](verification-report.md)）。
5. **[Tauri 安装版](epics/ADESK-EPIC-005.md)**：Finder 直接覆盖中断会移除旧版；[先暂存的 Finder 复制中断与重试](evidence/2026-12-05/macos-finder-staged-copy-retry.json)已在此前 Mac 候选实测，旧版保留且新旧版都能读回原数据。Mac 历史 `0.1.0` 旧库的留存快照已逐项核对 [186 条目录记录](evidence/2026-12-06/macos-real-cross-schema-directory-preservation.json)与 [95 个非出厂例外文件体](evidence/2026-12-06/macos-real-cross-schema-file-body-preservation.json)。[跨 schema 界面读回和两次正常退出](evidence/2026-12-06/macos-real-cross-schema-gui-and-clean-exit.json)已在这台 Mac 的另一份旧库完成，后台重开白窗已用[当前原生候选做正反对照并修复](evidence/2026-12-06/macos-inactive-window-paint.json)，未激活也显示登录。[浏览器备份导入当前 Mac 候选](evidence/2026-12-06/macos-current-browser-native-import.json)已验证文稿、备忘录和深色在退出重开后保留。还需这台 Mac 上的整机断网首启及重开，以及 Windows 实机验收（CI runner 自动化证据层 + 至少一次真实设备人工安装记录，AC#7 口径见故事）；首版只出内部测试包（ad-hoc 签名），正式签名、公证与官方更新源推迟到正式对外发布前，届时写明 Gatekeeper / SmartScreen 绕过步骤。Q6～Q8 已于 2026-12-09 拍板，见[评审记录](plans/2026-12-01-unfinished-stories-review.md#拍板结果)。[断网交接预检](evidence/2026-12-06/macos-offline-handoff-preflight.json)已确认当前套件、取证脚本及预留空 HOME，无需第二台 Mac；预检没有启动应用，也不算整机断网通过。[修复白窗的 Mac 候选](evidence/2026-12-06/macos-inactive-window-paint.json)已核验包完整性及内嵌 Web 入口，并另备空工作区；此前候选的[联网重开](evidence/2026-12-05/macos-candidate-adhoc-integrity.json)不计本轮[整机断网首启与重开](plans/macos-native-acceptance-kit.md)。[正式 DMG 权限门禁](evidence/2026-12-06/macos-final-dmg-executable-mode-gate.json)已验证 `0700` 拒绝、`0755` 通过；[macOS 发行构建演练](evidence/2026-12-06/macos-release-build-isolated-umask.json)已从严格 `umask` 和旧缓存下生成主程序为 `0755` 的 DMG，仅用 ad-hoc 应用签名，未做正式签名或公证，也未替换离线候选。[引擎矩阵自检](plans/ADESK-US-010-evidence.md)（US-010 AC#8）的 macOS 半边已于 2026-12-14 取证，自检查出的外链与下载静默失败、Safari 内嵌所需的 `credentialless` 缺失按 [D-34](decisions.md#d-34安装版的外部链接下载与网页内嵌) 补齐；WebView2 半边待 CI 与实机。Windows 已核对同一 Web 摘要及同 schema 的[双版本候选](evidence/2026-12-06/windows-native-current-startup-candidate-pair.json)；[实机交接](plans/windows-native-acceptance-kit.md)另附[真实旧库 → 最新候选的跨 schema 套件](evidence/2026-12-06/windows-cross-schema-current-startup-handoff.json)和独立的迁移故障夹具，均待 Windows 实跑。
6. **[桌面小组件管理](stories/desktop/ADESK-US-216-desktop-widgets.md)**：已完成右键移除、编辑模式、换序和配置持久化；验收见故事与[台账](verification-report.md)。
7. **[ADESK-US-133 本地模型聊天](stories/desktop/ADESK-US-133-local-chat.md)**：`main-RPPY4NCI.js` 已复验桌面 Chrome 四个真实 WebGPU 模型的加载与生成、缓存重开和缺失缓存负例。[完整取证](evidence/2026-12-06/local-chat-webgpu-maps-streamline.json)。结论只适用于该正式 Web 产物，不代替原生 WebView 或整机断网。
8. **[ADESK-US-219 远程文件管理](stories/application/ADESK-US-219-remote-files.md)**：2026-12-14 按设计稿 Q1～Q8 拍板立项（[D-35](decisions.md#d-35远程文件管理的协议与授权边界)）。阶段 A 本机档（网关授权目录与裁决、索引游标、浏览预览、复制到本地与远程内复制）2026-12-14 已通过，阶段 B 的上传与整理同日在本机档跑通，依赖 [ADESK-US-210](stories/application/ADESK-US-210-remote-app-simulation-and-scheduling.md) 阶段 A 的目标登记与连接底座；阶段 B 的上传、整理与局域网延迟与 US-213/214/215 的异机验收一起排。

后续 overlay 修复产物 `main-UOEFY5E5.js` 已通过[本机双域隔离、线上 Aiao Code 嵌入、字节门禁与发布 dry-run](evidence/2026-12-05/web-release-overlay-preflight.json)。同指纹的[独立 Brotli 冷启动](evidence/2026-12-05/launch-latency-overlay-candidate.json) P95 2973 ms（30 次），通过 3000 ms 门槛；[产品聚合门禁](evidence/2026-12-05/product-verify-overlay.json)在 US-214 AC#14 失败，未发布。修复 Git 提交与快照字节读取竞争后，[聚合重跑](evidence/2026-12-05/product-verify-overlay-race.json)中 US-214 AC#14 与宿主页 5/5 通过；全量仍因真实 Docker 终端用例在发送首条命令时失败而未通过。只读复验确认既有生产版在普通 HTTP 下与已发布摘要一致，但 Chromium 收到的自定义域入口仍被改写。[复验证据](evidence/2026-12-05/web-release-production-edge-recheck.json)；[发布说明](../README.md#发布)登记了只排除此域名、先验旧版再发新版的顺序。

终端首条命令与 Dock 焦点修复后的候选 `main-PXDCIVA2.js` 已通过[产品聚合](evidence/2026-12-05/product-verify-cursor-dock.json)，真实 Docker 浏览器 10/10、US-214 AC#14 通过。同一摘要的独立 Brotli 冷启动初测 P95 3019 ms，待其它重型验证结束后再测为 2886 ms，随后严格门禁复测 2861 ms（每轮 30 次、门槛 3000 ms）；[保留三轮结果](evidence/2026-12-05/launch-latency-cursor-dock-recheck.json)。自定义域摘要问题仍阻止发布。最新 [macOS `0.1.2` 隔离候选](evidence/2026-12-05/macos-offline-kit-current-candidate.json)已通过严格包完整性检查并暂存，留待本机断网验收。

更新后的本地候选 `main-PXDCIVA2.js` 修复远程终端误吞首条命令和 Dock 关窗后抢焦点；[修复证据](evidence/2026-12-05/terminal-cursor-and-dock-focus-regression.json)已登记，同一摘要的聚合与独立冷启动结果见上段。

[ADESK-US-013 首屏与开机连库字节门禁](stories/platform/ADESK-US-013-first-load-byte-gate.md)已补齐首屏优化方案 P0-2 的验收契约。当前候选通过固定基线对比，两个独立负例验证门禁能分别拦截静态入口与开机连库回退。[正反验收结果](evidence/2026-12-05/first-load-byte-gate.json)

12 月 5 日生产配置复验：Finder 拆包后在开机阶段并行预热，Terminal 样式按需加载；现有首屏与组件样式预算均无告警，冷启动门槛仍达成。[测量与回归](evidence/2026-12-05/first-load-budget.json)。已补齐 [SQLite worker 归因与字节门禁](evidence/2026-12-05/sqlite-worker-attribution.json)，以及 [PWA 安装暖缓存与断网首次打开](evidence/2026-12-05/pwa-install-cache.json) 的独立正反验收；另验证了[浏览器实际安装登记和独立窗口离线重开](evidence/2026-12-05/pwa-standalone-reopen.json)。[固定基线复验](evidence/2026-12-05/boot-catalog-boundary.json)确认磁盘工具恢复提示不占开机链；最终候选也已按标准口径[独立复测启动耗时](evidence/2026-12-05/launch-latency-current-candidate.json)。以上未纳入生产发布。

2026-12-06 合入上游备忘录与 Dock 改动后，本机生成新 Web 入口 `main-PAKCHRAE.js`。[合并后定向回归](evidence/2026-12-06/desktop-notes-dock-upstream-integration.json)通过：Web 单测 3071/3071、E2E 单测 108/108，Chromium 的备忘录、桌面外壳和备份三组均一次通过。同一固定入口本机嵌入真实线上 Aiao Code [9/9、无桌面或应用错误](evidence/2026-12-06/web-notes-dock-live-aiao-code.json)，未发布桌面。此前 `main-6JRYQMC3.js` 的性能、完整产品与原生回执不可沿用为新入口的验收结果。 [冻结全仓及新入口只读本机预检](evidence/2026-12-06/workspace-affected-frozen-pre-notes-dock.json)分别绑定各自提交和产物；新入口测试了 638 个发布文件、双回环 6 次响应与数据隔离，未发布。 新入口[产品门禁](evidence/2026-12-06/product-verify-notes-dock-candidate.json)未通过；[独立 Brotli 冷启动](evidence/2026-12-06/launch-latency-notes-dock-candidate.json)通过（P95 2892 ms）。 同一新版 `main-2EYMPIV3.js` 的本机 dry-run 通过，无上传；回环桌面固定入口嵌入真实线上 Aiao Code **9/9**。[固定产物及浏览器回执](evidence/2026-12-06/web-update-guidance-release-preflight.json)。 同一冻结产物的[双回环来源隔离](evidence/2026-12-06/web-update-guidance-local-domains.json)通过，不抵扣线上双域。 新版[产品门禁及独立冷启动](evidence/2026-12-06/product-verify-update-guidance-candidate.json)分别通过／通过。 [该冻结提交的全仓 affected](evidence/2026-12-06/workspace-affected-update-guidance-candidate.json)通过。 快进后新入口 `main-PTWH67XJ.js` 的[定向复验](evidence/2026-12-06/post-f84bcf24a-targeted-verification.json)未全通过；不沿用旧全仓回执。 Finder 分栏左键回归随后[修复并复验](evidence/2026-12-06/finder-column-parent-keyboard-regression.json)。 [冷启动、Aiao Code 离线与最新托管头预检](evidence/2026-12-06/finder-and-release-sync-verification.json)分别绑定两个产物，尚未发布。 新构建的[产品总门禁](evidence/2026-12-06/finder-and-release-sync-product-gate.json)未通过。 修正废纸篓及截图样例假设后，[同一冻结构建对应的产品复验](evidence/2026-12-06/sample-smoke-fix-product-gate.json)未通过。

## 自动完成增量（2026-11-17）

按[自动完成计划](plans/2026-11-17-autonomous-completion.md)推进全部可自动完成的缺口。先实施 [ADESK-US-109 文档保存与关闭保护](stories/desktop/ADESK-US-109-document-workflow.md)，接续 [ADESK-US-110 文件管理](stories/desktop/ADESK-US-110-file-management.md)，再推进 [ADESK-US-111 数据保障](stories/desktop/ADESK-US-111-backup-and-storage-health.md) 与 [ADESK-US-207 批准目录及版本生命周期](stories/application/ADESK-US-207-approved-app-catalog.md)，再实施 [ADESK-US-112 运行状态与隐藏资源管理](stories/desktop/ADESK-US-112-runtime-activity.md)和 [ADESK-US-113 离线资源与真实网络状态](stories/desktop/ADESK-US-113-offline-resources.md)，最后汇总两个产品的自动验收。人工读屏和用户研究保留原证据要求。

2026-11-18 进度：A01～A05 已完成本地自动验收，包括 US-112、US-113 与 US-208；A06 已完成 US-114～US-127 的本地自动验收，媒体、书架等应用流程及 React 自动验收仍继续，未作本轮生产发布。

## 本次收尾

1. 按[D-20](decisions.md#d-20接受两项回溯基线例外并批准本次正式发布)接受US-008 #10与US-206 #7的一次历史流程例外。固定历史提交、数值门槛、回溯测量时间与首次拆分失败样本保留。
2. 按依赖顺序关闭US-008、US-106、US-205、US-206，再关闭US-104、US-105与US-005。各故事AC与硬依赖均须满足。
3. 执行已授权的正式发布，核对独有部署地址的全部文件、两个生产入口、双域名用户数据隔离及真实线上Aiao Code；取得本次结果后关闭[ADESK-US-004 自定义域名](stories/platform/ADESK-US-004-custom-domain.md)。
4. [US-107](stories/desktop/ADESK-US-107-shell-interaction-coverage.md)已按真实物理键盘记录关闭；[US-108](stories/desktop/ADESK-US-108-accessibility.md)仍需VoiceOver V01～V14实际播报。

浏览器范围按[D-19](decisions.md#d-19只验收桌面-chrome)只验收桌面Chrome；其他浏览器记录保留为历史或可选诊断。数据库升级后不能回滚到B0（6859fe56）之前缺少降级保护的旧生产版本。

## PWA 增量（2026-11-16）

[ADESK-US-009 PWA 安装与离线桌面](stories/platform/ADESK-US-009-pwa.md)：生产构建接入安装清单与 Service Worker，验收桌面预缓存、离线重开、本地数据和版本切换。范围限定为本地桌面与已缓存资源；远程集成应用、外网内容和未下载的终端资源不属于完整离线承诺，生产发布单独安排。

## 原生桌面版立项（2026-11-22）

新增 [ADESK-EPIC-005 原生桌面版与本地运行时](epics/ADESK-EPIC-005.md)，首版目标是 macOS 与 Windows 的 Tauri 安装版。范围按安装启动、工作区迁移、升级卸载三个故事拆开，先完成用户可见边界和真实设备验收口径，再决定实现排期。

- [ADESK-US-010 Tauri 安装版与首次启动](stories/platform/ADESK-US-010-tauri-install-and-launch.md) 负责安装包、独立启动、离线核心外壳和最小权限。
- [ADESK-US-011 Tauri 本地工作区与显式迁移](stories/platform/ADESK-US-011-tauri-local-workspace-migration.md) 负责应用数据目录、备份迁移、原子恢复和浏览器工作区隔离。
- [ADESK-US-012 Tauri 升级、卸载与故障恢复](stories/platform/ADESK-US-012-tauri-update-and-uninstall.md) 负责手动升级、迁移失败、卸载保留和重装恢复。

浏览器版与 PWA 继续按现有故事验收。Tauri 真实设备安装、数据目录和生命周期证据不能由浏览器冒烟替代。macOS 隔离候选已覆盖核心工作区和生命周期；Windows x64 已生成补上卸载数据保护的双版本候选，尚未实机验收。剩余缺口见 [EPIC-005 当前验收结论](epics/ADESK-EPIC-005.md#当前验收结论2026-12-14)与 [2026-12-06 的逐故事缺口](epics/ADESK-EPIC-005.md#2026-12-06-验收结论)。

## 浏览器会话连续性（2026-11-21）

[ADESK-US-128 浏览器关闭后恢复工作区](stories/desktop/ADESK-US-128-browser-session-restore.md) 已完成。持久浏览器上下文已验证最近活跃标签页、恢复权竞争、持久快照、显式关闭窗口、损坏快照和单窗口失败恢复。

## Finder 仿真与本地邮件分享（2026-11-20）

[ADESK-US-129 Finder 仿真文件操作、虚拟列表与本地邮件分享](stories/desktop/ADESK-US-129-finder-parity-and-mail.md)已完成本地正式构建验收。文件和文件夹支持拖动移动、Option/Alt 拖动复制、剪切粘贴、多选、列表和分栏虚拟滚动、列宽调整；Finder Share 复用本地 Mail 草稿能力，真实远程邮件收发仍未接入。

应用按需运行（US-206）之后，验证桌面冷启动、浮层首次打开与同页重开。见[ADESK-US-130 桌面冷启动与首次使用时加载](stories/desktop/ADESK-US-130-desktop-on-demand.md)。

## 文件简介与打开方式（2026-11-24）

[ADESK-US-212 文件简介与打开方式](stories/desktop/ADESK-US-212-file-info-and-open-with.md) 已关闭：右键与 ⌘I 的「显示简介」面板、扩展名级默认打开方式（Change All 与 Always Open With）、Safari 打开本地 html（沙盒框）与 Preview 按页渲染 PDF（pdf.js）。决策见 D-28。

## GitHub 开发工作台（2026-11-21）

[ADESK-US-209 GitHub 应用与 OPFS Git 工作区](stories/application/ADESK-US-209-github-opfs-workbench.md) 已完成范围评审和阶段 A～C 验收。实现包括 GitHub Desktop 形态入口、独立 OPFS Git 工作区、Git Worker、OAuth / PAT、GitHub API 远端操作、冲突处理和正式 Chromium 冒烟。本故事不与 Finder 虚拟磁盘自动同步，也不承诺跨设备恢复。证据见 [US-209-evidence.md](stories/application/ADESK-US-209-evidence.md)。

## 远程应用仿真与调度

[ADESK-US-210 远程目标登记、能力声明与连接会话](stories/application/ADESK-US-210-remote-app-simulation-and-scheduling.md) 已开始目标登记开发，归入 [ADESK-EPIC-006](epics/ADESK-EPIC-006.md)。US-210 只负责目标登记、能力与连接；Finder、网络应用和通用调度留待后续阶段。该故事是产品未来扩大使用范围的立项入口，当前浏览器版和 PWA 不提供远程执行能力。

同一 Epic 下新立项 [ADESK-US-213 远程编码客户端](stories/application/ADESK-US-213-remote-coding-client.md)（连接远程目标上的 agent 网关，聊天式界面与实时状态）、[ADESK-US-214 工作区未提交变更回显与提交清理](stories/application/ADESK-US-214-working-tree-overlay-sync.md)（git 同步之外的未提交 overlay 同步）与 [ADESK-US-215 远程终端](stories/application/ADESK-US-215-remote-terminal.md)（Terminal 连接远程目标执行命令）。三者都先经阶段 A 在本机端到端验证，再接入远程目标；排序上 213 先于 214/215，214 的阶段 C 依赖 Aiao Code 侧 [US-413](../../apps/aiao-vscode/requirements/stories/US-413-remote-code-echo.md) 的回显注入。低延迟按各故事 AC 的测量口径验收（见 US-213 AC#13～#16、US-214 AC#11/#12、US-215 AC#6/#7 与 US-413 的延迟行）。可行性研究见 [远程编码客户端可行性研究](plans/remote-coding-client-feasibility.md)。后续 [ADESK-US-217 cladue 设置与退出](stories/application/ADESK-US-217-cladue-settings-and-quit.md) 把本地 / 远程项目配置收进设置弹窗并提供退出入口，依赖 US-213 的客户端界面，不影响 213/214/215 的验收顺序。

## 扩大使用范围的条件

扩大使用范围前，仍需完整文件工作流、备份恢复、保存失败与配额边界、明确的浏览器支持矩阵、升级与回滚边界。TextEdit 文档工作流、Finder 文件管理、完整备份和存储故障恢复已由 ADESK-US-109～111 完成；后续应用目录和运行能力按自动完成计划逐项立项和验收，原方向见[后续方向](future-requirements.md)。

新方向先补具体场景、验收范围和对冒烟的影响，再立故事。改变产品边界时同步更新[决策](decisions.md)。

[ADESK-US-208 Aiao Code 文件复制与嵌入边界](stories/application/ADESK-US-208-aiao-code-file-copy.md) 已完成本地正式构建自动验收：单文件和项目归档显式复制、嵌入目录输入与登录限制；两个存储域独立，单次 512 KiB，真实账号与线上发布单列。

A06 已建立[逐应用台账](plans/2026-11-17-builtin-workflows.md)，[US-114 内置内容复制与打印](stories/desktop/ADESK-US-114-content-actions.md)已完成，继续处理草稿保护及其余主要任务。

[US-115 提醒事项草稿保护](stories/desktop/ADESK-US-115-reminder-drafts.md)已完成：失败保留输入、稳定 ID 重试、关闭等待及五组关联回归通过；继续 Notes 等其余写入流程。

[US-116 备忘录编辑保护](stories/desktop/ADESK-US-116-note-drafts.md)已完成：保存失败、导航等待、并发冲突、副本恢复与六组正式构建回归通过。

[US-117 本地会话与草稿保护](stories/desktop/ADESK-US-117-local-messages.md)已完成自动验收；真实远程通讯仍未接入。

[US-118 本地邮件草稿](stories/desktop/ADESK-US-118-local-mail-drafts.md)已完成自动验收，真实邮件收发仍未接入。

[US-119 日历事件草稿](stories/desktop/ADESK-US-119-calendar-drafts.md)已完成自动验收，严格日期/时间校验、失败重试、关闭等待、并发冲突和保存副本均有正式构建证据；远程日历账号、邀请和同步仍未接入。

[US-120 联系人搜索与本地编辑](stories/desktop/ADESK-US-120-contacts-workflow.md)已完成自动验收：搜索、非法草稿保留、真实 SQLite 创建/更新/删除与冲突保护均有正式构建证据；远程联系人账号、电话、消息和邮件发送仍未接入。

[US-121 备忘录置顶与取消置顶](stories/desktop/ADESK-US-121-notes-pin.md)已完成自动验收：工具栏、File 菜单和右键菜单切换 Pin/Unpin，真实 SQLite 持久化与置顶优先排序均有正式构建证据。

[US-122 提醒事项列表筛选与动态统计](stories/desktop/ADESK-US-122-reminder-filters.md)已完成自动验收：五个本地列表动态统计、筛选、Flag/Unflag 持久化和 `flagged` schema 迁移均有正式构建证据。

[US-123 备忘录新建文件夹](stories/desktop/ADESK-US-123-notes-folders.md)已完成自动验收：用户文件夹真实 SQLite 持久化、自定义目录中新建笔记、重复名称拒绝和刷新恢复均有正式构建证据。

[US-124 Freeform 笔迹保存与失败保护](stories/desktop/ADESK-US-124-freeform-workflow.md)已完成自动验收：笔迹持久化、INSERT/DELETE 失败保留、Retry 恢复和刷新恢复均有正式构建证据。

[US-125 Stocks 本地搜索与演示数据声明](stories/desktop/ADESK-US-125-stocks-search-and-demo-data.md)已完成自动验收：本地自选股支持代码和公司名搜索、空结果与清空恢复，页面明确标出无实时行情源；实时行情、交易和远程同步仍未接入。

[US-126 Font Book 字体族搜索](stories/desktop/ADESK-US-126-fontbook-search.md)已完成自动验收：本地字体族支持名称搜索、空结果和清空恢复，筛选后的字体标题与示例文字保持一致；系统字体安装、删除和冲突管理仍未接入。

[US-127 Settings 分区搜索](stories/desktop/ADESK-US-127-settings-search.md)已完成自动验收：本地设置分区支持名称搜索、空结果、清空恢复和面板联动；各面板完整系统 API、远程账号、权限中心和跨设备同步仍未接入。A06 剩余项见[逐应用台账](plans/2026-11-17-builtin-workflows.md)。

## Git 工作区增量（2026-11-22）

[ADESK-US-211 终端、GitHub Desktop 与 Aiao Code 共用仓库](stories/application/ADESK-US-211-git-terminal-workspace.md) 在 US-209 之上增加终端 Git、按目录打开与拖放、远端配置，以及跨源编辑器保存回原仓库。验收先核对本地历史和暂存区，再验证远端分支读回，最后验证跨源窗口保存与重开。[2026-11-23 验收记录](evidence/2026-11-23/git-workspace.md)

## 界面多语言增量（2026-11-26）

[ADESK-US-132 界面多语言（跟随系统 + 语言与地区切换）](stories/desktop/ADESK-US-132-desktop-i18n.md) 基于仓库已交付的 rxdb:US-911 运行时接入中英双语：中文系统自动中文、其余回退英文，「语言与地区」分区即时切换并持久化，跨标签页跟随；设置分区名与搜索本地化。三个阶段依次交付：框架接线与设置面（阶段 1）、内置应用与错误消息（阶段 2）、旧库升级账本与体积收口（阶段 3），2026-12-01 全部关闭。方案见 [plans/2026-11-24-desktop-i18n.md](plans/2026-11-24-desktop-i18n.md)。
