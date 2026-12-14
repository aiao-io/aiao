# macOS 原生候选剩余验收

这份清单覆盖 [US-010](ADESK-US-010-evidence.md) 的整机离线首次启动，以及 [US-012](ADESK-US-012-evidence.md) 的系统覆盖故障复验。使用当前 Mac 即可；不需要第二台 Mac。不改 `/Applications`、真实工作区或系统安全策略。

整机离线包不含后续的原生拖出实现。验证[跨窗口拖入系统 Finder](native-file-drag-acceptance.md)时用另一份较新的隔离候选和空 HOME，不启动或替换下文预留的离线包。

## 整机断网首次启动（US-010 #3、#7 的 macOS 部分）

0. 独立 HOME 只隔离原生工作区。WebKit 网站数据（localStorage、IndexedDB、OPFS 与缩略图缓存）按应用标识存在真实用户目录的 `~/Library/WebKit/io.aiao.desktop.workspace-test/` 与 `~/Library/Caches/io.aiao.desktop.workspace-test/`，此前各次隔离候选运行都写入过这里（2026-12-14 引擎自检时实测）。断网首启前由人把这两个目录移到别处（不要删除），首启后再记录它们是否重新生成；不移开时只能记为「原生工作区首启」，不能记为整机全新首启。
1. 先在联网时准备本地已核验的候选包和两个空白测试目录：安装目录、测试 HOME。记录应用标识、版本、架构、包摘要和安装后摘要；不要打开这个副本预热工作区。使用[包含 Mac 白窗修复的 `0.1.2` 候选](../evidence/2026-12-06/macos-inactive-window-paint.json)，应用标识是 `io.aiao.desktop.workspace-test`。已核对内嵌 Web 入口和样式；以本轮[离线候选指纹](../evidence/2026-12-06/macos-offline-kit-inactive-window-candidate.json)为准，不与[同版本旧套件](../evidence/2026-12-06/macos-offline-kit-maps-streamline-candidate.json)混用。
2. 由人在 Mac 本地断开实际网络路径（Wi‑Fi、有线、手机共享、VPN 等活跃链路），避免远程会话失联后无法恢复。记录断网前后及第二次启动时的网络状态；验证此时外部请求失败。只阻止候选进程联网、只拦浏览器请求，或只关 Wi‑Fi 而有线仍连通，都不算整机断网。
3. 在断网状态下从已安装副本启动，确认独立窗口、登录和 Finder 可用，打开本地示例文稿并在测试工作区存入新的标记正文并修改外观。试开一个明确需要联网的入口，记录它如何提示或失败，不把缓存内容记作联网成功。
4. 正常退出，仍断网时从同一包、同一测试 HOME 重开并读回标记正文，确认深色设置仍选中，再正常退出。检查活动库和登记库的 SQLite `quick_check`、初始化标记和写入正文摘要，再恢复原网络状态。记录用户看到的提示和两次启动结果，不记录真实工作区或网络地址。

取证工具已入库。联网时在仓库根目录用 Node 26 暂存一个已构建的 `--isolated` 候选；用其他路径时替换最后一个参数：

```bash
pnpm nx run aiao-desktop-tauri:macos-offline-kit -- \
  "$PWD/aiao-desktop/apps/tauri/src-tauri/target/debug/bundle/macos/Aiao Desktop Workspace Test.app"
```

记下输出中的 `/private/tmp/adesk-macos-offline-kit.…` 目录。这台测试 Mac 已另行暂存修复版，目录见[回执](../evidence/2026-12-06/macos-inactive-window-paint.json)的 `offlineHandoff.separateTemporaryKit`。临时目录被清理后，从已核验的候选重新准备。取证工具使用 Node 26（断网前运行 `node --version` 确认已就绪），实际应用以独立 HOME 和不含 Node、pnpm 的系统 PATH 启动；不要双击 `.app`，否则可能用到默认 HOME。

断网前，先在本机 Terminal（仓库根目录）核对预留套件，保持此 Terminal 打开：

