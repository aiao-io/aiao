# Aiao Desktop 原生候选包

在仓库根目录使用 Node 26、pnpm、Rust 和对应操作系统的本机开发工具。Nx 先构建正式桌面网页，再把产物打入应用。使用生成的候选包运行桌面时无需 Node 或 pnpm。

```bash
pnpm nx run aiao-desktop-tauri:tauri-candidate
```

| 构建系统 | 内嵌引擎       | 候选产物                                     | 已验证架构 |
| -------- | -------------- | -------------------------------------------- | ---------- |
| macOS    | 系统 WKWebView | `target/debug/bundle/macos/Aiao Desktop.app` | arm64      |
| Windows  | 系统 WebView2  | `target/debug/bundle/nsis/` 中的安装包       | 待验收     |

本机实测可用 `pnpm nx run aiao-desktop-tauri:tauri-candidate -- --isolated`，生成使用独立应用标识和工作区的调试包。

为升级验收生成两个版本时，可为 `--isolated` 或 `--windows-x64` 候选设置 `AIAO_DESKTOP_CANDIDATE_VERSION`（例如 `0.1.1`）。不设置时沿用项目版本。两个包保持同一隔离应用标识，不触碰正式工作区；普通候选和发布构建拒绝该变量。macOS 每次打包后先另存 `.app`，不要让下一次构建覆盖前一版本。

macOS 上安装 `cargo-xwin`、LLVM、NSIS 和 Rust 的 `x86_64-pc-windows-msvc` target，并将 `clang-cl`、`llvm-rc` 和 `makensis` 加入 `PATH`。然后运行 `pnpm nx run aiao-desktop-tauri:tauri-candidate -- --windows-x64` 交叉构建。安装器位于 `target/x86_64-pc-windows-msvc/debug/bundle/nsis/`，使用 `io.aiao.desktop.workspace-test` 标识和独立工作区。Windows 实机验收待完成。按 [Windows 实机验收清单](../../requirements/plans/windows-native-acceptance-kit.md)领取双版本候选、核对 SHA-256 并取证；产物是否与同轮 macOS 候选一致，以两份证据记录的 Web 入口摘要为准。

产物路径相对 `src-tauri/`。设置 `CARGO_TARGET_DIR` 后，从该目录下的 `debug/bundle/` 取产物。打包日志给出最终路径。候选目标使用调试配置。macOS 候选用 ad-hoc 签名封存整个 `.app`，构建不读取发行签名或公证凭据；可执行 `codesign --verify --deep --strict <候选.app>` 检查完整性，不代表 Gatekeeper 信任或公证。Windows 候选仍跳过签名。`tauri-package` 用于发布打包，缺少更新源、公钥缺失或公钥格式不合法时，会在调用打包器前失败。macOS 生成 `.app` 和 `.dmg`，Windows 生成 NSIS 安装程序。发布矩阵、签名、公证与交付方式待评审。见 [未完成故事评审](../../requirements/plans/2026-12-01-unfinished-stories-review.md) 和 [安装版验收表](../../requirements/stories/platform/ADESK-US-010-tauri-install-and-launch.md)。

在 Windows 运行安装或卸载时，安装器检查旧版可执行文件的占用情况。请在 Aiao Desktop 保存并退出，再运行安装器。系统检查失败也会停止安装或卸载，静默执行返回安装失败状态。脚本编译记录和实机验收状态见 [US-012](../../requirements/stories/platform/ADESK-US-012-tauri-update-and-uninstall.md)。

macOS 主窗口禁用 WKWebView 的后台节流：实机上默认策略和 `throttle` 均可能在未激活时把已经加载的登录页画成白窗。此设置不抢焦点，不影响 Windows 或网页版，也不承诺保持后台低功耗。Tauri 的平台配置会替换整个 `app.windows` 数组，修改共享窗口字段时也要同步 `tauri.macos.conf.json`；打包工具测试会检查两者只差后台策略。

## 核对包内 Web 入口

保留本次打包使用的正式 `browser` 产物，以及对应 Cargo profile 下的 `build/` 目录。验证 macOS 包中的可执行文件：

```bash
pnpm nx run aiao-desktop-tauri:verify-embedded-web -- \
  dist/aiao-desktop/apps/web/browser \
  aiao-desktop/apps/tauri/src-tauri/target/debug/build \
  'aiao-desktop/apps/tauri/src-tauri/target/debug/bundle/macos/Aiao Desktop Workspace Test.app/Contents/MacOS/aiao-desktop'
```

