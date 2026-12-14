---
id: ADESK-EPIC-005
status: In Progress
startDate: 2026-12-02
targetDate: TBD
owner: jimmy
---

# 原生桌面版与本地运行时

## 愿景

让用户像使用普通桌面软件一样安装、启动和升级 Aiao Desktop。安装版使用 Tauri 承载现有桌面体验，在受支持的 macOS 与 Windows 设备上提供独立窗口、稳定的本地数据目录和可恢复的版本生命周期。

## 为什么单列一个 Epic

浏览器版和 Tauri 安装版的启动入口、数据位置、操作系统权限、安装包交付和真实设备验收边界不同。PWA 安装不能替代原生安装版，也不能把浏览器 Origin 下的数据默认为安装版数据。单独管理这些差异，才能保证用户知道当前使用的版本、数据位置和迁移方式。

## 目标

- [ ] 用户可以在受支持的 macOS 与 Windows 设备上安装并独立启动 Aiao Desktop（[ADESK-US-010](../stories/platform/ADESK-US-010-tauri-install-and-launch.md)）
- [ ] 用户可以把已有浏览器工作区显式迁移到安装版，并在安装版中继续处理本地文件和应用数据（[ADESK-US-011](../stories/platform/ADESK-US-011-tauri-local-workspace-migration.md)）
- [ ] 用户升级或卸载安装版时不会因版本失败或默认操作丢失本地数据（[ADESK-US-012](../stories/platform/ADESK-US-012-tauri-update-and-uninstall.md)）

## 当前验收结论（2026-12-14）

**引擎矩阵自检（US-010 AC#8）的 macOS 半边已取证。** 安装包内置自检模式，在 WKWebView 上逐项记录 42 项能力：剪贴板读取会弹系统粘贴确认并卡住页面，`blob:` 的 `fetch` 失败，指针锁定与 `credentialless` 不支持。修复前同一自检查出新窗口与下载两处静默失败、Safari 内嵌依赖的 `credentialless` 不受支持，已按 [D-34](../decisions.md#d-34安装版的外部链接下载与网页内嵌) 补齐并在最终轮验证下载落盘。Windows WebView2 半边待 CI 与实机。[验收记录](../plans/ADESK-US-010-evidence.md) · [最终报告](../evidence/2026-12-14/macos-engine-check.json)

## 2026-12-06 验收结论

[同步后的原生回归](../evidence/2026-12-06/picker-import-native-recheck.json)：Tauri 适配器类型检查通过，一致性 765 通过、9 跳过，Rust 宿主 25/25。重新核对了 Mac 空 HOME 与 Windows ZIP 摘要；没有执行整机断网或 Windows 安装。两处浏览器夹具修复不改变原生安装候选。

**三个故事都还在验收中。** [合入原生拖放后的自动门禁](../evidence/2026-12-06/post-f84bcf24a-targeted-verification.json)通过：Rust 宿主 25/25、发行验签集成 18/18；拖放单测不等于系统拖放。本轮[交接只读复验](../evidence/2026-12-06/epic-005-handoff-after-preview-merge.json)再次通过 Tauri 工具 104/104、Mac 候选签名及空 HOME、Windows ZIP 传输摘要。Mac 未开始断网轮次；Windows 未运行安装器。正式安装包、签名、公证和官方 HTTPS 更新源仍未验收。

| 故事                    | 本轮已确认                                                                                                                                                                       | 仍缺实测                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| US-010 安装与首次启动   | Mac `0.1.2` 候选修复后台白窗；本机离线套件验签通过，测试 HOME 保持为空。Windows x64 安装器摘要与解包字节已核对。                                                                 | 这台 Mac 整机断网首启、退出和重开；Windows 实机安装、WebView2、离线及失败重试。 |
| US-011 本地工作区与迁移 | [Mac `0.1.2` 已从系统选包面板导入真实 Chromium 导出](../evidence/2026-12-06/macos-current-browser-native-import.json)，退出重开后读回文稿、备忘录和深色设置。                    | Windows 实机导入、持久化及故障恢复；两平台正式安装包复验。                      |
| US-012 升级、卸载与恢复 | Mac 真实旧库跨 schema 升级后两次界面读回并正常退出。[Windows 离线 ZIP](../evidence/2026-12-06/windows-native-acceptance-transfer.json)已核对同／跨 schema 安装器与独立故障夹具。 | Windows 实机升级、卸载与恢复；两平台正式安装包和官方更新源复验。                |

