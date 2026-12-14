# Windows x64 安装版验收交接

适用 [US-010 安装启动](ADESK-US-010-evidence.md)、[US-011 本地工作区](ADESK-US-011-evidence.md)和 [US-012 升级卸载](ADESK-US-012-evidence.md)。这是操作清单，不是 Windows 通过记录。macOS 交叉构建只检查产物结构，不能验证 Windows 安装、WebView2 或工作区生命周期。

## 可用候选包

安装与同 schema 生命周期验收使用包含原生启动重试的 `0.1.1` → `0.1.2` 双版本套件（`2e67cc95f`）。两包都保留运行中禁止覆盖和卸载删库保护，内嵌应用是 x64，应用标识相同，PE 版本为 `0.1.1.0` 和 `0.1.2.0`。解包的 EXE 已与 [macOS 当前候选](../evidence/2026-12-06/macos-inactive-window-paint.json) 核对入口 `main-6JRYQMC3.js`、样式、schema 模块和初始工作区卷。两包均未正式签名，实际 schema 都是 `2026120502`；不同 schema 或故障重试另按下文验收。不要混用同版本旧包。[安装器文件与 SHA-256](../evidence/2026-12-06/windows-native-current-startup-candidate-pair.json)

这两份安装器都不含后续的原生拖出实现。验证[跨窗口拖入系统文件资源管理器](native-file-drag-acceptance.md)需用另一份较新的隔离候选和独立测试账户或设备快照，不覆盖这套生命周期验收的起点。

候选存放在仓库的 `dist/aiao-desktop/windows-lifecycle-2e67cc95f/`。将两份安装器一并带到授权测试机；该目录是本地构建输出，不是下载地址。复制后先在该目录用 PowerShell 核对摘要：

```powershell
Get-FileHash -LiteralPath '.\Aiao Desktop Workspace Test_0.1.1_x64-setup.exe', '.\Aiao Desktop Workspace Test_0.1.2_x64-setup.exe' -Algorithm SHA256
```

逐项与上面的证据比对，不匹配则不运行。哈希只核对传输字节，不能使未签名候选成为可信发行物。

### 单个离线传输包

这台 Mac 已将本轮 Windows x64 测试材料暂存在 `dist/aiao-desktop/windows-native-acceptance-2e67cc95f.zip`（本地文件，未发布）。在授权设备上解压前，用 `Get-FileHash -LiteralPath '.\windows-native-acceptance-2e67cc95f.zip' -Algorithm SHA256` 对照[仓库里的独立交接回执](../evidence/2026-12-06/windows-native-acceptance-transfer.json)。解压后仍按该回执的 `members` 与四份原始证据核对安装器和夹具；包内 `SHA256SUMS.txt` 方便检查，不替代仓库锁定值。

- `same-schema/` 和 `cross-schema/` 各有一份不同的 `0.1.1`：前者的 schema 是 `2026120502`，后者是 `2026120101`。两套都使用 `current/` 下唯一一份 `0.1.2`，勿混用旧包或复用已升级工作区作为起点。
- `browser-backup/` 提供真实网页界面生成的合成数据备份；`migration-fault/` 提供独立的故障与重试夹具。`docs/` 是打包时的清单和原始摘要快照，实际验收以仓库当前清单为准。

ZIP 的完整性已在 Mac 逐文件读回核对；此结果不证明 Windows、WebView2 或正式分发通过。

仓库环境也可用只读命令自动核对。`PIN` 是独立取得的仓库回执，不能取自待验的 ZIP 或解压目录；第二次使用同一 ZIP 和解压后实际含 `START-HERE.txt` 的根目录。命令不会解压或启动程序：

```bash
PIN=aiao-desktop/requirements/evidence/2026-12-06/windows-native-acceptance-transfer.json
ZIP=dist/aiao-desktop/windows-native-acceptance-2e67cc95f.zip
pnpm nx run aiao-desktop-tauri:verify-windows-transfer -- "$PIN" "$ZIP"
pnpm nx run aiao-desktop-tauri:verify-windows-transfer -- "$PIN" "$ZIP" '<解出的 windows-native-acceptance-2e67cc95f 根目录>'
```

先检查 ZIP，摘要匹配后才解压；解压后应返回 `membersChecked: 12`，漏文件、多文件或交换两份同名旧安装器都失败。执行安装器的干净 Windows 测试账户不需要部署 Node 或 pnpm；没有仓库工具可按前文用系统 PowerShell 核对，或在有仓库环境的机器上先验证传输副本。上述结果只证明传输内容一致，不能代替运行时或正式签名检查。

## 开始前