核对 Windows 交叉构建时，把 Cargo 目录改为 `target/x86_64-pc-windows-msvc/debug/build/`，传入从每个 NSIS 安装包提取的 `aiao-desktop.exe`，而不是安装器本身。可一次传入两个版本的应用可执行文件。任务确认原生改写的 `index.html` 指向预期的入口和样式，再确认 JS 和 CSS 的解压字节与 Web 产物完全相同，且三个资源的打包字节实际存在于每个可执行文件。任何一个文件不符时退出非零。它不重建产物，也不代替系统签名、WebView 启动和实机验收。若变更了按需加载的功能，可在可执行文件参数之后追加 `--asset=chunk-<hash>.js`（可重复指定不同文件），核对指定模块的解压字节和链接位置。若变更了初始工作区，可追加 `--asset=initial-workspace/volume-<sha256>.bin.gz`，同时检查 gzip 解压后的卷与文件名摘要一致，再核对包内 gzip 文件的完整字节。未指定的附加资源不在检查范围内；通过只证明归档在包内，不证明原生运行时使用该归档。

## 引擎矩阵自检

[US-010 AC#8](../../requirements/stories/platform/ADESK-US-010-tauri-install-and-launch.md) 要求在 macOS 的 WKWebView 与 Windows 的 WebView2 上逐项取得引擎能力证据。安装包自带自检模式：设置 `AIAO_DESKTOP_ENGINE_CHECK_REPORT`（尚不存在的报告文件绝对路径）启动应用后，宿主在主窗口加载完成时注入探针，逐项探测并写出 JSON 报告后退出。探针运行在正常启动的同一页面里，CSP 与跨源隔离响应头不变；探针清单与依赖它的产品功能见 [`engine-check-probes.json`](engine-check-probes.json)。不读取、不记录剪贴板内容。两个自检命令不在随包发布的 capability 里，只在自检模式下由宿主在运行时授权。

macOS 上对隔离候选运行。工具经 LaunchServices（`open -n -W --env`）启动，窗口与用户打开时一样拿到焦点；原生工作区写进临时 HOME，WebKit 网站数据的位置见下文「权限与本地数据」：

```bash
pnpm nx run aiao-desktop-tauri:engine-check -- run \
  'aiao-desktop/apps/tauri/src-tauri/target/debug/bundle/macos/Aiao Desktop Workspace Test.app' \
  /absolute/path/to/new-evidence.json
```

指针锁定、新窗口和带激活的剪贴板读取需要一次用户激活。macOS 默认 `--activation=native`：宿主在进程内向 WKWebView 合成系统鼠标点击，证据里记为合成事件，不代表物理输入设备。`--activation=manual` 改为等人点击页面左上角的按钮（每项最多 120 秒），`--activation=none` 把这三项记为未运行。

Windows 测试机不需要 Node：安装隔离候选后在 PowerShell 设置报告路径与 `AIAO_DESKTOP_ENGINE_CHECK_ACTIVATION=manual`，启动已安装的应用并按提示点击三次；应用写出报告后自行退出。把报告带回有 Node 26 的取证主机校验：

```bash
pnpm nx run aiao-desktop-tauri:engine-check -- verify /path/to/report.json /absolute/path/to/new-evidence.json
```

WKWebView 读剪贴板会弹系统「粘贴」确认并卡住整个页面，两项剪贴板读取因此排在最后：页面在宿主规定的时限内没有新进度时，由宿主把这一项记为页面被卡住、其余记为未运行，并写出报告（`finalizedBy: host`）。报告缺项、重复、状态不可识别、未完成或没有 WebView 版本时命令退出非零。看门狗在 10 分钟内没有收到报告时写出 `timedOut`（附最后一次进度，指出卡在哪一项）并以 2 退出；环境变量配错以 3 退出且不建窗。

## macOS 整机离线验收

在仓库根目录运行 `pnpm nx run aiao-desktop-tauri:macos-offline-kit -- <隔离候选.app>`。它校验并复制候选，准备独立空 HOME。`check-offline-kit` 可在断网前核对已锁定的包、脚本和空 HOME；不启动应用。按 [macOS 整机离线清单](../../requirements/plans/macos-native-acceptance-kit.md) 在本机断网、启动、存稿、重开和取证。不要在远程会话中断网。

## 手动升级

安装版打开「磁盘工具 → 检查更新…」可查看当前版本、目标版本、发布源和安装包地址。选择「下载并验证…」，在系统保存面板选择目录。宿主先验证安装包的签名和签名绑定的版本，再写入选定位置并显示 SHA-256。选择「存储工作并退出」会先处理未保存的文稿。退出后打开保存的 `.dmg` 或 `.exe`。

macOS 手动升级时，更新面板在验证并存储 DMG 后提醒先保留旧版和外部工作区备份。把新应用复制到另一个位置，不在 Finder 的同名提示中直接覆盖旧应用。核对新包、启动并确认能打开工作区后再移走旧应用；不要同时打开新旧两版。如果新版本已迁移数据，不要用旧版直接打开迁移后的工作区；恢复时使用升级前的备份。隔离演练中，Finder 覆盖中断会移除原安装路径的旧应用；从原 DMG 手工重装可以读回原数据，不代表能自动回滚。[中断与重装实测](../../requirements/evidence/2026-12-05/macos-finder-replacement-interrupted.json) · [Finder 暂存中断、保留旧版及重试](../../requirements/evidence/2026-12-05/macos-finder-staged-copy-retry.json)

运营人员在 `tauri-package` 构建环境中同时设置 `AIAO_DESKTOP_UPDATE_ENDPOINT` 和 `AIAO_DESKTOP_UPDATE_PUBLIC_KEY`。前者是官方 HTTPS 发布源的 `latest.json` 地址，后者是 Tauri signer `.pub` 文件内容。内部候选包显示当前版本和更新源未配置状态。更新信任的公钥随应用发布，私钥仅用于发布环境。

生成并完成平台签名后，对每个实际交付的 `.dmg` 或 `.exe` 运行 `pnpm exec tauri signer sign --app-version <版本> <安装包>`。签名私钥通过 Tauri signer 的发布环境变量提供。将安装包和相邻 `.sig` 文件交给下述清单任务，继续使用构建安装版时的 `AIAO_DESKTOP_UPDATE_PUBLIC_KEY`。输入文件中的相对路径从输入文件所在目录解析，`source` 填对应的官方发布页，`installersUrl` 填公开完整性清单的正式地址。生成任务同时读取与发行包构建相同的 `AIAO_DESKTOP_UPDATE_ENDPOINT`，两份清单的地址必须不同。每个平台的 `approvedSha256` 必须来自前一步通过的 macOS 或 Windows 分发回执；不要在生成清单时从待测安装器重算该值。发布页、更新源和安装包地址须使用 HTTPS，不得携带凭据或 URL 片段（包括末尾的空 `#`）。

```json
{
  "installersUrl": "https://download.example.test/aiao-desktop/installers.json",
  "platforms": {
    "darwin-aarch64": {
      "file": "AiaoDesktop_0.2.0_aarch64.dmg",
      "approvedSha256": "<替换为 macOS 分发回执的 64 位 SHA-256>",
      "url": "https://download.example.test/aiao-desktop/0.2.0/AiaoDesktop_0.2.0_aarch64.dmg"
    }
  },
  "source": "https://download.example.test/aiao-desktop/0.2.0",
  "version": "0.2.0"
}
```

```bash
pnpm nx run aiao-desktop-tauri:release-manifest -- ./release-input.json ./dist/aiao-desktop-release/0.2.0
```

清单任务需要 Rust；用更新公钥逐个验证安装包字节与签名绑定的版本，并从同一次读取计算 SHA-256 和字节数。验签程序在每次运行的私有临时目录内编译与执行，不复用环境变量指向的共享 Cargo 构建输出；成功或失败都清理临时目录。计算值还必须等于该平台已批准的摘要；缺摘要、摘要不符或验签失败都不写入新清单。摘要用于绑定两次检查，不代替系统签名、公证或可信发布回执。每次使用新的输出目录；命令拒绝覆盖已有目录（包括空目录）。两份清单在同一父目录暂存，写完后一起交付；命令退出 0 后才使用指定输出，忽略中断遗留的隐藏暂存目录。成功时打印 `manifestPairSha256`：按 `latest.json`、`installers.json` 的顺序，将两个小写 SHA-256 各加一个换行后拼接，再求 SHA-256。上传前将这个摘要随发布回执另存。可用 `pnpm nx run aiao-desktop-tauri:test-release` 复验。

`installers.json` 公布实际提供的系统、架构、版本、字节数、发布来源与 SHA-256，并记录正式更新清单与完整性清单各自的 HTTPS 地址。保存的组摘要也绑定这两个地址。`latest.json` 提供安装版检查更新需要的地址和版本绑定签名。安装包上传完成后再发布清单。对没有列出的系统或架构按发布页的实际支持范围处理。

### macOS 正式安装包分发门禁

macOS 的 `tauri-package` 每次在私有、全新的 `aiao-desktop-macos-release-*` 子目录中编译并打包，打包进程使用 `umask 022`。`CARGO_TARGET_DIR`（未设置时用 `CARGO_BUILD_TARGET_DIR`，再否则用 `src-tauri/target/`）只决定父目录；中间产物也不会复用调用者的 `CARGO_BUILD_BUILD_DIR`。路径由命令打印；成功后按打包日志取 `.app` 和 `.dmg`，不要使用其他运行留下的安装包。每次会重新编译，需预留磁盘空间；审核取件后可按运行目录清理。候选和 Windows 打包的目录、权限及签名行为不变。

仅修改打包阶段的 `umask` 不会把旧 Rust 主程序从 `0700` 改为 `0755`；见[真实重打包对照](../../requirements/evidence/2026-12-06/macos-package-permission-controls.json)。分发门禁仍会核对最终 DMG 中的启动路径权限：`.app`、`Contents` 和 `MacOS` 必须是真实目录并允许所有用户读取、遍历；`Info.plist` 和主程序必须是所有用户可读的普通文件，主程序还须允许所有用户执行。这个检查只验证 POSIX 权限位，不替代实际安装启动。

拿到批准发行的最终 `.dmg` 后，使用发布者事先锁定的 SHA-256、Developer Team ID、版本与架构检查**实际交付文件**。先为 `.app`、外层 `.dmg` 完成 Developer ID 签名，再公证并把票据附在外层 `.dmg`；不要把需要单独分发的 `.app` 与包内应用混为一谈。对最终字节执行以下检查，再执行 Tauri 更新签名并生成清单：

```bash
pnpm nx run aiao-desktop-tauri:verify-macos-distribution -- \
  /path/to/AiaoDesktop_0.2.0_aarch64.dmg "$FINAL_DMG_SHA256" "$APPLE_TEAM_ID" 0.2.0 arm64
```

脚本在私有副本上校验外层 DMG 的签名团队、公证票据与系统评估，再只读挂载、核对其中的 `io.aiao.desktop` 应用的签名、版本、架构及主程序执行权限。主程序必须是普通文件，并为所有用户保留执行位；不能靠签名完整性替代权限核对。检查结束卸载并删掉副本；输入包字节变化或任一检查失败都不出通过回执。通用包传 `universal`，Intel 包传 `x86_64`。这是对签名产物的门禁，不替代从官方 HTTPS 下载、Finder 安装、Gatekeeper 正常启动或真实离线验收。

### Windows 正式安装包分发门禁

在 Windows 发布验证机上使用 PowerShell 7、Node 和本仓库，针对**实际交付的 NSIS `.exe`** 执行下列命令。安装器摘要、版本及发布者证书的 DER SHA-256 都从可信发布清单或发布环境另外取得；不要从待测 EXE 反取期望发布者。证书轮换需更新这项审核值。先完成正式代码签名及时间戳，再验最终字节，随后才做 Tauri 更新签名与清单。

```powershell
pnpm nx run aiao-desktop-tauri:verify-windows-distribution -- `
  $FinalInstaller $FinalInstallerSha256 $ApprovedPublisherCertSha256 0.2.0
```

检查私有副本的字节与 SHA-256、Windows 报告的有效内嵌 Authenticode 签名、指定发布者证书 SHA-256、时间戳证书和 `Aiao Desktop` 的精确文件／产品版本；原件变化或缺任一项均退出非零。不执行安装器、不改证书库。此检查不判断安装器内嵌程序的架构、SmartScreen 的目标设备行为、WebView2 或任何安装流程：还要按 [Windows 实机交接](../../requirements/plans/windows-native-acceptance-kit.md)在获准架构上运行正式包。候选交叉构建的未签名 EXE 不是正式发行物。

### 正式更新源只读对账

经批准发布后，用上一步本地验签生成并保留的两份清单和当时另存的 `manifestPairSha256` 作基准。不得从正在验收的站点重取清单，也不得从待核对的本地文件重算预期摘要。设置与发行包构建时相同的 `AIAO_DESKTOP_UPDATE_ENDPOINT`，并传入公开完整性清单的正式地址：

```bash
pnpm nx run aiao-desktop-tauri:verify-live-release -- \
  ./dist/aiao-desktop-release/0.2.0 "$RELEASE_MANIFEST_PAIR_SHA256" \
  https://download.example.test/aiao-desktop/installers.json
```

本地两份清单与当时锁定的摘要不符、历史清单未绑定地址、或请求地址与批准的清单地址不符时，不发出任何请求。即使镜像或同主机的其他路径返回同字节，也不能代替正式地址通过。之后只发 HTTPS GET，不写远端，也不跟随重定向。两份清单须返回 200 并与本地逐字节一致；随后流式核对每个实际下载安装包的字节数和 SHA-256。成功时输出附有实际核对地址的 JSON 回执；内容被改写、安装包缺失、响应被截断或摘要不一致时命令退出非零。此步骤不替代平台签名、公证、系统安装升级或数据恢复实测。

## 卸载准备

打开「磁盘工具 → 卸载准备…」，选择「保留工作区并退出」或「删除工作区并退出」。两个选项均先处理未存储的文稿。删除选项清理安装版工作区的数据库、文件体及保留副本，外部导出备份可在重装后通过磁盘工具恢复。应用退出后，在 macOS 将应用移到废纸篓，在 Windows 的「设置 → 应用 → 已安装的应用」卸载。Windows 卸载器仍显示「Delete app data」时请留空；选中会中止卸载且不改动文件。需要删除工作区时，先在磁盘工具内确认删除，再卸载程序。重装同一应用标识的版本后，启动时选择「打开保留的工作区」。[保留和退出](../../requirements/evidence/2026-12-03/native-uninstall-choice.json) · [macOS 重装后恢复](../../requirements/evidence/2026-12-03/native-retained-workspace-recovery.json) · [macOS 删除后重装](../../requirements/evidence/2026-12-03/native-installed-erase-reinstall.json)

## 权限与本地数据

- 候选窗口从包内资源启动。天气、地图和远程应用等联网功能使用产品界面中的联网边界。
- 打包时保留 Tauri 的脚本哈希与样式 nonce 注入。Angular 使用开机样式的同一个 nonce 加载组件样式；`style-src-attr` 只允许模板样式属性，不放开任意 `<style>` 或内联脚本。菜单、Finder 和 TextEdit 的 [正式产物与 macOS 回归](../../requirements/evidence/2026-12-02/native-csp-regression.json) 不代表所有原生应用功能已验收。
- 安装版的「磁盘工具」显示系统应用数据目录下的 `workspace/`，例如 macOS 的 `~/Library/Application Support/io.aiao.desktop/workspace/`。原生 SQLite 数据库、文件体与活动代际分别保存在 `rxdb-data/`、`rxdb-files/` 和 `workspace-state.sqlite`。目录不可用时不会回退到浏览器存储。
- 只有包内主窗口可以使用目录、代际管理和 SQLite/文件体 IPC。没有通用文件权限，也不给远程集成应用访问；同一个安装工作区由一个应用进程独占。
- 主窗口由宿主按 `tauri.conf.json` 里同一份窗口配置建出（配置为 `create: false`），以便处理新窗口和下载（[D-34](../../requirements/decisions.md#d-34安装版的外部链接下载与网页内嵌)）：网页或集成应用请求打开的 http(s) 链接交给系统默认浏览器，应用内不开新窗口，其他协议一律拒绝；网页发起的下载存进系统「下载」文件夹，重名时加序号、不覆盖，桌面提示存下的文件名或失败。Safari 在不支持 `credentialless` 框的引擎里不内嵌普通网站，改为提示并提供「在浏览器中打开」。
- 测试用的独立 HOME 只隔离应用数据目录里的 `workspace/`。WebKit 的网站数据（`tauri://localhost` 的 localStorage、IndexedDB、OPFS 与缩略图缓存）由系统按应用标识放在真实用户目录的 `~/Library/WebKit/<应用标识>/` 和 `~/Library/Caches/<应用标识>/`，不随 HOME 改变；同一隔离标识的各次运行共用它。需要「全新首启」时先把这两个目录移到别处。
- 浏览器保留各自来源的工作区，与安装版不自动同步。完整备份用于显式迁移，不包含远程应用数据、第三方凭据和终端运行时镜像。macOS 隔离候选已实测 [Open 面板选包与退出重开](../../requirements/evidence/2026-12-02/native-workspace-open-panel.json)，也已在候选包实测 [Save 面板导出、取消和 Chromium 回读](../../requirements/evidence/2026-12-05/macos-native-backup-export-return.json)。正式安装包、Windows 与剩余故障验收见 [US-011](../../requirements/stories/platform/ADESK-US-011-tauri-local-workspace-migration.md)。
- macOS 候选的 `tauri://localhost` 在此前实测缺少本机 Terminal 所需的 `SharedArrayBuffer`。Finder 与 Dock 可启动；[原生目录初次实测](../../requirements/evidence/2026-12-02/native-workspace-candidate.json)和[此前仍用 WebView 存储的候选](../../requirements/evidence/2026-12-02/tauri-product-candidate.json)使用了不同的存储实现。