```bash
EVIDENCE=aiao-desktop/requirements/evidence/2026-12-06/macos-offline-kit-inactive-window-candidate.json
NODE26=$(command -v node)
"$NODE26" --version  # 应为 v26.x
KIT=$("$NODE26" -p 'require("./" + process.argv[1]).temporaryKit' "$EVIDENCE")
pnpm nx run aiao-desktop-tauri:check-offline-kit -- "$KIT" "$EVIDENCE"
```

预检只读检查真实签名、候选与脚本摘要、空 HOME 及不存在阶段回执，也确认主程序路径不经符号链接、当前用户有执行权限。只有临时副本被用于[真实权限对照](../evidence/2026-12-06/macos-offline-kit-executable-preflight.json)；若提示主程序不可执行，请重新暂存已核验候选，不要修改系统安全设置。输出 `offlineAcceptance: not-run`；联网时可执行。若套件缺失，按前文用**同一包**重新暂存，并手动把 `KIT` 改成新目录。预检不启动应用、不改变网络；它不能代替下面的断网流程。[本机正反例](../evidence/2026-12-06/macos-offline-handoff-preflight.json)已确认当前套件可用，同版本旧指纹和非暂存目录均被拒绝。

1. 人工断开全部实际链路并确认外部请求失败后，在同一 Terminal 执行 `"$NODE26" "$KIT/offline-acceptance.mjs" first`。它先校验应用标识、签名和暂存摘要，拒绝仍有 IPv4/IPv6 默认路由或活跃接口的机器。自动检查不能替代人工断链。
2. 登录后从桌面菜单栏的「聚焦」打开内置「文本编辑」（搜 `TextEdit`；不是 Finder 中 macOS 自带的 `TextEdit.app`）。用 `⌘S` 将 `Native-Offline-Probe.txt` 保存到 `Documents`，正文精确为 `Aiao Desktop native offline persistence probe.`。在 Aiao Desktop 的「系统设置 → 外观」点选「深色」，确认已选中且桌面改为深色（不要选「自动」）。记录一次明确需要联网的入口在断网时的真实提示。保持断网，用 `⌘Q` 正常退出；工具自动取第一份 SQLite 快照。
3. 仍断网，执行 `"$NODE26" "$KIT/offline-acceptance.mjs" reopen`，在应用中读回标记正文，确认「深色」仍选中、不要再次设置，然后用 `⌘Q` 正常退出。工具再次记录启动前后网络状态、应用退出码和工作区快照；两库快检、唯一标记正文、明确保存的深色外观和文件记录/文件体摘要都必须通过，且两份快照必须一致。保留 `candidate.json` 和两套取证文件，再恢复原网络。不记录真实工作区或网络地址。

已更新本机暂存套件内的取证脚本：原生登记库的工作区元数据和保留重装表都必须为空。活动代际、待恢复、待抹除或保留标记不会被误计为干净首启；包指纹未变，测试 HOME 仍为空。[真实登记库正反例与只读复核](../evidence/2026-12-05/macos-offline-registry-check.json)。取证脚本还会核对标记文稿确实位于种子工作区的 Documents，并在快照中比较文件类型和父目录。[文稿目录正反例](../evidence/2026-12-06/macos-offline-documents-location.json)

取证工具还会在打开只读库前检查两个 SQLite 库的 WAL 和回滚日志；存在非空日志时拒绝取证，不会按上次已提交的数据误报通过。本机预留套件只更新了取证脚本，没有替换应用或启动预留测试 HOME。[真实 SQLite 回归与脚本摘要](../evidence/2026-12-06/macos-offline-rollback-journal-guard.json)

两轮须从已解锁的本机登录会话运行。锁屏或已有另一个 Aiao Desktop 原生进程时不启动候选，也不写本轮回执。重开前先确认首轮正常退出、断网采样完整且时序正确、磁盘快照未被改动；不要覆盖失败回执。预留套件已更新脚本，原包指纹和空白 HOME 未变。[真实锁屏负例及回归](../evidence/2026-12-06/macos-offline-console-and-reopen-guard.json)。

深色外观门禁已用历史联网工作区的停机副本做[正反回归](../evidence/2026-12-06/macos-offline-appearance-check.json)；仅副本写入合成设置。保留给本机断网的候选包与空 HOME 没动，只替换了取证脚本。