- 使用授权的 Windows x64 测试设备和独立测试账户，只在隔离应用标识 `io.aiao.desktop.workspace-test` 下写入合成数据。记录 Windows 版本及构建号、架构、WebView2 版本、测试时间和安装包 SHA-256。候选包不是可信发行版；遇到签名或系统安全策略拦截时记为未通过该路径，不更改设备安全策略。
- 核对候选的 SHA-256 再运行安装器。不要用候选覆盖正式应用。无 Node.js、pnpm 等前端开发工具的系统才可作为独立启动证据。若系统未预装可用的 WebView2，分别记录联网准备运行时和应用本身断网启动的结果。
- 准备浏览器工作区和外部备份：浏览器侧创建 `Browser-Only.txt` 和一条备忘录，切换深色外观后，从「磁盘工具」导出备份。将它放在安装版工作区之外，记录备份和正文的 SHA-256。稍后在安装版创建不同的 `Native-Only.txt`，不要使用真实用户文稿。
- 正常退出后再读磁盘快照。在「磁盘工具」抄录测试工作区的位置；对活动库、登记库和文件体清单取摘要。使用快照或设备快照隔离每个故障子场景。记录注入发生的阶段，不能用确认前取消代替写入开始后的强制中断。

### 可复用的浏览器备份

[本机交接回执](../evidence/2026-12-06/windows-browser-migration-fixture.json)锁定浏览器 UI 实际导出的 `windows-browser-migration.aiao-backup`，位于当前 Mac 的本地暂存路径。备份 schema `2026120502` 与同 schema Windows 双版本候选一致。请把备份复制到 Windows **工作区之外**并用 `Get-FileHash -Algorithm SHA256` 核对回执；其中包含 `Browser-Only.txt`（正文为 `Aiao Desktop browser migration acceptance probe.`）、一条 `Aiao Desktop browser migration acceptance note.` 和明确选中的深色外观。导入确认栏应显示回执的 `sourceOrigin`；回环地址只是导出来源的记录，不必访问它。

这份文件可用于 Windows 系统选包、导入、重开读回及故障子场景，不替代 Windows 上独立浏览器工作区的双向隔离检查。正式包不沿用候选包回执。如果需要重做，在仓库根目录运行（先设 `FROZEN_WEB` 为已锁定的 `main-6JRYQMC3.js` 产物目录，`OUTPUT` 为待新建目录的绝对路径，且不得已存在）：

```bash
PIN=aiao-desktop/requirements/evidence/2026-12-06/windows-native-current-startup-candidate-pair.json
INDEX_SHA256=$(node -p 'require("./" + process.argv[1]).source.frontendIndexSha256' "$PIN")
AIAO_DESKTOP_DIST="$FROZEN_WEB" pnpm nx run aiao-desktop-e2e:stage-native-browser-backup \
  --excludeTaskDependencies --skipRemoteCache -- --output "$OUTPUT" --expected-index-sha256 "$INDEX_SHA256"
```

工具只监听回环，从两个新的 Chromium 会话完成真实 UI 导出与恢复，不使用个人浏览器资料；读取回执前先确认命令成功。重做会生成新的归档指纹，不能沿用已提交回执的归档摘要。Mac 上的浏览器控制组不是 Windows WebView2 或实机迁移证据。

## 在设备上执行

