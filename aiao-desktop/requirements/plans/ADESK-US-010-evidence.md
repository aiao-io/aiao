# ADESK-US-010 Tauri 安装版与首次启动验收记录

[用户故事](../stories/platform/ADESK-US-010-tauri-install-and-launch.md)

2026-12-14 AC#8 引擎矩阵自检的 macOS 半边：在本机 macOS 27.2.1（Apple M1 Max）用隔离候选 `0.1.0` 跑新增的 [`engine-check`](../../apps/tauri/README.md#引擎矩阵自检)，宿主在安装包自己的页面里逐项探测 [42 项能力](../../apps/tauri/engine-check-probes.json)，报告完整并通过校验。WebKit `22625.2.8.11.9`、Tauri 2.12.5，来源 `tauri://localhost`，`crossOriginIsolated=true`；最终轮的正式 Web 入口为 `main-PVOGMOXN.js`，基于 main `2d0224ad2` 加本分支改动（网页带 `@tauri-apps/api` 2.13.0，宿主仍是 Tauri 2.12.5）；修复前与中间几轮基于 `f291a9f59`，各自的入口记在报告里。需要激活的三项用宿主进程内合成的系统鼠标事件（`isTrusted=true`），不是物理输入设备；经 LaunchServices 启动的那两轮窗口有焦点。[最终报告](../evidence/2026-12-14/macos-engine-check.json) · [修复前报告](../evidence/2026-12-14/macos-engine-check-before-host-fix.json) · [首轮有焦点的报告](../evidence/2026-12-14/macos-engine-check-launchservices-first.json)

- **按 UA 剪贴板读取**：WKWebView 的 UA 是 `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)`，不带 Chrome 标记，产品据此对集成应用撤下 `clipboard:read`。实测任何读取都会弹出系统「粘贴」确认，等待期间整个页面的计时器都不运行：无激活读取两轮分别卡住约 128.5 / 129.9 秒后以 `NotAllowedError` 拒绝，另一轮有焦点时卡满看门狗的 10 分钟（[超时报告](../evidence/2026-12-14/macos-engine-check-clipboard-timeout.json)）；带一次可信点击的读取在最终轮卡住超过 25 秒，由宿主收尾记录；前两轮它排在被拒的无激活读取之后，约 2.5～5 秒即被拒绝。不支持查询 `clipboard-read` 权限。静默的宿主读取在这个引擎里做不到，与撤下决定一致。
- **跨源隔离下的 `blob:`**：`<img>`、`<audio>` 与 Worker 能加载 `blob:` 地址，`fetch(blob:)` 失败（`Load failed`）；blob Worker 内不是跨源隔离，没有 `SharedArrayBuffer`。
- **指针锁定**：窗口有焦点、点击可信时，`requestPointerLock` 收到 `pointerlockerror`；窗口没有焦点时报 `WrongDocumentError`。游戏按既有逻辑退回拖动视角。
- **`credentialless` iframe**：属性不存在、写上去也不反射。加载 example.com 时 `load` 事件照常触发，这一条区分不出是否被 COEP 拦下，只作观察值。
- **其余**：可信点击后 `window.open` 仍返回空；页面没有 `SharedArrayBuffer`（终端本地 Shell 的既有提示适用）；CSP 拒绝页面与 blob Worker 里的 `new Function`；没有 `showDirectoryPicker`、`requestIdleCallback`（产品已有定时器退路）。OPFS（含 Worker 同步句柄）、IndexedDB、Web Locks、BroadcastChannel、WebGL2、WebGPU（apple）、Web Audio、MediaRecorder（webm/opus 与 mp4）、全屏、CompressionStream 及产品用到的 CSS 特性均可用。