### 交付与失败重试

交付 `candidate.json`、两次的 `*.start-network.json`、`*.end-network.json`、`*.exit.json` 和 `*.workspace.json`。另记下断链方式、断网期间尝试的联网入口及界面原文、重开后读回文稿和深色外观的结果。自动文件只能证明启动前和退出时的网络状态以及磁盘快照，不能代替期间始终断网和界面实际可用的人工记录。应用日志仅在排障时检查，不直接归档。

回到仓库根目录，用暂存套件路径替换 `<套件目录>`，把自动回执和仓库里对应的候选证据核对：

```bash
pnpm nx run aiao-desktop-tauri:verify-offline-evidence -- \
  '<套件目录>' \
  aiao-desktop/requirements/evidence/2026-12-06/macos-offline-kit-inactive-window-candidate.json
```

当前暂存套件使用上面这份指纹；同为 `0.1.2` 的旧候选 Mach-O 摘要不同，不能交叉使用。命令只读取九份 JSON 回执和预先锁定的候选证据，不读取应用日志。除了比对候选指纹，还要求 `candidate.json` 的原始字节符合预检使用的 `candidateReceiptSha256`；不要重新格式化原回执，缺少该摘要的旧证据不能用于本轮验收。它还校验四份断网采样的时序、两次正常退出、首启期间的初始化时间、两库快检、持久化的深色设置与两份工作区快照。旧演练回执缺少深色设置时不升级为本轮通过。成功后归档输出和原回执；输出中的 `manualAcceptance: not-verified` 不会改成通过，仍要附上前述现场记录。若使用重新打包的候选，应传入该候选在测试前独立核验的证据，不能临时拿回执本身当作预期摘要。

若中途恢复了网络、应用异常退出，或未生成完整的 `first` 证据，保留该轮为失败或未完成；不要清掉旧记录或用已有数据重跑首启。从原候选重新备一份空 HOME，再从 `first` 开始。若脚本在实际启动之前就拒绝了联网状态，且目录只含候选、脚本、`candidate.json` 和空 HOME，可在断网后使用原预留套件。

[独立联网演练](../evidence/2026-12-05/macos-offline-collector-rehearsal.json)已证实候选能保存并重开文稿。[入库取证工具的验证](../evidence/2026-12-05/macos-offline-kit-reproducibility.json)验证了拒绝联网与篡改包，并用演练库核对只读取证结果，没有使用留给断网测试的 HOME。两轮均不计整机断网验收。

## 真实旧库升级后从界面读回（US-012 #1）

当前 Mac 的联网隔离候选已完成这个场景，[实际界面和正常退出回执](../evidence/2026-12-06/macos-real-cross-schema-gui-and-clean-exit.json)已归档。下列步骤供独立复验；不要重用已迁移的暂存 HOME 做首轮。

已有 [真实 `0.1.0` 旧库升级至 `0.1.2` 的落盘证据](../evidence/2026-12-06/macos-native-real-prior-schema-upgrade.json)，但当时以 SIGTERM 结束，不能证明界面读回或 `⌘Q` 正常退出。本路径用**另一份未迁移的旧工作区**，不要占用整机断网测试的空 HOME。先在仓库根执行只读预检（锁屏时也可运行）；`KIT` 是当前测试机的暂存路径，并非安装目录：

```bash
KIT=$(cat /private/tmp/adesk-macos-cross-schema-ui.path)
PIN="$PWD/aiao-desktop/requirements/evidence/2026-12-06/macos-native-real-prior-schema-upgrade.json"
pnpm nx run aiao-desktop-tauri:macos-migration-acceptance -- check "$KIT" "$PIN"
```

预检验证 `0.1.2` 候选严格签名校验和两个包内摘要，以及未启动的 `2026120101` 旧库、空活动登记及旧版数据摘要。不能用预检代替真实两轮启动。