| 路径                       | 操作与观察                                                                                                                                                                                                                                                                                                                   | 对应证据                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| 全新安装、取消与重试       | 从空账户运行 NSIS；首次取消后检查系统应用入口、已安装应用记录和测试安装目录未出现可用版本。重新安装，分别从系统入口启动、正常退出并重开。                                                                                                                                                                                    | US-010 #2、#4、#5、#7            |
| 整机离线首次启动           | 安装后、首次启动前在测试设备上断开所有实际网络接口，保留断网证据；从系统入口启动。用 Finder 和 TextEdit 浏览或编辑本地文稿，确认远程内容没有伪造成功；重开后仍可用。                                                                                                                                                         | US-010 #3、#7                    |
| 持久化与工作区隔离         | 原生写入 `Native-Only.txt`、改外观、退出重进；浏览器不应看到 `Native-Only.txt`，原生不应自动看到 `Browser-Only.txt`。用原生系统选取面板导入浏览器备份，检查文稿字节、备忘录、外观、来源、导入结果，并退出重开复核。                                                                                                          | US-011 #1、#2、#4、#7            |
| 导入及目录故障             | 分开跑截断、路径非法、超限、不兼容备份；活动数据不变。再在测试卷上分别制造低空间、暂存目录写入拒绝以及数据写入但活动指针尚未切换时的终止。最后撤销工作区访问并启动，复原后重试。记录失败提示、是否清理暂存和是否保留原数据；拒绝访问时不得静默换存储。                                                                       | US-010 #6；US-011 #3、#5、#6、#7 |
| 安装器在应用运行时拒绝继续 | 保持旧版本运行并编辑未存储文稿，分别启动新版 NSIS 和卸载入口。检查安装器停住、旧进程仍正常并可继续编辑；在应用内先取消退出，再存储退出，检查原文稿。                                                                                                                                                                         | US-012 #2、#4、#8                |
| 升级和中断重试             | 使用同一应用标识的两个版本。先观察当前版本、目标版本、发布源和签名/摘要，再按应用提示保存及退出。分别验证正常升级，以及在安装器实际写入开始后终止、按安装器指引重试。记录被替换版本、重试版本、能否运行、数据及设置；成功迁移使用下文的真实不同 schema 旧包；有意制造迁移失败则另用合成夹具验证活动指针不切换。              | US-010 #5；US-012 #1、#3、#4、#8 |
| 拒绝系统卸载器直接删数据   | 退出应用后，在系统卸载器勾选「Delete app data」并确认。卸载应中止、提示使用磁盘工具，安装入口、活动库、登记库及文件体应保持原样。重跑卸载，留空该选项，确认只移除应用。                                                                                                                                                      | US-012 #5、#6、#8                |
| 保留及删除后的重装         | 先用「保留工作区并退出」，通过系统卸载、重装同一应用标识，确认有显式恢复入口。用合成工作区模拟待恢复标记写入失败，确认原数据、待恢复状态及重试入口仍在；解除故障后在同一窗口重试，读回文稿并确认下次启动不再提示恢复。另开隔离场景，在应用内明确选择删除工作区，再卸载重装，验证旧文稿和待恢复记录不存在、外部备份摘要不变。 | US-012 #5、#6、#7、#8            |

## 真实旧安装包 → 新安装包：验证成功迁移

[当前跨 schema 安装器证据](../evidence/2026-12-06/windows-cross-schema-current-startup-handoff.json)锁定历史 `0.1.1 / main-PXDCIVA2.js / 2026120101` → 当前 `0.1.2 / main-6JRYQMC3.js / 2026120502`。两份安装器的应用标识相同，解包后的 x64 EXE 实际包含各自的 Web 入口和不同 schema 模块。两份包已放到 `dist/aiao-desktop/windows-lifecycle-schema-20261201-to-20261205-2e67cc95f/`。**同名同版本不代表相同构建**；用上面的 PowerShell 命令逐项对照这里的摘要，不使用前文同 schema 套件的 `0.1.1`。搭配 `main-RPPY4NCI.js` 的[上一套组合](../evidence/2026-12-06/windows-cross-schema-maps-streamline-handoff.json)保留用于回溯。

1. 另开一个干净的隔离测试账户或恢复到初始设备快照。安装该 `0.1.1`，由旧应用自己创建工作区。在内置 TextEdit 保存 `Native-Only.txt`、切换深色外观，再正常退出。记录原生界面、文稿正文摘要、基础库摘要和 schema `2026120101`；工作区登记不得已有活动代际。不要导入或改写数据库制造这个起点。
2. 不卸载旧版、不重置工作区，用匹配摘要的 `0.1.2` 原位升级应用，然后启动。记录版本、原生窗口和同一工作区可否读回正文及深色设置；正常退出并再次启动复验。
3. 记录基础库与新活动库的 SQLite 快检、登记库只指向一个新代际、两代文稿摘要相同；基础库仍为 `2026120101` 且摘要不变，活动库为 `2026120502`。单独记录安装器中断或应用迁移中断，不与成功路径混算。此路径仍需 Windows 实机；未签名的内部包也不能证明官网发布或签名更新链路通过。

从 Windows 带回的只读取证副本必须保留末两级 `io.aiao.desktop.workspace-test/workspace`，且只含合成验收数据。升级前（步骤 1）即保存旧库回执，不可用升级后残留的基础库回填。可以在另一台已有 Node 26 的取证主机跑命令，Windows 不必安装开发工具。为避免 Nx 日志混入回执，保留完整输出，在交付前提取实际脚本输出的单个 JSON 对象：

