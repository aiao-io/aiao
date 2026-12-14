# Aiao Desktop 状态总览

2026-12-14 更新。当前 57 条 Done、8 条 In Progress、1 条 In Review、0 条 Backlog。故事 YAML 记录状态，验收台账记录验证结果。浏览器范围沿用桌面 Chrome，安装版按对应平台故事验收。[浏览器范围](decisions.md#d-19只验收桌面-chrome) · [验收台账](verification-report.md)

2026-11-16 新增 PWA 安装、离线桌面与版本更新的本地正式构建验收已完成（US-009），[证据](evidence/2026-11-16/pwa.md)与既有线上发布分开记录；本次没有生产发布。

## 状态汇总

| 状态           | 数量 |
| -------------- | ---- |
| ✅ Done        | 57   |
| 🚧 In Progress | 8    |
| 👀 In Review   | 1    |
| 📝 Backlog     | 0    |
| 🚫 Blocked     | 0    |
| **合计**       | 66   |

## 自动完成计划

A01～A06 已归档。内置应用的 66 组 Chromium 冒烟和产品 `verify` 通过。网页完整复跑通过 2821 项单测，行覆盖率 95.47%。Aiao Code 工作台拖拽已在后续全仓串行执行中通过。该轮发现的 OPFS 打开回归已修复，React、Vue 在 Chromium 上均复验通过。整仓串行门禁已于 2026-12-04 全绿并归档（59m32s，462 任务 0 失败，GATE_EXIT=0；冒烟 67 组全过）。[门禁归档](evidence/2026-12-04/full-gate.json)[逐应用台账](plans/2026-11-17-builtin-workflows.md) · [产品门禁汇总](evidence/2026-12-03/product-verification-builtin-workflows.json) · [OPFS 定向复验](evidence/2026-12-03/opfs-open-contention-regression.json)

A07 已完成三框架、消费者回归与堆测量。首次工作区通过跨标签页、中断、已有数据保留和复制日期验证。2026-12-04 独立复测当前产物冷启动 P95 为 2988 ms，3000 ms 门槛达成，A07 关闭。A08 全量门禁已通过、A09 逐项复核完成；自动完成计划关闭。剩余为用户/设备门控项（Tauri 拍板与签名、VoiceOver、双机局域网、生产发布放行等，见[自动完成计划](plans/2026-11-17-autonomous-completion.md)的外部条件登记）。[兼容性与性能样本](evidence/2026-12-03/initial-workspace-browser-compatibility.json) · [独立复测](evidence/2026-12-04/launch-latency.json) · [自动完成计划](plans/2026-11-17-autonomous-completion.md)

将普通种子文件也改为每四个共用一次事务的两次试验中，冷启动中位数分别从 5886 ms 升至 6235 ms、从 6012 ms 升至 6280 ms，已撤回该试验。[初始卷样本](evidence/2026-12-03/initial-volume-file-batch-trial.json)

2026-12-05 在 macOS arm64 上复验当前隔离候选：只读磁盘映像复制安装、宿主进程禁网下首次初始化、首启中断后重试与重开均通过；本机 Chromium 网关回归 10/10（含真实 Docker PTY）。不替代整机断网、正式签名包、Windows 或双机验收。见[本机复验](evidence/2026-12-05/README.md)。

## 进行中（8 条）

- [ADESK-US-210 远程目标登记、能力声明与连接会话](stories/application/ADESK-US-210-remote-app-simulation-and-scheduling.md)：登记授权目标、能力声明与连接会话，供远程应用共用。
- [ADESK-US-213 远程编码客户端](stories/application/ADESK-US-213-remote-coding-client.md)已通过本机阶段 A。跨机连接和断线追赶继续验收。[阶段 A 回归](evidence/2026-12-02/coding-stage-a.txt)

- [ADESK-US-214 工作区未提交变更回显与提交清理](stories/application/ADESK-US-214-working-tree-overlay-sync.md)已验证工作树配对、实时增量刷新、本地 RxDB 持久化、内容校验和备份隔离。已用真实 Git 裸库验证双向提交清理，并验证未推送提交会更新登记基线、保留待交接变更。最近一组本机 30 次 P95 上界为 130 ms。真实网关宿主页端到端验收已通过（AC#9 回显进 Aiao Code 文件树与编辑器、watch 增量、AC#10 超 512 KiB 拒收并提示、AC#6 两端各改的冲突裁决界面保留双方），局域网采样与跨机回显待按 [LAN 验收套件](plans/lan-acceptance-kit.md) 执行（本机生产拓扑冒烟已通过，含延迟采样 overlay 段 P95 74.48 ms）。[配对实测](evidence/2026-12-02/overlay-pairing.txt) · [宿主页端到端](../gateway/browser/overlay-host/echo.spec.mjs) · [手动 Pull 后清理、克隆与未推送范围（AC#14、AC#17）](evidence/2026-12-05/overlay-commit-cleanup-dual-build.json)

- [ADESK-US-010 Tauri 安装版与首次启动](stories/platform/ADESK-US-010-tauri-install-and-launch.md)：2026-12-14 新增引擎矩阵自检，AC#8 的 macOS WKWebView 半边已逐项取证，并按 [D-34](decisions.md#d-34安装版的外部链接下载与网页内嵌) 补齐自检查出的新窗口与下载静默失败，并让 Safari 在不支持 `credentialless` 时如实提示；Windows WebView2 半边待 CI 与实机。[自检报告](evidence/2026-12-14/macos-engine-check.json) · 此前已验证 macOS arm64 候选磁盘映像安装、空工作区启动、退出、安装清单及首次启动中断恢复。主进程禁网时空卷也能完成初始化；本地 Shell 缺少共享内存及远程终端无目标均有可操作提示。[运行时边界](evidence/2026-12-05/macos-native-host-boundary.json) · 在系统 Finder 同名确认框停止后，旧版仍能重开。Finder 向空目录安装已在实际写入后中断并重试成功；整机断网、正式发布与 Windows 实机继续验收。覆盖开始后中断已实测，但 Finder 未保留旧版，见 US-012。[新装中断与重试](evidence/2026-12-05/macos-finder-fresh-copy-interrupted.json) · [当前 Mac 离线候选](evidence/2026-12-06/macos-offline-kit-inactive-window-candidate.json) · [当前 Windows 双版本候选](evidence/2026-12-06/windows-native-current-startup-candidate-pair.json) · [Finder 取消](evidence/2026-12-05/macos-finder-replacement-cancel.json) · [候选映像实测](evidence/2026-12-03/native-manual-update.json) · [启动中断重试](evidence/2026-12-03/native-first-start-interrupted.json) · [禁网初始化实测](evidence/2026-12-03/native-network-denied-init.json)

- [ADESK-US-011 Tauri 本地工作区与显式迁移](stories/platform/ADESK-US-011-tauri-local-workspace-migration.md)：macOS 隔离候选通过系统 Open 面板导入 Chromium 备份并在退出重开后读回；同一代候选也已通过系统 Save 面板导出、取消与 Chromium 回读。[原生导出验证](evidence/2026-12-05/macos-native-backup-export-return.json)已在该候选复验低空间、写权限拒绝和导入途中强杀：原工作区保留，修复或重开后可重试并读回。另由系统文件面板实测四种异常备份均在确认前被拒绝，原数据重开后不变。同机 Chromium 与安装版各自写入后重开，文件和偏好仅在各自工作区保留。正式签名包和 Windows 实机仍待验收。[双向隔离](evidence/2026-12-05/macos-browser-workspace-isolation.json) · [坏备份验证](evidence/2026-12-05/macos-invalid-backup-native-panel.json) · [当前 Mac 候选导入实测](evidence/2026-12-06/macos-current-browser-native-import.json) · [Open 面板实测](evidence/2026-12-02/native-workspace-open-panel.json) · [低空间](evidence/2026-12-05/macos-workspace-import-retry.json) · [写权限](evidence/2026-12-05/macos-workspace-import-permission.json) · [强杀与清理](evidence/2026-12-05/macos-workspace-import-interrupted.json)

- [ADESK-US-012 Tauri 升级、卸载与故障恢复](stories/platform/ADESK-US-012-tauri-update-and-uninstall.md)已在 macOS 隔离候选验证原生退出、迁移失败与实际杀进程后的恢复、保留工作区重装。磁盘工具提供手动更新与卸载准备，已实测存储协商、保留数据重装和显式恢复，以及明确删除后重装为全新工作区。保留工作区恢复失败时原数据不变，解除登记库故障后可在同一窗口重试并读回。[恢复失败与重试](evidence/2026-12-05/macos-retained-workspace-retry.json) · [回环坏包拒绝、正确包重试和更新退出协商](evidence/2026-12-05/macos-update-rejection-and-exit.json)已验证。回环 HTTPS 演练已从 `0.1.0` 实际下载、验签并手动替换到 `0.1.1`，原文稿及深色设置可读回；系统 Finder 同名确认框取消不会改变旧版和工作区。分开验证了暂存复制已写入后的强杀：旧版可重开，清理残件重试后新版可读同一原稿。[暂存中断与重试](evidence/2026-12-05/macos-staged-replacement-interrupted.json) · [回环升级演练](evidence/2026-12-05/macos-update-rehearsal.json) · [系统取消与偏好复验](evidence/2026-12-05/macos-finder-replacement-cancel.json)。[Finder 覆盖开始后中断](evidence/2026-12-05/macos-finder-replacement-interrupted.json)时原安装目录未保留旧版，从同一 DMG 经手工重装 `0.1.1` 可读回原工作区。另用 [Finder 暂存复制故障对照](evidence/2026-12-05/macos-finder-staged-copy-retry.json)验证旧版保留及原工作区读回；待用正式签名安装器复验，并验收官方更新源及 Windows 实机。[迁移中断](evidence/2026-12-03/native-workspace-upgrade-interrupted.json) · [保留数据重装](evidence/2026-12-03/native-uninstall-reinstall.json) · [卸载选项](evidence/2026-12-03/native-uninstall-choice.json) · [显式恢复](evidence/2026-12-03/native-retained-workspace-recovery.json) · [删除后重装](evidence/2026-12-03/native-installed-erase-reinstall.json)

- 正式 Chromium 桌面通过本机 Docker 隔离 PTY 验证了目标区分、输入输出、缩放、中断、断线追赶和网关重启。网关进程退出后旧 PTY 被回收，桌面可在原地址重新配对。本机各采样 30 次，按键回显与命令输出 P95 均低于 200 ms。异机连接与局域网延迟继续验收。[ADESK-US-215 远程终端](stories/application/ADESK-US-215-remote-terminal.md) · [实测](plans/ADESK-US-215-evidence.md)

- [ADESK-US-219 远程文件管理：浏览、操作与复制](stories/application/ADESK-US-219-remote-files.md)：2026-12-14 按设计稿 Q1～Q8 拍板立项（[D-35](decisions.md#d-35远程文件管理的协议与授权边界)），独立内置应用「远程文件」，索引走网关游标 + 本地 RxDB；阶段 A（本机档）2026-12-14 通过 AC#1～AC#9（[证据](evidence/2026-12-14/remote-files-local-browser.json)），阶段 B 的上传、整理、未授权目标提示与断线补齐已实现并通过本机档回归（[证据](evidence/2026-12-14/remote-files-stage-b-local-browser.json)），局域网档与确认卡延迟待两机取证。

## 待评审（1 条）

- [ADESK-US-108 无障碍：读屏与纯键盘路径](stories/desktop/ADESK-US-108-accessibility.md)：VoiceOver V01～V14 实际播报验收按用户要求延期，AC#6 保持未验收。

## 按 Epic 索引

### ADESK-EPIC-001 产品工程结构

- ✅ [ADESK-US-001 产品根目录与多应用拆分](stories/platform/ADESK-US-001-product-root.md)
- ✅ [ADESK-US-002 本地开发入口与开发导航](stories/platform/ADESK-US-002-local-dev-dashboard.md)
- ✅ [ADESK-US-003 一键发布到 Cloudflare Pages](stories/platform/ADESK-US-003-cloudflare-pages-deploy.md)
- ✅ [ADESK-US-004 绑定自定义域名与同站托管](stories/platform/ADESK-US-004-custom-domain.md)
- ✅ [ADESK-US-005 Chrome 与窄屏验收](stories/platform/ADESK-US-005-cross-browser-smoke.md)
- ✅ [ADESK-US-006 web 单测覆盖率门槛](stories/platform/ADESK-US-006-web-test-coverage-gate.md)
- ✅ [ADESK-US-007 外网内容来源与隐私说明](stories/platform/ADESK-US-007-external-content-disclosure.md)
- ✅ [ADESK-US-008 冒烟套件化](stories/platform/ADESK-US-008-smoke-suite.md)

- ✅ [ADESK-US-009 PWA 安装与离线桌面](stories/platform/ADESK-US-009-pwa.md)
- ✅ [ADESK-US-013 首屏与开机连库字节门禁](stories/platform/ADESK-US-013-first-load-byte-gate.md)

### ADESK-EPIC-002 macOS 风格桌面

- ✅ [ADESK-US-101 桌面外壳与内置应用基线](stories/desktop/ADESK-US-101-desktop-shell-baseline.md)
- ✅ [ADESK-US-102 本地数据与真实磁盘](stories/desktop/ADESK-US-102-local-data-and-real-disk.md)
- ✅ [ADESK-US-103 内置游戏「几猫3A大作」](stories/desktop/ADESK-US-103-saltline-game.md)
- ✅ [ADESK-US-104 窗口布局跨刷新保留](stories/desktop/ADESK-US-104-window-layout-persistence.md)
- ✅ [ADESK-US-105 多标签页实时互通](stories/desktop/ADESK-US-105-multi-tab-sync.md)
- ✅ [ADESK-US-106 旧库升级路径](stories/desktop/ADESK-US-106-database-upgrade-path.md)
- ✅ [ADESK-US-107 外壳交互验收补齐](stories/desktop/ADESK-US-107-shell-interaction-coverage.md)
- 👀 [ADESK-US-108 无障碍：读屏与纯键盘路径](stories/desktop/ADESK-US-108-accessibility.md)

- ✅ [ADESK-US-109 文档保存、冲突与未保存内容保护](stories/desktop/ADESK-US-109-document-workflow.md)

- ✅ [ADESK-US-110 Finder 文件管理与废纸篓恢复](stories/desktop/ADESK-US-110-file-management.md)
- ✅ [ADESK-US-111 完整备份恢复与存储健康](stories/desktop/ADESK-US-111-backup-and-storage-health.md)

- ✅ [ADESK-US-112 应用运行状态与隐藏资源管理](stories/desktop/ADESK-US-112-runtime-activity.md)

- ✅ [ADESK-US-113 本地壁纸与天气地图的真实网络状态](stories/desktop/ADESK-US-113-offline-resources.md)

- ✅ [ADESK-US-114 内置内容复制与打印](stories/desktop/ADESK-US-114-content-actions.md)

- ✅ [ADESK-US-115 提醒事项草稿与写入失败保护](stories/desktop/ADESK-US-115-reminder-drafts.md)

- ✅ [ADESK-US-116 备忘录保存与编辑内容保护](stories/desktop/ADESK-US-116-note-drafts.md)

- ✅ [ADESK-US-117 本地会话草稿保护与通讯范围说明](stories/desktop/ADESK-US-117-local-messages.md)

- ✅ [ADESK-US-118 本地邮件草稿保存与失败保护](stories/desktop/ADESK-US-118-local-mail-drafts.md)
- ✅ [ADESK-US-119 日历事件草稿与失败保护](stories/desktop/ADESK-US-119-calendar-drafts.md)
- ✅ [ADESK-US-120 联系人搜索与本地编辑流程](stories/desktop/ADESK-US-120-contacts-workflow.md)
- ✅ [ADESK-US-121 备忘录置顶与取消置顶](stories/desktop/ADESK-US-121-notes-pin.md)
- ✅ [ADESK-US-122 提醒事项列表筛选与动态统计](stories/desktop/ADESK-US-122-reminder-filters.md)
- ✅ [ADESK-US-123 备忘录新建文件夹](stories/desktop/ADESK-US-123-notes-folders.md)
- ✅ [ADESK-US-124 Freeform 笔迹保存与失败保护](stories/desktop/ADESK-US-124-freeform-workflow.md)
- ✅ [ADESK-US-125 Stocks 本地搜索与演示数据声明](stories/desktop/ADESK-US-125-stocks-search-and-demo-data.md)
- ✅ [ADESK-US-126 Font Book 字体族搜索](stories/desktop/ADESK-US-126-fontbook-search.md)
- ✅ [ADESK-US-127 Settings 分区搜索](stories/desktop/ADESK-US-127-settings-search.md)
- ✅ [ADESK-US-128 浏览器关闭后恢复工作区](stories/desktop/ADESK-US-128-browser-session-restore.md)
- ✅ [ADESK-US-129 Finder 仿真文件操作、虚拟列表与本地邮件分享](stories/desktop/ADESK-US-129-finder-parity-and-mail.md)
- ✅ [ADESK-US-130 桌面冷启动与首次使用时加载](stories/desktop/ADESK-US-130-desktop-on-demand.md)
- ✅ [ADESK-US-131 设置里的退出与重置本地数据](stories/desktop/ADESK-US-131-settings-sign-out-data-reset.md)
- ✅ [ADESK-US-133 本地模型聊天](stories/desktop/ADESK-US-133-local-chat.md)
- ✅ [ADESK-US-140 博客离线选刊（已下线）](stories/desktop/ADESK-US-140-blog-reader.md)
- ✅ [ADESK-US-132 界面多语言（跟随系统 + 语言与地区切换）](stories/desktop/ADESK-US-132-desktop-i18n.md)
- ✅ [ADESK-US-212 文件简介与打开方式](stories/desktop/ADESK-US-212-file-info-and-open-with.md)
- ✅ [ADESK-US-216 桌面小组件管理](stories/desktop/ADESK-US-216-desktop-widgets.md)

### ADESK-EPIC-003 应用体系与集成应用

- ✅ [ADESK-US-201 应用体系与统一登记表](stories/application/ADESK-US-201-application-system.md)
- ✅ [ADESK-US-202 集成应用的运行宿主](stories/application/ADESK-US-202-integrated-app-runtime.md)
- ✅ [ADESK-US-203 接入 Aiao Code](stories/application/ADESK-US-203-aiao-code.md)
- ✅ [ADESK-US-204 透明窗口与窗口接口](stories/application/ADESK-US-204-transparent-window.md)
- ✅ [ADESK-US-205 Applications 目录、预装应用与 Dock 管理](stories/application/ADESK-US-205-application-management.md)
- ✅ [ADESK-US-206 应用懒加载与统一系统能力](stories/application/ADESK-US-206-lazy-app-runtime-and-host-capabilities.md)

- ✅ [ADESK-US-207 运营批准应用目录与版本管理](stories/application/ADESK-US-207-approved-app-catalog.md)

- ✅ [ADESK-US-208 Aiao Code 文件复制与嵌入边界](stories/application/ADESK-US-208-aiao-code-file-copy.md)

### ADESK-EPIC-004 GitHub 开发工作台

- ✅ [ADESK-US-209 GitHub 应用与 OPFS Git 工作区](stories/application/ADESK-US-209-github-opfs-workbench.md)

- ✅ [ADESK-US-211 终端、GitHub Desktop 与 Aiao Code 共用仓库](stories/application/ADESK-US-211-git-terminal-workspace.md)

### ADESK-EPIC-005 原生桌面版与本地运行时

- 🚧 [ADESK-US-010 Tauri 安装版与首次启动](stories/platform/ADESK-US-010-tauri-install-and-launch.md)
- 🚧 [ADESK-US-011 Tauri 本地工作区与显式迁移](stories/platform/ADESK-US-011-tauri-local-workspace-migration.md)
- 🚧 [ADESK-US-012 Tauri 升级、卸载与故障恢复](stories/platform/ADESK-US-012-tauri-update-and-uninstall.md)

### ADESK-EPIC-006 远程应用仿真与调度

- 🚧 [ADESK-US-210 远程目标登记、能力声明与连接会话](stories/application/ADESK-US-210-remote-app-simulation-and-scheduling.md)
- 🚧 [ADESK-US-213 远程编码客户端](stories/application/ADESK-US-213-remote-coding-client.md)
- 🚧 [ADESK-US-214 工作区未提交变更回显与提交清理](stories/application/ADESK-US-214-working-tree-overlay-sync.md)
- 🚧 [ADESK-US-215 远程终端](stories/application/ADESK-US-215-remote-terminal.md)
- ✅ [ADESK-US-217 cladue 设置与退出](stories/application/ADESK-US-217-cladue-settings-and-quit.md)
- ✅ [ADESK-US-218 cladue 记住配对](stories/application/ADESK-US-218-cladue-remember-pairing.md)
- 🚧 [ADESK-US-219 远程文件管理：浏览、操作与复制](stories/application/ADESK-US-219-remote-files.md)