按[剩余验收顺序](#剩余验收顺序)执行：Mac 离线只用当前机器，由人在本机断开实际网络并完成两轮界面操作。用于实机交接的原生包仍绑定原包摘要；后续 Web 候选即使通过浏览器门禁，也不替代这些原生验收。

**新版原生拖出单独验收。** 预留 Mac 离线包（`97bf5d1b4`）和 Windows 生命周期交接包（`2e67cc95f`）均早于原生拖出实现 `0b2ab3a6a`，继续用于各自已锁定的场景，不用于验收新增能力。[Mac 新候选](../evidence/2026-12-06/macos-native-drag-candidate.json)已构建、通过完整性及内嵌拖出模块校验，并另备空 HOME。[Windows x64 新候选](../evidence/2026-12-06/windows-native-drag-candidate.json)已核对 NSIS 安装器、解包 x64 应用、拖出 IPC 标识和同一 Web 的按需拖出模块；未签名、未在 Windows 运行，旧交接 ZIP 摘要不变。按 [macOS Finder／Windows 文件资源管理器清单](../plans/native-file-drag-acceptance.md) 验收复制出的真实文件、取消和窗口内拖放；两平台尚未通过。 [Mac 拖出交接预检](../evidence/2026-12-06/macos-native-drag-handoff-gate.json)已用真实候选确认签名、指纹和空 HOME；错误摘要及本机锁屏均拒绝启动，离线候选的独立空 HOME 不受影响。 [Mac 界面复验](../evidence/2026-12-06/macos-native-drag-ui-attempt.json)随后在解锁会话使用新的独立 HOME 启动，已从系统文件面板导入、读回文稿并正常退出；外拖未落盘，同工具的窗口内移动对照也未发生，不能归因产品或计为通过。下一轮在同一台 Mac 用实际鼠标操作。

## 验收进度（2026-12-05）

| 故事                                                         | macOS arm64 隔离候选已实测                                                                                                                                                                                                                                                                                                                                                                                                                                          | 仍需取证                                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [US-010 安装与首次启动](../plans/ADESK-US-010-evidence.md)   | Finder 新装、复制中断后重试、空工作区启动、退出重开。宿主禁网仍能初始化；本地 Shell 缺少共享内存时提示改用 Chrome。                                                                                                                                                                                                                                                                                                                                                 | macOS 整机断网首启；正式发行物、签名与公证；Windows 安装、离线启动、重开和中断重试。 |
| [US-011 本地工作区与迁移](../plans/ADESK-US-011-evidence.md) | 浏览器与原生工作区双向隔离、系统选包迁移、退出重开；坏包、低空间、权限拒绝、导入途中强杀均未改动原工作区。[保持低空间或写权限故障时重开](../evidence/2026-12-05/macos-workspace-import-fault-reopen.json)仍可读原稿，修复后重试导入可读备份。                                                                                                                                                                                                                       | Windows 原生迁移、持久化和故障恢复；正式安装包复验。                                 |
| [US-012 升级、卸载与恢复](../plans/ADESK-US-012-evidence.md) | 回环 HTTPS 下载验签、拒收损坏包、升级及[当前候选的原生迁移失败重试](../evidence/2026-12-05/macos-native-legacy-migration-rehearsal.json)；退出前保护草稿；卸载保留或删除工作区、重装和恢复失败后重试；同一工作区只允许一个版本运行。[Finder 暂存中断](../evidence/2026-12-05/macos-finder-staged-copy-retry.json)保留旧版，重试后新旧版都读回原稿；[原地覆盖中断](../evidence/2026-12-05/macos-finder-replacement-interrupted.json)则移除了旧版，只能手工重装恢复。 | 正式安装包复验、官方更新源及 Windows 升级、卸载和恢复。                              |

发布前验签门禁已通过：必须校验安装器字节与签名绑定的版本，验签失败不生成新清单；同一批字节还必须匹配先前平台分发检查批准的摘要，[真实更新验签夹具已覆盖错包和多平台部分失败](../evidence/2026-12-06/native-release-approved-installer-digest.json)。发布页、更新源和安装包地址也与原生端一致，拒绝 URL 片段（包括空 `#`）。[发行地址正反例](../evidence/2026-12-05/native-release-url-contract.json) · [发行前验签证据](../evidence/2026-12-05/native-release-manifest-verification.json)。发布构建缺少 HTTPS 更新源或更新公钥时会在打包前停止；隔离候选仍不启用更新源。[发布配置门禁](../evidence/2026-12-05/native-release-updater-config-gate.json)。格式不合法的更新公钥也会在打包前被拒绝；[双平台参数回归及 macOS 打包反例](../evidence/2026-12-05/native-release-invalid-updater-key.json)已通过。

发布清单现在只写到全新的目录：两份文件先暂存，再一起出现在目标路径；重复生成、旧目录残缺和两次并行生成都不会混用不同验收批次的清单。[夹具回归与命令回执](../evidence/2026-12-06/native-release-manifest-pair.json)。复验时必须比对生成阶段另存的清单组摘要；[真实验签夹具及本机 HTTPS 演练](../evidence/2026-12-06/native-release-readback-manifest-pin.json)中，本地与线上同时换清单也会在联网前拒绝。没有上传或发布。

同一个 Web 发布候选重新打包的 [macOS `0.1.2` 原生回归](../evidence/2026-12-05/macos-current-native-candidate-reopen.json)已通过包内启动、内置计算器、退出与重开；两次 SQLite 快检通过，文件记录与文件体不变。该轮设备仍联网，不抵扣整机离线验收。此后修复了本地候选缺少资源签名的问题：[新版 ad-hoc 候选](../evidence/2026-12-05/macos-candidate-adhoc-integrity.json)完整包校验通过，篡改图标会被拒绝，同一包启动与重开均通过；仍不是正式签名或已公证的发行物。

同一台 Mac 足够验证 macOS 候选，不需要第二台 Mac。[整机断网与安全替换的验证步骤](../plans/macos-native-acceptance-kit.md)可在这台机器执行；断网取证工具已入库；[合并版 `0.1.2` 候选](../evidence/2026-12-05/macos-offline-kit-merged-candidate.json)通过严格包完整性检查，包内有麦克风用途声明和签名授权；联网负例未启动应用，暂存的 HOME 仍为空。此前的 Windows x64 `0.1.1` → `0.1.2` NSIS 候选使用合并前的 Web 产物，解包核对了版本、x64 应用及卸载保护；工作区仍须通过磁盘工具确认删除。[交叉构建与解包检查](../evidence/2026-12-05/windows-native-current-candidate-pair.json)不能代替 [Windows 实机验收](../plans/windows-native-acceptance-kit.md)。

上一轮 [macOS `0.1.2` 离线验收候选](../evidence/2026-12-05/macos-offline-kit-responsive-merge-candidate.json) 使用 `main-63QY7E5C.js`，其包内 JS、CSS 与当前 Web 候选一致。严查整包完整性、原生测试及发行验签均通过；联网负例在启动前拒绝，预留的测试 HOME 仍为空。取另一份独立副本的[原生联网回归](../evidence/2026-12-05/macos-responsive-merge-runtime-reopen.json)已验证存稿、正常退出与重开读回；不抵扣整机断网。此前 [Windows `0.1.1` → `0.1.2` 双版本候选](../evidence/2026-12-05/windows-native-integrated-candidate-pair.json) 使用上一版 `main-GLYI3CWG.js`，只核对了 PE、嵌入字节和卸载保护，未在 Windows 实机运行。

合入 Web 手势修订后，`da1932dd9` 用同一 Web 产物 `main-QRB4QM4E.js` 重新打包。[macOS arm64 `0.1.2`](../evidence/2026-12-05/macos-offline-kit-remote-wheel-candidate.json) 验证了包内 Web 字节和 ad-hoc 签名；联网负例在实际启动前拒绝，暂存 HOME 仍为空。[Windows x64 NSIS `0.1.1` → `0.1.2`](../evidence/2026-12-05/windows-native-remote-wheel-candidate-pair.json) 验证了安装器摘要、双版本应用的 PE 与嵌入字节，以及卸载数据保护的执行顺序。两者都只为该摘要取证，不代表断网、Windows 实机或正式分发验收。

前一合并版 `main-ASH45J62.js` 已重打 [macOS arm64 `0.1.2`](../evidence/2026-12-05/macos-offline-kit-notes-merge-candidate.json)：通过整包 ad-hoc 签名与嵌入 Web 字节核验，取证工具联网时拒绝启动，预留 HOME 未使用。配对的 [Windows x64 `0.1.1` → `0.1.2` 候选](../evidence/2026-12-05/windows-native-notes-merge-candidate-pair.json)核对了同一 Web 摘要、x64 PE、卸载保护及传输摘要。尚未执行整机断网首启和 Windows 实机验收。

上一轮交接用 `967107232` 打包的 `main-2WFK3O4K.js`。同一 Web 摘要已在 [macOS arm64 `0.1.2`](../evidence/2026-12-05/macos-offline-kit-menu-repaired-candidate.json) 和 [Windows x64 `0.1.1` → `0.1.2`](../evidence/2026-12-05/windows-native-menu-repaired-candidate-pair.json) 的可执行文件中逐字节核对。Mac 严格 ad-hoc 整包校验通过，联网对照被拒、测试 HOME 仍为空；Windows 两包的传输摘要、x64 PE 和卸载保护顺序通过检查。**没有执行这个候选的整机断网首启、Windows 实机验收或正式发行验收。**

上一轮交接候选基于 `5c5ec7634` 的 `main-VEPZNKIZ.js`。[macOS arm64 `0.1.2`](../evidence/2026-12-05/macos-offline-kit-menu-merged-candidate.json) 已核验整包、嵌入 Web 字节和联网拒绝；预留了空 HOME。[Windows x64 `0.1.1` → `0.1.2`](../evidence/2026-12-05/windows-native-menu-merged-candidate-pair.json) 通过同摘要、传输文件、x64 PE 和卸载保护核对。两套都不是正式发行包；整机断网和 Windows 实机验收仍未执行。

2026-12-06 合入 OPFS 句柄释放修复后，重新构建的 [macOS arm64 `0.1.2` 候选](../evidence/2026-12-06/macos-offline-kit-opfs-candidate.json) 使用 `main-M4KTTIAB.js`；已核对 ad-hoc 签名及嵌入资源（入口、样式、音乐、应用商店、初始卷），并在另一空 HOME 验证联网时拒绝运行。预留测试 HOME 仍为空。同一 Web 构建的 [Windows x64 `0.1.1` → `0.1.2` 候选](../evidence/2026-12-06/windows-native-opfs-candidate-pair.json) 已核对双安装器摘要、解包应用的 x64 PE、卸载保护、内嵌 Web 字节和相同的 schema `2026120502`。本轮取证仅更新交接指纹，不表示 macOS 整机断网、Windows 实机或正式发行已验收。历史跨 schema 套件及故障夹具仍单列。

再次同步 Maps 默认底图改动后，`941491200` 重建为 `main-5ZMY33EJ.js`。[macOS arm64 `0.1.2` 新候选](../evidence/2026-12-06/macos-offline-kit-maps-opfs-candidate.json) 已复核严格 ad-hoc 签名、入口与按需块、初始卷，独立联网对照被拒；预留 HOME 未启动。[Windows x64 新候选](../evidence/2026-12-06/windows-native-maps-opfs-candidate-pair.json)已从双版本安装器解包，确认 x64 PE、卸载保护、同 schema `2026120502` 及与 Mac 相同的 Web 资源。上一轮的 `main-M4KTTIAB.js` 只保留为历史证据。最新候选都未完成本轮真实设备验收，也不是正式发行物。

远端 `8581de76d` 又修改了地图运行代码；`6ecd2ebc3` 重建为 `main-RPPY4NCI.js`。[新 Mac arm64 `0.1.2` 候选](../evidence/2026-12-06/macos-offline-kit-maps-streamline-candidate.json)通过严格 ad-hoc 签名和内嵌字节核对，联网对照在启动前被拒，预留 HOME 仍为空。`main-5ZMY33EJ.js` 的回执只代表该历史摘要。[同摘要 Windows 双版本](../evidence/2026-12-06/windows-native-maps-streamline-candidate-pair.json)和[真实跨 schema 安装器对](../evidence/2026-12-06/windows-cross-schema-maps-streamline-handoff.json)已复核解包 EXE 与传输摘要，分别用于同 schema 安装生命周期和真实旧版迁移；故障夹具独立。Mac 整机断网、Windows 实机及正式发行仍未执行。

macOS 发行构建已隔离每次运行的 Cargo 缓存，并在编译与打包阶段统一使用 `umask 022`。[本机真实演练](../evidence/2026-12-06/macos-release-build-isolated-umask.json)从 `umask 077` 和旧 `0700` 产物下打出可读 DMG，包内主程序为 `0755`，原缓存与离线候选未改；没有 Developer ID 签名的 DMG 仍被分发门禁拒绝，不算正式发行验收。

[最终 DMG 启动路径权限](../evidence/2026-12-06/macos-final-dmg-launch-path-modes.json)增加真实磁盘映像对照：即使主程序为 `0755`，目录缺少普通用户读／遍历权限或 `Info.plist` 不可读，仍拒绝出分发回执。此门禁不替代正式安装或实际启动。

[系统 WKWebView 复验](../evidence/2026-12-06/native-wkwebview-no-tauri-host.json)确认：没有 Tauri IPC 时，安装版来源明确阻断，不回落到浏览器工作区；回环 HTTP 的网页版仍可读写、导出和恢复。独立探针不是正式安装包，不抵扣实机迁移验收。

[此前的原生宿主与交接复核](../evidence/2026-12-06/native-host-and-handoff-recheck.json)：Rust 宿主 **21/21**、打包工具 **62/62**、发行集成 **17/17**；Mac 预留候选完整、测试 HOME 为空，Windows 两组安装器和故障夹具的字节均仍匹配仓库锁定摘要。Mac 仍锁屏、保留默认路由；本轮未执行整机断网或 Windows 实机验收。

[本轮自动门禁与本机交接](../evidence/2026-12-06/epic-005-native-checkpoint-and-mac-handoff.json)在同步远端后复跑三项 Tauri 门禁，并复核两个独立 HOME：整机断网套件仍是空白，界面迁移套件仍是未迁移的真实 `0.1.0` 工作区。锁屏期间没有启动任何一套，不记作界面或实机分发通过。

[真实旧库落盘复核](../evidence/2026-12-06/macos-real-cross-schema-directory-preservation.json)还核对了迁移前后的 186 条原文件及目录记录；[文件体对账](../evidence/2026-12-06/macos-real-cross-schema-file-body-preservation.json)核对了 95 个非出厂例外的旧文件体。两次复核使用历史停机副本，没有证明界面读回及正常退出。随后用另一份真实旧库完成了[本机原生升级、界面读回和两次正常退出](../evidence/2026-12-06/macos-real-cross-schema-gui-and-clean-exit.json)：原库与两份旧文稿保留，重开仍在同一代际，浅色未变。重开窗口在后台曾白屏，激活后才显示登录；不是无条件首启通过，也未触碰独立的空白离线 HOME。

[安装版启动资源故障回放](../evidence/2026-12-06/native-startup-resource-recovery.json)通过 Chromium 和本机独立系统 WKWebView：入口脚本或原生后端模块加载失败时，可以在原地址重试，不切到网页版。没有更换现有安装候选，也没有把这项回归计为后台白窗修复或整机离线首启。

[macOS 后台白窗对照](../evidence/2026-12-06/macos-inactive-window-paint.json)随后用真实安装候选复现并修复：默认策略 4/4、`throttle` 3/3 白窗，禁用 macOS 主窗口的后台节流后 4/4 显示登录页，无需激活。已另备修复的 `0.1.2` 与空 HOME；另一份空 HOME 的[联网启动与重开](../evidence/2026-12-06/macos-inactive-window-clean-home-rehearsal.json)通过两库快检，未使用预留的离线工作区。新版仍未执行整机断网首启或重开。

[Windows 当前双版本](../evidence/2026-12-06/windows-native-current-startup-candidate-pair.json)已跟进同一 Web 入口，核对解包 EXE、数据模块、初始卷与安装器保护；[真实跨 schema 组合](../evidence/2026-12-06/windows-cross-schema-current-startup-handoff.json)保留历史 `0.1.1`，只更新目标 `0.1.2`。Windows 设备仍待执行安装、迁移与升级验收，未签名候选不算发行物。

[并发清单验签隔离](../evidence/2026-12-06/native-release-verifier-isolation.json)修复同机发行任务共享验签构建输出：正反用例及回环 HTTPS 复验通过。它不改变安装器和清单格式，正式签名、公证及官方源仍待执行。

[浏览器备份 → 当前 macOS 原生候选](../evidence/2026-12-06/macos-current-browser-native-import.json) 已用独立空 HOME 实测：系统文件面板选包，正常退出并重开后仍读回文稿、备忘录和深色；登记库、原库和活动库快检均通过。Mac 有默认网络路由，预留断网 HOME 未启用；Windows 原生导入仍待实机验收。

## 剩余验收顺序

1. **当前 Mac**：用[已独立锁定摘要的 arm64 `0.1.2` 候选](../evidence/2026-12-06/macos-offline-kit-inactive-window-candidate.json)，按[本机离线清单](../plans/macos-native-acceptance-kit.md#整机断网首次启动us-010-37-的-macos-部分)，在整机断网下从空工作区首启、保存文稿、正常退出，再断网重开并读回。同机即可，不要求第二台 Mac。Web 回环和主进程禁网是另外两项证据，不能替代这里的整机断网。已通过的跨 schema 读回与退出使用另一份 HOME，不占用空工作区。
2. **Windows x64**：用已核验摘要的 `0.1.1` → `0.1.2` 候选，在 [Windows 实机清单](../plans/windows-native-acceptance-kit.md)中逐项登记安装、WebView2、离线、迁移、升级及卸载；含 D-34 外链与下载的新候选另跑[引擎矩阵自检](../plans/windows-native-acceptance-kit.md#引擎矩阵自检us-010-ac8)（人工点击三次），CI 的 [engine-check 工作流](../../../.github/workflows/aiao-desktop-engine-check.yml)只作自动化证据层。[实际 ZIP 与解压核对](../evidence/2026-12-06/windows-native-transfer-verifier.json)已完成，不能抵扣实机验收。
3. **正式分发**：确认[支持矩阵、签名渠道与实机证据口径（Q6～Q8）](../plans/2026-12-01-unfinished-stories-review.md)，再使用正式签名（macOS 还须公证）和官方 HTTPS 更新源进行发行包复验。已暂存的两个平台候选均不是正式发行物。 [Mac 系统分发负例](../evidence/2026-12-06/macos-maps-streamline-distribution-assessment.json)中，严格整包校验通过，但权限对照后仍缺正式签名和公证票据。 [最终 DMG 分发门禁](../../apps/tauri/README.md#macos-正式安装包分发门禁)已在真实未签名演练 DMG 上验证拒绝路径；[负例和测试范围](../evidence/2026-12-06/macos-final-dmg-distribution-gate.json)不代替获准正式包的通过回执。 [包内主程序权限门禁](../evidence/2026-12-06/macos-final-dmg-executable-mode-gate.json)已在两个真实只读挂载的演练 DMG 上验证 `0700` 拒绝、`0755` 通过；签名及公证调用使用替身，不计正式分发。 [Windows 最终 EXE 分发门禁](../../apps/tauri/README.md#windows-正式安装包分发门禁)已补齐并在 Mac 验证拒绝错误平台及签名结果校验；Windows 系统验签和签名正例待正式包实测。 [验证范围](../evidence/2026-12-06/windows-final-installer-distribution-gate.json)。

## 故事

> 本清单只列范围，不带状态。状态见 [status-overview.md](../status-overview.md)。

- [ADESK-US-010 Tauri 安装版与首次启动](../stories/platform/ADESK-US-010-tauri-install-and-launch.md) (High)
- [ADESK-US-011 Tauri 本地工作区与显式迁移](../stories/platform/ADESK-US-011-tauri-local-workspace-migration.md) (High)
- [ADESK-US-012 Tauri 升级、卸载与故障恢复](../stories/platform/ADESK-US-012-tauri-update-and-uninstall.md) (Medium)

## 非目标

- Linux、移动端和 Electron 版本。它们需要独立的平台矩阵与真实设备验收。
- 浏览器版、PWA 与 Tauri 之间的账号、云同步或实时数据合并。
- 用户输入任意网址安装 Web 应用、公开应用市场和未经批准的第三方代码执行。
- 首版完整复刻操作系统能力，例如系统级全局快捷键、托盘常驻、文件关联、自动启动和所有原生通知行为。
- 后台自动更新通道、企业设备管理和跨不兼容 schema 的任意降级。