1. 解锁后在**本机 Terminal** 执行 `pnpm nx run aiao-desktop-tauri:macos-migration-acceptance -- first "$KIT" "$PIN"`。不双击候选，不与其他 `aiao-desktop` 进程同时运行。工具使用隔离 HOME 和系统 PATH；开始前写包指纹与升级前回执。在内置 Finder 和 TextEdit 读回 Desktop 的 `Native Isolation 20261205.txt`、Documents 的 `Update Rehearsal.txt`，核对浅色设置。不要编辑测试文稿。用 `⌘Q` 正常退出。
2. 首轮命令成功后执行 `pnpm nx run aiao-desktop-tauri:macos-migration-acceptance -- reopen "$KIT" "$PIN"`。工具先核对包未变、首次退出码和同一迁移代际；随后再次打开原生候选。在应用内重复读回两份文稿和浅色设置，再 `⌘Q` 退出。
3. 保留 `$KIT/migration-receipts` 的 `candidate.json`、`before.workspace.json`、`first.exit.json`、`first.workspace.json`、`reopen.exit.json`、`reopen.workspace.json`，另附两轮实际界面记录。日志只用于排障。锁屏或预检失败不会启动候选；实际尝试失败后不要覆写回执或回填正常退出，先保存该轮，再从原旧库重建独立套件后重试。既有 `verify-mac-cross-schema` 只读入口仍可用于历史快照回归，不会替代启动和退出记录。

核对新活动代际为 `2026120502`、两次代际与文件体清单一致、原库与两个合成文稿的摘要匹配。除 D-28 指定的 `Music/lofi-loop.mp3` 外，工具还逐项核对所有旧文件体同路径保留且字节不变；对出厂样例按旧／新摘要验证实际替换，不允许其他文件以相同大小的内容静默变化。[真实留存副本正反例](../evidence/2026-12-06/macos-real-cross-schema-file-body-preservation.json)。 文件体存在不等于 Finder 仍可访问：两轮回执的 `preservedDesktopFileRows` 还须等于旧库的 186 条，核对原文件和目录的名称、父目录、类型及内容引用；出厂音频只允许内容引用按上述规则替换。[目录与引用正反例](../evidence/2026-12-06/macos-real-cross-schema-directory-preservation.json)。工具只读检查落盘状态，发现非空 WAL 或回滚日志会失败；不要手工清理或 checkpoint 来补成正常退出证据。`runtime: not-verified` 必须和两轮界面与退出记录一起归档才可作为验收依据；仍不抵扣 Windows、正式分发或整机断网。

## 升级应先暂存，原地覆盖只作故障对照（US-012 #4 的 macOS 部分）

[现有实测](../evidence/2026-12-05/macos-finder-replacement-interrupted.json)表明，Finder 原地替换中断后可能移除旧版；从本地 DMG 手工重装能恢复工作区，但不等于保留旧版。[暂存路径实测](../evidence/2026-12-05/macos-finder-staged-copy-retry.json)在 Finder 已写入 8 MiB 时中断，旧版仍可打开，重试后两个版本均读回原稿。正式包复验应走这一保留旧版的路径：新包先放在不同路径，验证后再移除旧包。两个版本不要同时打开同一工作区。下面的原地覆盖步骤仅用于复现反例，不作为发布操作。

1. 在临时安装目录放入校验通过的 `0.1.0`，同标识的 `0.1.1` 从只读源准备，另存原版与原工作区的合成夹具；记录两包的校验值、测试目录和合成文稿摘要。确认旧版进程已退出。
2. 先启动观察探针，再在 Finder 的同名确认框确认「替换」。观察目标或暂存文件确实开始写入新版、尚未写完，再中断测试源；记录实际部分字节数、系统结果，以及旧包是否还能启动。仅看见替换确认、选择停止、完整覆盖或中断一份普通文件复制都不算。
3. 未启动任何残缺包前，核对工作区未变。重试使用同一份校验通过的本地磁盘映像，验证新版完整、可启动，读回原文稿及外观，正常退出后复核两库和文件体。旧包不再可启动时按实际情况记录，不能把手工恢复旧包说成 Finder 自动保留。若遇到 Gatekeeper 拦截，记录未通过的路径，不改变设备信任设置。

正式签名、公证、官方更新源和 Windows 原生验收仍单列。这两项本机通过也不能关闭整个 Epic。