修复前的一轮查出两处静默失败和一处不支持：宿主不处理新窗口时 `window.open` 返回空、没有任何窗口（`target=_blank` 链接走同一个系统回调），`<a download>` 被取消、下载文件夹里没有文件；Safari 内嵌普通网页依赖的 `credentialless` 不受支持。按 [D-34](../decisions.md#d-34安装版的外部链接下载与网页内嵌) 补齐：主窗口改由宿主按同一份配置建出，http(s) 链接交给系统默认浏览器，下载存进系统「下载」文件夹并在桌面提示结果，Safari 在不支持 `credentialless` 的引擎里提示并提供「在浏览器中打开」。最终轮 `download.anchor` 在测试 HOME 的「下载」文件夹读到文件。另查明两处取证条件：空白测试 HOME 没有「下载」文件夹时 WebKit 写入失败（宿主现在先建目录）；WebKit 网站数据不随 HOME 隔离，见 [macOS 断网清单](macos-native-acceptance-kit.md)第 0 步。系统浏览器实际被唤起、下载提示的界面文字和人工点击下的指针锁定未在本轮验证。Windows WebView2 半边待 [CI 工作流](../../../.github/workflows/aiao-desktop-engine-check.yml)与[实机交接](windows-native-acceptance-kit.md#引擎矩阵自检us-010-ac8)。

2026-12-06 补验后台重开：在本机 macOS 27.2.1 arm64 上用已迁移工作区的独立副本启动签名隔离候选。默认策略 **4/4**、`throttle` **3/3** 持续白窗；仅 macOS 主窗口禁用节流后，**4/4** 未激活仍进入可见登录页。取样来自真实系统窗口，不是 DOM 截图；其中直接执行、系统启动及后台启动均已覆盖。没有改变快捷键、权限、安全策略或 Windows 配置。本轮不算跨 schema 迁移、整机离线或正式分发。[回执和截图](../evidence/2026-12-06/macos-inactive-window-paint.json)

同一白窗修复版另用一个空 HOME 做联网实机演练：首次启动进入开机到登录的过渡，重开完整登录界面；两个进程均正常退出，原生库及登记库快检通过，188 条目录记录、96 个文件体和种子时间一致。联网负例继续拒绝使用预留套件启动，预留 HOME 未写入。回执校验能接受当前独立指纹并拒绝同版本旧指纹；自动回执不能替代整机断网存稿、外观和重开读回。[演练与回执正反例](../evidence/2026-12-06/macos-inactive-window-clean-home-rehearsal.json)。

**当前 Mac 实机交接**：使用白窗修复版 `97bf5d1b4` 的 [macOS arm64 `0.1.2`](../evidence/2026-12-06/macos-offline-kit-inactive-window-candidate.json)，内嵌 `main-6JRYQMC3.js`。已通过严格 ad-hoc 整包校验及内嵌资源核对，测试 HOME 仍为空。断网前按[离线清单](macos-native-acceptance-kit.md)核对包、脚本和空工作区，不要混用同版本的历史候选。[主程序权限对照](../evidence/2026-12-06/macos-offline-kit-executable-preflight.json)在同摘要临时副本上验证 `0644` 拒绝、恢复 `0755` 后通过；实际预留副本未启动。[Windows 实机步骤及对应安装器指纹](windows-native-acceptance-kit.md)。

2026-12-06 补齐 AC#4 的启动资源故障分支：入口脚本或原生后端模块无法加载时，中英文提示可用键盘重试。Chromium 以安装版来源和原生 CSP 复验，恢复资源后原地址重试，不进入浏览器工作区、不提供擦除入口；普通 Web 不显示安装版提示。本机独立系统 WKWebView 在 `tauri://localhost` 也复现两条故障与同地址重试；探针没有 Tauri IPC，资源恢复后按预期显示安装版工作区不可用。预留安装包未替换，后台白窗、整机离线和正式安装仍待实测。[正反例与构建指纹](../evidence/2026-12-06/native-startup-resource-recovery.json)

2026-12-02 在 macOS 27.2.1 的系统 WKWebView 中，通过回环 HTTP 和 `tauri://localhost` 分别加载同一份正式网页。两个来源都能在 Finder 新建文件夹并改名，退出宿主后重开能够读回。自定义协议缺少终端所需的 `SharedArrayBuffer`。安装包、签名与 macOS / Windows 安装冒烟待验收。[回环 HTTP 结果](../evidence/2026-12-02/native-wk-desktop.json) · [自定义协议结果](../evidence/2026-12-02/native-wk-desktop-custom-scheme.json)

同日将上述正式构建打入 Tauri 调试 `.app`，从应用包启动两次。首次启动在 Finder 创建 `Native Tauri Probe`，第二次进程启动后读回，两个进程均以 0 退出。实测 Tauri 2.12.5、CLI 2.12.6、macOS arm64。正式签名、公证和 Windows 实机安装继续验收。[Tauri 应用包实测](../evidence/2026-12-02/native-tauri-app-launch.json)

仓库的 `aiao-desktop-tauri:tauri-candidate` 已生成 macOS arm64 `.app`。从包启动后在 Finder 新建文件夹，退出后重开并从 Dock 打开 Finder，文件夹仍可读。记录含包标识、版本和二进制摘要。正式签名、离线与中断恢复和 Windows 真实设备验收仍缺。见 [仓库候选包实测](../evidence/2026-12-02/tauri-product-candidate.json) 和 [构建与权限说明](../../apps/tauri/README.md)。

随后在 macOS 系统应用菜单退出使用原生 SQLite 的隔离候选。启动新进程并把窗口切到前台后，仍读到导入的 Finder 正文、Notes 与深色设置。本轮不是安装向导或离线启动验收。[真实选包与退出重开](../evidence/2026-12-02/native-workspace-open-panel.json)

安装版的样式策略曾使菜单标题堆叠、TextEdit 保存栏样式失效。将宿主的样式 nonce 传给 Angular，单独处理模板样式属性，脚本策略保持不变。修复后 Chromium 与 WebKit 的 `native-csp` 回归通过；重打的 macOS 隔离候选实机看到菜单横排、Finder 在 Dock 自动隐藏时贴底、TextEdit 保存栏正常。[定向回归与产物摘要](../evidence/2026-12-02/native-csp-regression.json)

2026-12-03 将 macOS arm64 隔离候选打入只读磁盘映像，挂载后复制到临时安装位置。复制前后的二进制摘要一致。应用从空测试目录首次启动，进入原生窗口和本地桌面；从磁盘工具检查版本 `0.1.0`、查看卸载选项并正常退出。退出后 SQLite 副本的 `PRAGMA quick_check` 通过。同一磁盘映像用一次性发布测试密钥绑定版本，生成安装清单和更新清单。发布签名、公证、实际离线和 Windows 实机继续验收。[候选映像、首次启动与完整性记录](../evidence/2026-12-03/native-manual-update.json)

同一安装候选在 macOS `sandbox-exec` 的主进程禁网配置下，从空工作区创建了 184 条文件记录、94 个文件体和一条磁盘完成标记。SQLite 副本通过 `PRAGMA quick_check`。独立的回环对照确认同一配置阻断 `curl` 建连。[禁网初始化实测](../evidence/2026-12-03/native-network-denied-init.json)

系统 WKWebView 禁网复验同时观察回环监听器和界面。正常启动时监听器收到请求，启用宿主禁网配置后监听器收到零条请求。禁网时 Dock 和 Finder 可用，TextEdit 打开本地示例文稿，SQLite `quick_check` 为 `ok`。探针使用隔离应用标识和空工作区。整机断网、签名发行包及 Windows 继续验收。[回环对照与原生界面](../evidence/2026-12-03/native-network-denied-ui.json)

AC#5 在 macOS arm64 隔离安装版实测。空工作区初始化期间发送 `SIGKILL`，SQLite 可读，磁盘初始化标记尚未写入。重开同一安装包后，Finder 初始目录可用，磁盘标记仅一行，SQLite 检查通过。安装文件替换中断与 Windows 实机仍待验收。[重试步骤和原始结果](../evidence/2026-12-03/native-first-start-interrupted.json)

从只读候选映像向临时安装目录暂存应用包，复制约 8 MiB 时向传输进程发送 `SIGKILL`。既有候选包和独立工作区的文件摘要一致。重试复制得到完整包，工作区文档仍可读，SQLite 检查通过。发布包在系统安装界面中的替换流程继续验收。[暂存中断实测](../evidence/2026-12-03/native-install-staging-interrupted.json)

2026-12-03 在 macOS arm64 通过 `cargo-xwin` 构建了 Windows x64 NSIS 调试候选。安装器为 99,980,394 字节，能提取出 x64 应用。`tauri-candidate -- --windows-x64` 又生成了可独立安装的工作区测试包。待补正式发布签名、Windows 安装、离线启动和中断重试。[安装器路径与摘要](../evidence/2026-12-03/windows-x64-nsis-candidate.json)

2026-12-05 在 macOS arm64 对当前分支的隔离候选复验：从临时只读映像复制包，宿主禁网下初始化；在第 26 条文件记录可见但初始化标记未提交时终止进程，重试后产生 184 条文件记录、94 个文件体和唯一完成标记。重开后记录摘要一致，SQLite `quick_check` 为 `ok`。[安装原始结果](../evidence/2026-12-05/macos-install.json) · [首次启动中断原始结果](../evidence/2026-12-05/macos-interrupt.json)。不代替整机断网、正式包替换或 Windows 实机验收。

2026-12-05 补验启动错误提示中的「重新载入」：修复临时工作区权限后，旧包仍停在错误页，新包保持同一进程，返回登录并打开 Finder。此项补齐 macOS 候选的启动故障恢复证据，不代替正式安装验收。[旧包与新包对照](../evidence/2026-12-05/macos-workspace-reload.json)

2026-12-05 补验 AC#5 的 macOS 系统确认分支：在 Finder 从只读 DMG 向临时安装目录复制新版，遇到同名旧版提示后选「停止」。旧版二进制和隔离工作区摘要不变，重新启动旧版仍能打开原文稿。该步骤在实际替换前取消，不代替复制开始后的中断恢复。[系统确认与重开](../evidence/2026-12-05/macos-finder-replacement-cancel.json)

2026-12-05 从同一份正式模式 Web 构建交叉打包 Windows x64 `0.1.0`、`0.1.1`。解包核对 NSIS 引导器、内嵌程序的 x64 架构、PE 版本、隔离应用标识及前端入口。不能据此认定安装、WebView2 启动和离线运行通过。[候选路径与摘要](../evidence/2026-12-05/windows-x64-nsis-upgrade-pair.json) · [Windows 实机清单](windows-native-acceptance-kit.md)

2026-12-05 补验 AC#6 的原生运行时能力提示。当前 macOS 隔离候选使用空白测试 HOME 启动，登录后 Finder 可见，计算器 `1 + 2 =` 返回 `3`。终端在 WKWebView 不支持共享内存时明确提示改用 Chrome 网页版的本地 Shell，并不冒充本机 Shell；远程 Shell 没有已登记目标时只显示登记入口，不报连接成功。最小能力配置测试通过，允许范围为安装版本地 `main` 窗口，没有通用 `shell` 或 `fs` 能力。这一轮设备保持联网，不代替整机断网或 Windows。[界面原文、配置和 SQLite 快检](../evidence/2026-12-05/macos-native-host-boundary.json)

同日从只读 `0.1.1` 磁盘映像通过系统 Finder 复制到全新的临时安装目录。探针在可执行文件写到 8,388,608／140,260,992 字节时发起强制推出源映像，但推出完成时整个应用包已复制完；所有包内文件摘要匹配。使用全新测试 HOME 启动 Finder 复制出的包，进入桌面并正常退出；活动库和登记库 SQLite 快检通过。这是 Finder 正常复制安装证据，**不是**复制中断或覆盖升级证据。[界面、触发点与校验结果](../evidence/2026-12-05/macos-finder-clean-install.json)

同日补验 AC#5 的 Finder 新装中断：原始 `0.1.1` DMG 的摘要不变，通过只监听回环地址的限速范围读取挂载为只读源。Finder 往空安装目录拷贝，可执行文件实际写到 8,388,608／140,260,992 字节后断开源读取并推出映像。系统报错 `-36`，确认后目标目录为空，没有留下半安装应用。将同一 DMG 从本地重新挂载，通过 Finder 向同一目录重试；包内三个文件的摘要一致，空白工作区进入登录和桌面后正常退出，活动库及登记库快检均通过。该项仅补齐新装复制开始后的失败与重试，不等于已经存在旧版时的 Finder 覆盖恢复；另一次实测查明 [Finder 覆盖中断不会自动保留旧版](../evidence/2026-12-05/macos-finder-replacement-interrupted.json)。[实际中断、系统提示与重试](../evidence/2026-12-05/macos-finder-fresh-copy-interrupted.json)

2026-12-05 发行清单生成前，工具使用与安装版相同的更新公钥验证每个安装包的字节及其签名绑定的版本，并从同一次读取计算 SHA-256。实测 `0.1.1` 隔离 DMG（109,541,347 字节）可生成两份清单，摘要与实际下载一致；改动一字节或把清单版本改为 `0.1.2` 均退出 1、不写清单。此为本地发布前检查，不是正式签名、公证或官方源验收。 [发行前验签证据](../evidence/2026-12-05/native-release-manifest-verification.json)

2026-12-05 用 overlay 修复后的正式 Web 构建 `main-UOEFY5E5.js` 重新打包隔离 macOS arm64 `0.1.2`。应用在全新测试 HOME、无 Node 和 pnpm 的 PATH 上从包内 `tauri://localhost` 到达登录与访达；经聚焦打开计算器，`1 + 2` 返回 `3`。退出重开后有计算器窗口和本地示例文件；两次退出码为 0，184 条文件记录和 94 个文件体摘要不变，初始化标记唯一，活动库和登记库快检均为 `ok`。设备保持联网，未使用系统安装、正式签名或官方更新源。[构建指纹与重开证据](../evidence/2026-12-05/macos-current-native-candidate-reopen.json)

此前已在本机暂存过[使用 `main-63QY7E5C.js` 的 `0.1.2` 独立副本](../evidence/2026-12-05/macos-offline-kit-responsive-merge-candidate.json)和未使用的测试 HOME。已严格核验签名，并从签名可执行文件验证压缩后的入口 HTML、模块和样式均嵌入包内。模块和样式解压后与正式 Web 的 `main-63QY7E5C.js`、`styles-M4VE4IMR.css` 逐字节一致；包内 HTML 有 Tauri 的样式 nonce 占位，与 Web HTML 的摘要分开记录。联网对照在启动前拒绝，未初始化测试工作区。AC#3 和 AC#7 的 macOS 部分仍需要人在这台 Mac 旁断开实际链路，验证首次启动、存稿和离线重开，见 [macOS 整机离线清单](macos-native-acceptance-kit.md)。

[已核验的 Windows x64 NSIS `0.1.1` → `0.1.2`](../evidence/2026-12-05/windows-native-current-candidate-pair.json)含卸载保护，使用旧 Web 产物 `main-PXDCIVA2.js`；后续[双版本](../evidence/2026-12-05/windows-native-integrated-candidate-pair.json)使用上一轮 macOS Web 入口 `main-GLYI3CWG.js`，与同段 `main-63QY7E5C.js` 的 Mac 候选不是同一产物。两轮均未在 Windows 运行。

`main-63QY7E5C.js` 的 Mac 候选另取空白副本[通过联网原生存稿与重开](../evidence/2026-12-05/macos-responsive-merge-runtime-reopen.json)；两轮 SQLite 快检通过，正文与工作区摘要保持不变，预留的离线套件未动。整机断网仍未执行。

早先另用独立空 HOME 的[联网演练](../evidence/2026-12-05/macos-offline-collector-rehearsal.json)：由包内 TextEdit 在 Documents 存入取证标记，正常退出、重开读回正文后再次退出。两次实际工作区快照完全一致，SQLite 两库均通过快检；预留的整机断网测试 HOME 仍为空。不计入离线 AC。

2026-12-05 用同一 Web 摘要重新构建隔离 `0.1.2`。旧 `.app` 只有二进制签名，没有 `CodeResources`，严格校验失败。macOS 候选打包改用 ad-hoc 封存整个包，并剥离发行签名与公证环境；新包及复制品均通过 `codesign --verify --deep --strict`，篡改图标后失败。独立空 HOME 下原生登录与 Finder 可用，两次经系统菜单正常退出；两个 SQLite 库快检通过且工作区快照一致。该轮预留断网副本的 HOME 未使用；Gatekeeper 仍拒绝确认信任，本轮没有正式签名或公证。[包完整性与启动复验](../evidence/2026-12-05/macos-candidate-adhoc-integrity.json)

断网验收工具已入库，`aiao-desktop-tauri:macos-offline-kit` 可从任意已核验的隔离 macOS 候选重新准备干净副本。已验证实际联网时拒绝启动、篡改候选不可暂存，以及能只读复核已完成的联网演练库。[工具验证记录](../evidence/2026-12-05/macos-offline-kit-reproducibility.json)不抵扣 AC#3/#7。

当前 Web 产物的[系统 WKWebView 复验](../evidence/2026-12-05/macos-wkwebview-current-recheck.json)通过回环 HTTP 的 Finder 写入与重开，检查点按活动代际核对库与文件目录。没有 Tauri 原生桥的独立自定义协议探针未到达 Finder，不计为安装版通过或失败；实际 Tauri 安装包复验单列。

2026-12-05 用通过产品聚合的 Web `main-PXDCIVA2.js` 重打并暂存 macOS arm64 `0.1.2`。原包和暂存包的严格完整性检查通过，原生 21/21、发行验签 10/10；本机联网对照在启动前被拒绝，测试 HOME 仍为空。该包是 ad-hoc 候选，不是正式签名包。[暂存复核与候选指纹](../evidence/2026-12-05/macos-offline-kit-current-candidate.json) · [同机断网操作](macos-native-acceptance-kit.md)