```bash
PAIR=aiao-desktop/requirements/evidence/2026-12-06/windows-cross-schema-current-startup-handoff.json
pnpm nx run aiao-desktop-tauri:capture-cross-schema-source -- "$OLD_WORKSPACE" "$PAIR"
# 首次正常退出后：另存 JSON 为 FIRST_JSON。
pnpm nx run aiao-desktop-tauri:verify-cross-schema-upgrade -- "$UPGRADED_WORKSPACE" "$PAIR" "$PRE_UPGRADE_JSON"
# 只读重开并正常退出后：使用首轮原件，另存本轮 JSON。
pnpm nx run aiao-desktop-tauri:verify-cross-schema-upgrade -- "$REOPENED_WORKSPACE" "$PAIR" "$PRE_UPGRADE_JSON" "$FIRST_JSON"
```

重开回执绑定同一安装器对、升级前回执和首轮回执，并要求活动代际、文件体索引及目录索引与首轮相同。取证工具只读校验两库、登记、原库与文件体摘要、原目录项及内容引用、文稿字节和深色外观。只有取证工具内锁定的当前或历史安装器对才允许 [D-28](../decisions.md#d-28文件类型关联与打开方式) 在原位置替换字节完全匹配旧静音样例的 `Music/lofi-loop.mp3`；同名、同长度但已编辑的文件不在例外内。已清空的备份导出暂存目录允许保留，残留归档不允许。`runtime: not-verified` 表示仍需实机界面、安装结果和两次正常关闭的证据。 [旧版落盘工具演练与负例](../evidence/2026-12-06/windows-cross-schema-verifier-rehearsal.json)不计实际迁移，也不能代替新版升级前回执。

## 用合成旧库验证迁移失败与原地重试

用同一 Web 产物打包的两份候选虽然应用版本不同，但数据库 schema 相同，直接互相安装不会触发迁移。当前 `main-6JRYQMC3.js` 的实际 schema 是 `2026120502`；后续套件按各自冻结 Web 提交的 `schema-fingerprint.snapshot.json` 核对版本，不沿用旧包值。下述**合成旧库**补测 US-012 #3 的失败、保留和重试，不代替真实旧版安装器到新版的升级。相同夹具的 [macOS 原生演练](../evidence/2026-12-05/macos-native-legacy-migration-rehearsal.json)已验证：失败时活动指针未切换；解除故障后实际执行主目录迁移，原文稿字节不变。

被测候选的 schema 为 `2026120502` 时，可直接使用本地 `dist/aiao-desktop/windows-migration-fault-fixture-2026120502/windows-migration-fault-fixture-2026120502.zip`，不用在 Windows 安装 Node 或重造夹具。用 `Get-FileHash -Algorithm SHA256` 核对[归档摘要](../evidence/2026-12-06/windows-migration-fault-fixture-handoff.json)，解压到隔离目录并核对 `fixture.json` 的摘要，再从第 3 步开始。它与上节的安装器是两个独立交付物；只在 Windows 实测后才登记这条路径通过。

1. 用隔离候选创建测试工作区，在应用内保存一份合成的 `Native-Only.txt`，正常退出。不要使用正式标识、已有代际的工作区或真实用户文稿。可以在另一台机器用已正常退出的隔离候选制作这组数据，再把夹具传到 Windows 测试机；在 Windows 的验收步骤不能省略。
2. 从磁盘工具确认隔离候选的 `io.aiao.desktop.workspace-test/workspace`，在仓库根目录用下列任务制作两份夹具。输出目录必须不存在且在源工作区之外。工具检查两库、登记状态、旧主目录迁移前置条件和测试文稿，把 `blocked`、`retry` 与 `fixture.json` 写入输出目录，不写源工作区。若输出没有 `fixture.json`，或 `fromVersion` 与被测候选的 schema 版本不同，整套夹具不可用。

   ```bash
   pnpm nx run aiao-desktop-tauri:prepare-migration-fixtures -- '<隔离候选的 workspace 路径>' '<新输出目录>'
   ```

3. 把 Windows 测试工作区另存到外部备份；确认候选没有运行，再复制 `blocked` 的内容到空的隔离测试工作区。核对基础库 SHA-256 与 `blockedDbSha256` 一致后启动。界面应显示升级失败和恢复建议。正常退出后，基础库摘要不变、旧主目录仍为 `prasenjit`，登记库没有活动或待恢复代际，也没有残留的新代际文件。保留这一轮工作区作证据。
4. 候选退出后，改用 `retry` 的内容作为同一隔离测试位置的工作区（相同旧 schema、同一文稿，仅去掉预设故障）。核对 `retryDbSha256`，再启动。应能登录并读回文稿。退出后基础库摘要不变；登记库指向新代际，旧库和新库快检均 `ok`。基础库仍为 `2026112101` / `prasenjit`；新库的版本应为 `fixture.json.fromVersion`（即候选 schema），主目录为 `stevejobs`，两代的文稿文件体 SHA-256 均与 `probeBodySha256` 一致。以上是两个独立对照。US-012 的原地重试必须另取证：保留失败工作区的快照，在候选关闭时仅对 `blocked` 测试工作区移除 `aiao_qa_block_migration` 触发器并截断 WAL，记录修改后的基础库摘要，再从同一工作区启动并重复成功路径的检查。不能对原库操作。

两次候选正常退出后，把仅含合成数据的隔离 `workspace` 分别复制到取证目录，仍保留末两级 `io.aiao.desktop.workspace-test/workspace`。在 Node 26 测试主机（不要求 Windows 验收机安装开发工具）核对落盘证据：

```bash
pnpm nx run aiao-desktop-tauri:verify-migration-workspace -- "$BLOCKED_WORKSPACE" "$PINNED_FIXTURE_JSON" blocked
pnpm nx run aiao-desktop-tauri:verify-migration-workspace -- "$RETRY_WORKSPACE" "$PINNED_FIXTURE_JSON" retry
pnpm nx run aiao-desktop-tauri:verify-migration-workspace -- \
  "$SAME_WORKSPACE" "$PINNED_FIXTURE_JSON" same-workspace-retry "$PRE_RUN_BASE_SHA256"
```

`PINNED_FIXTURE_JSON` 使用制备时另存的原件；第三条的摘要必须在同一工作区移除触发器、截断 WAL 后、重开应用前采集，不能在测试结束补算。工具拒绝非隔离目录、待提交的 WAL/回滚日志与残留代际；核对活动指针、两代版本、主目录、基础库摘要和文稿 SHA-256。输出的 `runtime: not-verified` 表示未判定应用是否真实运行或界面是否符合预期，仍需保留 Windows 实机记录。[取证工具演练](../evidence/2026-12-06/native-migration-workspace-verifier-rehearsal.json)验证了两种 schema 的空登记负例及历史 macOS 新代际拓扑。

`fixture.json` 的 `windowsRuntime: not-run` 是固定边界：制作、校验或复制这两份工作区不会执行任何 Windows 验收。[历史工具演练](../evidence/2026-12-06/native-migration-fixture-tool-rehearsal.json)和[新旧 schema 对照](../evidence/2026-12-06/native-migration-fixture-schema-rehearsal.json)用 Mac 隔离候选的工作区副本验证夹具生成与触发器正反例，不替代 Windows 运行时。

## 引擎矩阵自检（US-010 AC#8）

安装隔离候选后、开始其他路径前运行一次，确认 WebView2 上的引擎能力。测试机不需要 Node；用 PowerShell 设置两个环境变量后启动已安装的应用（安装目录以安装器实际显示为准）：

```powershell
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("aiao-engine-check-" + (Get-Date -Format yyyyMMddHHmmss)))
$env:AIAO_DESKTOP_ENGINE_CHECK_REPORT = Join-Path $dir 'report.json'
$env:AIAO_DESKTOP_ENGINE_CHECK_ACTIVATION = 'manual'
Start-Process -Wait -FilePath "$env:LOCALAPPDATA\Aiao Desktop Workspace Test\aiao-desktop.exe"
Get-FileHash -Algorithm SHA256 $env:AIAO_DESKTOP_ENGINE_CHECK_REPORT
```

窗口左上角出现蓝色按钮时用实际鼠标点击，共三次（指针锁定、新窗口、剪贴板读取）。若弹出新窗口、权限或下载提示，记录原文后关闭，不改设备策略。应用写完报告会自行退出；退出码 0 表示探针跑完，2 表示超时，3 表示环境变量写错。把 `report.json` 与摘要带回取证主机，用 `engine-check -- verify` 校验并归档（见 [安装版说明](../../apps/tauri/README.md#引擎矩阵自检)），同时记录 Windows 版本、WebView2 版本与安装器摘要。CI runner 上的同一报告只作自动化证据层，不代替这一次实机记录。

## 证据交付

每条路径登记「通过／失败／未运行」、版本前后、安装包摘要、系统窗口截图、错误原文和重试结果。落盘文件仅归档测试数据的相对路径及摘要，去掉用户名、凭据和无关用户文件。签名的正式安装包、官方更新源及受支持架构清单另按 [安装版发布说明](../../apps/tauri/README.md) 取证。正式 EXE 还须在 Windows 上运行 [最终安装器分发检查](../../apps/tauri/README.md#windows-正式安装包分发门禁)，用发布端预先锁定的安装器和发布者证书摘要；将回执与实际安装记录分别归档。只有系统确认前取消、交叉构建或安装器能被解包时，对应的中断或发布 AC 仍未通过。
