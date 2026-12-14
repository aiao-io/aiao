# Aiao Desktop 验收台账

## 2026-12-14 US-219 远程文件阶段 A（本机档）

在开发分支（main `2d0224ad2` 加当时未合并的 #286 与本功能改动）上，本机 macOS 27.2.1（Node 26.12.0，Playwright 1.66.0，Chromium 160.0.8195.19）对正式 Web 构建运行 `pnpm nx run aiao-desktop:gateway-files-browser-test`，连跑 **3 轮 2/2 全部通过**。用例在「设置」登记只授 Files 的回环网关目标后打开新的内置应用「远程文件」：键盘进入目录树（敏感名不出现，符号链接、FIFO 与硬链接带不可操作说明）、文本原文与二进制 / 超限占位、复制到「下载」并经 Finder「下载文件」取回核对字节、同内容再复制不经网关传字节（复用前重算 SHA-256）且本地副本删掉后改为重新拉取、远程复制的确认卡 Esc 拒绝与允许（同目录按 Finder 规则改名）、远程增删改后按游标增量更新、刷新桌面后保存的索引与失败原因仍在且等待确认的任务标为中断并可重试；第二个用例冻结网关推送，在 zh-CN 下得到 conflict / refused（文件被换成指向授权目录外的符号链接）/ missing 三种原因，以及无授权目录网关的「能力不可用」。树、详情、传输列表与确认卡同屏的 axe 扫描 0 违规。[证据](evidence/2026-12-14/remote-files-local-browser.json)

同批 `aiao-desktop-web:test` **3403/3403**（270 个文件），`aiao-desktop:gateway-test` **172/172**（覆盖率门禁通过）。实现中查出网关推送的一处缺口：去抖到期时以「这次重扫有没有变化」决定推送，某个客户端先拉增量就会吞掉其他客户端的推送；改为按游标是否前进推送，回归用例在旧实现上 5 秒内收不到通知、新实现通过。

未覆盖：阶段 B（局域网档的登记目标接入、异机断线补齐、上传与整理、确认卡延迟 P95）；浏览器回归里没有点下载的「取消」（回环上拉取太快，由传输单测覆盖）；人工 VoiceOver。

同日继续把阶段 B 的功能做完并先在本机档验证：网关补齐新建文件夹、改名、移动、删除（删除前数清条目，子树藏着 `.git` 等受保护名字时整个拒绝）与分块上传（按大小 + SHA-256 在授权目录里协商同内容，命中不传字节；覆盖带版本原子替换），全部经确认卡；桌面新增整理面板、未授权目标的不可选项与登记入口。同一条浏览器回归新增第三个用例，并经 Playwright 转发网关 WebSocket 在确认卡等待时掐断连接：进行中的复制标为失败且不重放，重连后断线期间的增删按游标补齐。3 个用例连跑 3 轮通过；`aiao-desktop-web:test` **3409/3409**（271 个文件），`aiao-desktop:gateway-test` **180/180**。回归里查出整理面板的输出与原生 `select` 事件同名（输入框选中文字时冒泡到宿主，窗口把 Event 当行键），已改名并让回归在页面出现未捕获异常时失败。[阶段 B 本机档证据](evidence/2026-12-14/remote-files-stage-b-local-browser.json)。AC#10～AC#13 标 ⚠️，局域网档与 AC#14 的确认卡延迟待按 LAN 套件在两机取证。为此在 LAN 套件里加了 files 段（插桩网关发卡前一刻记 B 机时间，A 机记卡上「Allow」完全可见），本机回环演练 30 个样本 P95 30.74 ms；演练时发现 A 机脚本的目标登记还按旧版设置面板，在现行面板上超时，已改为现行流程（四个旧分段同受影响）。[回环演练](evidence/2026-12-14/remote-files-lan-loopback-rehearsal.json)。

## 2026-12-14 US-010 AC#8 引擎矩阵自检（macOS 半边）与安装版外链、下载补齐

在 `2d0224ad2`（main，含 #274 依赖升级）加本分支改动上，本机 macOS 27.2.1（Apple M1 Max，Node 26.12.0）构建正式 Web `main-PVOGMOXN.js` 与隔离候选 `0.1.0`（宿主 Tauri 2.12.5），运行 `node aiao-desktop/apps/tauri/engine-check.mjs run <候选.app> <证据.json>`。宿主在安装包自己的页面里逐项探测 42 项能力（WebKit `22625.2.8.11.9`），最终轮报告 **27 支持、10 不支持、1 部分、3 观察、1 未运行**；需要激活的项用宿主进程内合成的系统鼠标事件，不代表物理输入。结论逐项见 [US-010 验收记录](plans/ADESK-US-010-evidence.md)：剪贴板读取会弹系统「粘贴」确认并卡住整个页面（无激活两轮约 128.5 / 129.9 秒后拒绝，另一轮卡满 10 分钟，[超时报告](evidence/2026-12-14/macos-engine-check-clipboard-timeout.json)；与按 UA 撤下 `clipboard:read` 一致）；`blob:` 的图片、媒体与 Worker 可用而 `fetch` 失败；指针锁定在有焦点时也被拒；`credentialless` 不支持。[最终报告](evidence/2026-12-14/macos-engine-check.json) · [修复前报告](evidence/2026-12-14/macos-engine-check-before-host-fix.json) · [首轮有焦点的报告](evidence/2026-12-14/macos-engine-check-launchservices-first.json)

修复前一轮查出新窗口与 `<a download>` 两处静默失败、Safari 内嵌依赖的 `credentialless` 不受支持，按 [D-34](decisions.md#d-34安装版的外部链接下载与网页内嵌)（2026-12-14 用户确认）补齐：宿主从同一份配置建主窗口并处理新窗口（http(s) 交系统浏览器）与下载（存进「下载」文件夹、补建缺失的目录），桌面提示下载结果，Safari 在不支持 `credentialless` 的引擎里提示并提供「在浏览器中打开」，GitHub 应用在安装版点网页登录时说明改用令牌；顺带去掉 GitHub 帮助链接打开后误报「请允许打开外部页面」的提示（`noopener` 的 `window.open` 按规范总是返回空）。最终轮下载落盘通过。Rust 宿主 **38/38**（`cargo fmt --check`、`cargo clippy` 无告警）、Tauri 工具 **118/118**（含新增自检工具与窗口配置测试）、`cargo xwin check --target x86_64-pc-windows-msvc` 通过；变基到 main `2d0224ad2` 后，Web 全量单测 **3373/3373**（265 个文件，行覆盖 95.95%）；正式构建 `main-PVOGMOXN.js` 上 Chromium 定向冒烟 shell、native-startup-recovery、native-csp、external-content、safari-storage、github-app **6/6 组**一次通过，其中 safari-storage 新增 `safariStorage.unembeddable`（去掉 `credentialless` 模拟安装版引擎，检查提示、无空白框与可聚焦的「在浏览器中打开」），现行检查项清单同步。另查明 WebKit 网站数据不随测试 HOME 隔离，已写入 [macOS 断网清单](plans/macos-native-acceptance-kit.md)第 0 步。

合入 main 的 #274 后发现：它把 `packages/rxdb-adapter-tauri/rust` 的 `tauri` 钉成 `=2.13.0`，而本产品宿主钉 `=2.12.5`，`cargo metadata --locked` 直接解析失败（main 上安装版构建不了）。宿主升到 2.13 也不行：`drag 2.1.1` 在 Linux 侧依赖 gtk 0.18，与 Tauri 2.13 的 webkit2gtk 3（gdk-sys 0.19）争同一个 `links = "gdk-3"`。本分支把适配器改为只声明下限 `>=2.12.5, <3`，由各宿主自己精确钉版本；适配器、本产品、dev-rxdb-tauri 与 aiao-media 四个 crate 的锁文件不变，`--locked` 解析均通过，网页侧的 `@tauri-apps/api` 2.13.0 与宿主 2.12.5 经上面的自检验证 IPC 正常。

未覆盖：Windows WebView2 半边（[CI 工作流](../../.github/workflows/aiao-desktop-engine-check.yml)尚未运行，[实机交接](plans/windows-native-acceptance-kit.md#引擎矩阵自检us-010-ac8)已加步骤）；系统浏览器实际被唤起、下载提示与 GitHub 登录提示的界面文字、人工点击下的指针锁定。

## 2026-12-09 cladue 设置与退出（US-217）与记住配对（US-218）验收登记

US-217 AC#1～#10 与 US-218 AC#3～#10 逐条关闭，两条故事由 In Progress 转 Done。web 单测全量 **3255/3255**（含 coding-settings / coding-session / cladue-pairing / desktop-backup），网关单测 **143/143**，网关浏览器 **16/16**（2 条 Docker 依赖按既定条件跳过），冒烟定向四组（language / coding-environment / backup-storage / a11y）**EXIT=0**：`lazyHelpAndCoding`、`a11y.codingModels` 键盘与读屏零违规、US-218 AC#8 的 `excludesCladuePairing` / `restoreOmitsCladuePairing` 均通过。[验收回执](evidence/2026-12-09/cladue-217-218-verification.json)

本轮修复三处：① `text-turn.mjs` 思考块合并窗口原靠定时器触发，事件循环被负载延迟时「间隔超窗的增量」会误并入上一个块（并发跑网关全量时实测复现一次）；改为按增量间隔计时、定时器只作静默兜底，并发重跑 143/143。② 备份归档曾含配对键字节：实测定位在 `rxdb$rxdb_change` 转储（该行摘除后变更日志仍载有历史事件）；导出时连同该行全部历史事件一起删除，entityId 按编码值与历史原值两种形态生成 IN 列表（`getRxDBChangeEntityIdQueryValues`），修复后归档逐条目字节检查不含该键、恢复后库中无记录。③ `backup-storage` 冒烟组补上这两项浏览器验收检查，`smoke-keys-current.json` 同步。修复前的失败回执保留：首轮四组冒烟 backup-storage 三次失败均为 `excludesCladuePairing = false`。

未覆盖部分照旧：异机 / 局域网 / 真实模型验收不属于本两条故事范围；Docker PTY 两条浏览器用例仍按环境跳过。

同日对工作树未提交改动做了 6 领域并行审查加逐条对抗验证（24 个 agent），18 条 finding 确认 12 条并全部修复：超窗合并的既有测试实际未触发新分支（已改为窗口注入的确定性用例，并验证其对旧代码为红）；备份摘除配对行的变更日志 DELETE 移到写回保护块内（`internalQuery` 失败不再静默丢配对），spec 补了该失败路径用例；思考窗口计时两处缺口（完整块分支未初始化 `thinkingSince`、超窗 flush 后未重新挂定时器）已修；`backup-storage` 字节扫描补已知明文正向对照并覆盖清单段；浏览器用例超时放宽、断言补齐存在性与 Verbose 展开半边。复验：网关 145/145、web 全量 3255+、typecheck / lint 通过、浏览器 16/16（2 条 Docker 按既定跳过）、backup-storage 冒烟 EXIT=0。

同日随验收拍板：两条故事 `dependsOn` 解除对 US-213 的硬依赖（界面依赖已随 213 阶段 A 交付，不继承其阶段 B 跨机验收），并落 Q6～Q8——引擎矩阵双端都做（US-010 新增 AC#8 实机全套自检，D-19 增补安装版另有引擎矩阵）、首版只出内部测试包（ad-hoc 签名，正式签名与公证推迟）、Windows 证据按 CI runner 自动化层 + 至少一次真实设备人工安装记录（没有设备时 US-010 AC#7 保持 ⚠️）。见[评审记录](plans/2026-12-01-unfinished-stories-review.md#拍板结果)。

## 2026-12-06 导入重启、备份选择器与原生交接复验

批准目录旧冒烟把「文件记录已可查」当成「导入完成」。给 SQLite 批次日志清理人为延迟 1400 ms，旧测试重启后文件被回滚（退出 **1**）；`48919e8d7` 等 Finder 选中导入结果，再验证重启后及卸载后的正文，同一注入下退出 **0**。这是夹具提前离开页面，不是应用卸载删除文稿。

同一冻结 Web 的备份失败已定位到 Tab 聚焦「Import Backup」后的第一轮键盘 Enter；原运行未收到选择器事件。独立探针通过，协议轨迹显示订阅与按键可在浏览器确认订阅前一并发出，但未捕获失败轮次的协议轨迹。`a40cb78ce` 把事件订阅提前到页面加载前，仍实际按 Enter、等待选择器并提交文件。修后定向 **3/3 组、29 项、零重试、零页面错误**，工具测试 **136/136**、lint 通过。

同一冻结 Web 上，完整本机网关浏览器 **10/10**、无跳过；权限卡 30 次 P95 **18.35 ms ≤ 200 ms**。上轮到达网关但未到达模型的首样本缺失未复现，没有改动网关或改写上一轮失败。`f0175374e` 的 Tauri 类型检查、`nx sync:check` 通过，适配器一致性 **765 通过、9 跳过**，Rust 宿主 **25/25**。Mac 离线套件只读预检仍为空 HOME、未启动；Windows ZIP 摘要匹配，未跑安装器。以上不替代新提交的完整门禁、实机或正式发布。[范围、摘要和测试回执](evidence/2026-12-06/picker-import-native-recheck.json)。

## 2026-12-06 冻结 `15ad5e31d` 的产品门禁（未通过）

固定 Web `main-KGZ43KY7.js` 的 652 个文件及 Aiao Code 构建，串行 `aiao-desktop:verify` 退出 **1**（92 分 12 秒，73 项执行任务中 30 项命中本机缓存）。主冒烟 **76/80**：游戏及三组音频失败，夹具、初始工作区与 Aiao Code 文件组通过。网关浏览器 **9/10**：回环工作树采集至 DOM 的 30 次保守 P95 为 **807 ms**，超过 500 ms；回显恢复 **3/4**、工作台宿主页 **4/5**，两路 Pull 断言均收到 `Fetched origin` 而非 `Pulled`，未确定根因。产物在产品门禁前后字节一致。113 个项目的[串行 affected](evidence/2026-12-06/workspace-affected-frozen-15ad5e31d.json)退出 **1**：`rxdb-plugin-replay:coverage` 两项超过 30 秒，315 个任务未运行（含桌面 E2E）；不把后续定向对照算作本轮通过。[冻结候选回执](evidence/2026-12-06/frozen-15ad5e31d-product-gate.json)。

## 2026-12-06 冻结产物完整摘要与同机回显复验

`74ecffe6f` 的 PWA 冒烟 **22/22**、零重试，报告锁定同一冻结 Web 的 652 个文件；发布 dry-run 用同一完整摘要通过，393 个文本文件密钥扫描无命中；只换 `ngsw.json` 时间戳的同首页副本被拒，未访问 Pages、未上传。相同 Web 的工作树采集到 DOM 独立实测，全部 30 次保守样本 P95 **280 ms ≤ 500 ms**；仅运行匹配的网关浏览器用例，不改写原聚合的 807 ms，不计异机。工具测试 E2E **128/128**、发布 **123/123**、需求 **7/7**，lint 通过。[产物演练与样本](evidence/2026-12-06/frozen-web-inventory-and-overlay-recheck.json)。

## 2026-12-06 同摘要 Brotli 冷启动预算未通过

对 PWA 冒烟和发布 dry-run 使用的同一 652 个文件，隔离副本报告确认完整摘要一致；原产物前后不变。冷启动与计算器热打开各 30 次，P95 分别为 **3645 ms** 和 **123 ms**。冷启动超过 3000 ms，目标退出 1；不沿用上一版的通过证据，不改门槛。[完整样本](evidence/2026-12-06/frozen-web-cold-start-budget.json)。

冻结两版产物后按 A/B/B/A 串行对照，每轮 30 次冷启动、30 次计算器热打开，两版完整摘要前后一致。冷 / 热 P95 依次为 **2583/57、2520/54、2517/53、2478/53 ms**；四轮均退出 0。B 是先前 3645 ms 的同字节候选，超预算未稳定复现，原失败保留。另采每版一条轨迹，壁纸请求均先于桌面就绪结束、两轨均没有应用启动阶段 marks，不能判定历史失败根因。[样本与轨迹摘要](evidence/2026-12-06/frozen-web-cold-start-abba-recheck.json)。

## 2026-12-06 同产物完整 Chromium 冒烟与 Replay 定向复验

同一冻结 Web 清单上，完整 Chromium、虚拟音频输出、真实游戏、每组一次：**76/80**，退出 **1**。游戏和原三组音频均通过；PWA 被隐身模式拒绝安装，批准应用目录卸载后没有读到测试文稿，Safari 嵌入表单未观测到提交请求，无障碍组出现 `ERR_NETWORK_CHANGED` 后超时。运行中主工作树被外部快进，起止提交只差四份证据或文档，冻结产物清单不变；严格 HEAD 校验未通过。[逐组失败回执](evidence/2026-12-06/frozen-web-complete-chromium-smoke.json)。

`dda4ff03e` 修复 PWA 夹具：用与主冒烟相同通道的临时普通用户目录，而不放宽浏览器安装条件。对同一 652 文件，完整 Chromium 和默认 Chromium Headless Shell 各 **22/22**、零重试、零页面错误，退出后两个浏览器的临时目录均清理；E2E 工具测试 **130/130**，lint 通过。只证明 PWA 定向恢复，不改原 80 组结果。[双通道回执](evidence/2026-12-06/frozen-web-pwa-persistent-profile.json)。

其余三组用同候选、通道与断言定向复跑：批准应用目录和 Safari 外部内容未复现；无障碍无页面错误，但反向 Tab 多记录了浏览器绕回的起始图标，仍失败。`6412ee486` 修复走查终点，不跳过中途真正多出的停靠点；红测 2 条，修后工具测试 **133/133**、lint 通过，真实浏览器仍须复验。[定向失败与对照](evidence/2026-12-06/frozen-web-chromium-failure-recheck.json)。

修后单组用同一 652 文件、固定 `5a414d373` 和完整 Chromium，`a11y` 零重试通过（97.7 秒、零页面错误），`shiftTabReverses` 无差异。该轮未运行 VoiceOver，不改原聚合结果。[修后逐项回执](evidence/2026-12-06/frozen-web-a11y-focus-fix.json)。

固定同一 `5a414d373`，对同一冻结 Web 复跑完整 Chromium、虚拟音频及真实游戏：**79/80**、全部单次、零页面错误，退出 **1**（24 分 15 秒）。原四个失败组本轮均通过；唯一失败是备份组 10 秒内没有收到浏览器文件选择器事件，无法从原日志区分是哪次打开，不能认定产品根因。工具源码与 652 个产物文件前后一致；不把两份报告的通过项拼成全绿。[修后完整回执](evidence/2026-12-06/frozen-web-complete-chromium-after-focus-fix.json)。

冻结 `15ad5e31d` 的 `rxdb-plugin-replay:coverage` 独立复验 **149 通过、1 跳过**，行覆盖率 **98.43%**；原两处超时未复现，仍不记原全仓通过。[原 affected 与定向回执](evidence/2026-12-06/workspace-affected-frozen-15ad5e31d.json)。

## 2026-12-06 Tauri 适配器恢复真实类型门禁

串行产品门禁暴露 `rxdb-adapter-tauri:typecheck` 只打印禁用提示并退出 0，一致性套件的 `noEmit` 使整个包没有进入 TypeScript 编译。移除此覆盖后，统一使用仓库声明输出策略，测试配置的输出仍留在 `out-tsc/conformance`。同一个临时类型错误在旧门禁退出 0、修后被 `TS2322` 拒绝；移除探针后实际编译通过，`nx sync:check` 通过。未修改正式宿主和测试运行方式，也未把旧聚合算作已执行类型检查。[正反回执](evidence/2026-12-06/tauri-adapter-conformance-typecheck-gate.json)。

## 2026-12-06 同产物 Pull 回显复验

用原聚合的同一份 Web 和逐文件核对的 Aiao Code 副本，未改断言，串行独立复跑：回显恢复 **4/4**、工作台宿主页 **5/5**。仅 Fetch 保留原 HEAD 和回显；手动 Pull 后实际提交进入本地，桌面回显和编辑器注入归属清空，无关未保存草稿保留。原来的两处失败未复现，根因未定，不改原聚合结果或 P95 结论。[双产物及复验回执](evidence/2026-12-06/frozen-gateway-pull-recheck.json)。

## 2026-12-06 语音备忘录保存、关闭与重开复验

`263810974` 加强原有测试：失败后点关闭必须看到草稿保护提示；重试保存后必须等草稿表单和预览消失、录音行选中、磁盘文件生成不同的音频 Blob 且可解码，才执行关闭、桌面重载和回放。相同 652 个冻结 Web 文件，完整 Chromium 和无头 Shell 在虚拟音频输出下均 **6/6**、零重试、无页面错误；工具测试 **126/126**、lint 通过。未改产品代码，原音频对照失败仍留档。[定向回执](evidence/2026-12-06/voice-recording-save-reload-recheck.json)。

## 2026-12-06 无头 Chromium 音频输出对照

在锁屏的 arm64 Mac 上，同版本 Chromium `159.0.8154.6` 的简单页面复现了 Web Audio 与 HTML 媒体时钟停滞：无头 Shell、完整浏览器和移除静音参数的完整浏览器均停滞；两种通道使用虚拟音频输出时，时钟都前进，振荡器真实结束。未证明锁屏是原因。以相同冻结 `15ad5e31d` 的 652 个文件运行三组原有断言：默认无头 Shell 直连设备 **1/3**，改用虚拟输出 **3/3**；完整无头浏览器直连设备 **0/3**，改用虚拟输出 **2/3**，语音备忘录已越过波形断言，随后在保存后关闭窗口时失败。四轮均零重试、无页面错误。`32b178c53` 的工具单测 **126/126**、lint 零警告；默认门禁不变，不据此认可实际扬声器或物理麦克风。[四轮回执和时钟样本](evidence/2026-12-06/headless-chromium-audio-output-comparison.json)。

## 2026-12-06 完整 Chromium 定向回归与 Finder 隐藏复验

固定同一 Web 与 Aiao Code 产物，干净 `326e432c5` 在完整 Chromium 定向 **4/5**、零重试：文档、磁盘终端、触屏菜单和真实游戏通过；唯一失败是外壳的「隐藏 Finder 的所有窗口」。原检查在固定等待后只取一次快照，未证明隐藏的是原来的两扇窗口。

`f662385f1` 改为等待两扇窗口就绪、记录身份，点击真实菜单后等待同一对窗口都进入最小化并实际隐藏；缺失、替换或多出的窗口不能通过。用同一 Web 产物单组复验，完整 Chromium 与默认无头 Shell 的 `shell-interaction` 均零重试通过，无页面错误；工具单测 **125/125**、lint 零警告。未用单组复验改写原五组的失败回执，不代表产品总门禁。[逐轮取证](evidence/2026-12-06/full-chromium-finder-hide-recheck.json)。

## 2026-12-06 同版本 Playwright 两种无头浏览器对照

冻结 `15ad5e31d` 的 `main-KGZ43KY7.js` 与真游戏文件。Playwright 默认无头 Shell `159.0.8154.6` 在独立游戏诊断的 **180 秒**启动等待也未完成：桌面页面可见且聚焦，日志有 `ReadPixels` 停顿及并行着色器编译扩展不可用的警告，GPU 进程采样见 SwiftShader；不能由此认定某个着色器是根因。使用同版本完整 Chromium（`--channel=chromium`）和干净 `929a36245` 运行同一个 `game` 冒烟检查组，真游戏 **17/17**、零重试（90.7 秒），进入标题且观察到真实帧，四项桌面生命周期检查通过。未改游戏字节、等待门限、默认浏览器或断言；不是完整产品门禁、物理 GPU 或指针锁定验收。E2E 工具测试 **121/121**、lint 零警告。[对照取证](evidence/2026-12-06/saltline-playwright-browser-comparison.json)。

## 2026-12-06 默认 Chromium 真游戏复验与冻结 Web 发布演练

对固定 `15ad5e31d` 的 `main-KGZ43KY7.js`，使用干净 `bd5ae4bbe` 的 E2E 工具运行 Playwright 自带的无头 Chromium `159.0.8154.6`，关闭组内重试。真游戏组 **12/17**：窗口、焦点、缩放与关闭等 12 项通过，`realGameBoots` 为 `false`，4 项生命周期检查未执行；未报告页面错误。本轮没有启用详细诊断，不能凭结果认定超时或渲染器根因。本机 Chrome 17/17 的定向结果不替代这条失败路径。 随后在干净 `d15b4a13c` 开详细日志再测，结果仍为 **12/17**；真游戏启动等待达到原有的 **120 秒**门限，补取现场未得到可读快照。前后完整产物指纹一致，仍不能判定卡在游戏哪一个初始化阶段。

同一冻结 Web 的发布 dry-run 检查 **652 个文件**、产物入口摘要和托管响应头，退出 **0**；演练前后产物指纹一致，未新建项目、未上传。不是全量产品或全仓门禁。[两路取证](evidence/2026-12-06/frozen-web-default-chromium-recheck.json)。

## 2026-12-06 Windows 原生拖出候选包体核验

从固定 `15ad5e31d` 的 `main-KGZ43KY7.js` 交叉构建了[独立 Windows x64 拖出候选](evidence/2026-12-06/windows-native-drag-candidate.json)，已存放到仓库本地 `dist/aiao-desktop/windows-native-drag-15ad5e31d/`。核对 NSIS 安装器摘要和解包后的 x64 应用，确认存在拖出 IPC 标识，内嵌 Web 入口、样式和按需拖出块 `chunk-FwmZu8aO.js` 与 Mac 候选同源且已核对字节；旧生命周期 ZIP 摘要未变。此次仅构建及核验包体，不代表 Windows 安装、文件资源管理器实测、签名或正式分发通过。

## 2026-12-06 本机 Chrome 真游戏与 CI 信号路径复验

固定 `15ad5e31d` 的 Web 入口 `main-KGZ43KY7.js`，使用干净提交 `77db7ca47` 与本机安装的无头 Chrome `158.0.8127.108`：`game` 真实路径 **17/17**、零重试（61.8 秒）。确认真实游戏进入标题画面；最小化、还原、锁屏和睡眠由桌面控件触发，脚本只读取游戏桥和帧计数。另一次同通道以 `E2E_GAME_STANDIN=1` 先启动真游戏、再用替身读宿主生命周期信号，**17/17**、零重试；替身结果不计真帧证据。E2E 工具 lint 零警告，测试串行 **120/120**；首次并行跑有一个未修改的冷启动 CLI 子进程超时，未改超时限制。没有改变默认浏览器或游戏资源，不代表 Playwright 自带 Chromium 或完整产品门禁通过，也未验收物理 GPU 或指针锁定。[逐轮取证](evidence/2026-12-06/saltline-installed-chrome-acceptance.json)。

## 2026-12-06 游戏生命周期取证修正

Chromium 冒烟不再直接向真实游戏或替身的 `saltlineDesktop.setVisible` 写入状态。只通过桌面控件操作，独立检测帧数、音频、采样期间的短暂恢复和原文档身份；报告区分真实帧路径与 CI 替身路径。E2E 工具测试 **113/113**、lint 零警告。固定 `main-KGZ43KY7.js` 的真实路径零重试：窗口行为 **12/12**，真实启动检查失败，未运行生命周期断言。启用替身的对照轮仍须先启动真游戏，超过 300 秒时未得到生命周期结果；不能计作替身或真实帧通过。旧逻辑对照也超过 300 秒。[逐轮回执及源码边界](evidence/2026-12-06/saltline-readonly-lifecycle-recheck.json)。

## 2026-12-06 登录壁纸合入后的定向复验与 Mac 拖出候选

固定 `15ad5e31d` 并用独立依赖目录构建，Web 入口 `main-KGZ43KY7.js` 和本地 Aiao Code 入口 `main-C2TGMFQA.js` 均生成。冷缓存直接下载两份 Python wheel 时因 CDN 连接超时／DNS 查询失败中止；使用按同一清单核过摘要的本机缓存后，原资源准备任务和构建通过。Chromium 定向 **4/5**、零重试：壁纸及键盘提前登录、触屏菜单、文档与磁盘／终端通过；`game` 超过整组 300 秒门槛，未取得游戏断言结果。不能把这次超时归因于上一轮的 Apple 菜单，也不计作产品总门禁或全仓通过。[构建指纹及逐组结果](evidence/2026-12-06/wallpaper-merge-directed-product-smoke.json)。

同一 Web 构建另生成 [Mac 原生拖出隔离候选](evidence/2026-12-06/macos-native-drag-candidate.json)：严格 ad-hoc 验签通过，实核包内入口、样式及按需拖出模块，另备空 HOME。未启动应用，未做系统拖放或整机断网，没有替换原离线候选或发布。

## 2026-12-06 修正样例依赖后的产品复验

`b24e9f23d` 的 `main-ACHPFC2I.js` 产品总门禁未通过（退出 **1**）；Chromium 主冒烟 **78/80**，4 次组内重试，真实 Docker 网关 **10/10**（0 跳过）。失败目标：`aiao-desktop-e2e:e2e`。主冒烟红项为 `shell-interaction` 和 `game`，原三项样例红项本轮均通过。主冒烟与 Docker 完成后，另一轮 pull 在尾部检查中快进到 `92e51e496`。固定构建未变，但不把尾部步骤算进任一提交的干净全量结果；未进入 affected。[逐组结果](evidence/2026-12-06/sample-smoke-fix-product-gate.json)。没有发布，不代替原生实机或异机验收。

## 2026-12-06 生产部署 `75112ae0` 只读复验

核对工具来自 `b24e9f23d`；darwin arm64，Node 26.12.0，Chromium 159.0.8154.6。运行 `preflight-production`、`inspect-live`、`verify-domains` 与 `verify-aiao-code`。以[此前入库的 `main-PTWH67XJ.js` 冻结候选](evidence/2026-12-06/post-f84bcf24a-targeted-verification.json)绑定预期入口。Pages 在验收前后均报告同一部署（`main`，源 `e7e2450`）；新摘要在独立地址、两个生产别名以及两种请求头下 **6/6** 一致，旧摘要 **0/6**。单独复查别名的隔离与防嵌入响应头 **4/4**。

真实 Chromium 双域入口 **6/6**、合成数据隔离 **14/14**、真实 Aiao Code **9/9**。两域分别由真实 Service Worker 处理浏览器断网重载，回读合成文件夹、备忘录与深色设置；浏览器判定可安装，但没有执行系统安装或 PWA 跨版本升级。

与本机冻结候选严格对账：独立地址 **642/643**（首轮 636/643；两次重试补齐超时资源），两个别名 PWA 版本文件 **4/6**；三个线上 `ngsw.json` 字节相同，和本机候选仅差生成时间。严格字节对账未通过，不能从浏览器运行通过推断上传字节一致。另在三地址、两种请求头的 6 次首页响应中都实测到 `Cache-Control: no-transform`；不据此推定边缘配置的来源。没有上传、修改边缘或验收 `main-ACHPFC2I.js` 的生产发布，也不抵扣原生和异机验收。[完整回执与复验方法](evidence/2026-12-06/web-production-75112ae0-readback.json)。

## 2026-12-06 Finder 修复与托管配置合入后的产品门禁

`b7bae3226` 的 `main-ACHPFC2I.js` 产品总门禁未通过（退出 **1**）；Chromium 主冒烟 **77/80**，7 次组内重试，真实 Docker 网关 **10/10**（0 跳过）。失败目标：`aiao-desktop-e2e:e2e`。前后冻结副本与实际构建一致。[逐组结果](evidence/2026-12-06/finder-and-release-sync-product-gate.json)。没有发布，不代替全仓、原生实机或异机验收。

## 2026-12-06 Finder 修复后的启动、编辑器离线与新发布配置预检

`0fb8e4307` 的 Brotli 冷启动 P95 **2555 ms**（30 次，门槛 3000 ms），双回环入口 **6/6**、隔离 **14/14**，实际嵌入线上 Aiao Code **9/9**。独立 Aiao Code 单测 **1368/1368**，本机 Service Worker 断网重载与 4 个项目模板通过。

再快进到 `1aa9a0e59` 后重建，645 个文件中仅 `_headers` 与 `ngsw.json` 字节变化，入口 SHA-256 不变；桌面／Aiao Code 的发布工具测试分别 **119/119**、**8/8**，两项 dry-run 通过。新增 `no-transform` 尚未在线上取证；没有上传、改边缘或把旧 PWA 的通过记录迁移到新清单。[分提交原始摘要](evidence/2026-12-06/finder-and-release-sync-verification.json)。

## 2026-12-06 Finder 分栏键盘返回修复

上游把预览留位后，父栏可能不在当前可见栏中。左方向键必须先缩短选择链，让父栏重新呈现，再聚焦原本选中的父目录；是否已渲染不能作为返回前提。旧版 Chromium 红项保留；修复后的 `main-ACHPFC2I.js` 独立 a11y 及 **6/6** 定向冒烟零重试，分栏与隐藏文件键盘检查均通过。Web 单测 **3101/3101**，lint/typecheck 通过。[红绿回执](evidence/2026-12-06/finder-column-parent-keyboard-regression.json)。本轮未验真实 VoiceOver、原生拖拽或整机断网。

## 2026-12-06 快进新版后复验启动、桌面与原生宿主

在已合入 `f84bcf24a` 的 `57350d706` 上，锁文件安装、定向 lint/typecheck、生产构建、Web 单测 **3101/3101** 和 Mac Rust 原生宿主 **25/25** 均通过；Rust 包含 4 项文件拖拽单测，不等同于系统拖放实测。冻结 Web 入口 `main-PTWH67XJ.js` 的 Chromium 定向组 **10/11**、零重试未全通过。失败组：`a11y`。初始卷复验通过，密钥扫描 389 个文本文件无命中。[同一产物、每组结果及日志摘要](evidence/2026-12-06/post-f84bcf24a-targeted-verification.json)。不是新版全仓门禁，不覆盖旧原生套件，也没有发布。

## 2026-12-06 更新指引候选合并后的全仓 affected

`4887ea308` 相对已拉取的 `origin/main` `39ad3a50b` 串行执行 `pnpm test-all`，退出 **0**，通过，覆盖 113 个项目、33 个依赖任务，本机缓存 415/462 项；桌面 Chromium **77/77**，1 次组内重试。[实际终态与日志摘要](evidence/2026-12-06/workspace-affected-update-guidance-candidate.json)。只绑定这对提交，不替代产品聚合、正式发行或原生和异机实测。 验证结束后快进到远端产品分支 `f84bcf24a`，没有冲突；其变更另验。

## 2026-12-06 更新指引候选的本机双来源隔离

`main-2EYMPIV3.js` 在同一 Chromium 上验证两个隔离回环来源，通过（退出 **0**）。实际导航响应 **6/6** 与冻结入口摘要一致；文件夹、文件正文、备忘录和外观的归属与隔离检查 **14/14**。此测试阻止 Service Worker，只验证来源存储边界，不冒充线上双域、PWA 或原生／异机验收；没有上传。[请求与存储实测](evidence/2026-12-06/web-update-guidance-local-domains.json)。

## 2026-12-06 更新指引候选产品总门禁与本机冷启动

固定提交 `328700ec2` 的 `main-2EYMPIV3.js` 串行产品门禁**通过**（退出 **0**），Chromium 主冒烟 **77/77**。主冒烟共 1 次组内重试，涉及 `backup-storage`。网关浏览器 **10/10**、0 跳过。同一指纹的独立 Brotli 门禁**通过**；冷启动 P95 **2773 ms**，热打开 P95 **53 ms**（各 30 次）。[逐组结果、指纹与原始样本](evidence/2026-12-06/product-verify-update-guidance-candidate.json)。仅为本机 Web 证据，不替代正式发布、原生实机或异机验收。

## 2026-12-06 网关权限卡细分失败阶段与整套复跑

超时时记录浏览器点击、表单提交、原生表单校验、WebSocket 提示发送、网关回合启动、模型请求、SDK 回调与确认卡可见数，只保留计数，不记载荷。真实 Docker 完整网关套件 **10/10**、0 跳过，退出 **0**。权限卡 30 次 P95 **19.44 ms**（门槛 200 ms）。只改了测试取证，没有证据判定此前缺样的根因已修复；不替代完整产品总门禁或异机验收。[同版固定入口、两轮定向与整套回执](evidence/2026-12-06/gateway-permission-stage-diagnostics.json)。

## 2026-12-06 Mac 更新提示所在 Web 新候选的发布预检

同一新版 `main-2EYMPIV3.js` 的本机 dry-run 通过，无上传；回环桌面固定入口嵌入真实线上 Aiao Code **9/9**。[固定产物及浏览器回执](evidence/2026-12-06/web-update-guidance-release-preflight.json)。这不证明生产域、边缘配置或正式安装包已验收。

## 2026-12-06 Mac 更新指引的新 Web 构建与回归

`b7479b9f8` 实际执行 Web 完整单测 **3072/3072**，240 个文件全部通过，行／分支覆盖率 **95.78%／86.93%**。正式构建生成 `main-2EYMPIV3.js`；Chromium 的备忘录、外壳、原生 CSP 和启动资源恢复 **4/4**、零重试，扫描 **382** 个文本文件无敏感密钥命中。仅是完整 Web 单测、构建和定向候选验证，不替代整机断网、原生安装、生产或新入口的完整产品门禁。[产物与原始结果](evidence/2026-12-06/web-mac-update-guidance-build-and-smoke.json)。

## 2026-12-06 网关权限确认卡独立复核

冻结 `ea0300d89` 的产品门禁首轮在确认卡第 1 次操作缺失模型请求和 SDK 回调（主冒烟仍 **77/77**）。对同一产物仅复跑该测试，代码未变，取得 30 个样本，P95 **18.48 ms**（门槛 200 ms）；没有定位到首轮根因。在新 Web 入口 `main-2EYMPIV3.js` 串行跑完整网关浏览器套件，**9/10、0 跳过**，退出 **1**；未记为通过。独立复核不改写首轮聚合结果，也不代替实际跨机链路。[首轮诊断、独立样本与最新套件](evidence/2026-12-06/gateway-file-permission-frozen-recheck.json)。

## 2026-12-06 备忘录与 Dock 合并候选的产品门禁和冷启动

冻结提交 `ea0300d89` 上，串行 `aiao-desktop:verify` **未通过**（退出 **1**，30m 50s，本机缓存 53/76）。桌面 Chromium **77/77**，零重试。失败目标：`aiao-desktop:gateway-browser-test`。 [main-PAKCHRAE.js 产品门禁回执](evidence/2026-12-06/product-verify-notes-dock-candidate.json)。

聚合结束后单独在同一固定入口运行 Brotli 门禁：30 次冷启动 P95 **2892 ms**（门槛 3000 ms），30 次热打开 P95 **54 ms**，**通过**（退出 **0**）。冻结 Web 副本和实际 Web 构建的 638 个文件全程一致；本地 Aiao Code 在聚合内从 Nx 缓存恢复后，文件从 736 个变为 755 个但入口与主模块摘要不变，主冒烟期间、聚合结束以及性能采样后的清单一致。[环境、指纹和 60 次原始测量](evidence/2026-12-06/launch-latency-notes-dock-candidate.json)。仅覆盖该本机候选，不代表最新全仓 affected、整机断网、Windows、异机或线上发布通过。

## 2026-12-06 Mac 断网交接增补主程序权限检查

现有预留套件仍通过，只读检查没有启动应用。临时副本主程序在字节摘要不变的前提下，`0644` 拒绝、恢复 `0755` 后通过；Tauri 工具 **104/104**，lint 通过。预留 HOME 仍为空，没有首启或重开回执。[对照与原始日志摘要](evidence/2026-12-06/macos-offline-kit-executable-preflight.json)。

## 2026-12-06 Mac 手动更新面板提示先暂存、不直接覆盖

磁盘工具只在 DMG 验签并存储成功后，提醒先备份、把新版复制到另一位置，再确认新版能打开工作区；EXE、取消存储和签名不符不显示这条说明，不改变用户主动退出流程。缺提示的组件回归先红，修复后组件与双语目录 **29/29**，Web lint 通过。这里只验证提示，不计新包 Finder、Windows 或正式分发通过。[组件和文案回执](evidence/2026-12-06/macos-native-update-staged-guidance.json)。

## 2026-12-06 Windows 原生交接包的只读核对

新增 `aiao-desktop-tauri:verify-windows-transfer`，用独立仓库回执核对已锁定的 **327728870 字节** ZIP；临时解压后 **12/12** 文件与锁定值一致。只在临时副本交换两份同名 `0.1.1` 安装器时，门禁拒绝；交换还原后再次通过，原 ZIP 不变。Tauri 工具 **101/101**、lint 通过。只验证传输字节，未运行安装器，不计 Windows 实机或正式分发。[实测和负例](evidence/2026-12-06/windows-native-transfer-verifier.json)。

## 2026-12-06 Mac 整机断网回执绑定到交接原件

最终验收和预检现在使用同一预锁定的 `candidateReceiptSha256`。新增两项回归起初为红；修复后缺失或错误的摘要、JSON 内容相同但字节不同的副本都被拒绝，Tauri 工具 **96/96**、lint 与需求门禁通过。实际预留套件验签通过，HOME 仍为空；实跑最终验证在缺失首轮网络回执处退出 **1**。未启动应用、未断网，不计实机验收。[测试与实际留空回执](evidence/2026-12-06/macos-offline-final-receipt-binding.json)。

## 2026-12-06 备忘录与 Dock 合并候选嵌入真实 Aiao Code

冻结 `ea0300d89` 的 `main-PAKCHRAE.js` 用无头 Chromium 嵌入 `https://vscode.aiao.io`：**9/9**，工作台、终端、窗口操作及重开项目均通过，无桌面、应用控制台或页面错误。回环桌面入口返回 200，无重定向，响应摘要与 638 文件的锁定候选一致。[实测回执](evidence/2026-12-06/web-notes-dock-live-aiao-code.json)。未发布桌面，不代替发布后的双域验收、产品聚合、原生或 Windows 验收。

## 2026-12-06 冻结全仓门禁与上游合并后的本机发布预检

冻结 `e99b85064` 相对 `39ad3a50b` 串行执行全仓门禁，退出 **0**，113 个项目、33 个依赖任务，本机缓存 414/462 项；桌面 Chromium **77/77**，零重试。结果通过，只绑定冻结提交。本地工作树随后快进到 `ea0300d89`，没有冲突。

不同入口 `main-PAKCHRAE.js` 的本地发布 dry-run 验证 **638** 个文件，扫描 **382** 个文本文件无敏感密钥命中；两个隔离回环来源实际 Chromium 响应 **6/6** 与固定入口摘要吻合，文件、备忘录与偏好双向隔离。此处没有上传、改边缘配置或把旧全仓结果作为新入口的通过证据。[终态、日志摘要与产物指纹](evidence/2026-12-06/workspace-affected-frozen-pre-notes-dock.json)。

## 2026-12-06 Windows 显式迁移的浏览器备份交接

从与 `0.1.1`／`0.1.2` 同 schema 套件指纹一致的 `main-6JRYQMC3.js` 起两个干净的 Chromium 来源，用真实界面导出并在第二个来源重新导入。文稿正文、备忘录、深色选中状态和确认栏的来源均吻合；实际备份为 schema `2026120502`。用于 Windows 系统选包的文件已在本机暂存，未执行 Windows 安装器或导入；还不能计 US-011 实机通过。[归档摘要与正文](evidence/2026-12-06/windows-browser-migration-fixture.json) · [交接步骤](plans/windows-native-acceptance-kit.md#可复用的浏览器备份)。

## 2026-12-06 当前 Web 候选独立冷启动门禁通过

完整产品门禁结束后，串行、禁用 Nx 结果缓存，对同一候选 `main-6JRYQMC3.js` 单独执行 Brotli 性能门禁。前后 Web 及 Aiao Code 文件清单一致。30 次独立冷启动 P95 **2810 ms**（门槛 3000 ms），30 次计算器热打开 P95 **55 ms**，命令退出 **0**。结果只适用于本机 Web 候选，不抵扣原生、生产或异机验收。[采样环境与 60 次原始数据](evidence/2026-12-06/launch-latency-current-web-candidate.json)。

## 2026-12-06 当前 Web 候选产品聚合复跑通过

从干净提交 `9d0f97e43` 启动串行 `aiao-desktop:verify`，Nx 退出 **0**。冻结副本和本机 build 的 **638/638** 个文件与原候选一致（`main-6JRYQMC3.js`）；Aiao Code 构建另以 **755** 个文件的集合摘要对账。Chromium 主冒烟 **77/77**，原红项 `lazy-loading` 首次通过（18.8 s）。没有整组重试。真实本机 Docker 网关浏览器 **10/10、0 跳过**；Aiao Code 文件、夹具、初始工作区和 US-214 AC#14 通过。Nx 显示本机缓存 **54/78**，其中包含输出已匹配的任务；Web 单测结果为本机缓存的 **3071/3071**，不算本轮重跑。运行中快进到 `6883e267d` 的增量只涉及需求与 Mac 离线交接工具、目标配置；Web、E2E、网关、Aiao Code 和原生宿主运行源码未变，后执行的工具／需求目标可能读到增量。不代替全仓 affected、真实设备、异机 LAN 或生产发布。[门禁终态、逐组结果、缓存与产物指纹](evidence/2026-12-06/product-verify-current-corrected.json)。

## 2026-12-06 10:34 旧生产 `fc005f99` 入口只读复验

Pages 部署列表仍报 `fc005f99`（`main`，源 `06f9bc3`）。用独立留存的旧入口摘要，普通 HTTP 的两个生产域及 Pages 域的 Chromium 请求头版本都匹配；只有 `desktop.aiao.io` 的 Chromium 请求头版本仍返回与此前相同的改写字节。`preflight-production` 和 `inspect-live` 均退出 **1**。本轮只有读取，没有改边缘或上传，也没有把请求头检查记为真实浏览器通过。[复验原始摘要](evidence/2026-12-06/web-production-entry-current-readonly.json)。

## 2026-12-06 Mac 整机断网交接的只读预检

新增 `aiao-desktop-tauri:check-offline-kit`。当前 Mac 的 `0.1.2` 套件验证通过；对照同版本旧指纹和非套件目录均退出 1。包指纹、取证脚本、目录内容及空 HOME 没变，未启动应用、未断网。同步修正 US-010/012 和状态总览里的当前候选链接。Tauri 工具 **94/94**、lint 与需求门禁通过。[实际回执及对照](evidence/2026-12-06/macos-offline-handoff-preflight.json)。

## 2026-12-06 当前候选的原生自动门禁与交接复核

在 `9d0f97e43` 上禁用 Nx 结果缓存，Rust 宿主 **21/21**、发行验签集成 **18/18**、Tauri 工具 **90/90**，Tauri lint 通过。当前 Mac 已解锁，但仍有 IPv4 和 IPv6 默认路由；`0.1.2` 离线套件严格签名校验通过，空测试 HOME 未启动。Windows 同 schema 与跨 schema 两对安装器及独立故障夹具均匹配仓库留存摘要，未执行安装器。未验整机断网、Windows 实机或正式签名与官方源；不记作产品聚合通过。[原始回执摘要](evidence/2026-12-06/epic-005-current-native-automation.json)。

## 2026-12-06 首屏冒烟恢复 PWA 暖缓存脚本归因

冻结 `817e21e60` 的原产品聚合中，`lazy-loading` 对首屏脚本的断言连续三次失败。定向记录确认唯一未归类的请求是 `startNgswPrefetch` 所在的 1964 字节脚本；新版只在网页版启动后加载它。冒烟按正式产物的导出和静态依赖识别它，不放行应用组件或其他动态模块，也不将它计入开机连库字节。Web、Mac 和 Windows 候选字节未改。同一 Web 指纹上 `lazy-loading`、`pwa`、`native-csp`、`native-startup-recovery` **4/4 零重试**；夹具单测 **108/108**。插入额外启动脚本的另一份副本仍被拒绝。原聚合不计通过，定向复验不代替产品聚合或原生离线验收。 [原聚合终态](evidence/2026-12-06/product-verify-current-first-pass.json)退出 **1**，Chromium **76/77**，唯一失败为上述断言；Web 单测 **3071/3071**，独立 Aiao Code 文件、夹具、初始工作区均通过，宿主页 **5/5**（含 US-214 AC#14）。原聚合未开启真实 Docker，网关浏览器 8 通过、2 跳过；真实 Docker 另验 3/3。[正反例回执](evidence/2026-12-06/web-lazy-loading-prefetch-attribution.json)。

## 2026-12-06 当前 Web 候选按同一入口复验

`main-6JRYQMC3.js` 的发布 dry-run 检查 **638 个文件**，冻结副本指纹与原产物相同，密钥扫描无命中。本地双来源 **6 次**入口响应字节吻合，文件、备忘录和外观双向隔离。用同一候选打开真实线上 Aiao Code **9/9**，无桌面或应用错误；这不是生产桌面发布后的双域验收。与本地正式 Aiao Code 构建联验的覆盖用例 **5/5**：仅 Fetch 保持原 HEAD 和两条回显，手动 Pull 后桌面行和编辑器注入归属均清空，无关未保存草稿保留。真实本机 Docker 终端 **3/3**，按键和输出到渲染的 P95 分别为 **47.81/33.98 ms**（各 30 次），网关退出回收旧 PTY 并可在原地址重新配对。不计异机、生产发布或全量产品门禁完成。[同指纹回执](evidence/2026-12-06/current-web-candidate-targeted-verification.json)。

## 2026-12-06 并发原生发布清单隔离验签程序

同一输出的并发生成曾间歇失败；本机 macOS 日志记录拒绝执行共用路径中的验签程序。旧实现的确定性对照也会写调用者的共享 Cargo 输出。改用每次运行的私有目录后，发行集成 **18/18**、lint 通过；并发仍只交付一个完整的清单组，碰撞和验签失败不会留下临时输出。回环 HTTPS 用真验签夹具复验两份清单及安装器，错地址不发请求，同长度篡改仍拒绝。Web 生产也只读复查：`fc005f99` 仍在，自定义域的 Chromium 入口摘要不匹配，未上传、未改边缘配置。不计正式分发或官方更新源。[回执](evidence/2026-12-06/native-release-verifier-isolation.json)。

## 2026-12-06 当前 Windows x64 安装器与旧库升级交接

按 `2e67cc95f` 交叉构建两个未签名的 Windows x64 候选，解包确认 `0.1.1.0`／`0.1.2.0`、隔离标识及同一 schema `2026120502`；核对安装器展开稿，覆盖程序前的运行检查和卸载删库拒绝仍在。两包的入口、样式、schema 模块与初始卷和当前 Mac 候选一致。真实跨 schema 组合继续使用原 `0.1.1 / 2026120101`，只换新版；两组传输摘要和独立故障夹具已复核。D-28 取证只增加这组确切安装器摘要：单独换任一包、改旧样例一字节或改新样例均拒绝。**没有运行 Windows 安装器或 WebView2，不计实际迁移、正式签名或发布。**[同 schema 双包](evidence/2026-12-06/windows-native-current-startup-candidate-pair.json) · [真实跨 schema 交接](evidence/2026-12-06/windows-cross-schema-current-startup-handoff.json)。

## 2026-12-06 macOS 安装版后台白窗复验

同一台 arm64 Mac、同一份已迁移工作区的独立副本、同一组内嵌 Web 入口资源：默认策略 **4/4**、`throttle` **3/3** 在窗口未激活时持续白窗；仅 macOS 主窗口禁用节流后 **4/4** 显示登录页，未抢焦点。复切原包，白窗仍能复现。打包测试 **87/87**、原生宿主 **21/21**、发行集成 **18/18**，lint 和三个包的内嵌入口校验通过。已另备修复后空 HOME 的 `0.1.2`，未断网、未执行有效离线首启或重开，旧取证套件未改。[对照回执及截图](evidence/2026-12-06/macos-inactive-window-paint.json)。

## 2026-12-06 安装版启动资源故障可重试

阻断正式 Web 入口或原生后端模块时，在安装版来源显示中英文提示；恢复资源后从原地址重试，不擦除数据或静默切到网页版。本机独立系统 WKWebView 和 Chromium 均完成资源故障回放；Chromium 的键盘、axe 及 PWA 等 6 组共 **208/208**，含预取模块慢加载时收到安装事件。改动前对照分别找不到提示和缺 295 项 PWA 缓存资源。主工作区 Web **3071/3071**、冒烟工具 **107/107**，lint、类型、正式构建及 638 文件发布 dry-run 通过；对锁定的 `6ecd2ebc3` 构建，首屏脚本及样式闭包少 1,666 字节、gzip 少 567 字节，开机连库链字节不变。不计安装包实机、后台白窗修复、整机离线、正式签名或发布。[回执](evidence/2026-12-06/native-startup-resource-recovery.json)。

## 2026-12-06 原生正式更新源绑定批准地址

本地验签生成的清单组摘要现在同时绑定更新清单与完整性清单的 HTTPS 地址。真实回环 TLS：获准路径读取两份清单和 38 字节验签夹具，退出 0；两条提供完全相同字节的替代路径均在发请求前退出 1，原路径上同长度改一字节也被拒绝。工具 **86/86**、发行集成 **18/18**。本轮使用签名夹具，**没有发布，不计官方源、系统签名或系统安装验收**。[回执](evidence/2026-12-06/native-release-locked-endpoints.json)。

## 2026-12-06 Mac 离线首启取证加入设置读回

离线首启和重开须同时保留标记文稿和明确设置的深色外观。用历史真实联网工作区的停机副本复验：文稿存在但无设置时拒绝；只给副本补入深色设置时，两次读取得到同一快照（185 条记录、95 个文件体、两库快检通过）；改回浅色再次拒绝，原库摘要未变。取证测试 **84/84**、发行集成 **17/17**。预留候选只更新取证脚本；包摘要不变，Mac 仍锁屏、测试 HOME 为空。未启动应用或断网，**不计真实离线或界面验收**。[取证记录](evidence/2026-12-06/macos-offline-appearance-check.json)。

## 2026-12-06 生产只读预检与真实 Pages 回归

`preflight-production` 复用上传前门禁，直接查询真实 Pages 项目及生产部署，不构建、不扫描候选、不上传。使用独立留存的旧入口摘要，确认生产为 `fc005f99`（`main`，源码 `06f9bc3`）。独立地址与 Pages 生产域无报错；唯一失败是 `desktop.aiao.io` 的 Chromium 导航请求头响应，摘要与此前定位到 Analytics 注入的响应相同。预检退出 **1**，未修改边缘配置；这是 HTTP 门禁，不是浏览器验收。发布回归 **119/119**，合入后需求用例 **7/7**、lint 和需求门禁通过。[只读回执](evidence/2026-12-06/web-readonly-production-preflight.json)。

## 2026-12-06 Mac 整机断网套件保护空白首启

取证工具现在拒绝锁屏、其他同名原生进程、首轮异常退出、不完整或错误的断网采样，以及首轮后被改动的工作区。Tauri 回归 **82/82**。在仍锁屏的真实 Mac 上运行预留套件的 `first`，退出 **1**，未启动候选、未生成本轮回执，测试 HOME 仍为空。只更新脚本，候选包两个摘要不变；**本轮没有切断任何网络，也不算整机断网验收**。[取证与回归日志摘要](evidence/2026-12-06/macos-offline-console-and-reopen-guard.json)。

## 2026-12-06 全仓复跑与四阶段快进合入

冻结 `932074203` 相对 `39ad3a50b` 的串行全仓门禁退出 **0**：113 项目、36 分 42 秒、414/462 个任务命中本机缓存。桌面 Chromium **76/76** 首跑全过，无整组重试；此前偶发的备份选择器本轮一次通过。随后四次重新拉取实际远端，并无冲突快进到 `56b72e135`（Windows 取证）、`b1e79e095`（Pages 身份）、`2aafa073f`（Mac 启动器）、`bcce4cfef`（Mac 界面证据）。合入后按阶段复验：Tauri **73/73** 和 **77/77**、发布 **115/115**、637 文件 dry-run、lint、格式和需求门禁均通过。全仓结果只绑定冻结提交，后续是各阶段的定向复验；没有推送或发布。[日志摘要与逐阶段回执](evidence/2026-12-06/workspace-affected-and-four-stage-integration.json)。

## 2026-12-06 Mac 真实旧库升级的界面读回与正常退出

使用已锁定的 `0.1.2` arm64 候选和另一份真实 `0.1.0` 旧库，在原生 WKWebView 的 Finder、TextEdit 和系统设置里确认两份旧文稿与浅色。升级和重开均以 `⌘Q` 退出且退出码为 0，`2026120101` → `2026120502` 的活动代际重开不变，原库摘要、186 条目录记录和非例外文件体均保留。重开时后台白窗，激活后同一进程显示登录；这是已观察到的启动现象，不计无异常首启。独立离线 HOME 未启动。[实机回执](evidence/2026-12-06/macos-real-cross-schema-gui-and-clean-exit.json)。

## 2026-12-06 全仓门禁与原生／PWA 阶段合并

冻结 `742d76b1c` 相对 `39ad3a50b` 的全仓门禁退出 **0**：113 个受影响项目，47 分 27 秒，Nx 缓存 393/462。桌面 Chromium **76/76**；`backup-storage` 首次等待文件选择器超时，整组重试通过。随后独立关闭重试复跑该组，1 次通过。Angular、React、Vue 浏览器套件分别 238、233、216 项通过。

重新拉取远端 `main`、产品分支并确认都已包含，八个阶段提交无冲突快进至 `b25bccef7`。合入后 Tauri 工具 **67/67**、发布工具 **112/112**、两项目 lint、需求门禁、格式及正式构建产物 dry-run 通过（637 个文件；密钥扫描 381 个文本文件无命中）。另在干净提交 `df47cc091` 的同一产物上，关闭整组重试复跑 PWA 与备份存储，两组各一次通过。未推送、未上传。全仓结果只绑定冻结提交，不替代合入提交的全仓复跑或任何实机验收。[完整门禁和合并回执](evidence/2026-12-06/workspace-affected-and-native-pwa-integration.json)。

## 2026-12-06 Windows 跨 schema 的文件、目录与重开取证

Windows 取证新增升级前全文件体摘要、原目录及内容引用对账，并把重开回执与安装器对、升级前基线及首次结果绑定。只允许锁定组合的 D-28 出厂音频替换；已清空的备份暂存目录不再误拒，残留归档仍拒绝。Tauri **73/73**，桌面与 Tauri lint、格式、需求门禁通过；共享逻辑用 Mac 的预留升级前旧库和两份真实历史停止副本复验，历史副本仍保留 186 条原目录记录。未新启动原生应用，**不算 Windows 实机或 Mac 正常退出验收**。[测试与历史回放回执](evidence/2026-12-06/windows-cross-schema-inventory-tool.json)。

## 2026-12-06 Pages 部署身份与生产边缘复验

发布工具现在锁定部署 UUID 和独立地址的对应关系，并拒绝把同字节的旧回滚点当作刚上传的新部署。3 条负例先红后绿，发布工具 **115/115**，lint、格式、需求门禁、637 文件 dry-run 通过。以独立留存的旧版入口摘要在真实 Chromium 复跑：Pages 域嵌入线上 Aiao Code **9/9**；自定义域仍因摘要不符使双域隔离及本域 Aiao Code 验收失败。只读差异定位到一条 Analytics 脚本及关联换行；诊断性剔除不算通过。随后用只读部署列表确认生产仍为 `fc005f99`。未改边缘配置、未上传。[原始回执与测试](evidence/2026-12-06/web-deployment-identity-and-chromium-edge-recheck.json)。

## 2026-12-06 Mac 跨 schema 界面验收启动器

新增 `macos-migration-acceptance`：从专用 HOME 启动前核对候选签名、包摘要和历史旧库，自动留存真实退出码；重开先校验首轮回执和活动代际，拒绝异常退出、覆盖旧回执或拿其他候选重开。Tauri **77/77**、lint、格式、需求门禁通过。实机只读预检验证暂存 arm64 `0.1.2` 和未迁移 `2026120101`；真实锁屏负例拒绝启动、没有创建运行回执，前后只读结果相同。本轮未启动候选，仍欠解锁后的界面读回和正常退出。[预检与负例](evidence/2026-12-06/macos-cross-schema-console-handoff.json)。

## 2026-12-06 Mac 真实旧库的目录及文件体对账

Mac `verify-mac-cross-schema` 首次升级和重开均逐项核对旧文件体，唯一例外是 D-28 指定的出厂音频，按所在目录和预定的新旧摘要核对。两条新增回归先红后绿，Tauri 工具 **66/66**，lint 通过。真实留存副本的 95 个普通旧文件体均保留；另一副本只改普通文件体一个字节，首次验收便拒绝。仍为只读落盘验证，不计实际界面读回、正常退出、整机离线、Windows 或正式发行。[正反例与回执](evidence/2026-12-06/macos-real-cross-schema-file-body-preservation.json)。

文件体仍在不代表文件可达。补验 `a551cacf2` 通过 Tauri 工具 **67/67** 和 lint；两次真实留存快照对账均保留原有 **186 条文件与目录记录**，含名称、目录关系和内容引用。独立负例仅改普通文件名、不改文件体，迁移对账拒绝。没有再次启动候选。[目录对账回执](evidence/2026-12-06/macos-real-cross-schema-directory-preservation.json)。

## 2026-12-06 PWA 清单与待发布资源的同批校验

本地发布预检现在核对 `ngsw.json` 缓存分组、摘要表和实际产物字节，而不是只确认清单存在。冻结正式构建副本的 637 个文件、611 项缓存摘要通过 dry-run；在第二轮仅改动入口脚本末字节、保持首页和清单不变，dry-run 退出 1，没进入 wrangler。发布测试 **112/112**，lint 通过。搜索了本地工作树产物、临时目录及本机 Nx 缓存中的同名清单，未找到匹配历史生产摘要的独立文件；旧线上 **634/635** 的严格对账结果不变。本轮未联网复验或上传。[固定产物与正反回执](evidence/2026-12-06/web-pwa-local-release-preflight.json)。

随后用此前留存的**候选**指纹真实只读查询两个生产别名：6 个文件检查中 3 个不匹配，两域的 `ngsw.json` 与候选不同，自定义域在 Chromium 导航请求头下的入口也仍不同，退出 1。不将此候选清单当历史上传清单，不代替真实 Chromium 验收。[双域只读回执](evidence/2026-12-06/web-pwa-alias-production-readonly.json)。

## 2026-12-06 Mac 真实旧库跨 schema 只读门禁

`verify-mac-cross-schema` 已用实际隔离候选的旧库、第一次迁移后及重开后的留存副本复跑，三个阶段均退出 0。基础库保持 `2026120101`，活动库为 `2026120502`，两轮活动代际、98 项文件体索引、两份合成文稿和浅色外观一致；把已迁移副本当成升级前或加入非空回滚日志均退出 1。Tauri 工具 **64/64**，lint、需求门禁通过。留存副本来自此前以 SIGTERM 结束的实验，不计正常退出或界面读回；预留的空 HOME 未使用。[只读回执和负例](evidence/2026-12-06/macos-real-cross-schema-readback-gate.json)。

## 2026-12-06 EPIC-005 自动门禁复跑与本机交接

在已同步的 `694c8c0b2` 上复跑：Tauri 工具 **62/62（禁用 Nx 结果缓存）**、Rust 原生宿主 **21/21**、发行集成 **17/17**。两个暂存的 macOS `0.1.2` 应用均通过严格 ad-hoc 校验。离线首启用的 HOME 仍为空；界面迁移用的另一份 HOME 仍是历史 `0.1.0` 实际写入的 schema `2026120101`，旧库摘要不变、两库快检通过、没有活动代际，等待由新版首次打开。机器仍锁屏，两份 HOME 均未启动，不计界面验收。整机离线使用本机即可，Windows、正式签名和更新源仍单列。[自动门禁与交接回执](evidence/2026-12-06/epic-005-native-checkpoint-and-mac-handoff.json)。

## 2026-12-06 Web 发布别名的 PWA 版本对账

首页字节相同但自定义域仍提供旧 `ngsw.json` 时，旧发布脚本会报完成。修复后，Pages 生产地址、已绑定自定义域或 Preview 别名必须在同一轮匹配首页与两个 PWA 版本文件，不跨轮拼接通过。`verify-upload --aliases` 从原始上传指纹只读复验；默认命令仍逐文件核对独立部署。回归先红后绿，发布工具 **109/109**；lint、需求门禁、格式和缓存恢复产物的 dry-run 均通过（637 个文件）。未上传、未改边缘，历史严格对账 **634/635** 仍不通过。[固定提交与回执](evidence/2026-12-06/web-alias-pwa-version-gate.json)。

## 2026-12-06 最终 DMG 权限变更后的产品门禁

冻结 `fa1636c8d` 的 `aiao-desktop:verify` 退出 **0**，共 78 项、54 项命中本机缓存。Chromium 主冒烟 **76/76**，`backup-storage` 首败后通过，其余组首轮通过；另验 Aiao Code、夹具和初始工作区正反例。Web 单测 **3070/3070**（本机缓存）、Tauri 工具 **62/62**、Web 发布工具 **104/104**，本机网关 Chromium **10/10**（含真实 Docker PTY）。这不是全仓门禁，也不抵扣 Mac 整机离线、Windows 实机、正式发布或双设备 LAN。[冻结提交、重试及分项回执](evidence/2026-12-06/product-verify-final-dmg-permissions.json)

## 2026-12-06 系统 WKWebView 的工作区边界

用同一份 `main-RPPY4NCI.js` 正式网页复测 macOS 系统 WKWebView：回环 HTTP 重开读回 Finder 文件夹，导出的 97 个归档条目逐一通过摘要校验；坏包在确认前拒绝，原目录保留，有效包恢复并重开读回。无 Tauri IPC 的 `tauri://localhost` 显示「安装版工作区不可用」，不允许抹除或操作 Finder，OPFS 为空且没有浏览器活动指针。旧探针误要求安装版来源创建浏览器工作区，现已拆开两条路径，未改产品运行逻辑。[原始回执](evidence/2026-12-06/native-wkwebview-no-tauri-host.json)

## 2026-12-06 Chromium 备份组重试取证

本轮产品聚合中的 `backup-storage` 首次失败，第二次通过；旧输出没保留首败原因。对同一份冻结产物关闭重试，定向复跑 **3/3**，每轮 **15/15** 检查项通过。冒烟工具现在在日志和 JSON 保留每次失败原因；在隔离工作树注入首轮失败，再走真实备份流程，证明总结果通过时仍能找回失败详情。夹具单测 **107/107**，未改产品运行逻辑。[定向回执](evidence/2026-12-06/chromium-backup-retry-diagnostics.json)

## 2026-12-06 macOS 最终 DMG 启动路径权限

对五个真实只读挂载的演练 DMG 比较新旧检查。主程序均为 `0755`、文件内容与 `Info.plist` 字节一致；旧检查放过四个目录或 `Info.plist` 仅所有者可访问的变体。新增检查分别拒绝 `.app`、`Contents`、`MacOS` 的 `0700` 以及 `Info.plist` 的 `0600`，权限正常的对照与上轮产品演练 DMG 均通过路径检查。隔离路径对照对正式信任、公证调用使用替身；真实分发命令仍拒绝未签名的外层 DMG。合并后 Tauri 工具 **62/62**、发行集成 **17/17**、lint 通过。未安装、未启动或发布。[正反例](evidence/2026-12-06/macos-final-dmg-launch-path-modes.json)。

## 2026-12-06 macOS 发行构建权限复验

macOS 发行构建改为每次创建私有 Cargo 目标目录，编译和打包统一用 `umask 022`。以 `umask 077`、指向旧 `0700` 产物的三项 Cargo 环境变量运行真实 `tauri-package`，旧文件及权限不变，新主程序、`.app` 和只读挂载的 DMG 中应用及主程序分别为 `0755`；包内 Web 入口与样式字节复核通过，DMG 在 Developer ID 检查处按预期拒绝。缺更新配置时退出 1，未创建运行目录。合并后 Tauri 工具 **60/60**、发行集成 **17/17**、lint 通过。未替换离线候选、未安装、未启动、未公证或发行。[取证](evidence/2026-12-06/macos-release-build-isolated-umask.json)。

## 2026-12-06 Web 生产入口上传前门禁

生产已有部署时，上传命令需传入上一版独立留存的入口 SHA-256；验证上一版独立地址、Pages 生产别名、全部自定义域名的普通与 Chromium 导航请求头响应。对冻结部署记录 `fc005f99` 发出 6 次真实 HTTPS GET，5 次字节匹配，`desktop.aiao.io` 的 Chromium 请求返回 3453 字节而非 3086，预检退出 1、上传调用为零。Pages 查询在此轮用的是冻结记录，未重查列表；并非真实浏览器验收或正式生产发布。发布工具单测 104/104，lint 及已有冻结产物 dry-run 通过。[门禁回执](evidence/2026-12-06/web-production-preupload-entry-gate.json)

## 2026-12-06 Mac 真实旧版工作区跨 schema 复验

将原生 `0.1.0` 实际写入的工作区副本交给 `0.1.2`，迁移 `2026120101` → `2026120502`。重开迁移后的副本仍复用同一个活动代际；旧库未变，旧库、新库和登记库 SQLite 快检都通过，两份文稿与外观保留。唯一被替换的旧文件体是出厂 MP3；同名、等长的编辑对照未被覆盖。本轮未取得窗口界面读回与正常退出证据，不计正式发布、Windows 或整机断网。[实测与限制](evidence/2026-12-06/macos-native-real-prior-schema-upgrade.json)

## 2026-12-06 原生发行阶段的全仓门禁与三端复验

冻结 `8cdb49ba2` 相对 `39ad3a50b` 跑 `pnpm test-all`，113 个受影响项目、缓存统计 462 项（395 命中）、用时 50 分 53 秒，退出 0；桌面 Chromium 76/76。React 的 OPFS 取消删除、Vue 的看板标签各有一例重试后通过；关闭重试再次验证，分别失败 3/3 和 1/3，不能说是零重试通过。

原生更新对账已在 `6564c1dbf` 合并，Tauri 工具 59/59、发行集成 17/17，未修改产物。`bfc00ef5a` 只调整三端测试等待：OPFS 等目标目录路径及面包屑，看板等名称框完成自动聚焦并核对两个输入。每条定向用例连续执行六遍，三端共 **60/60** 零重试；三端 lint、typecheck 通过。三端完整 Chromium 零重试复跑退出 **0**（Angular 238 通过 / 0 失败、React 233 通过 / 0 失败、Vue 216 通过 / 0 失败）。结果分别绑定到上述提交，不是最新取证文档提交的全仓复跑，也不抵扣整机断网、Windows、异机或发布验收。[门禁和定向回执](evidence/2026-12-06/workspace-affected-native-gates.json)。

## 2026-12-06 正式更新源的本地复验基准

清单生成成功后输出覆盖两份原始清单字节的摘要，复验必须使用生成时另存的摘要。真实 Rust 更新验签夹具经 Nx 生成清单，通过本机 HTTPS 发出 3 次 GET 并逐字节匹配；本地与线上替换成完全相同的改写文件时，仍在任何网络请求前拒绝。发行集成 **17/17**、Tauri 工具 **59/59**。未发布、未验官方更新源。[Nx 与 HTTPS 回执](evidence/2026-12-06/native-release-readback-manifest-pin.json)。

## 2026-12-06 原生发行工具分阶段合并复验

冻结提交 `4cb1436e6` 的产品 `verify` 退出 0：78 项用时 29 分 32 秒，54 项命中本机缓存；Chromium 76/76 组通过，Aiao Code 文件组、夹具组各自通过，发布工具 98/98。该轮未启用 Docker 选测，网关浏览器为 8 通过、2 跳过。

Windows 正式 EXE 检查、按批准摘要生成清单和成对交付清单分别合入 `a2e61d088`、`0634f9a52`、`1b60626e1`，三次无冲突并复验对应门禁。`1b60626e1` 上 Tauri 工具 **57/57**、发行集成 **16/16**、原生 Rust **21/21**；开启实际 Docker 的同机网关浏览器复跑 **10/10、0 跳过**。六项冻结 Web 指纹不变。此为分阶段产品及定向结果，不能当成最终提交全仓 affected、正式签名、公证、Windows 实机、Mac 整机断网或异机 LAN 通过。[合并和测试回执](evidence/2026-12-06/native-release-gates-integrated.json)。

## 2026-12-06 原生更新清单绑定已批准的安装器

`release-manifest` 要求每个平台提供平台分发检查锁定的 SHA-256，并与真实 Tauri 更新验签读到的同一批字节核对。即使更新签名有效，换包后摘要不符也不生成清单；多平台中任一不符同样不写。三条回归先失败后通过，发行工具 **13/13**、Tauri 工具 **57/57**；Nx 命令正例写出两份清单，错误摘要退出 1 且无输出目录。使用签名夹具，不计任何系统正式签名、真实设备或发布。[验证回执](evidence/2026-12-06/native-release-approved-installer-digest.json)。

## 2026-12-06 Windows 正式 EXE 分发门禁

新增 Windows 只读检查：只把 SHA-256 一致的私有副本交给系统读取，要求有效内嵌 Authenticode、指定发布者证书摘要、时间戳及正式产品的文件与产品版本。Tauri 工具 **57/57**，lint 通过；macOS 上执行入口明确拒绝，PowerShell 脚本语法、字面路径和证书 DER SHA-256 已用合成证书验证。Windows 信任结果在本轮是替身，未运行安装器，**未完成 Windows 系统验签、签名正例或实际安装**。[取证](evidence/2026-12-06/windows-final-installer-distribution-gate.json)。

## 2026-12-06 留存 Web 上传指纹并只读复验

上传副本校验与密钥扫描通过后，先留存逐文件指纹并打印清单摘要，再查询 Pages 项目。发布工具退出或 `dist` 重建后仍可用 `verify-upload` 复核独立部署；截短指纹文件和把生产别名当独立部署均被拒绝。以冻结候选指纹读取现有线上独立部署 `fc005f99`，完整核对 635 个响应，**634 匹配，`ngsw.json` 仍不同，严格复验退出 1**。这不是从历史生产上传留存的清单；未上传、未改边缘。发布脚本测试 **98/98**，干净提交 dry-run、lint、需求门禁通过。[完整回执](evidence/2026-12-06/web-release-upload-inventory-recheck.json)。

## 2026-12-06 macOS 最终 DMG 主程序权限门禁

实际挂载两份只读演练 DMG：`0700` 主程序被拒，`0755` 通过权限和架构检查，两份均正常卸载且输入未变。演练明确替换了签名、公证相关命令，不是正式分发通过证据。Tauri 工具回归先 3 项失败，修复后 **52/52**，lint 通过。预留的 Mac 隔离包未修改或启动，HOME 仍为空。[DMG 对照、既有候选摘要及系统拒绝回执](evidence/2026-12-06/macos-final-dmg-executable-mode-gate.json)。

## 2026-12-06 Aiao Code 远程编辑器 HEAD 历史复用

在冻结的 `main-RPPY4NCI.js` 上做 A/B/B/A 回环：每组完整 30 次，旧版 P95 **545.25 / 559.27 ms**，候选 **443.36 / 440.31 ms**，两轮均通过 500 ms 门槛。候选在测量窗口不再重复请求 history，保留状态与保存路径；单测覆盖 HEAD 改变后重新读历史。合并版本重新构建后，同一 Web/编辑器入口摘要的独立 30 次回环 P95 **492.31 ms**，文件往返及宿主页回归通过。[合并后回执](evidence/2026-12-06/aiao-code-editor-head-history-integrated.json)。这些结果只证明同机，没发布 Aiao Code，未关闭跨机 LAN 验收。[校时、逐次发送与正文可见、分段、源码与产物指纹](evidence/2026-12-06/aiao-code-editor-head-history-qualification.json)。

## 2026-12-06 生产别名复验固定本次入口摘要

旧只读巡检可能在两个别名都返回同一个旧版本时通过。新增回归先红，修复后 91 项通过。部署地址通过但生产别名失败时，命令给出带本次上传摘要的复验命令；不会用生产巡检替代 Preview。干净提交上的真实生产只读复验仍因自定义域 Chromium 入口不符退出 1；合并后重新跑发布测试 91 项全过，冻结 Web 指纹不变。未上传、未改边缘配置。[复验记录](evidence/2026-12-06/web-production-pinned-alias-recheck.json)。

## 2026-12-06 三端 SC-005 缓存还原与生产 Chromium 复查

Angular、React、Vue 各实际跑一次 SC-005，均零重试通过；首次可见分别为 **344 / 191 / 176 ms**。三端分别移走首次输出后重跑，均命中本机缓存并逐字节恢复报告。此项修复冻结轮的缺报告问题，不是编辑器局域网延迟验收。[三端测量和缓存回执](evidence/2026-12-06/sc005-working-tree-report-cache.json)。

生产 `aiao-desktop.pages.dev` 的入口摘要符合预期，从该桌面嵌入实际线上 Aiao Code 的九项检查全过；`desktop.aiao.io` 的 Chromium 入口仍被改写，严格双域和该域 Aiao Code 在摘要门禁失败。本轮未上传也未改边缘配置。[三个线上浏览器原始回执](evidence/2026-12-06/web-live-chromium-domains-and-aiao-code.json)。

## 2026-12-06 地图精简提交的全仓门禁

`6ecd2ebc3` 相对 `39ad3a50b` 串行执行 `pnpm test-all`，用时 62 分 54 秒，退出 0。Nx 汇总覆盖 113 个项目及 33 个依赖任务；462 项缓存统计中 328 项命中本机缓存。产品 `verify` 同样退出 0。独立 SC-005 取证因旧缓存未恢复测量文件而退出 1，不与本轮 `test-all` 混记。[退出码、基线和日志摘要](evidence/2026-12-06/workspace-affected-maps-streamline.json)。这不是后续合并提交或实机验收的全仓回执。

## 2026-12-06 生产 Web 直连当前 Mac 的网关

实际生产 `desktop.aiao.io` 用干净 Chrome 配置打开，无权限覆盖和路由改写，从页面连到本机 `127.0.0.1` 网关。错码、有效配对、撤销后旧码分别得到 **401 → 200 → 401**；真实 Agent SDK 经 WebSocket 和本地模型夹具回显。浏览器入口与独立生产取样相符，但和待发布构建不同。**只计生产 Web → 本机功能通过，不计异机 LAN、真实模型推理或发布字节通过**。[浏览器与配对回执](evidence/2026-12-06/web-production-gateway-same-mac.json)。

## 2026-12-06 Mac 打包权限对照

本机 Rust 链接对照在 `umask 077` 下生成 `0700`，在 `022` 下生成 `0755`。Tauri 2.12.6 重打包四组对照：包内主程序保留 Cargo 二进制的权限，仅改打包时的 `umask` 不会修正旧缓存；只有 `0755` 的对照消除了系统分发检查的 `Executable Error`。四组均只有 ad-hoc 签名，分发检查仍退出 70；未替换预留离线包。[权限与系统检查结果](evidence/2026-12-06/macos-package-permission-controls.json)。

## 2026-12-06 Mac 候选系统分发检查

`6ecd2ebc3` 的 Mac `0.1.2` 隔离候选严格整包校验通过，但系统分发检查退出 **70**：主程序权限为 `0700`、只有 ad-hoc 签名、未附公证票据。只在独立副本将主程序权限改为 `0755`，两份包的可执行文件与 `CodeResources` 字节相同；重新检查只消除权限错误，分发仍退出 **70**。未改动预留包、未启动应用、未改变系统策略。正式 `.app` 与 `.dmg` 必须对最终交付物重新验收。[系统分发检查的权限对照](evidence/2026-12-06/macos-maps-streamline-distribution-assessment.json)。

## 2026-12-06 地图精简构建的产品门禁

冻结源 `6ecd2ebc3` / Web `main-RPPY4NCI.js` 的 `aiao-desktop:verify` 退出 0，78 项任务用时 31 分 12 秒，56 项命中本机缓存。Chromium 主冒烟 **76/76** 组通过，Aiao Code 文件与夹具组各自通过；同一轮网关浏览器 **10/10**（含真实 Docker PTY）、回显恢复 **4/4**、工作台宿主页 **5/5** 通过。该轮录得 Web 单测 **3070/3070**、行覆盖率 **95.78%**（聚合使用本地缓存）。[逐组结果、构建与日志摘要](evidence/2026-12-06/product-verify-maps-streamline.json)。全仓 affected、三端报告缓存、异机 LAN、整机离线及生产发布仍须分别取证。

## 2026-12-06 地图精简后的 Mac 候选

`6ecd2ebc3` 正式 Web `main-RPPY4NCI.js` 通过需求、格式、密钥扫描及 Chromium 地图、离线资源 2/2 组零重试。地图使用拦截的响应，未验证真实服务。[构建、指纹与冒烟结果](evidence/2026-12-06/maps-streamline-offline-workflow.json) · [同入口的 Mac 包](evidence/2026-12-06/macos-offline-kit-maps-streamline-candidate.json)通过严格 ad-hoc 整包检查、入口、样式、按需块及初始卷核对。联网负例在独立副本被拒；预留 HOME 仍空。[同入口的 Windows 双版本](evidence/2026-12-06/windows-native-maps-streamline-candidate-pair.json)和[真实旧包升级套件](evidence/2026-12-06/windows-cross-schema-maps-streamline-handoff.json)已核对 PE、内嵌入口与 schema、卸载保护和传输字节。不是整机断网、Windows 实机或正式发布通过记录。

## 2026-12-06 地图精简后的 Web 预检

`6ecd2ebc3` 的 `main-RPPY4NCI.js` 通过 Web 单测 **3070/3070**（行覆盖率 **95.78%**）、macOS Rust 单测 **21/21**、初始工作区及 Chromium **11/11** 组零重试冒烟。严格 Brotli 冷启动两轮各 30 次，P95 **2830 / 2784 ms**（门槛 **3000 ms**）；计算器热打开 P95 **58 / 56 ms**。两个回环来源共六次入口摘要核验、工作区隔离、同机桌面接入线上 Aiao Code 的九项检查和四项固定基线字节门禁都通过。637 个文件的 dry-run 未创建项目、未上传。本节不计作生产双域、整机断网、Windows 实机或全量门禁通过。[同一入口摘要、退出码与计时样本](evidence/2026-12-06/web-maps-streamline-preflight.json)

同一 `main-RPPY4NCI.js` 在桌面 Chrome 用真实 WebGPU 通过 **8/8** 阶段：四模型下载真实响应体并生成可见回复、Qwen3 另验思考和最终回复、禁用模型网络后从缓存重开 SmolLM2 135M，以及缓存缺失负例。未验证原生 WebView 或整机断网。[同摘要 WebGPU 回执](evidence/2026-12-06/local-chat-webgpu-maps-streamline.json)

## 2026-12-06 生产双域入口只读诊断

北京时间 02:39 通过只读生产部署列表确认最新生产部署为 `fc005f99-a701-4e5d-b246-8bcd5b6e6037`（标记源码 `06f9bc3`）。02:40 核对该部署的独立地址和两个生产域：独立地址的普通及 Chromium 请求头版入口、入口模块均与本机 `6ecd2ebc3` 对应字节一致；自定义域的 Chromium 请求仍多出 Analytics。两种源码标记不同，只按已查字节判定；未上传、未改边缘配置，也未以 HTTP 替代真实浏览器。[生产记录及 9 份 HTTP 结果](evidence/2026-12-06/web-production-deployment-readback.json)。

北京时间 02:40～02:45，在同一部署的独立地址核对候选清单：637 项中 `_headers` 和 `_redirects` 是托管配置，不作公开资产下载；首次严格对账核查 635 项，退出 1（`ngsw.json` 摘要不符、6 个大资源超时）。定向复验 6 个超时项均匹配；两轮累计 634/635 字节匹配。`ngsw.json` 解码后仅 `timestamp` 不同，但原始 SHA-256 仍不同，严格对账保持失败。该结果不抵扣自定义域或真实 Chromium/Aiao Code 验收。[全量与定向复验回执](evidence/2026-12-06/web-production-asset-readback.json)。

北京时间 02:11，两域的普通 HTTP 响应正文、`pages.dev` 的 Chromium 请求头版本，以及两域的 `main-RPPY4NCI.js` 模块，都与 `6ecd2ebc3` 本地构建对应字节一致。`desktop.aiao.io` 在 Chromium 请求头下仍多出一条 Cloudflare Analytics 脚本，入口 SHA-256 与候选不同。仅为定位原因做的剔除对照不能用于发布验收。**未在本轮上传、未修改边缘配置；本证据不证明具体部署 ID、全文件对账、真实 Chromium 双域或线上 Aiao Code 通过。** [两域四份入口及模块摘要](evidence/2026-12-06/web-maps-streamline-live-entry-diagnostic.json)。`inspect-live` 已加这条对照：新增两条回归先红后绿，发布工具测试 78/78。新版脚本对当时线上入口退出 1，保留普通响应一致、Chromium 请求头响应不一致的独立结果。

发布命令的入口对账现在也会用两套请求头比对本次本地原始字节；传播轮询重验两套，不沿用上一轮的通过结果。四项回归先红后绿，发布工具 **82/82**。用同一核对函数只读请求线上三个入口：部署独立地址和生产 `pages.dev` 两套均通过；自定义域普通请求相符，Chromium 请求头版被判不一致。未执行上传、未修改边缘配置，也未把请求头抽查算作浏览器通过。[门禁回归与实际请求](evidence/2026-12-06/web-production-release-browser-response-gate.json)。

## 2026-12-06 上一地图摘要的真实 WebGPU 和编辑器回环

桌面 Chrome 实际使用 WebGPU 运行四个本地聊天模型。四个模型都下载了真实响应体并生成可见回复；Qwen3 单列验证思考和最终回复；禁止模型网络后刷新，SmolLM2 135M 从既有缓存再次生成，没有下载。缓存缺失的阻断负例另列，不当成生成成功。[真实 GPU 报告](evidence/2026-12-06/local-chat-webgpu-maps-opfs.json)

同一桌面摘要下，真实 TLS 网关与 Aiao Code 工作台的回显和超限提示通过；30 次网关发送至可见正文的 P95 **801.75 ms > 500 ms**，退出 1，保留全部样本。收到文件后的宿主页到编辑器段 P95 **668.20 ms**；慢样本有重叠的 history / readHead，以及依次等待 status、save。重叠调用不是独占耗时，不相加，也不据此跳过冲突或持久化检查。本机回环不替代两机 LAN。[校时、指纹、全部端到端和分段样本](evidence/2026-12-06/aiao-code-editor-maps-opfs-loopback.json)

## 2026-12-06 地图与 OPFS 合并产物的本机预检

`main-5ZMY33EJ.js` 同一入口摘要下，Web 单测 **3071/3071**（行覆盖率 **95.78%**）、Mac Rust 单测 **21/21**、初始工作区及 Chromium **11/11** 组零重试通过。严格 Brotli 冷启动两轮各 30 次，P95 **2923 / 2925 ms**（门槛 **3000 ms**）。固定基线的四项字节门禁通过；两个回环来源 6 次入口核对及工作区隔离通过；本机桌面嵌入真实线上 Aiao Code 通过 9 项检查，无浏览器错误。638 文件的发布 dry-run 未上传、未创建项目。**不计作生产桌面、原生整机离线、Windows 实机或全量门禁通过。** [指纹、退出码及全部计时样本](evidence/2026-12-06/web-maps-opfs-preflight.json)

## 2026-12-06 地图合并后的正式构建与定向检查

`941491200` 重建 `main-5ZMY33EJ.js`；`index.html` SHA-256 为 `9516caba519f7f3907948f08a7f1dc177d966bdbcc6c148683461e1ebe153637`。[地图 Chromium 冒烟](evidence/2026-12-06/maps-default-key-workflow.json)零重试通过，覆盖替身的默认 key 授权失败、自定义与恢复默认、本地地点和持久化；不代表真实地图服务、双域或生产发布通过。需求和格式门禁通过，构建的 382 个文本文件未命中敏感密钥扫描。[Mac 候选](evidence/2026-12-06/macos-offline-kit-maps-opfs-candidate.json)已核对同摘要内嵌资源及严格 ad-hoc 签名，整机断网尚未执行。[Windows 同摘要双版本](evidence/2026-12-06/windows-native-maps-opfs-candidate-pair.json)已核验两份 NSIS 安装器的 SHA-256、x64 PE、卸载保护、内嵌资源和同 schema；未在 Windows 安装或运行。

## 2026-12-06 Mac 离线取证核对文稿目录和快照位置

旧脚本按同名文稿和正文取证，可能接受存在桌面而非 Documents 的文件；对照快照也看不到不改变正文的移动。新脚本核对磁盘种子的 Documents 层级，并把每行类型与父目录纳入摘要。两条回归先失败，修复后 Tauri 工具 27/27、lint 通过。此前联网演练的真实库两次只读输出一致；本机预留候选签名和指纹未变，联网负例在启动前拒绝，HOME 仍为空。**不计整机断网验收。**[证据](evidence/2026-12-06/macos-offline-documents-location.json)

## 2026-12-05 Mac 离线取证按真实登记库状态判定

原工具只检查 `active` 前缀，漏掉实际登记键。新增回归在旧工具上如预期失败，修复后验证了拒绝活动代际、待恢复、待抹除和保留重装标记；Tauri 工具 25/25、lint 通过。更新后的工具只读检查之前的联网演练库，与首启、重开快照完全一致。本机离线套件仅替换取证脚本，仍匹配锁定包指纹和严格签名；联网拒绝、测试 HOME 仍为空，不计整机断网通过。[证据](evidence/2026-12-05/macos-offline-registry-check.json)

## 2026-12-05 合入 `196d6663e` 后重新锁定交接产物

合并提交 `5c5ec7634` 重建出 `main-VEPZNKIZ.js`；Music 的懒加载模块和入口已变化，前一轮的证据不移作新版。新版首屏字节四项、Music／Finder／PWA／无障碍四组零重试、本机双来源、真实 Aiao Code 嵌入、密钥扫描与发布 dry-run 均通过。格式检查、Web／E2E／Tauri lint、Tauri 22 项和 E2E 工具 104 项均通过。[Web 预检证据](evidence/2026-12-05/web-release-menu-merged-preflight.json)

同一产物的 macOS arm64 `0.1.2` 候选已通过 Web 字节比对和严格 ad-hoc 整包校验；联网对照拒绝，预留 HOME 未启动。它不是整机断网或正式签名验收。[Mac 证据](evidence/2026-12-05/macos-offline-kit-menu-merged-candidate.json)

Windows x64 `0.1.1` → `0.1.2` 已按同一 Web 摘要交叉构建；双安装器的传输摘要、x64 PE、嵌入字节和卸载保护检查通过。未在 Windows 上运行或安装。[Windows 证据](evidence/2026-12-05/windows-native-menu-merged-candidate-pair.json)

追加取证：可选的 `verify-embedded-web --asset` 检查确认 `main-VEPZNKIZ.js` 引用的 Music 模块 `chunk-Biok7KKk.js` 在三个原生可执行文件中解压后与 Web 逐字节一致。Tauri 测试现为 24/24，含按需块缺失、过期和非法名称负例；此项仍不代表原生界面验收。[按需模块证据](evidence/2026-12-05/native-menu-merged-music-module.json)

## 2026-12-05 两个历史产物的聚合红项与定位

`main-ASH45J62.js` 的产品 `verify` 退出 1：74 组 Chromium 通过，文件权限卡在首个全可见控件取样时超时，未形成 P95。`main-2WFK3O4K.js` 的产品 `verify` 也退出 1：75 组 Chromium 通过；同一权限卡用例收齐 30 次，P95 为 16.54 ms（门槛 200 ms），真实 Docker PTY 与网关重启通过，但网关浏览器组为 9/10，失败的是刷新后再次登记目标。

在更新的 `main-VEPZNKIZ.js` 上复现登记红项：刷新后「网络」面板被替换，第二次登记时表单只留下能力和授权选项，名称、系统和地址未填，浏览器原生校验拦住了提交。复现不说明登记记录丢失。`b60b8af55` 先等窗口恢复并断言原「网络」面板可见，不再重复点击分区；仅功能测试的模型替身回包沿用 20 秒等待，不放宽延迟门槛。`main-VEPZNKIZ.js` 不重建，定向连续 3 次通过，修改文件格式和 lint 通过；不计最新产物聚合通过。[历史结果、计时样本与红绿记录](evidence/2026-12-05/product-verify-menu-checkpoints.json)

## 2026-12-05 菜单验收修订后的同源原生候选与 Web 预检

源码 `967107232`，Web 入口 `main-2WFK3O4K.js`。macOS arm64 `0.1.2` 与 Windows x64 `0.1.1` → `0.1.2` 均从这个产物打包并核对嵌入入口和样式字节。Mac 整包 ad-hoc 校验及联网拒绝通过，预留 HOME 未启动；Windows 只核验了传输摘要、PE 和卸载保护。仍未完成整机断网首启、Windows 实机、正式签名、公证和更新源复验。[Mac 证据](evidence/2026-12-05/macos-offline-kit-menu-repaired-candidate.json) · [Windows 证据](evidence/2026-12-05/windows-native-menu-repaired-candidate-pair.json)

同摘要通过 12 组零重试定向冒烟、四项字节检查、本机双来源的六次入口和工作区隔离检查、本地桌面嵌入真实线上 Aiao Code 的九项检查，以及 377 个文本文件的密钥扫描和 633 个文件的发布 dry-run。未发布，未验证生产桌面双域；定向冒烟不是聚合门禁或冷启动计时的通过记录。[Web 预检证据](evidence/2026-12-05/web-release-menu-repaired-preflight.json)

## 2026-12-05 Web 手势合并后的发布预检

用 `main-QRB4QM4E.js` 同一摘要通过 632 个文件的发布 dry-run、376 个文本文件的密钥扫描和 55/63 需求门禁；未创建项目、未上传。两个本机来源共 6 次入口核对及各自文件、备忘录和外观的隔离均通过；本地桌面嵌入真实线上 Aiao Code，9 项通过且无页面或控制台错误。**未验生产桌面双域，也没有发布。** [完整产物指纹与预检摘要](evidence/2026-12-05/web-release-remote-wheel-preflight.json)

## 2026-12-05 合入远端 Web 手势改动

合入远端 `9f366f4e8` 并解决 `main.ts` 的冲突：保留 Finder 并行预热，只在浏览器启用手势限制。补齐现行冒烟清单的三项手势与 Stocks 行情声明，夹具自检 103 项通过。干净工作区最初没有 Orbit 输出，Web 构建未发现 Orbit 项目边；显式登记后，Web 构建自行调度 Orbit 并通过。新产物 `main-QRB4QM4E.js` 通过 lint、类型检查、四项固定字节门禁，Chromium 外壳和 Stocks 首轮 2/2。旧冷启动与原生证据仅适用各自摘要，不移作新版证据。[合并、失败与复验](evidence/2026-12-05/responsive-remote-wheel-integration.json)

## 2026-12-05 macOS 最新候选联网重开与 Web 冷启动

使用与已留存空白套件逐字节相同的 `0.1.2` 签名应用，另建空测试 HOME，联网验证原生 `tauri://localhost`、本地登录、访达和内置文本编辑。在 Documents 存稿后正常退出，再启动同一副本读回精确正文；两次退出均为 0，两个 SQLite 库快检均为 `ok`，189 条文件记录和 97 个文件体的摘要在两次退出后保持一致。预留套件未打开；这不是整机断网或正式签名包验收。[包摘要与两次运行结果](evidence/2026-12-05/macos-responsive-merge-runtime-reopen.json)

同一正式 Web `main-63QY7E5C.js` 的严格 Brotli 冷启动 30 次，P95 **2956 ms**（门槛 **3000 ms**），计算器热打开 30 次 P95 **59 ms**，退出 0。该结果仅绑定所记录的版本与摘要，不替代全量门禁或线上发布。[全部原始样本](evidence/2026-12-05/launch-latency-responsive-merge-candidate.json)

## 2026-12-05 合并后 macOS 候选与 Web 预检

用 `4f7a4b164` 重建正式 Web `main-63QY7E5C.js`，并重打 macOS arm64 `0.1.2` 隔离候选。严格 ad-hoc 整包校验通过，可执行文件内的 JS、CSS 解压后与 Web 字节相同。打包与取证 19 项、发行验签 10 项、Rust 21 项通过。联网对照在启动前拒绝，测试 HOME 仍为空。这轮未执行该候选的安装启动或整机断网首启。[原生候选摘要](evidence/2026-12-05/macos-offline-kit-responsive-merge-candidate.json)

同一 Web 摘要通过本机两个来源的 6 次入口检查及工作区隔离，并在本地桌面嵌入真实线上 Aiao Code，通过 9 项检查且无页面或控制台错误。发布 dry-run 未创建项目、未上传；生产桌面双域、Windows 实机和正式分发仍待验证。[Web 预检摘要](evidence/2026-12-05/web-release-responsive-merge-preflight.json)

## 2026-12-05 合并后界面定向复验

正式 Web `main-63QY7E5C.js` 的 Mail、Messages、手机工具栏和 Stocks 冒烟首轮 **4/4**，其中手机工具栏逐一检查了 35 个窗口。旧构建的 Mail 窄窗搜索红项保留；新构建验证了桌面窄窗独立搜索行、手机原位搜索和关闭后的焦点恢复。Stocks 在报价旁标出非实时演示行情；Messages 保留长回复和新消息滚动。生产构建没有组件样式预算告警，首屏四项字节门禁、密钥扫描与发布 dry-run 均通过。未发布，亦不计作全量产品或原生实机验收。[同摘要复验记录](evidence/2026-12-05/chromium-responsive-merge-recheck.json)

## 2026-12-05 Windows 双版本候选与 macOS 同 Web 入口

`0.1.1`、`0.1.2` Windows x64 双版本已用合并版重新交叉构建，解包后的 PE 分别为 `0.1.1.0`、`0.1.2.0`，使用同一隔离标识，保留卸载数据拦截；每个 PE 的 `main-GLYI3CWG.js` 与 `styles-QDXLQFQW.css` 解压后与 macOS 候选对应的正式 Web 字节一致。两个安装器已复制到仓库本地交接目录并复核摘要。尚未运行 Windows 安装器、WebView2 或工作区迁移，不是正式签名包。[安装包与内嵌资源摘要](evidence/2026-12-05/windows-native-integrated-candidate-pair.json) · [实机清单](plans/windows-native-acceptance-kit.md)

## 2026-12-05 Chromium 五组定向复验

同一份正式 Web `main-GLYI3CWG.js` 不重建，只修正检查脚本：启动台纳入本地聊天，邮件分享区分本地缩略图与对外分享地址，磁盘抹掉定位当前确认按钮，活动监视器等待窗口边缘可拖动，时钟用虚拟时钟推进通知渲染。真实 Chromium 首轮 **5/5**、不重试；检查脚本 lint 与 104 项工具自检通过。该结果不能替代全量 Chromium 和产品门禁。[产物与测试文件摘要](evidence/2026-12-05/chromium-smoke-harness-recheck.json)

## 2026-12-05 合并版 Web 的严格冷启动达标

正式 Web `main-GLYI3CWG.js` 在上一轮聚合门禁退出后，单独跑 30 次 Brotli 冷启动和 30 次计算器热打开。冷启动 P95 **2974 ms**（门槛 **3000 ms**），热打开 P95 **53 ms**，严格命令退出 0。上一版 `main-72IC6KZE.js` 的 3070 ms 失败不抹掉；全量产品门禁和线上发布另验。[同摘要与 60 个原始样本](evidence/2026-12-05/launch-latency-integrated-candidate.json)

## 2026-12-05 上一合并版全量 Chromium 失败

`main-72IC6KZE.js` 的默认 Chromium 冒烟 72 组中 65 组通过，7 组分别在三次尝试中均失败：备忘录草稿、信息键盘发信、本地邮件分享、活动监视器缩放、启动台应用清单、跨标签磁盘抹掉、时钟计时通知。此前 14 个定向组通过不能代替全量结果。日志按上一合并版摘要归档；其中备忘录和无障碍的后续定向结果见最新合并记录，其余不能直接归为修复或套用到另一产物。[逐组失败、次数与摘要](evidence/2026-12-05/product-verify-preceding-chromium-failure.json)

同指纹的聚合门禁随后退出 1。失败目标为 Chromium 冒烟和网关浏览器测试；网关 9/10 通过，文件权限用例在首个可见控件取样就超时，没有采满 30 次，不能解读为 P95 超标。

## 2026-12-05 macOS 包内 Web 入口复验

复用入库的包内入口校验任务，当前隔离候选的原生 HTML 指向 `main-GLYI3CWG.js` 和 `styles-QDXLQFQW.css`；JS 与 CSS 解压后逐字节匹配正式 Web 文件，三个资源的压缩字节均在暂存应用的可执行文件中找到。传入上一版应用作反例时，任务在找不到对应 HTML 时拒绝。19 项打包与取证工具测试及 lint 通过。此项不启动应用，不抵扣设备离线验收。[包和资源摘要](evidence/2026-12-05/macos-embedded-web-recheck.json)

## 2026-12-05 最新合并版 macOS 离线验收候选

用正式 Web `main-GLYI3CWG.js` 重打 arm64 `0.1.2` 隔离候选，严格校验包签名与麦克风用途和权限。打包与取证工具 15 项、发行清单集成 10 项、Rust 21 项通过。联网时取证工具按默认路由在启动前拒绝，暂存 HOME 仍为空。**只完成候选准备，未完成整机断网、Windows 实机或正式分发。** [候选摘要与门禁结果](evidence/2026-12-05/macos-offline-kit-integrated-candidate.json)

## 2026-12-05 最新合并版 Web 发布预检

本地正式产物 `main-GLYI3CWG.js` 通过密钥扫描（376 个文本文件）和 `632` 个文件的发布预检、托管响应头检查；dry-run 未创建项目或上传。同一入口摘要在两个回环 origin 通过 6 次入口检查，两个工作区各自写入并重开读回文件、备忘录和外观，没有串入另一 origin 的数据。用本地桌面加载真实线上 Aiao Code，通过跨源隔离、终端、拖动、最大化还原及重开，无浏览器错误。**这不是线上桌面验证，未发布。** [产物指纹与预检报告](evidence/2026-12-05/web-release-integrated-preflight.json)

## 2026-12-05 最新远端合并与定向回归

合入产品远端 `cb989381f` 和仅整理验收材料的 `118857bd6`，同时保留远端 `main` 的 `39ad3a50b` 与本地阶段提交。第二轮仅一个冲突：保留 Maps 私有文案按需加载，把上游格式改动应用到私有目录。增量格式检查已通过。

修复前 Chromium 17/19：Tiptap 接入移除了备忘录的状态和草稿恢复入口，App Store 六张卡片的可访问名称遗漏了可见摘要。恢复旧入口并复用现有事务与复制逻辑；恢复测试把编辑器装饰行尾与真实入库 HTML 区分开，仍逐字比对纯数据。卡片改由可见内容提供名称，保留原有键盘焦点和操作。

以 `52df6fcab` 构建的 `main-GLYI3CWG.js` 通过需求门禁 55/63、lint、类型检查、3044 项 Web 单测（行覆盖率 95.78%）、正式构建与固定基线四项字节门禁。Chromium 5/5 定向组首轮通过，含键盘无障碍、应用商店、备忘录草稿、惰性加载和中英界面。

上一合并候选的独立冷启动 P95 为 **3070 ms**，未过 3000 ms 门槛。该红项按原产物摘要保留；本文不代表本候选冷启动已通过、全量门禁已通过、设备离线验收或已部署。

[提交、产物与门禁原始摘要](evidence/2026-12-05/sync-stage-integration.json)

## 2026-12-05 阶段提交与远端合并

独立工作树已合并 `origin/012-web-desktop-product` 的 `71f7fd7aa`，包含远端 `main` 的 `39ad3a50b`。需求门禁为 55/63。初次合并的 Web 产物触发开机连库字节回退和壳层按需加载检查；后续只移动应用私有双语文案，并改为有通知时才加载横幅，未修改字节阈值。修复后的正式 Web 构建、lint、类型检查、3044 项单测和首屏字节门禁通过。Tauri 打包单测 15 项、发行清单集成 10 项、Rust 21 项通过。首轮 Chromium 仅地图收藏按钮的可访问名称检查失败；修复后 `main-72IC6KZE.js` 的 14 个定向组全绿，地图、PWA、本地聊天和按需加载均通过，3044 项 Web 单测和四项字节门禁也通过。同摘要的 macOS arm64 `0.1.2` 隔离候选已重打、严格校验并以空 HOME 暂存，联网对照在启动前拒绝。整机断网、Windows 实机、签名公证和发布验收仍未完成。[提交、产物与门禁数据](evidence/2026-12-05/actual-stage-integration.json)

## 2026-12-05 Pull 清理复验与局域网恢复夹具

US-214 AC#14 在桌面与 Aiao Code 两份正式产物上通过：等待手动同步的提示可见，仅 Fetch 后保留本地原 HEAD、桌面行和两个注入路径；Pull 后提交树的修改摘要与删除匹配，清理两处回显且无关草稿不变。该 AC 已关闭，独立的 AC#12 双机延迟和阶段 C 依赖不变。[同指纹实测](evidence/2026-12-05/aiao-code-lan-editor-phase-trace.json)

US-213 AC#11/#12 新增[双机在途恢复步骤](plans/lan-acceptance-kit.md#在途编码会话恢复us-213-ac11--12)。B 机模型替身只监听本机；专用提示持续保持流，普通提示正常完成。定向测试先红后绿，五项通过，产品 lint 无警告。只验证夹具，尚未在两机实际中断并恢复会话。[夹具证据](evidence/2026-12-05/lan-recovery-fixture.json)

## 2026-12-05 合并 Git 读取降低编辑器回显延迟

GitHub 工作台的快照、状态、分支和历史合为一次 Worker 读取与一次项目锁，仍先协调卷内改动，不绕过冲突检查、持久化或 HEAD 核对。仅替换这一段 Web 源码的隔离 A/B，两边各取 30 次，P95 **881.68 → 621.25 ms**，仍超 500 ms。随后合入工作树的新 Web 构建 `main-5RXSB3KH.js` 已通过 lint、typecheck、Web 单测 2952 项（行覆盖 95.69%）、生产构建与双产物宿主页 5/5（含 AC#14）。同摘要的 GitHub App Chromium 与固定基线字节门禁通过；真实网关 TLS 回环收齐 30 次，P95 **522.52 ms**，仍未过 500 ms，不能代替异机 LAN。独立 Brotli 冷启动 30 次 P95 **2895 ms**，通过 3000 ms 门禁；产品聚合另验；此前 `main-PXDCIVA2.js` 的冷启动和原生候选证据不得移用。[对照与工作树复验](evidence/2026-12-05/aiao-code-lan-editor-phase-trace.json)

仅将 Git 历史读取改为读取已提交 HEAD，不加载工作树目录；保持网关、正式编辑器和其余 Web 逻辑不变。串行按 A/B/B/A 各取 30 个真实回环样本，四轮 P95 为 **526.96 / 516.52 / 547.41 / 584.65 ms**，均未过 500 ms。未将试验代码合入产品，不以本机回环替代异机 LAN。[样本与构建指纹](evidence/2026-12-05/aiao-code-editor-head-only-ab.json)

## 2026-12-05 US-413 假通道的增量与切项目重放

Chromium 用真实 OPFS Git 与 CodeMirror，验证 MessagePort 增量更新正文、新增和移除文件，以及重载、切项目和切回时先重放快照再订阅；两项目文件互不串入。冲突保留草稿不给计时样本。30 次编辑器更新 P95 158.07 ms，达到本机假通道 300 ms 门槛。lint/typecheck 通过；不计真实网关局域网档。[浏览器实测](evidence/2026-12-05/aiao-code-fake-overlay-project-switch.json)

合并版 `70f54c121` 的同一浏览器工作树检查首轮 P95 **370.74 ms** 失败；停止旧版聚合验证后串行复测，30 个样本 P95 **164.60 ms**（门槛 300 ms），保留草稿和本地合并检查通过。两轮均为浏览器内 MessagePort 档，不替代真实 LAN。[原始样本和失败摘要](evidence/2026-12-05/aiao-code-remote-worktree-serial-recheck.json)

## 2026-12-05 US-413 回显协议与独立采样已接入

已认证宿主页组装字节后确认游标，整批拉取、读取和确认串行执行。Aiao Code 为同一目标保存备用新票，不断开原租约；真实工作树 TLS 回环签发从 1 到 2，认证始终 1 次，续票后编辑器能更新，超限文件仍拒收。Aiao Code lint/typecheck/单测 1364 项、网关 lint/单测 98 项和生产构建通过。移植后双产物宿主页 5/5（包括 US-214 AC#14）及工作树恢复 4/4 通过。隔离版与实际工作树均收齐 30 次编辑器正文更新，P95 分别为 882.55 和 899.73 ms，均高于 500 ms；真实双机仍未验收。[产物、取样与复验](evidence/2026-12-05/aiao-code-lan-editor-phase-trace.json)

## 2026-12-05 同摘要独立复测的 Web 冷启动达标

用 `main-PXDCIVA2.js` 的同一入口摘要，等待此前重型浏览器验证及隔离构建退出后，重新取 30 个独立 Brotli 冷启动样本并取 30 个计算器热启动样本。P95 分别为 **2886 ms**（门槛 3000 ms）和 51 ms；初测的 3019 ms 仍保留。再用 `--brotli --enforce-budget` 完整复测，冷/热 P95 为 **2861 / 51 ms**，严格门禁退出 0。三次单轮诊断样本不计入门禁。自定义域生产入口仍需复验，未发布。[三轮取样与构建摘要](evidence/2026-12-05/launch-latency-cursor-dock-recheck.json)

## 2026-12-05 当前工作树产品聚合通过，Web 冷启动初测超线

冻结 Web `main-PXDCIVA2.js` 与 Aiao Code `main-LYAPIIU5.js` 后，`aiao-desktop:verify` 78 个任务聚合退出 0，六项摘要前后一致。Web 单测 2948 项，Chromium 默认 67 组通过（`game` 第三次通过），真实 Docker 浏览器 10/10、工作树恢复 4/4、宿主页 5/5（含 US-214 AC#14）。相同 Web 摘要的独立 Brotli 测量冷启动 P95 3019 ms（30 次，门槛 3000 ms），**没有通过**；本机双域、线上 Aiao Code 嵌入、字节门禁及发布 dry-run 通过，未发布。冷启动命令已加 `--brotli --enforce-budget`，在保存 30 个样本后超线退出非零；边界、无效模式等单测随 E2E lint/test 104/104 通过。[聚合与预检指纹](evidence/2026-12-05/product-verify-cursor-dock.json)

## 2026-12-05 EPIC-005 Windows 双版本候选对齐 macOS 的 Web 构建

两套未签名的 NSIS 候选 `0.1.1`、`0.1.2` 已交叉构建并解包。核对两个 PE 版本、x64 应用、独立标识、`main-PXDCIVA2.js` 和卸载拦截；安装包大小及摘要已落盘。只验证交叉产物，尚未运行 Windows 安装器或 WebView2。[新候选与摘要](evidence/2026-12-05/windows-native-current-candidate-pair.json) · [实机交接](plans/windows-native-acceptance-kit.md)

## 2026-12-05 US-010 / US-011 macOS 最新断网候选与保留故障时重开

用上述 Web 重打的 macOS `0.1.2` 已验包并暂存；Rust 21/21、发行验签 10/10。联网启动被取证工具拒绝，独立 HOME 保持为空。[最新断网候选](evidence/2026-12-05/macos-offline-kit-current-candidate.json)尚未执行整机断网。另一份 `0.1.2` 隔离包完成权限制约、低空间故障保持时重开原工作区的实测：原稿可读，两库与快照一致，修复后重试导入并重开读回备份正文。[故障与重开证据](evidence/2026-12-05/macos-workspace-import-fault-reopen.json)

## 2026-12-05 远程终端首条命令与 Dock 焦点回归

浏览器 WebSocket 记录确认首条命令完整送出，但 Alpine BusyBox 处把光标应答 `CSI 1;5R` 与 Ctrl+方向键前缀混淆，可能吞掉接下来的字符。仅让远程终端在这一坐标的标准光标查询回 `CSI 01;5R`，不改坐标、其他报告或用户输入。真实 xterm 回归和会话单测 8/8；新加的浏览器断言在旧构建上按预期失败。另在真实工作树确认 TextEdit 最后一扇窗关闭时，旧 Dock 焦点请求会抢走已经移到启动台的焦点；修复后在上游隔离树的文稿和 Dock 两组通过（键盘取消固定的相邻图标接管保持）。主候选 `main-PXDCIVA2.js` 的五组定向 Chromium 通过；含真实 Docker 的终端三项连续三轮通过。每轮三十次，按键／输出 xterm 渲染 P95 分别为 33.93/16.65；33.84/17.83；33.17/16.84 ms，均低于 200 ms，含同地址重配与旧容器回收。此后的聚合和 30 次独立冷启动见上节；未发布。[追踪、正反与隔离指纹](evidence/2026-12-05/terminal-cursor-and-dock-focus-regression.json)

## 2026-12-05 overlay 版本竞争修复后的产品聚合重跑

四个前后摘要一致，Chromium 默认 67 组、Web 单测 2,945 项（行覆盖率 95.61%）、工作树恢复 4/4、宿主页 5/5 均通过，包含上轮失败的 US-214 AC#14。全量 `verify` 仍退出 1：真实 Docker 网关浏览器 9/10，终端进程重启用例在重启前收到缺首段的命令，未到达重启断言。定向复跑真实 Docker 终端组 2/3，重启用例通过，另一个真实 PTY 用例复现同样的首段命令丢失。保留前次失败与本次 AC#14 通过两份证据，不将产品聚合标绿或发布。[聚合日志摘要和冻结指纹](evidence/2026-12-05/product-verify-overlay-race.json)

## 2026-12-05 US-214 工作树版本竞争复验

网关采样跨越真实 Git 提交、宿主页在快照后读取已失效版本，分别新增了可重现测试。采样不发布混合 HEAD；宿主页丢弃未交付批次，从旧游标重拉一次，若仍过期则等下一次轮询；真正的读取故障仍提示断开。网关测试 94/94（行覆盖率 94.96%），双正式构建宿主页 5/5，Fetch 保留回显、Pull 后桌面与编辑器清理，无关草稿保留。上轮聚合失败仍保留，等聚合复验，不以定向绿替代。[红绿对照与双指纹](evidence/2026-12-05/overlay-version-race-recheck.json)

## 2026-12-05 overlay 双构建产品聚合复验失败

正式 Web `main-UOEFY5E5.js` 与 Aiao Code `main-LYAPIIU5.js` 的串行 `verify` 退出 1。Web 单测 2,945 项（行覆盖率 95.61%）、Chromium 默认 67 组、独立文件与夹具组、真实 Docker 网关浏览器 10/10 均通过。US-214 AC#14 在远端已提交、本地尚未 Fetch/Pull 时收到 `stale_version`，页面显示无法读取工作树，20 秒内未显示新的远端 HEAD。前一轮宿主页定向通过不能覆盖这次失败，AC#14 恢复待复验。[双指纹与失败记录](evidence/2026-12-05/product-verify-overlay.json)

## 2026-12-05 US-010 macOS 候选完整性与原生启动

旧候选缺少整个 `.app` 的资源签名；打包改用 ad-hoc 签名且不传入 Apple 发行凭据。新版及其复制品均通过系统严格完整性检查；单改图标即被拒绝。打包回归 11/11、原生 21/21、发行验签 10/10，lint 通过。独立空 HOME 联网实测两次均从 `tauri://localhost` 进入 Finder，经原生菜单退出，两份工作区快照一致：184 条文件记录、94 个文件体、两库快检 `ok`。Gatekeeper 仍不信任本候选，未正式签名或公证。[正反取证](evidence/2026-12-05/macos-candidate-adhoc-integrity.json) · [未使用的整机断网测试入口](plans/macos-native-acceptance-kit.md)

## 2026-12-05 US-012 当前原生候选的迁移失败与重试

用 macOS 隔离 `0.1.2` 和一份工作区副本构造 `2026112101` 旧版主目录。试验触发器拒绝写入新 schema 记录时，原生窗口显示迁移失败、源与目标版本、重试提示；原库字节不变，无活动指针或暂存代际残留。解除故障后重开，活动库实际迁移到 `2026120101`、主目录从 `prasenjit` 改为 `stevejobs`，原文稿恢复，原始工作区、旧代际和新代际的 95 个文件体摘要一致。已把同一合成夹具加入 Windows 清单，**尚未在 Windows 上执行**。[实测证据](evidence/2026-12-05/macos-native-legacy-migration-rehearsal.json) · [跨平台夹具](plans/windows-native-acceptance-kit.md)

## 2026-12-05 US-010 整机离线取证步骤的联网对照

使用同一个 `0.1.2` macOS 候选和另一份空 HOME，从包内 TextEdit 存储 `Native-Offline-Probe.txt`，正常退出，重开读回正文，再正常退出。取证脚本获得相同的两份快照：活动库与登记库快检通过，185 条文件记录、95 个文件体及 46 字节标记正文的摘要一致。预留的断网验收 HOME 仍为空，**本轮没有断网**。[证据](evidence/2026-12-05/macos-offline-collector-rehearsal.json)

## 2026-12-05 上游合成树预演（未合入）

独立目录对齐上游与本地改动后，首屏回归查明通知横幅在 idle 时提前加载；移除闲时触发并保留菜单栏的首屏加载，首次通知与懒加载组复验通过。Podcast 重试后不能跳转是 WAV 夹具忽略 `Range`，修正 `206` 后原有播放断言通过。各应用文案移出开机目录后，同一固定基线的四项字节检查通过；Podcast 样式拆分不再超预算。先前十组定向复验留下 Maps 可访问名称和 TextEdit 焦点两项。Maps 现以可见的 Save/Saved 为名称、把动作留作说明，Maps 和语言组通过；Dock 焦点修复后，文稿与 Dock 通过，保留键盘取消固定行为。隔离树固定字节四项通过；这里的上游功能未合入实际分支。[指纹与正反结果](evidence/2026-12-05/isolated-upstream-premerge.json)

## 2026-12-05 US-012 Finder 暂存中断仍保留旧版

将 `0.1.1` 复制到独立暂存目录，写入 8 MiB 后切断只读测试映像，Finder 返回 `-36`。旧版 `0.1.0` 留在原测试安装路径，并可重开原文稿。同一 DMG 核验后在另一暂存目录手动重试，`0.1.1` 也读回同一文稿；两进程正常退出，活动库和登记库快检通过，文件记录及文件体摘要不变。调试包不通过严格签名检查；正式发行物及 Windows 不算通过。[证据](evidence/2026-12-05/macos-finder-staged-copy-retry.json)

## 2026-12-05 US-012 Finder 覆盖中断与工作区恢复

Finder 将替换版写至 8,388,608／140,260,992 字节后，探针切断回环只读 DMG 的范围读取并成功弹出测试映像。原安装路径未保留旧版，也未留下半安装应用。重新从同一 SHA-256 的本地 DMG 手工复制完整 `0.1.1` 后，系统 WKWebView 在 `tauri://localhost` 打开原 TextEdit 文稿，SQLite 中深色设置不变，进程退出码为 0；活动库、登记库、185 条文件记录与 95 个文件体复核一致。没有捕获系统错误框，重装不是第二次 Finder 覆盖。该次验证说明原工作区可恢复，**不满足保留旧版的验收条件**。[实机记录](evidence/2026-12-05/macos-finder-replacement-interrupted.json)

## 2026-12-05 Web overlay 候选的 macOS 原生回归

`main-UOEFY5E5.js` 打包到 macOS arm64 隔离 `0.1.2`，空白测试 HOME 首次启动进入 `tauri://localhost`，访达可用，聚焦能打开计算器并算得 `3`；重开恢复计算器与示例文件，两次均正常退出。184 条文件记录、94 个文件体的摘要一致，活动库和登记库快检通过。另对同一 Web 指纹重跑密钥扫描（322 个文本文件）、原生测试 21/21 和发行验签 10/10；未验整机离线、正式安装和 Windows。[指纹及原始结果](evidence/2026-12-05/macos-current-native-candidate-reopen.json)

## 2026-12-05 US-214 双正式构建的提交清理与克隆边界

Aiao Code 工作区路由补上只对绑定项目转发的 `readHead`，核对已提交内容后才清理回显归属。双正式构建验证：Fetch 不去掉修改和删除的两条回显；手动 Pull 后本地 HEAD 前进、工作树干净，桌面行与编辑器归属均清空，无关 README 草稿仍未保存。真实 Claude SDK 用回环模型夹具克隆时，私有未推送文件未进入本地；其后的未提交编辑可以回显，并在本地提交匹配内容后清理。AC#14、AC#17 已通过本机可重复验收，宿主套件 5/5；不代替异机局域网或正式发布。[指纹与实测结果](evidence/2026-12-05/overlay-commit-cleanup-dual-build.json)

## 2026-12-05 US-214 手动 Pull 后的提交与回显

双正式构建联验发现：Aiao Code 已回显的修改和删除使 GitHub Desktop 的 Pull 显示成功，却未推进本地 HEAD。已补上与上游树完全一致、无已暂存改动且本地仍在共同基线时的提交路径；工作区测试从 19/20 到 20/20。复验确认 Pull 后本地 HEAD 更新、Git 改动列表为空、桌面回显行清理；Aiao Code 还保留两个注入路径，整条 AC 未通过。[修复及未通过断言](evidence/2026-12-05/overlay-pull-editor-head-recheck.json)

## 2026-12-05 US-010 / US-012 发布构建拒绝无效更新公钥

修复前，仅有注释、没有有效公钥正文的配置也能生成发布参数。现在两个平台的发布参数均拒绝正文缺失、截断、编码错误或算法标识不受支持的公钥。macOS 的真实 `tauri-package` 目标用测试地址和截断公钥在打包器启动前退出 1。打包 10/10、发布验签 10/10、原生 21/21、lint 通过。没有使用正式公钥、运行发布或验收 Windows 安装。[正反向结果](evidence/2026-12-05/native-release-invalid-updater-key.json)

## 2026-12-05 US-010 / US-012 发布构建缺失更新配置

修复前，发布构建在更新源与公钥都缺失时，会生成不带更新配置的打包参数。现在 macOS 和 Windows 的发布参数均拒绝缺失配置，候选参数不受影响。回归先失败后通过；打包 9/9、发布验签 10/10、原生 21/21、lint 通过。清空配置后运行真实 `tauri-package` 目标，打包器未启动，命令按预期退出 1。未执行正式签名、公证、发布或 Windows 安装。[原始结果](evidence/2026-12-05/native-release-updater-config-gate.json)

## 2026-12-05 终端渲染回调构建的发布前复验

新构建 `main-NMXMH6AK.js` 的浏览器入口 SHA-256 为 `77af6e1265491868b7c586896b492657ddaca2a821c64a06bcf5993347d38c59`。本机双向隔离 14/14，六次入口响应匹配摘要；同一候选联接线上 Aiao Code 的 9 项检查全过。首屏和连库字节门禁四项全过。独立 Brotli 采样冷启动、计算器热打开各 30 次，P95 分别为 2,846 ms 和 51 ms。未发布，不能沿用旧产物的全量门禁或替代生产浏览器反查。[摘要、逐项结果与完整样本](evidence/2026-12-05/web-release-terminal-render-recheck.json)

## 2026-12-05 US-213 / US-214 / US-215 延迟套件同机回环演练

Chromium 使用 Web 正式构建 `main-NMXMH6AK.js`，经 TLS 回环连接网关、真实隔离 Docker PTY 和模型替身。文本、权限卡、终端键入、终端输出与工作区行各 30 个样本；P95 分别为 4.99、21.25、34.33、21.02、64.83 ms。终端按 xterm 渲染回调取时间；旧产物虽已显示回显，但回调采样为零，正确报错。对照只将终端输出起算点提前 400 ms，P95 变为 419.88 ms，命令退出 1。该证据不替代异机局域网实测或生产发布。[完整样本、校时与退出码](evidence/2026-12-05/lan-latency-loopback-onrender.json)

## 2026-12-05 US-012 Windows 系统卸载器保留数据

第一轮 Windows 候选的 NSIS 模板允许勾选后直接递归删除应用数据目录。新增卸载前置拦截：勾选时停止在删除安装文件、注册表项和工作区之前，并引导到磁盘工具；未勾选仍走正常的程序卸载。包装回归先失败后通过，两版 NSIS 已在 macOS 交叉编译、检查展开指令并解包，未执行 Windows 安装器。[修复证据及候选路径](evidence/2026-12-05/windows-nsis-uninstall-data-guard.json)

## 2026-12-05 Web 发布浏览器门禁与自定义域名改写

用同一候选 `main-2V3BIH5Q.js`，从干净 Chromium 上下文往返两个本机来源，六次入口响应均与候选摘要相同，双向隔离 14/14；同一候选联接真实线上 Aiao Code 9/9，错误集合为空。用未更新的两个生产地址做反证：双域名脚本和 Aiao Code 脚本均在入口不匹配时退出 1，不会把旧部署功能正常当作当前候选通过。只读核对还发现 `desktop.aiao.io` 会按浏览器请求注入 Cloudflare Web Analytics 脚本：带和不带 Chromium 请求特征的 HTML 差异仅为该标签和换行。未改边缘配置、未发布；需处理改写后按本次上传产物重新验收。[发布浏览器验收的正反证据](evidence/2026-12-05/web-release-browser-gate.json)。

## 2026-12-05 US-010 / US-012 发布前验签

发行清单生成前，工具使用与安装版相同的更新公钥验证每个安装包的字节及其签名绑定的版本，并从同一次读取计算 SHA-256。实测 `0.1.1` 隔离 DMG（109,541,347 字节）可生成两份清单，摘要与实际下载一致；改动一字节或把清单版本改为 `0.1.2` 均退出 1、不写清单。此为本地发布前检查，不是正式签名、公证或官方源验收。 修复前四个拒绝用例失败；修复后发行集成 7/7、原生 21/21、打包 7/7，lint 通过。 [发行前验签证据](evidence/2026-12-05/native-release-manifest-verification.json)

## 2026-12-05 US-012 更新包验签拒绝与退出协商

macOS 隔离候选 `0.1.0` 从回环 HTTPS 下载被改动一字节的 `0.1.1` 安装包，原生面板明确拒绝签名，未生成安装包，保留重试入口。用同一版本绑定签名和正确字节重试通过，屏幕 SHA-256 与实际文件一致。打开未存储文稿后，从更新面板请求退出；取消后原进程和草稿保留，磁盘上的文稿和二进制不变。再次请求退出并选择存储后进程正常退出，重开同一旧版读回正文；185 条文件记录和 95 个文件体只有演练文稿一项发生预期变化，两库快检通过。未启动安装器，不代替正式来源、系统覆盖和 Windows 验收。[验签与退出证据](evidence/2026-12-05/macos-update-rejection-and-exit.json)

## 2026-12-05 US-012 保留工作区恢复失败与重试

临时安装包重装后，故意让隔离登记库拒绝清除待恢复标记。原生界面报错并保留恢复入口；撤销故障后无需重启，再点一次即可登录并打开原文稿。再次正常启动时不再提示恢复。失败、重试和重开前后，186 条文件记录与 96 个文件体摘要一致，两库 SQLite 快检通过，浅色设置不变。新增宿主回归覆盖失败不改工作区指针和同一连接重试，原生测试 21/21。这只验证本机隔离候选，不替代系统安装器或 Windows 验收。[AC#7 原始证据](evidence/2026-12-05/macos-retained-workspace-retry.json)

## 2026-12-05 US-013 首屏与开机连库字节门禁

`aiao-desktop-e2e:compare-initial` v3 对比 `f1c8f85eb` 留存产物和 `main-2V3BIH5Q.js` 候选，initial 原始／gzip 减少 86,297／20,525 B，boot 原始／gzip 减少 265／75 B，四项均通过。分别在同一基线的独立副本只扩大入口 CSS 和中文文案 chunk，两个负例均只触发预期口径且退出码均为 1。这是显式的产物字节门禁，不代替启动耗时测量或默认 CI。[命令、基线、变体与摘要](evidence/2026-12-05/first-load-byte-gate.json)

## 2026-12-05 当前发布候选启动耗时

同一正式候选 `main-2V3BIH5Q.js` 在产品门禁完成后独立测量。Brotli、30 ms 模拟网络延迟、10 Mbit/s；各 30 次冷启动和计算器热打开，P95 分别为 **2,889 ms** 和 **50 ms**，冷启动低于 **3,000 ms** 门槛。Nx 报告目标成功；外层 shell 记录退出码时出错，原始样本与 Nx 输出完整留存。[60 次采样、产物指纹和口径](evidence/2026-12-05/launch-latency-current-candidate.json)

## 2026-12-05 当前候选产品门禁通过

正式 Web 产物 `main-2V3BIH5Q.js` 的串行产品 `verify` 退出码为 0，78 个任务（Nx 汇总 55 个缓存命中），用时 27 分 41 秒。Chromium 默认冒烟 67/67，独立 Aiao Code 文件组和夹具组通过；Web 单测 2,940 项、行覆盖率 95.60%。上次失败的 US-214 AC#6 在整轮重跑通过（宿主页网关 3/3）。两项显式启用的真实 Docker 用例未计入；实际 Docker 本机另有[证据](evidence/2026-12-05/gateway-local.json)。这不是生产、异机 LAN 或 Windows 验收。[当前候选门禁与产物摘要](evidence/2026-12-05/product-verify-current.json)

## 2026-12-05 当前候选产品门禁与冲突定向复跑

首次串行 `verify` 退出码为 1，唯一失败项是 US-214 AC#6：工作台文件已显示未保存，但冲突按钮未出现。Web 2940 项单测与 67 组 Chromium 默认冒烟通过。原测试单独复跑 3/3；补强测试后连续三轮各 3/3：写入远端前确认编辑器精确正文和未保存标签，裁决后检查远端原文件不变，失败时输出桌面 Git OID、编辑器正文和问题面板。未更改产品行为或等待时限，未复现首次失败，根因仍未确定。定向通过不替代产品门禁重跑。[失败与定向复跑记录](evidence/2026-12-05/gateway-overlay-conflict-retest.json)

## 2026-12-05 当前 Web 候选发布预检

从已构建的 `main-2V3BIH5Q.js` 正式产物运行 `deploy --dry-run`，477 个文件、所需托管响应头及终端运行时资源检查通过。记录全产物文件清单摘要和入口、Service Worker 等关键文件摘要，待批准时可核对同一候选。没有调用发布上传、新建项目或变更线上地址。[候选指纹与预检结果](evidence/2026-12-05/web-release-current-preflight.json)

## 2026-12-05 产品全量门禁（磁盘工具目录拆分前）

前一候选的串行产品 `verify` 退出码为 0：78 个任务，其中 51 个本地缓存命中；67 组 Chromium 默认冒烟、独立 Aiao Code 文件组和夹具组均通过。Web 单测 2938/2938，行覆盖率 95.60%。网关浏览器套件跳过 2 项需显式启用的真实 Docker 用例，另有[本机运行记录](evidence/2026-12-05/gateway-local.json)。这轮早于磁盘工具目录拆分和隔离候选版本选项，不能作为最终工作树全量通过的证据。[前一候选的门禁摘要](evidence/2026-12-05/product-verify-pre-catalog-split.json)

## 2026-12-05 US-010 Finder 新装中断与重试

Finder 向空目录实际写入 8 MiB 后断开只读只供本机的原始 DMG。Finder 报错 `-36`，确认后目录无残留；用同一映像在原目录重试，完整包通过校验，首次进入桌面后正常退出，两库 SQLite 快检通过。覆盖已有版本时的中断仍未验收。[原始证据](evidence/2026-12-05/macos-finder-fresh-copy-interrupted.json)

## 2026-12-05 US-010 macOS Finder 新装候选

只读 `0.1.1` DMG 经 Finder 复制到空目录，新工作区首次进入桌面并正常退出。观察到候选执行文件在写入后发起推出，但强制推出完成时包已完整，三个包文件摘要一致；不计为复制中断通过。[复制与启动证据](evidence/2026-12-05/macos-finder-clean-install.json)

## 2026-12-05 US-010 macOS 首次启动与本地运行时边界

当前隔离安装候选从空白测试 HOME 启动，Finder 与计算器可用。缺少共享内存时本地 Shell 给出 Chrome 网页版入口；没有已登记的远程目标时不显示已连接。应用正常退出，活动库和登记库 SQLite 快检通过。设备保持联网，本轮不计为整机离线。[实测与权限配置](evidence/2026-12-05/macos-native-host-boundary.json)

## 2026-12-05 US-011 macOS 候选系统导出与浏览器回读

当前隔离安装候选使用系统 Save 面板导出到工作区外，另一次取消只报告取消。独立核对清单、数据库归档与 96 个文件体；源工作区业务数据快照未变。新 Chromium 配置显式导入并识别安装版来源；退出重开后仍读回同一文稿字节及浅色设置。[完整证据](evidence/2026-12-05/macos-native-backup-export-return.json)

## 2026-12-05 US-011 macOS 浏览器与安装版双向隔离

同一台 Mac 上，Chromium 和隔离 Tauri 候选各自写入不同的文稿和外观设置；两端关闭并重开后各自读回，未出现另一端的文稿。原生 SQLite 库和登记库快检通过，物理文件体摘要与界面读回一致。这不替代 Windows 实机和签名发行包验收。[AC#4 原始结果](evidence/2026-12-05/macos-browser-workspace-isolation.json)

## 2026-12-05 US-011 macOS 原生坏备份拒绝

隔离候选用系统 Open 面板拒绝截断、非法路径、超限、不兼容版本四类备份，均未展示恢复确认。有效对照可到达确认页并取消。重开后 TextEdit 读回同一原稿，工作区登记、SQLite 检查、业务记录和文件体摘要未变。只覆盖 macOS 候选，Windows 仍需实测。[结果与提示原文](evidence/2026-12-05/macos-invalid-backup-native-panel.json)

## 2026-12-05 磁盘工具文案与固定首屏基线

用留存的 `f1c8f85eb` 正式产物做 v3 对照，旧候选的开机链多 126 B（gzip 32 B），仅中文目录发生变化。磁盘工具备份恢复的专用提示改随应用按需加载后，开机链少 265 B（gzip 75 B），initial 与 boot 四项均通过且未调阈值。中英文案、zh-Hans 与重试定向用例 15/15；Web 与 E2E lint、Web 类型检查、Chromium 的备份、语言、原生 CSP、PWA 四组检查均通过（无重试）。该轮没有测启动耗时。[同基线正反结果](evidence/2026-12-05/boot-catalog-boundary.json)

## 2026-12-05 US-012 macOS 暂存复制中断与重试

从只读 DMG 暂存隔离候选 `0.1.1`，在可执行文件实际写入但尚未完成时终止复制。`0.1.0` 仍能启动并读回文稿；清理残件后校验完整包、手动换入新版，新版也能启动并读回同一原稿。工作区 SQLite 快检通过，文件行与文件体摘要一致。Finder 原地覆盖开始后中断仍待验收。[实机证据](evidence/2026-12-05/macos-staged-replacement-interrupted.json)

## 2026-12-05 US-010 / US-012 Windows x64 候选包

无签名 NSIS `0.1.0` 和 `0.1.1` 交叉构建成功。解包验证了 x64 内嵌程序、PE 版本、相同的隔离应用标识及当前生产模式网页入口。打包单测 9/9、lint 通过。没有在 Windows 安装或运行。[候选指纹](evidence/2026-12-05/windows-x64-nsis-upgrade-pair.json) · [Windows 实机清单](plans/windows-native-acceptance-kit.md)

## 2026-12-05 US-009 PWA 暖缓存与离线首次打开

正式构建在普通 Chromium 标签页不下载计算器脚本。仅注入 `appinstalled`，真实 Worker 缓存桌面组 342 项；没有测试代码手工请求计算器或图标。发现默认壁纸在 Worker 接管前下载、断网重启产生资源错误；修复后只补缓存当前页已经加载过的壁纸。断网后首次加载计算器脚本由 Worker 提供，`1 + 2 = 3`，用户数据与版本切换正常。`pwa`、`lazy-loading`、`offline-resources` 三组 54 项均通过；禁用安装事件监听和强制提前下载的两份反证产物均失败。未做系统安装或生产发布。[正反证据与产物清单](evidence/2026-12-05/pwa-install-cache.json)

另在带界面的 Chrome for Testing 隔离配置中实际登记并打开 PWA，独立窗口将桌面组从 57 项暖到 342 项。停止本地源站并重启 Chromium 后，再打开同一个已安装 PWA，走正常登录页，首次打开计算器得到 `3`，脚本由 Worker 提供；文件夹、备忘录和深色外观仍在。安装前及卸载后均拒绝启动。这只验证浏览器内安装和独立窗口，不创建 macOS 应用快捷方式，也不以 DevTools 安装代替浏览器原生安装确认框。[独立窗口与重开证据](evidence/2026-12-05/pwa-standalone-reopen.json)

## 2026-12-05 SQLite worker 开机字节归因

构建模块表和六次 Chromium 空库冷启动交叉确认：约 391 KiB 大块属于备份恢复，常规 SQLite OPFS 启动只取另一条 worker 链与同步 WASM。修正 `compare-initial` 的 boot 统计范围，未改变产物下载或 PWA 缓存策略。恢复块单独变大不命中门禁，SQLite VFS loader 变大同时命中 raw 与 gzip。E2E 单测 99/99、lint 与五组定向冒烟通过。[原始数据](evidence/2026-12-05/sqlite-worker-attribution.json)

## 2026-12-05 US-012 macOS 回环 HTTPS 更新演练

隔离版 `0.1.0` 从回环 HTTPS 发现 `0.1.1`，通过系统 Save 面板下载并验证版本绑定签名，界面、发布清单和落盘 DMG 的 SHA-256 一致。从更新面板正常退出后，用下载的 DMG 替换临时安装，新版读回旧文稿并报告已是最新。185 条文件记录和 95 个文件体摘要一致。未使用正式源或正式签名包。[演练记录](evidence/2026-12-05/macos-update-rehearsal.json)

## 2026-12-05 Web 首屏与 Terminal 样式预算

Finder 实现独立拆包、随开机并行预热，保留启动后自动打开；Terminal 的 xterm 样式随窗口请求。静态闭包减少 86,384 B，构建未再报告首屏或组件样式预算告警。旧产物在两条新增断言上失败；新产物九组定向 Chromium 冒烟通过（含小组件、PWA、原生 CSP 与终端）。冷启动 P95 2,946 ms，热打开 P95 51 ms。未发布。[对照、断言及逐样本记录](evidence/2026-12-05/first-load-budget.json)

## 2026-12-05 US-011 macOS 导入中断、清理与重试

隔离候选经系统 Open 面板导入浏览器备份，在待恢复记录、暂存库和文件体已写入且活动指针未切换时收到 `SIGKILL`。重开自动清理暂存，原 184 条文件记录与 94 个文件体摘要不变。同一份备份重试后，正常退出再登录，TextEdit 读回文稿，75 字节及 SHA-256 一致。新旧工作区数据库与登记库 `quick_check` 均为 `ok`。[实机证据](evidence/2026-12-05/macos-workspace-import-interrupted.json)

## 2026-12-05 US-011 macOS 导入写权限拒绝与重试

隔离候选确认导入前撤销测试文件体目录的写权限。旧包只显示英文系统错误；修复后提示检查安装版工作区权限，原数据与活动指针不变。还原权限后在原进程重试成功，正常退出并重开读回导入文稿，原库和文件体仍保留。Web 定向测试 18/18，打包与清单测试 8/8。[旧包与新版对照](evidence/2026-12-05/macos-workspace-import-permission.json)

## 2026-12-05 US-011 macOS 实际低空间导入与原地重试

macOS arm64 隔离候选从系统面板选包。临时卷仅剩 512,000 字节时，导入明确报空间不足，原工作区与暂存目录不变。释放空间后在同一进程重试成功，退出重开后仍能在 TextEdit 读取导入文稿。旧库文件记录和文件体保留，SQLite 检查通过。[实机步骤与快照](evidence/2026-12-05/macos-workspace-import-retry.json)

## 2026-12-05 US-010 / US-011 / US-012 macOS 工作区原地重试

旧隔离候选恢复目录权限后实际按「重新载入」，仍回到权限错误页。宿主改为只缓存成功打开的工作区，保留原独占锁。新候选在权限恢复和占用者退出两种情况下均可在原进程重新载入并打开 Finder，前后 184 条文件记录及 94 个文件体摘要一致，两个 SQLite 库的 `quick_check` 均为 `ok`。Rust 新用例先失败再通过，整个原生测试目标 20/20。[实际操作与数据摘要](evidence/2026-12-05/macos-workspace-reload.json)

## 2026-12-05 US-011 / US-012 macOS 数据权限与进程独占

隔离候选的测试工作区权限被撤销后，应用显示阻断提示和恢复建议，不显示抹除入口。恢复权限后另起进程可启动；同一目录的第二实例被拒绝，首进程未退出。再次重开后，文件记录和文件体摘要一致，活动库与登记库的 SQLite `quick_check` 均为 `ok`。[原生窗口与磁盘证据](evidence/2026-12-05/macos-workspace-faults.json)。本轮未验发布签名包、安装文件替换或 Windows。Tauri lint、8 项打包与清单测试和 19 项 Rust 测试无缓存复跑通过。

## 2026-12-05 US-213 线上 Web 直连本机

本机 Google Chrome 打开真实 `https://desktop.aiao.io/`，默认权限未修改。网关仅监听 `127.0.0.1`，限制为精确线上来源。验证错码拒绝、一次性配对、WebSocket 通道、经 Agent SDK 的本机模型替身回复、撤销断线与旧码拒绝。无需第二台设备；不替代异机 LAN、真实模型账号或 Aiao Code 回显验收。[线上回环原始记录](evidence/2026-12-05/production-web-loopback.json)

## 2026-12-05 当前分支本机复验

macOS arm64 隔离候选经只读磁盘映像安装，验证宿主禁网首次初始化、首启中断重试和重开完整性；本机网关 Chromium 回归含真实 Docker PTY。原始数据、验证口径及仍缺的设备证据见[本机复验](evidence/2026-12-05/README.md)。

## 2026-12-05 备忘录、中文模拟通话和时钟窄窗复验

`83ff84fe1` 的正式 Web 构建 `main-ASH45J62.js` 在 Chromium 零重试通过 `note-drafts`、`persistence` 和 `a11y`；保存成功后不留状态栏，写锁、冲突、副本、表格扩展和重开仍按原口径验证。同一产物另复验两处过时断言：`29c3676a8` 校验中文模拟通话实际控件，`a40bd8301` 校验 390 px 窄窗的时钟选择器与实际切换。`language`、`local-facetime`、`world-clock` 均零重试通过。 `d4e34f7db` 另修正计算器清零断言：同一窄窗恢复未缩放大小、单行且右对齐，`calculator-input` 零重试通过。[红绿记录、命令和摘要](evidence/2026-12-05/notes-and-language-remote-wheel-recheck.json)。只记定向验收，未标记新合并版产品全量通过。

## 2026-12-05 US-140 博客离线选刊

下线前，在独立检出的正式构建上运行 `pnpm nx run aiao-desktop-e2e:e2e --group=blog --retries=0`，Chromium 拦截外网后仍能解码六张图片，来源筛选、搜索、原文链接和窄窗口操作通过。单独运行博客的无障碍检查，浅色与深色均完成键盘路径，axe 在博客窗口内均为零违规。版面尺寸取自本机 macOS Sequoia 15.7.9 的 AppKit 控件。安装版和 VoiceOver 未验收。[用户故事](stories/desktop/ADESK-US-140-blog-reader.md)

下线后，正式构建的 Chromium `applications` 检查组通过，确认启动台、聚焦搜索和 Finder 的 Applications 都已移除「博客」。[检查项](../apps/e2e/src/groups/applications.mjs)

## 2026-12-05 US-133 本地模型聊天

正式构建、lint、类型检查与需求门禁通过，web 单测 2967 项通过。Chromium 的 `local-chat` 和 `external-content` 检查组通过，覆盖首次加载、模型切换、多轮输入、流式回复、停止、重试及清空记录。单独运行 `a11y` 组中的本地聊天检查，通过键盘加载、发送和停止，axe 未报告问题。

使用以 `983bf3a26` 为基线加入本地聊天改动的正式构建，本机 Chrome 158.0.8127.109 通过 AMD Radeon RX Vega 56 的 WebGPU `shader-f16` 依次下载并运行 SmolLM2 135M、SmolLM2 360M 和 LFM2.5 350M，每款均生成了回复片段。保持桌面打开，拦截所有外部请求，切回 SmolLM2 135M 后从缓存重新加载并生成回复。[用户故事](stories/desktop/ADESK-US-133-local-chat.md) · [冒烟检查](../apps/e2e/src/groups/local-chat.mjs)

以首次下载量排列模型时，核对了 WebLLM `0.2.89` 预置文本模型的 141 个去重权重仓库。LFM2.5 350M 成为默认项，界面显示模型文件的估算下载量。11 项会话与 Worker 单测通过，在基线 `c6416b8a5` 加入本次改动的独立检出中，web 和 e2e lint、正式构建及 `local-chat` 冒烟通过。

首条消息加载、对话侧栏及 ui-sdk 独立配置窗口通过正式构建上的 `local-chat` 冒烟。检查了默认 SmolLM2 135M、下载失败后重试原消息、切换后保留对话及参数进入生成请求。键盘与 axe 定向检查和 16 项本地聊天单测通过。再次用本机 Chrome 和 AMD Radeon RX Vega 56 运行 Qwen3 0.6B，分别确认开启思考时显示独立思考内容和关闭思考时直接回复。

本地聊天首次打开不请求推理 Worker 或模型文件。将设置弹窗改为点击齿轮时装载后，首次打开请求的 JS 从 10 个、101722 字节降到 7 个、57931 字节。Chrome 158.0.8127.109、本机静态服务器、阻断外网且禁用 Service Worker，新建上下文后从启动台点击图标计时至输入框显示。仅在点击前节流到 120 ms 延迟、10 Mbps，每版四次有效样本的中位数从 590.5 ms 降到 429.5 ms。一次桌面启动超时发生在点击应用前，另开上下文补测。正式构建上的 `local-chat` 冒烟验证设置资源首次点击时请求，重开配置复用已加载的资源。键盘和 axe 定向检查通过。

Finder 风格侧栏与 ui-sdk 模型下拉菜单通过正式构建、lint 和类型检查。Chromium 的 `local-chat` 检查组验证默认项、下载量、选中标记、鼠标切换与 Escape 关闭。亮色和深色主题下的定向键盘与 axe 检查通过，键盘选中模型后焦点回到触发按钮。

合并后的 `main-ASH45J62.js` 已在本机有界面的 Chrome 158.0.8127.108 验证 Apple Metal WebGPU 支持 `shader-f16`，且不是软件回退。用全新无缓存配置打开本地聊天，发送前没有启动推理 Worker；拦截外网后发送，正式 Worker 启动并正确报告模型加载失败，没有留下该模型的权重缓存。[同摘要负例](evidence/2026-12-05/local-chat-merged-webgpu-control.json)不计模型生成、缓存复用或整机断网验收。

同摘要的新 Chrome 配置随后开放已知模型下载地址。SmolLM2 135M 启动正式 Worker，CDN 返回 8 个 `200` 响应头，但 300 秒内界面既未就绪也未报错。[首次模型加载超时](evidence/2026-12-05/local-chat-merged-webgpu-download-timeout.json)未确认所有响应体下载完成，不归因为 WebGPU 不可用，也不计模型生成、其他模型或缓存复用通过。

2026-12-06 使用新增的 `verify-local-chat-webgpu --control-only`，在冻结的 `main-VEPZNKIZ.js` 上用桌面 Chrome 实际验证：打开后未启动推理 Worker；拦截外网后发送启动了一个正式 Worker，模型加载失败、没有留下权重缓存。报告绑定浏览器收到的入口和 Worker 摘要。仅此两项对照通过，不代表四个模型生成或缓存重新加载通过，也不代表更新的产品构建通过。[对照报告](evidence/2026-12-06/local-chat-webgpu-frozen-control.json)

## 2026-12-05 语音备忘录外观与 macOS 录音

在 macOS 15.7.9 的系统 WKWebView 中，`tauri://localhost` 补上包内麦克风用途声明后可访问录音接口。候选包已核对用途声明，系统 WebView 用合成音源完成编码和回放。Chromium 与 WebKit 冒烟通过实时波形、草稿试听、隐藏时停止、写入失败重试与重开后播放。本机当前无音频输入设备，实际收音待接入麦克风后验收。[录音检查组](../apps/e2e/src/groups/voice-recording.mjs) · [打包配置检查](../apps/tauri/package.spec.mjs)

## 2026-12-03 US-010 安装版首次启动中断重试

在 `b4e24314a` 和工作区改动生成的 macOS arm64 隔离安装包内，首次启动生成文件体后向候选进程发送 `SIGKILL`。中断时已有 26 条文件行，磁盘初始化标记为零。重开后 Finder 显示初始目录，持久化 184 条文件行且无同级重名，完成标记一行。重试前后 SQLite 副本均通过 `PRAGMA quick_check`。[候选命令、步骤与结果](evidence/2026-12-03/native-first-start-interrupted.json)

## 2026-12-03 US-012 删除工作区后重装

在 `b4e24314a` 和工作区改动生成的 macOS arm64 隔离安装包中，选择「删除工作区并退出」后，原生进程退出，SQLite 与文件体目录消失，外部备份 SHA-256 一致。将临时位置的 `.app` 移出后从只读 DMG 重装，桌面正常打开。新库通过 `PRAGMA quick_check`，旧测试文稿和待恢复登记均为空。另一次 Windows x64 交叉检查构建通过。Windows 的实际删档与重装仍待验收。[删除与重装记录](evidence/2026-12-03/native-installed-erase-reinstall.json)

## 2026-12-03 US-010 / US-012 磁盘映像与手动升级

macOS arm64 隔离包从只读磁盘映像复制到临时安装位置后，在空工作区启动至桌面。磁盘工具显示版本 `0.1.0` 和更新源未配置状态，卸载准备默认聚焦「保留工作区并退出」。应用从原生退出路径关闭，SQLite 副本通过检查。对同一磁盘映像运行版本绑定签名与清单任务，SHA-256 一致。19 项 Rust 测试通过，涵盖实际签名的篡改和版本校验。Chromium 通过备份组回归，确认浏览器版不显示安装版专用入口。官方发布源、正式签名、公证及 Windows 实机继续验收。[候选安装和更新记录](evidence/2026-12-03/native-manual-update.json)

## 2026-12-03 US-012 卸载选项

macOS arm64 隔离候选里的磁盘工具可打开「卸载准备」，显示工作区路径及保留、删除和外部备份的说明，默认聚焦保留。保留选项先触发 TextEdit 的存储协商，取消后仍可以编辑，存储并退出后重开读回文稿。SQLite 完整性检查通过，外部备份 SHA-256 一致。15 项 Rust 单测验证了退出意图和删除范围。签名安装器、Windows 实机、安装版删除流程仍待验证。[实机与单测记录](evidence/2026-12-03/native-uninstall-choice.json)

新一轮 macOS 隔离候选验证了显式恢复入口。临时安装位置移走并装回同一标识的 `.app` 后，启动显示「打开保留的工作区」。先退出再启动，入口仍可用。确认后从聚焦搜索打开原文稿，读回正文。工作区和外部备份在移走、重装期间摘要一致。该轮 16 项原生单测、35 项 Web 定向单测、Web lint 与类型检查通过。[显式恢复与校验记录](evidence/2026-12-03/native-retained-workspace-recovery.json)

## 2026-12-03 US-012 原生工作区迁移

在 `b4e24314a` 加工作区改动生成的 macOS arm64 `0.1.1` 隔离候选上，给 `0.1.0` 的工作区副本设置已知旧 schema，并用 SQLite 触发器注入写入错误。失败界面列出两个 schema 版本和旧库恢复建议，原库 SHA-256 一致。移除触发器后，启动清理模拟中断夹具并切换到通过校验的新库，两次启动均读回原文档。原库和新库的文件体摘要一致。Windows、签名安装器和实际中断安装继续验收。[候选、版本和磁盘校验](evidence/2026-12-03/native-workspace-schema-upgrade.json)

在另一份隔离工作区副本上，探针于临时库出现后实际发出 `SIGKILL`。下次启动清理遗留的临时代际并完成迁移，原库摘要一致，新旧库均通过 `quick_check`。移出并装回同一标识版本的 `.app` 后也读回了原文档。Windows 的安装及卸载退出检查已编译，实机验证待完成。[实际中断与重启](evidence/2026-12-03/native-workspace-upgrade-interrupted.json) · [重装与安装脚本记录](evidence/2026-12-03/native-uninstall-reinstall.json)

## 2026-12-03 US-012 原生退出与文档恢复

以 `b4e24314a` 及工作区改动生成 macOS arm64 隔离候选。在尚未保存的 TextEdit 编辑区按 `⌘Q`，重复按键只弹一次，取消可继续编辑。保存后原生进程退出，重开后自动读回窗口、文件名与正文。原生窗口菜单的关闭命令也通过保存和退出，SQLite 和独立文件体均在进程退出后检查。当前 Web lint、类型检查、2787 项单测及 71 项 Chromium 定向检查通过。签名安装包与 Windows 仍待验收。[候选标识、复验命令与校验和](evidence/2026-12-03/native-exit-recovery.json)

## 2026-12-03 产品整体验证

含 Finder、原生备份与迁移修复的产品构建通过 `verify`，66 个 Chromium 冒烟组全部通过。独立 Aiao Code 文件组、夹具组、网关浏览器和受影响的完整 Web 单测均通过。该轮使用加入卸载入口前的构建。[产品门禁记录](evidence/2026-12-03/product-verify-before-uninstall.txt)

在后一轮产品 `verify` 中，66 组 Chromium 冒烟、Aiao Code 文件交接和网关回归通过。加入归档提示改动后，网页通过 2821 项单测，行覆盖率 95.47%，语句 93.28%，函数 93.38%，分支 86.31%。网页和 E2E 的 lint、类型检查、正式构建、三个 Chromium 定向组与需求门禁通过。内置应用 A06 已归档。[产品与覆盖率结果](evidence/2026-12-03/product-verification-builtin-workflows.json)

对后一份正式网页产物重跑 Finder 侧栏和 Dock 布局回归。Chromium 与 WebKit 均通过 Dock 自动隐藏后的贴底、Dock 常驻后的留位和安装版 CSP 样式检查。[本轮 Finder 回归](evidence/2026-12-03/finder-dock-regression.json)

同一变更通过正式构建的发布 dry-run 和 318 个文本产物的密钥扫描。[发布预检结果](evidence/2026-12-03/production-publication-dry-run.json)

Finder 修复已发布到生产。部署专属地址逐文件对账通过，两个生产域名的入口摘要与上传产物一致。在线上 1440 × 900 视口复跑 Finder 冒烟，Chromium 与 WebKit 在 Dock 自动隐藏时均到达 900 px。切换为常驻底部后，窗口底边为 817 px，Dock 顶边为 822 px。[部署、回滚点和浏览器实测](evidence/2026-12-03/finder-production-release.json)

包含批量 SQLite 探测的同一候选在本机 Chrome 使用 ANGLE Metal，通过游戏标题画面、实际渲染、指针锁定、锁屏、睡眠和后台标签页等 19 项检查。游戏运行时打开计算器耗时 183 ms，实测帧率为 96.8 FPS。[本机游戏复验](evidence/2026-12-03/saltline-native-schema-batch.json)

## 2026-12-03 US-214 局域网验收套件本机验证

[LAN 验收套件](plans/lan-acceptance-kit.md)的三个脚本在本机按生产拓扑冒烟通过：桌面以路由拦截顶替为生产来源 `https://desktop.aiao.io`（工作台握手只信任该来源，TLS 网关也只收 https 桌面来源），网关以 TLS 监听回环、证书按 SPKI 钉扎，工作台走本地构建。整条链实测：插桩网关（stdin EOF 后继续服务，`/pair` 带来源返回 200、无来源 403）→ 桌面登记配对 → 编码窗口仓库配对 → 打开 Aiao Code → 宿主页绑定 → 文件树与编辑器注入（`lan-workbench-echo visible:true`，AC#9）→ 超 512 KiB 拒收且双端提示（`lan-workbench-oversize-rejected reasonShown:true`，AC#10）。期间修掉四个会挡住跨机验收的问题：插桩网关遇 stdin EOF 即退出、Live updates 需要先加载远程仓库身份（Check repository pairing）、桌面必须用受信生产来源（TLS 回环桌面被工作台握手拒收）、Playwright 路由逆序匹配导致本地构建顶替被 catch-all 放行到线上。异机实测仍按套件在真实设备上执行。[冒烟输出](evidence/2026-12-03/lan-echo-smoke.txt)

同一天 `gateway-overlay-host-test` 新增 AC#6 用例并通过：工作台本地缓冲改成「local draft」后远程端再改出「remote draft v2」，状态栏出现「远程冲突 (1)」，裁决对话框同时展示本地与远程双方内容，采纳远程版本后编辑器读出远程内容、冲突清空。AC#6 的桌面接线验收由此完成。[端到端用例](../gateway/browser/overlay-host/echo.spec.mjs)

2026-12-04 延迟采样脚本（`gateway/browser/lan-latency.mjs`）的 overlay 段按同一生产拓扑通过本机冒烟：30 次样本 P95 74.48 ms，低于 1 s 阈值。[冒烟输出](evidence/2026-12-04/lan-latency-smoke.txt) 冒烟前修掉两个会挡住异机实测的脚本缺陷：`--skip` 参数只认等号形式导致跳过失效（现同时支持空格形式）；时间戳 SSE 订阅流从不关闭导致脚本无论成败都不退出（现于 finally 销毁流）。text/permission/terminal 三段的模型替身与 Docker PTY 依赖仍留待异机按套件实测。

## 2026-12-03 Tauri 三故事自动化门禁

在 `26bb1a0e6` 上重跑 Tauri 自动化门禁：`aiao-desktop-tauri:test-native`（`cargo test --locked --bin aiao-desktop`，27 项全部通过）与 `aiao-desktop-tauri:tauri-candidate`（`node package.mjs candidate`，28 项全部通过）。US-010/011/012 的剩余 AC 仍待 macOS 与 Windows 真实设备上的安装、启动与恢复验收（AC#7 明确浏览器 e2e 与源码单测不能代替实机证据）。[门禁记录](evidence/2026-12-03/native-tauri-gates.json)

## 2026-12-02 产品整体验证

固定正式构建通过产品 `verify`，65 个 Chromium 冒烟组全部通过。网页 2749 项单测通过，语句覆盖率 93.56%，分支覆盖率 86.57%。同一构建的发布 dry-run 通过。整仓 affected 正在串行执行。[门禁记录](evidence/2026-12-02/full-gates-followup.txt)

## 2026-12-03 US-010 安装版 WebView 禁网操作

macOS 隔离探针在允许网络时访问回环对照服务。宿主启用禁网配置后，监听器收到零次连接。Finder、Dock 和 TextEdit 从包内资源启动，TextEdit 读取本地示例，SQLite `quick_check` 为 `ok`。整机断网和 Windows 实机继续验收。[禁网操作实测](evidence/2026-12-03/native-network-denied-ui.json)

## 2026-12-03 US-011 安装版空间不足与重试

隔离 macOS WKWebView 在 HFS+ 临时卷仅余 901120 字节时确认导入。界面提示释放空间，重启读回旧文件且 SHA-256 一致。释放空间并重试后，新进程读取导入正文和深色设置，活动工作区指针切换且待恢复记录清空。各阶段 SQLite `quick_check` 均为 `ok`。[原生失败、重开与复验](evidence/2026-12-03/native-workspace-import-disk-full.json)

同一网页构建在系统 WKWebView 验完 6 类无效备份及取消导入。每项操作后都检查 SQLite 文件记录、95 个物理文件和外观设置，重开后可见旧文件和原外观。[原生拒绝与取消记录](evidence/2026-12-03/native-workspace-import-rejections.json)

磁盘工具按归档错误码显示对应语言。新构建在系统 WKWebView 的简体中文界面通过六类拒绝和取消，重开后读到原文件。Chromium 的备份、存储故障和语言三组通过。[归档错误提示实测](evidence/2026-12-03/native-workspace-import-localized.json)

## 2026-12-02 US-011 安装版原生工作区

隔离 macOS arm64 候选启动后，磁盘工具显示安装版数据范围与真实路径，浏览器持久存储按钮不显示。退出候选后读取应用目录中的原生 SQLite，`quick_check` 为 `ok`，库有 41 张表，独立文件体目录有 94 个文件。活动代际与两种意图日志改存同一应用私有目录下的原生元数据库。此记录不把候选的普通启动、系统文件选择器出现或源码单测等同于迁移通过。[候选及磁盘检查](evidence/2026-12-02/native-workspace-candidate.json)

进一步在仓库生成的 unsigned macOS 隔离 `.app` 中，从系统 Open 面板选择 Chromium OPFS 备份，确认后自动重载。从系统应用菜单退出并重启，读回 Finder 正文、Notes 与深色设置。新旧库均通过 `quick_check`，75 字节物理文件与归档的 SHA-256 匹配。[Open 面板和重启](evidence/2026-12-02/native-workspace-open-panel.json)

2026-12-06 用当前 macOS `0.1.2` 隔离候选复验 Chromium → 安装版。系统 Open 面板确认来源和 schema 后完成显式恢复；两次正常退出之间换新进程，文稿、备忘录和深色读回一致，登记库、活动库、原库快检通过。[当前候选回执](evidence/2026-12-06/macos-current-browser-native-import.json)不计整机断网或 Windows。

独立探针通过系统 Save 面板导出并通过 Chromium 回读，另有取消记录。早期失败运行拦截坏包与权限拒绝，并在暂存库已出现时强制中断；下一进程仍读到原工作区，但该轮后续正常导入超时。成功导入重试属于另一次运行。签名正式安装包、Windows 与完整故障矩阵未验收，US-011 仍进行中。[归档与回读](evidence/2026-12-02/native-workspace-archive-checksums.json) · [浏览器回读](evidence/2026-12-02/native-browser-return.json) · [中断](evidence/2026-12-02/native-workspace-interrupted-probe.json) · [独立重试](evidence/2026-12-02/native-workspace-roundtrip.json)

macOS 隔离候选重打后，菜单恢复横排，Finder 在 Dock 自动隐藏时缩放贴底，TextEdit 保存栏正常并读到已有文件。WebKit 与 Chromium 在同一正式网页产物上通过样式与 Finder 定向回归；不代替签名安装、Windows WebView2 或全产品门禁。[样式策略与布局回归](evidence/2026-12-02/native-csp-regression.json)

## 2026-12-02 登记目标的连接与重连

本机正式桌面在设置中配对登记目标，编码窗口显示登记身份并通过同一连接收发消息。回复途中撤销连接后，用户重新配对，客户端自动打开原会话并显示已送达文字和中断状态。[连接与目标身份](evidence/2026-12-02/remote-target-session.txt) · [中断回归](evidence/2026-12-02/remote-target-catchup.txt)

## 2026-12-02 US-210 目标登记

设置的网络面板支持登记名称、操作系统、网关来源和授权能力。登记成功后显示未连接。正式桌面验证了同意、重复地址拒绝和刷新后的身份保留。[登记与持久化回归](evidence/2026-12-02/remote-target-registration.txt)

## 2026-12-02 US-214 工作树登记与未推送提交

网关在操作者选定的空目录完成实际 Git 克隆后即可读取仓库身份。正式 Chromium 使用真实工作树和裸库确认未推送提交会更新桌面登记的基线，并原样保留待交接变更。显式拉取更新后完成清理。追加的 Claude Agent SDK 浏览器用例用回环模型驱动真实 Git 克隆，验证带未推送提交的仓库登记和分支预填。[实测与产物指纹](evidence/2026-12-02/overlay-pairing.txt)

## 2026-12-02 US-213 本机阶段 A

重新配对后，历史保留原对话、每轮用量、工具结果和失败原因。文件创建和脚本语法检查支持确认、修改参数、拒绝和记住对话规则。阶段 A 的关闭判据通过。US-213 整条故事继续等待阶段 B 的跨机连接和断线追赶验收。[本机回归](evidence/2026-12-02/coding-stage-a.txt) · [本机延迟](evidence/2026-12-02/coding-stage-a-latency.json)

## 2026-12-02 编码工具权限

正式桌面验证经确认的新建文件和 `node --check`。用户可以编辑文件名和内容、说明拒绝原因或记住当前连接中本对话的同名工具操作。47 项网关测试、5 项 Chromium 回归通过，文件权限卡本机 P95 为 20.51 ms。本机 AC#5、#7、#8 已通过。[命令与文件回归](evidence/2026-12-02/coding-script-permission.txt) · [延迟样本](evidence/2026-12-02/coding-permission-latency-script.json)

## 2026-12-02 网关中断后的工具回放

在正式桌面提交新建文件并等待确认时强制终止网关。新进程配对后，历史显示文件名和中断状态，过期的确认已失效。当前构建通过 44 项网关测试、5 项 Chromium 回归、2712 项网页测试、lint 与类型检查。文件权限确认卡的本机 P95 复测为 20.02 ms。[回放回归](evidence/2026-12-02/coding-tool-replay.txt) · [30 个样本](evidence/2026-12-02/coding-permission-latency-replay.json)

## 2026-12-02 网关文件权限

本机网关和正式桌面已验证文件请求的允许、拒绝原因、修改文件名和目录越界拒绝。确认表单在长对话中会滚入视口。30 次文件权限请求的本机 P95 为 25.91 ms。局域网复测与命令操作仍待验收。[网关与浏览器证据](evidence/2026-12-02/coding-file-permission.txt) · [原始样本](evidence/2026-12-02/coding-permission-latency.json)

## 2026-12-02 首屏体积复核

照片应用专用的 64 个键移入按需加载的中英文目录，启动台仍可直接读取应用名称。两份正式构建的静态依赖闭包比较，首屏原始字节由 1,300,728 B 降至 1,297,703 B，逐文件 gzip 由 405,005 B 降至 404,377 B。已通过中文首次打开图库、英文收藏、恢复、删除和失败重试的 Chromium 回归。[构建指纹与结果](evidence/2026-12-02/photos-lazy-budget.txt)

## 2026-12-02 编码客户端思考摘要

模型提供的公开摘要与正文分别显示。浏览器验证键盘展开、收起，以及从历史列表重新打开；独立进程验证两块摘要在中途终止后仍可按顺序回放。SDK 的签名与不透明内容均未发送至桌面。US-213 本机 AC#4 已通过。[网关与浏览器记录](evidence/2026-12-02/coding-thinking.txt)

## 2026-12-02 编码工具卡和提问超时

本机桌面的 `AskUserQuestion` 工具卡显示原问题及模型实际收到的答复。60 秒未作答时，网关发送拒绝原因并撤下表单，用户仍可取消该回合。独立正式构建 Chromium 4 项、网关 32 项、网页 2710 项、类型检查和 lint 通过。[工具卡与真实超时回归](evidence/2026-12-02/coding-tool-outcomes.txt)

限时会话到期时，已认证的真实 WebSocket 自动关闭，旧令牌无法重连或读取会话。US-213 的本机 AC#17 已验收。[租期边界](evidence/2026-12-02/coding-lease-expiry.txt)

## 2026-12-02 网关重启后的回放

本机模型夹具与真实 SDK 子进程：一轮完成后强制终止网关，新进程拒绝旧凭据，重新配对后能回放并继续。另一轮在文本发送途中强制终止，修复前 SDK 转录缺少已送达的两个字；修复后 Chromium 在新网关的历史页显示原文及中断标记。这是普通文本的本机恢复，不是跨机或所有工具事件的恢复验收。[红绿测试与构建](evidence/2026-12-02/coding-gateway-restart.txt)

同一桌面在重启前分别取消请求、收到模型拒绝和经历网关强制退出；重新配对后，三段历史各自只显示对应终态。撤销配对会停止模型并记为中断，不算用户主动取消。旧版 SQLite 日志可以先读后升级，已有文本保留。网关 29 项、正式产物 Chromium 3 项、网页 2709 项通过，网页类型检查和 lint 通过。

## 2026-12-02 编码客户端历史分页和断线清理

产品门禁发现 `coding-session.ts` 的语句覆盖率为 78.04%。补测两页会话列表、两页消息回放、读取失败重试、断线后的迟到消息和续聊选择清理后，语句覆盖达到 192/205（93.65%）。网页 2708 项单测、类型检查及 lint 通过。[门禁摘录](evidence/2026-12-02/coding-history-coverage.txt)

## 2026-12-03 全仓受影响门禁

`pnpm test-all --base=main --parallel=1` 运行 53 分钟。桌面 Chromium 66 组通过。Aiao Code 工作台拖拽用例第一次在重载后移回侧栏的断言超时，退出前 Aiao Code 另 9 个用例通过。该用例单独复跑通过。整仓仍有任务因提前退出等待重跑。[整仓与定向复跑摘录](evidence/2026-12-03/workspace-affected-fixed-serial.txt)

## 2026-12-02 全仓受影响门禁

相对 `main` 的受影响项目共 112 个。`pnpm test-all --parallel=1` 用时 11 分 43 秒，退出码 1。SQLite WASM 的 Worker 加载和备份恢复两项超过 5 秒。Electron 的 PGlite 恢复等测试超过 60 秒。Electron 单独复跑通过 1411 项，跳过 8 项。SQLite WASM 默认并行复跑仍有两项超时，关闭测试文件间并行后 36 个文件全部通过，1099 项通过，26 项跳过。[失败用例与复跑记录](evidence/2026-12-02/affected-first-run.txt)

完整桌面门禁复跑耗时 31 分 14 秒。闹钟加载两个已替换的 JS 文件返回 404，多标签页遇到 OPFS 句柄占用，GitHub 工作台终端读取文件超时。固定构建副本后，三组串行全部通过。全仓门禁中单独超时的 Board 覆盖率和 DevTools 面板分别复跑通过 181 和 215 项。[两轮门禁及复跑摘录](evidence/2026-12-02/full-gates-followup.txt)

上一轮产品 `verify` 在 39 分 40 秒后失败：默认构建目录缺入口和分块，冒烟出现 404；旧版网页覆盖率也未达门槛。持久浏览器夹具在初始化失败后未关闭进程的问题已用红测复现并修复。新一轮冒烟使用固定网页产物副本，单项复验不代替整轮通过。[失败与夹具回归](evidence/2026-12-02/full-gates-followup.txt)

固定产物的产品门禁与全仓门禁分别用时 31 分 13 秒、32 分 54 秒。产品门禁在旧网页上执行了后来新增的网关浏览器断言，存储故障组在活动桌面上写入损坏指针，记录了异步读库错误。全仓门禁中一个 Git 历史断言超时，文件操作组的焦点断言失败。存储夹具现从同源空页写入损坏指针后重新启动桌面，Finder 焦点断言等待实际元素取得焦点。存储故障、无障碍和工作台提交用例分别通过定向复验。[门禁与三个复验摘录](evidence/2026-12-02/full-gates-followup.txt)

Finder 底部空带已在固定构建上复验：程序坞自动隐藏时，Finder 缩放后的窗口、路径栏或状态栏均贴到视口下边缘；关闭自动隐藏会重新给程序坞留出空间。Chromium 四组关联回归和 WebKit 的 Finder 回归通过。113 项目 affected 唯一失败的标题断言已通过定向复跑；随后产品 `verify` 出现网络切换警告和多标签页收敛断言失败，整轮门禁仍未通过。[复验摘录](evidence/2026-12-02/full-gates-followup.txt)

固定旧生产部署 `ea491599` 的资源经原部署清单校验后与本轮产物在同一回环来源交替启动。Finder 导入的真实文本通过升级、旧版降级阻断及重新切回后的逐正文对照，补建 5 张表，Chromium 11 项全部通过。[固定旧版复验](evidence/2026-12-02/upgrade-previous-post-finder.json)

同一正式产物上串行复跑七个相关 Chromium 组全部通过，独立 Aiao Code 文件组也通过。它们是上一轮失败的定向复验，不是新的全量门禁结果。[七组](evidence/2026-12-02/post-upgrade-browser-retry.json) · [Aiao Code 文件组](evidence/2026-12-02/post-upgrade-aiao-code-files.json)

## 2026-12-02 内置应用搜索、筛选与分享

在正式构建上以大写标题和正文片段分别查找笔记，两个查询都命中同一条。无匹配时列表为空，清空查询后恢复全部原有条目。六组回归还验证了提醒事项筛选、字体和联系人搜索、Finder 分享到邮件草稿，以及消息会话搜索和本地范围。[Chromium 六组结果](evidence/2026-12-02/builtin-search-and-share.txt)

Safari 起始页查找已实测从 Edit 菜单进入，查询命中可见标题，查无结果时移除高亮，Escape 关闭。访问独立站点时会显示页内查找的可用范围。[浏览器结果](evidence/2026-12-02/safari-page-find.txt)

## 2026-12-02 冒烟基准复核

历史比较脚本曾加载后来扩充的 927 项清单。现已从归档的六个样本核回当时的 92 项，另存现行默认组的 993 项。脚手架校验历史六轮的键集合、当前默认组清单及组间唯一性。重跑历史性能比较仍需当时两个提交的工作树和相同构建产物。[清单回归](evidence/2026-12-02/smoke-key-contract.txt)

## 2026-12-02 远程编码窗口本机续聊

在同一配对连接内选择「继续这段对话」后发送，网关通过 SDK 的 `resume` 重开该会话。桌面测试从模型实际收到的第二轮请求中核对了第一轮提示词、选择的主题和第二轮问题。用户断开连接后，已显示的回复保留，续聊入口消失。重新配对后打开历史列表，已实测回放两轮内容、问答工具的提问及回答，以及恢复后将历史传给模型。此轮未重启网关；2026-12-02 随后完成的本机重启验证见本页「网关重启后的回放」。[历史索引与回放](evidence/2026-12-02/coding-history.txt) [驱动与浏览器复验](evidence/2026-12-02/coding-resume.txt)

## 2026-12-02 连续回合与本机文本延迟

收到完成帧后立即发送下一条提示词，旧网关返回 `turn_active`。网关现在等 SDK 退出、释放回合再发送终态，文本和问答仍实时传递。21 项网关测试、2 项 Chromium 测试通过。[红测与复验](evidence/2026-12-02/coding-consecutive-turns.txt)

真实 SDK 子进程消费回环模型夹具的 30 个连续单字符增量。接收端在网关取得 SDK 文本时打点，桌面端用 MutationObserver 记录对应字符出现在 DOM 的时间。Chromium 159.0.8154.6，P95 为 1.30 ms，最大值 4.60 ms。该轮只测文本，局域网档待测。[30 个原始样本](evidence/2026-12-02/coding-text-latency.json)

浏览器在模型拒绝请求时显示具体失败原因和 SDK 报告的 token 用量，并允许在同一连接继续提交。真实 SDK 消费 HTTP 400 的模型夹具时报告输入和输出均为 0。随后提交的回合可正常取消。[失败复现和修复结果](evidence/2026-12-02/coding-model-failure.txt)

产品 `verify` 在网关夹具清理后复跑通过，71 项任务中 52 项命中缓存，耗时 26 分 59 秒。64 个 Chromium 默认组、Aiao Code 文件组和夹具组均通过。此次构建早于随后交付的 Safari、Settings 和 SDK 计时改动。[产品门禁摘录](evidence/2026-12-02/product-verify-64.txt)

## 2026-12-02 系统设置保存与重试

系统设置写盘失败后，设置窗口保留用户选择并显示重试按钮。正式 Chromium 测试通过设置面板切换 Wi-Fi 样例网络，SQLite 拒写后用键盘重试，查询库验证网络名已经保存，刷新后面板恢复相同选择。设置存储的 18 项单测还覆盖首次读库、跨页更新和写入途中改回原值。[失败用例与浏览器复验](evidence/2026-12-02/settings-retry.txt)

设置中的外观、Dock、显示、声音、蓝牙、电池和壁纸均从界面修改，数据库快照与七个选择一致。通知开关写入单独的偏好键，拒写会保留原状态并显示错误，用空格键重试可成功开启。硬件相关面板新增设备模拟说明。Settings 与 Safari 四组相关回归均通过。[正式构建回归](evidence/2026-12-02/settings-panels.txt)

## 2026-12-02 Safari 分享链接

浏览器拒绝写剪贴板时，旧版 Safari 仍显示复制成功。现在分享通过窗口的内容操作服务执行，写入完成后才提示成功。空页分享、拒写时保留原剪贴板、用 Enter 重试后读回当前链接均已通过。正式构建上的内容操作与外网导航两组检查通过。[失败复现与回归结果](evidence/2026-12-02/safari-clipboard.txt)

SQLite 拒绝写入 Safari 历史时，旧版会抛出未处理的异常。现在历史和收藏写入失败均会提示重试。收藏在写入事务内检查重复地址。定向浏览器测试验证了两个失败提示，恢复写入后重复收藏会得到已有提示，刷新后两个表各有一条对应记录。[存储回归](evidence/2026-12-02/safari-storage.txt)

## 2026-12-02 WebKit 文件操作与网关回收

Playwright WebKit 使用持久浏览器配置，以本机 HTTP 来源打开正式产物。文档流程 16 项通过。Finder 反向拖拽的旧测试在视口外释放鼠标，命中列表为空。将落点限制在可见区域后，文件管理 56 项通过，包括废纸篓拖回、冲突恢复、文件内容和跨标签页可见性。[WebKit 实测](evidence/2026-12-02/webkit-storage.txt)

在 macOS 27.2.1 上独立运行系统 WKWebView。HTTP 和 `tauri://localhost` 两个来源的测试文件在宿主进程重开后均能读回，同步 OPFS 句柄在 Worker 中也可用。自定义协议上 `crossOriginIsolated` 为真，页面与 Worker 均缺少 `SharedArrayBuffer`，Service Worker 注册失败。安装版的原生适配和安装包验收仍待完成。[完整能力表](evidence/2026-12-02/native-wk-storage.json)

用系统 WKWebView 分别从回环 HTTP 和 `tauri://localhost` 加载同一份正式构建。每个来源都在第一个进程里通过 Finder 新建并改名文件夹，在第二个进程里读回。两种来源均检出 OPFS 数据库 `aiao-desktop@0_1.sqlite` 和文件体目录，页面错误为空。回环 HTTP 提供 `SharedArrayBuffer`，自定义协议缺少这个接口，终端运行依赖该接口。[回环 HTTP 结果](evidence/2026-12-02/native-wk-desktop.json) · [自定义协议结果](evidence/2026-12-02/native-wk-desktop-custom-scheme.json)

同日将上述正式构建打入 Tauri 调试 `.app`，从应用包启动两次。首次启动在 Finder 创建 `Native Tauri Probe`，第二次进程启动后读回，两个进程均以 0 退出。实测 Tauri 2.12.5、CLI 2.12.6、macOS arm64。正式签名、公证和 Windows 实机安装继续验收。[Tauri 应用包实测](evidence/2026-12-02/native-tauri-app-launch.json)

同日的系统 WKWebView 在 `tauri://localhost` 导出了一份备份，清单记录该来源，数据库和每个文件体的校验和均匹配。随后从系统文件选择器导入浏览器归档，确认界面显示浏览器来源。恢复后旧目录被替换，退出并重开宿主仍能读回导入的目录。[系统 WebView 原始证据](evidence/2026-12-02/native-wk-desktop-origin-restore.json)

macOS Tauri 调试包通过测试版原生桥写入 1,269,181 字节的归档。导出后新建第二个目录，再从归档恢复。工作区自动重载并读回原目录，第二个目录消失。退出应用包后重新启动仍能读回。 [Tauri 进程与归档校验结果](evidence/2026-12-02/native-tauri-app-ipc-restore.json)

仓库打包目标成功生成 `io.aiao.desktop` 0.1.0 的 macOS arm64 `.app`。候选包从系统启动到 Finder 和 Dock，创建目录后正常退出并重开，Finder 仍显示该目录。见 [候选产物指纹和界面记录](evidence/2026-12-02/tauri-product-candidate.json)。

在同一系统 WebView 的磁盘工具里执行导出，`WKDownload` 将回环 HTTP 页面的备份保存到本机临时目录。归档为 1,253,616 字节，核对了清单、来源、数据库与全部 95 个条目的校验和。自定义协议在导出时提示备份来源无效。[备份原始记录](evidence/2026-12-02/native-wk-desktop-backup.json)

跨来源恢复用两处不同的回环地址建立工作区，各创建一个唯一 Finder 目录。首次扩展探针在文件选择处超时，接入系统 WebView 的文件选择回调后通过。损坏包在确认前被拒绝，重开验证目标目录仍在。有效包的确认界面显示源地址，恢复后自动重载，源目录替换目标目录。重启宿主后恢复目录仍可读，页面错误为空。复现命令为 `pnpm nx run aiao-desktop:probe-macos-webview --args=--desktop-backup`。[产物摘要和原始记录](evidence/2026-12-02/native-wk-desktop-restore.json)

此前完整 `aiao-desktop:verify` 用时 39 分 17 秒，退出码 1。桌面冒烟失败于 Activity Monitor 和 GitHub 两组。网关测试清理 SDK 临时目录时遇到 `ENOTEMPTY`，测试子进程继续占用回环端口超过 12 分钟，随后被手动终止。修正夹具关闭顺序并为临时目录清理增加有界重试后，独立网关测试 20 项通过。[完整门禁结果与网关复跑](evidence/2026-12-02/gateway-teardown.txt)

## 2026-12-03 远程 Terminal 本机正式构建

Chromium 经回环配对网关连接 Docker Linux。远程和本地标签并存，失效的配对码可重试，窗口缩放会改变实际 PTY 尺寸，Ctrl+C 返回 130，根卷写入被拒绝。按键回显与命令输出各取 30 次，P95 分别为 63.15 ms 和 47.73 ms。WebSocket 断线集成测试验证同一配对的序号追赶及撤销。另一次本机 HTTPS 验证中，向网关进程发送 `SIGKILL` 后，旧容器被回收，桌面可在原地址重新配对。异机连接和局域网时延继续验收。[浏览器和 Docker 原始结果](evidence/2026-12-03/remote-terminal-local-browser.json) · [重启回收实测](evidence/2026-12-03/remote-terminal-gateway-restart.json) · [验收记录](plans/ADESK-US-215-evidence.md)

## 2026-12-02 远程终端隔离探针

2026-12-02 在本机 Docker 的 Linux 环境验证低权限进程。有效 capability 为零，启用了 seccomp 和 `no-new-privileges`。进程只看到回环网卡，可以写入 `/work`，写入只读根卷时收到 `EROFS`。交互 PTY 从 24×80 改为 31×97，经终端输入 Ctrl+C 后，容器进程收到 `SIGINT` 并以 0 退出。网关接线、桌面交互和跨机验收待完成。 [容器配置和 PTY 事件](evidence/2026-12-02/remote-terminal-local-isolation.json)

## 2026-12-02 产品冒烟复跑

含本地媒体应用的正式构建通过了 `storage-faults`。全套冒烟中 `runtime-activity` 在寻找 Close Calculator 的键盘路径上失败，`github-app` 在终端执行 `cat note.txt` 时超时。两个失败组在含壁纸修复的构建上串行复跑通过。网页 2705 项单测、冒烟脚手架 85 项、两项目 lint 和 typecheck 通过。[完整冒烟失败位置与两组复跑](evidence/2026-12-02/media-verify-repeat.txt)

## 2026-12-03 桌面启动耗时

保留的八应用包投影实现按标准口径测量 30 次空工作区冷启动和 30 次计算器热打开，P95 分别为 **5680 ms** 和 **51 ms**。采样在产品 `verify` 完成后、全仓门禁启动前执行。冷启动目标为 3000 ms。[正式产物指纹与 60 次采样](evidence/2026-12-03/launch-latency-retained.json)

另做五轮交替试验，在导航中下载并写入空卷快照，包含 108 个文件，gzip 后 580890 字节。冷启动中位数从 5413 ms 降到 4162 ms。候选为隔离诊断，3000 ms 门槛仍待达成。[采样与快照指纹](evidence/2026-12-03/startup-inline-seed-diagnostic.json)

在同一正式构建的 HTML 中预加载 78 个首屏模块后，五轮交替采样的冷启动中位数从 5530 ms 降至 5519 ms，脚本和样式字节持平。这次差异不足以采用该改动。[预加载试验](evidence/2026-12-03/startup-modulepreload-diagnostic.json)

隔离快照试验中，同一正式产物都启用了 HTTP gzip。五轮交替采样的冷启动中位数在普通启动、导航期间预置空卷、再提前装载 SQLite Worker 和 Wasm 时分别为 4991、3148 和 3032 ms。试验逐次核对 Finder 条目。现行构建保留原启动路径，标准冷启动 P95 门槛仍待验收。[压缩实测和原始样本](evidence/2026-12-03/startup-compressed-snapshot-diagnostic.json)

后续隔离试验用 Brotli、52 个首屏直连模块预加载和导航期间的 OPFS 空卷准备完成了 30 轮冷启动，P95 为 2972 ms。另在五轮交替试验中让应用壳与空卷准备重叠，只在 SQLite 参数就绪前等待，冷启动中位数从 2961 ms 降到 2727 ms。待完成生产构建接线和工作区边界验证。[30 轮及交替原始样本](evidence/2026-12-03/startup-brotli-snapshot-diagnostic.json)

正式网页已接入内容哈希工作区包。首次使用的 SQLite 表检查并行派发，Wasm 与工作区并行下载。采用与线上一致的 Brotli 传输，30 次冷启动 P95 为 **2954 ms**，30 次热打开 P95 为 **58 ms**。Chromium 实测了双标签只安装一次、首次复制日期、写入中断重启、坏包、缺包和已有数据保留。[正式构建指纹、原始样本和回归记录](evidence/2026-12-03/launch-latency-initial-workspace.json)

同日修复 WebKit 写入内置卷时误取底层缓冲区的问题。固定正式候选的两轮 Brotli 采样分别测得冷启动 P95 为 3169 ms 和 3033 ms，计算器热打开 P95 为 56 ms 和 55 ms。当前候选的冷启动仍高于 3000 ms 门槛。[兼容性与两轮原始样本](evidence/2026-12-03/initial-workspace-browser-compatibility.json)

SQLite 启动探测改为一次读取表和列，避免逐表往返 Worker。六轮交替样本的冷启动中位数从 2989.5 ms 降至 2920 ms。产品回归同机运行时，另测 30 轮冷启动 P95 为 3425 ms。定向单测、存储故障、双标签和中断恢复通过。Chromium 与 WebKit 的 Finder 和原生安全策略也通过。冷启动门槛待独立复测。[构建摘要及原始样本](evidence/2026-12-03/sqlite-startup-schema-batch.json)

2026-12-04 独立复测（采样期间无并发回归）：同一固定产物按标准口径 30 轮冷启动 P95 **2988 ms**（≤ 3000 ms 门槛）、30 轮热打开 P95 **59 ms**，A07 冷启动门槛达成。[原始样本](evidence/2026-12-04/launch-latency.json)

## 2026-12-03 OPFS 打开回归

全仓串行校验在 React 的 US-221 用例稳定复现数据库打开失败。SQLite VFS 的等待超时后，共用重试逻辑会在剩余退避时间内检查同步句柄，确认释放后重开一次。占用持续时保留库名和 SQLite 原始错误。共有逻辑 18 项、Wasm 22 项及 React、Vue 各两项端到端用例通过。两个适配器包的 lint 与类型检查通过。[定向复现和复验](evidence/2026-12-03/opfs-open-contention-regression.json)

## 2026-12-02 桌面启动耗时

同一正式产物交替用原始响应和 gzip 响应各采样 55 次。Finder 内容和 Dock 首见前的脚本与样式传输量由 1,581,098 B 降至 507,001 B。冷启动中位数由 7434 ms 降至 6282 ms，P95 由 8217 ms 降至 7030 ms。采样与产品门禁和全仓验证同机运行。冷启动仍高于 3000 ms 门槛。[原始样本](evidence/2026-12-02/startup-gzip-comparison.json)

以相同的 gzip 正式构建交替测五轮空工作区和已预置 OPFS 的工作区。两组均核对 Finder 首屏条目。空卷启动中位数为 5360 ms，预置卷为 2549 ms。实验副本包含 107 个文件、1,614,139 B，计时始于复制完成后。见 [预置卷原始样本](evidence/2026-12-02/startup-preseeded-opfs-diagnostic.json)。

固定 `dist/adesk-folder-zip/browser` 的 30 轮冷启动 P95 为 **7014 ms**，高于 3000 ms 门槛。30 轮计算器热打开 P95 为 **52 ms**。测量时桌面全仓门禁已经结束，沿用 10 Mbit/s、30 ms、禁用 HTTP 缓存和 Service Worker 的采样口径。[环境、产物指纹与 60 个样本](evidence/2026-12-02/launch-latency-directory-transaction-lazy-zip.json)

改为八个应用包一批后，在含 Dock 修复的正式产物上与 `unpushed-head` 交替测量五轮，中位数从 6074 ms 降到 5678 ms。首屏原始字节与连库体积持平，首屏 gzip 增加 16 B。另取 30 次冷启动和 30 次热打开，P95 分别为 **7140 ms** 和 **54 ms**。冷启动仍高于 3000 ms。[五轮对照](evidence/2026-12-02/eight-package-comparison.json) · [60 个原始样本](evidence/2026-12-02/launch-latency-eight-packages.json)

存储上传复用一次回滚快照后，五轮交替采样的冷启动中位数从 6980 ms 降至 6761 ms。首屏 gzip 增加 20 B，连库链 gzip 增加 1 B。另一轮 30 次采样的冷启动 P95 为 **8179 ms**，热打开 P95 为 **52 ms**。恢复故障、批准目录、备份和并发启动四个 Chromium 组通过。[存储回归](evidence/2026-12-02/storage-single-snapshot.txt) · [五轮对照](evidence/2026-12-02/storage-single-snapshot-comparison.json) · [60 个原始样本](evidence/2026-12-02/launch-latency-storage-single-snapshot.json)

首次建卷的目录成批写入 SQLite，提交后发布内存索引。初始应用包按四个一组建目录，完成标记仍等全部内容落盘。目录事务的首轮对照中位数从 6423 ms 降至 5847 ms，静态闭包增加 634 B。后续将 ZIP 模块移到 Finder 首次执行压缩时，同时测量五轮冷启动，固定产物的中位数从 6586 ms 降至 6338 ms。最终首屏静态闭包减少 1859 B，gzip 减少 365 B，连库体积持平。A07 的冷启动 P95 目标为 3000 ms。[首次对照](evidence/2026-12-02/directory-transaction-comparison.json) · [最终对照](evidence/2026-12-02/directory-transaction-lazy-zip-comparison.json)

两项隔离实验均未达到采用条件。仓库查询直进连接队列的交替采样中，五轮冷启动中位数由 5700 ms 升至 5804 ms。预加载壳层依赖和 SQLite 适配器的固定构建与串行全仓门禁同机采样，中位数由 7044 ms 升至 7060 ms，首屏静态闭包增加 193320 B gzip。A07 的冷启动门槛仍待验收。[两项实验的构建指纹、体积与样本](evidence/2026-12-02/startup-scheduling-trials.json)

用固定位点构建采集一次分段诊断。页面在 1396 ms 开始连库，3562 ms 完成。初始文件写入耗时 723 ms，应用包生成耗时 1701 ms，6453 ms 观察到 Finder 和 Dock 可见。[阶段时间戳与构建指纹](evidence/2026-12-02/startup-phase-current.json)

空卷文件体与文件行分批提交的候选版本在五轮交替采样中由 6650 ms 升至 6923 ms，首屏静态闭包增加 1230 B，gzip 增加 460 B。采样与产品 `verify` 同机运行。候选保留在隔离工作树。[构建指纹、体积与原始样本](evidence/2026-12-02/initial-volume-file-transaction-diagnostic.json)

在现行正式构建上采集 30 次冷启动和 30 次计算器热打开。新浏览器上下文禁用缓存与 Service Worker，网络限速 10 Mbit/s 并注入 30 ms 延迟。从导航到 Finder 内容和 Dock 可见的 p95 为 9283 ms。从点击 Dock 到已预热的计算器显示屏可见的 p95 为 55 ms。运行时本机也在执行产品回归。复现命令为 `pnpm nx run aiao-desktop-e2e:measure-launch-latency`。[环境与 60 个原始样本](evidence/2026-12-02/launch-latency.json)

相同限速下的资源跟踪发现菜单栏墨色取样与壁纸显示分别下载了同一张原图。现在两者共享已加载的图像。各一次跟踪中，Finder 就绪前的同源页面资源从 108 条、4,405,332 B 降至 107 条、3,321,538 B，默认壁纸从两次传输降至一次。此处计量范围为页面 Resource Timing。[修复前](evidence/2026-12-02/startup-resources.json) · [修复后](evidence/2026-12-02/startup-resources-shared-image.json)

修复后按同一流程再采集 30 次冷启动与 30 次热打开，p95 分别为 8381 ms 和 51 ms。两轮均在同机执行其他回归时采样。[复测原始数据](evidence/2026-12-02/launch-latency-shared-image.json)

默认壁纸现按视口与设备像素密度选择资源。1440×900 的 Chromium 使用 327,826 B 的版本，DPR 2 使用 3200 像素原图，PWA 离线重载通过。五轮交替实验的冷启动中位数由 7325 ms 降至 6837 ms。正式构建另测 30 轮，冷启动 P95 从 8381 ms 降至 7407 ms，目标 3000 ms，热打开 P95 为 53 ms。一次独立诊断中，复制初始卷耗时 1008 ms，生成应用包耗时 1807 ms。[尺寸与启动阶段实验](evidence/2026-12-02/startup-wallpaper-comparison.json) · [正式构建 30 轮样本](evidence/2026-12-02/launch-latency-responsive-wallpaper.json)

2026-12-02 复测。初始卷示例按需加载，空应用目录每批生成四个独立应用包。相对本次调整前的固定构建，五轮交替采样的冷启动中位数由 7845 ms 降到 7050 ms。30 轮冷启动 P95 为 8092 ms，热打开 P95 为 55 ms，冷启动目标为 3000 ms。本机同时运行产品回归。[交替样本与产物指纹](evidence/2026-12-02/initial-volume-comparison.json) · [30 轮原始样本](evidence/2026-12-02/launch-latency-projection-drained.json)

2026-12-02 后续复测。首次挂载预先建好父目录，每批写入四个文件。遇到写入失败后，当前批次的写入全部结束才释放卷锁。种子数据和图片编码由同一入口按需加载。与调整前的固定产物交替采样五轮，中位数从 7409 ms 降至 7175 ms。首屏静态闭包减少 91 字节，gzip 减少 62 字节。全仓校验运行期间，另取 30 轮样本，冷启动 P95 为 12073 ms，热打开 P95 为 53 ms。A07 的 3000 ms 目标仍待完成。[交替对照](evidence/2026-12-02/initial-volume-batch-comparison.json) · [30 轮原始样本](evidence/2026-12-02/launch-latency-seed-batch.json)

同一构建上同时打开 20 个 Finder 窗口，分别执行 34 次拖动、缩放和前台切换。首次由自动化脚本在输入后观察，得到 153 ms。复测在输入前注册页面内的逐帧探针，从输入事件计至首帧可见变化，102 次采样的 p95 为 147 ms。复现命令为 `pnpm nx run aiao-desktop-e2e:measure-window-input`。[首次采样](evidence/2026-12-02/window-input.json) · [页面内逐帧复测](evidence/2026-12-02/window-input-frames.json)

再次使用相同产物运行 Chromium 默认图形配置，102 次输入的 p95 为 150 ms。CDP 返回 SwiftShader 渲染器，合成与光栅化均使用软件。此轮使用软件渲染。[浏览器图形配置和原始样本](evidence/2026-12-02/window-input-default-graphics.json)

使用本机安装的 Chrome 158.0.8127.89 复测，CDP 确认 Apple M1 Max Metal，合成和光栅化均已启用。最初的探针在上一轮拖动仍在滑行时按下了缩放手柄，视窗横移而宽度未变，本轮失败未计入采样。修复探针后，每次输入前先核对手柄稳定可命中，计时仍从输入事件开始。20 个 Finder、102 次实际输入的 P95 为 **51 ms**，通过固定情景 100 ms 门槛。分类 P95 为移动 17 ms、缩放 13 ms、切换 56 ms。复现命令为 `pnpm nx run aiao-desktop-e2e:measure-window-input --channel=chrome`。[硬件配置和 102 个原始样本](evidence/2026-12-02/window-input-metal.json)

## 2026-12-02 照片收藏、恢复与永久删除

在正式构建中，SQLite 拒绝收藏写入后出现可重试错误。恢复写入后，可从收藏筛选找到同一张照片。照片可以在图库和最近删除之间往返。永久删除时令废纸篓偏好更新失败，直接查询确认原照片仍在库中。确认框保留，重试后原行清除，刷新后列表正确。关联检查验证了真实图片地址的复制。网页 2704 项、冒烟脚手架 85 项，以及 lint 和 typecheck 均通过。[四组浏览器回归](evidence/2026-12-02/photo-workflows.txt) · [门禁摘录](evidence/2026-12-02/world-photo-gates.txt)

照片导入补验使用受控的 Wikimedia Commons 响应。搜索失败后保留查询并可重试，键盘可选中和导入结果。SQLite 拒写时未留下照片，重试后导入目录在刷新后仍有且只有一条对应记录。[导入结果](evidence/2026-12-02/photo-import.txt)

## 2026-12-02 世界时钟、秒表与计时器

Chromium 将设备时区固定为檀香山。伦敦在 UTC 中午的冬季读数为正午，夏季读数为下午 1 点，两次同时检查表针坐标。加尔各答显示半小时时差。纽约夏季显示上午 8 点，数据库拒绝城市添加或删除时保留原列表并可重试。秒表完成启动、停止、归零，计时器拒绝非法时长并可取消有效倒计时。[浏览器结果](evidence/2026-12-02/world-clock.txt)

## 2026-12-02 闹钟保存与失败重试

Clock 的闹钟增删和启停通过跨标签页偏好写锁更新，界面读取已保存的列表。Chromium 实测 SQLite 拒写时保留输入，恢复写入后只有一份闹钟。刷新后仍可读取，禁用操作写入失败时保留原状态，随后成功禁用并删除。网页与冒烟脚手架的 lint、typecheck 和 test 通过。[浏览器结果](evidence/2026-12-02/clock-alarms.txt)

## 2026-12-02 窗口回收与文档站消费测试

在当前桌面正式构建中预热一次计算器，再从启动台连续打开并关闭 30 轮。每轮等待计算器窗口离开 DOM，主动执行 GC，再从 Chromium 页面的 CDP 会话采样。第 30 轮与基线同为 1,449 个 DOM 节点、676 个事件监听器和 42 个文档。JS 堆从 13,080,728 B 升至 14,773,740 B，增加 1,693,012 B。此次采样覆盖页面 isolate，增长来源仍待保留引用分析。复现用 `pnpm nx run aiao-desktop-e2e:measure-window-recovery`。[全部 30 轮与构建指纹](evidence/2026-12-02/window-recovery.json)

另一次 30 轮采样在预热后与最后一轮各取一份堆快照。净增浅大小最高的是 V8 指令流（766,208 B）。快照还显示新建 `Date` 对象由实体的 `createdAt`、`updatedAt` 与补丁引用，抽样强引用路径经实体代理和 Map 到达 MessagePort 监听器。113 条新变更记录的 `entity` 均为 `SystemPreference`。按补丁值的字段区分，其中 55 条记录标签页窗口布局，55 条记录浏览器恢复布局，3 条记录标签页活跃状态。339 个新 Set 由对应的实体状态保留。复现时设置 `AIAO_DESKTOP_HEAP_DIR` 指向本机私有目录即可保留原始快照。窗口历史长期保留多少条仍需验证。[构建指纹、逐轮计数与引用路径](evidence/2026-12-02/window-recovery-retainers.json)

120 轮复测中，系统偏好表始终有 8 行。每 30 轮读取一次 SQLite，偏好变更历史从基线的 12 行依次增至 125、237、349、466 行，补丁总字符数由 3744 增至 173626。第 120 轮 GC 后 DOM 节点仍为 1451 个，页面事件监听器仍为 678 个，页面 JS 堆从 13054668 B 增至 16730220 B。复现参数为 `measure-window-recovery --args=--history-growth`。[120 轮逐轮记录与数据库计数](evidence/2026-12-02/window-history-growth.json)

`pnpm nx run website:test` 通过 101 项测试，覆盖主题切换、宿主与子应用的路由传递，以及站点配置。正式站点在本地预览中通过三框架浏览器验证。分别从宿主 `/todo` 深链打开子应用，从子应用切到 `/todo-cursor` 后宿主地址同步更新。宿主按钮从深色切到浅色，子应用按钮切回深色，两侧主题均跟随。[三端浏览器记录](evidence/2026-12-02/website-orbit-browser.json) [文档站测试摘录](evidence/2026-12-02/website-consumer-tests.txt)

## 2026-12-02 本地媒体与三框架绑定回归

B04 本地媒体核查已完成。Podcasts、TV 和 Books 可按标题和说明筛选样例，打开用户选择的本机文件。三端都用损坏文件触发可见错误，再读入有效文件，分别播放 WAV、播放 MP4 和阅读含中文与 HTML 字面量的 UTF-8 文本。关闭文件后播放器或文本退出。Music 的设备初始化失败可重试，重试后观察到真实振荡器完成发声调度、播放时间推进，暂停、最小化与关闭后音频上下文均已关闭。音频验证使用受控浏览器，实际扬声器和麦克风体验待人工复验。[四组 Chromium 回归](evidence/2026-12-02/media-workflows.txt)

A07 增量通过 Orbit 的 lint、typecheck、build 与 262 项测试，包括浏览器中的三个框架绑定。桌面网页通过 2704 项单测，冒烟脚手架 85 项，两个项目的 lint 和 typecheck 通过。消费者站点回归、性能与堆测量另列。[门禁摘录](evidence/2026-12-02/media-and-orbit-gates.txt)

## 2026-12-02 语音备忘录与完整门禁复跑记录

在正式 Chromium 构建中，用 Web Audio 生成可控音源，实际录制编码、保存、刷新并解码播放。浏览器验证了拒绝授权、取消后迟到的音轨释放、最小化后停止、丢弃、旧样例提示，以及 SQLite 写入失败后保留草稿并成功重试。真机麦克风体验待验。网页 2704 项单测通过，录音控制器分支覆盖率 80.76%，两个项目的 lint、typecheck、test 均通过。[浏览器结果](evidence/2026-12-02/voice-recording.txt) · [门禁摘录](evidence/2026-12-02/voice-gates.txt)

前一版本完整 `aiao-desktop:verify` 耗时 27 分 2 秒，唯一失败目标为桌面 E2E。`storage-faults` 中恢复写入被导航中断后，等待 pending 标记清除超过 20 秒。随后在含录音功能的正式产物上单独复跑，12 项通过。完整门禁仍待复验。[失败位置与复跑结果](evidence/2026-12-02/storage-verify-retry.txt)

## 2026-12-02 A06：桌面帮助、本地通信边界、Preview 视频

- B07：从 Finder 的帮助菜单搜索剪贴板权限，支持即时筛选、无结果与清空恢复。从应用菜单仅用键盘打开快捷键说明并关闭，焦点回到窗口；面板 axe 无违规。五类说明涵盖备份、抹掉/重置差异、远程服务与权限。[帮助、语言及相关应用回归](evidence/2026-12-02/help-and-local-apps.txt)。
- B05：在 Chromium 中实际保存本地 FaceTime 练习记录；分别令 SQLite 拒绝创建和更新，重试后只有一条记录且保存实际计时。观察这一流程未请求麦克风、摄像头或 WebRTC 连接，也未把测试联系人标记发送到网络。[FaceTime 原始结果](evidence/2026-12-02/facetime-local.txt)。Mail、Messages、Stocks 的原有流程一起复跑；不声称接通任何远程通信或行情服务。
- B04 部分完成：由 Finder 导入生成的 80×48、4 秒 MP4，Preview 从卷读取字节，Chromium 实际解码、播放、暂停，关窗撤销对象 URL；损坏的 MOV 报错，不再显示预设的 1920×1080 / H.264。[视频及原内容操作回归](evidence/2026-12-02/preview-video.txt)。不承诺所有编解码器，也不是录音或硬件验收。

最终复验：含上述全部改动的[八组 Chromium 回归](evidence/2026-12-02/a06-chromium.txt)验证了中文查询帮助和远程编码的费用说明。帮助与远程编码专用目录随懒加载界面注册，正式构建未调高 1.30 MB 首屏预算，只有原有 xterm 样式预算告警。网页 2698 项、冒烟脚手架 85 项、两项目 lint 与 typecheck、网关浏览器回归、需求门禁通过（[结果摘录](evidence/2026-12-02/a06-gates.txt)）。这些定向结果不代表整个产品 `verify` 或已发布。

## 2026-12-02 US-213：桌面窗口接通本机网关

[Chromium 实测记录](evidence/2026-12-02/coding-browser-test.txt)：在正式 Angular 构建从启动台打开 Remote Coding，提交错误码被拒绝，重新配对后发起提问、用键盘回答，核对下一次 SDK 请求带上所选答案。窗口显示最终文本与输入/输出 token，第二轮流式输出可取消，操作者撤销令连接断开。真实浏览器、HTTP/WebSocket 与 SDK 子进程，合成模型响应，无实际账户调用。不是发布或跨机验收。复现方法见[本机网关说明](../gateway/README.md)。

增量复验：[网关 20 项与覆盖率](evidence/2026-12-02/gateway-channel-test.txt)、[网页 2697 项单测](evidence/2026-12-02/coding-web-unit.txt)、[操作者终端](evidence/2026-12-02/operator-terminal.txt)。浏览器还核对工具由执行中变为完成、关闭重开保留本页用量但不自动连接。先前产品全量 `verify` 的 `apps` 组关闭窗口超时；[新产物单组复跑](evidence/2026-12-02/coding-apps-smoke.txt)通过，不能代替整组门禁。

## 2026-12-02 US-213：本机 Claude 驱动验证

固定 Agent SDK `0.3.333`，使用随包提供的 Claude Code 进程、临时工作目录与独立配置。模型端用本机 HTTP 夹具返回固定的流和错误，不使用账户、真实仓库或付费模型。`pnpm nx run aiao-desktop:gateway-test` 的 [14 项检查及覆盖率](evidence/2026-12-02/claude-driver-test.txt)包含：接收两段中文增量并取最终用量；服务拒绝时不报成功；半途取消和预取消；允许或拒绝一次 `AskUserQuestion` 后，核对下一次模型请求确实携带同一调用 ID 的结果。另验超时、断开与迟到回答不会继续授权。

实测发现：精简模式下提问工具不进入模型的工具清单，不能用它证明权限回调可用；普通模式配显式工具清单并关闭工具搜索，夹具才收到仅含 `AskUserQuestion` 的声明。这不是通用命令权限验收。尚无浏览器客户端、付费模型、子代理组合或真实远程目标的验证。

## 2026-12-02 远程编码客户端阶段 A：本机配对边界

`b434af9bc` 加工作区改动。Node 26.12.0；`pnpm nx run aiao-desktop:gateway-test`，先因缺少实现失败，再通过 4 项凭据生命周期单测与 1 项真实回环 HTTP 集成测试（[原始结果与覆盖率](evidence/2026-12-02/gateway-test.txt)）。覆盖精确 Host / Origin、一次性配对、限时会话、撤销与重放拒绝。未调用 Claude，未执行远程命令，不是桌面浏览器或远程机器端到端验收。US-213 保持进行中。

## 2026-12-01 界面多语言收口与文件简介关闭（ADESK-US-132、ADESK-US-212）

在 `33e1b164` 加本次工作区改动的正式构建上验收，三份冒烟报告的 `source.changes` 记录了改动文件清单；这批改动随后整体提交为 `c59767e0`，代码与验收时一致，尚未发布。环境：Apple M1 Max，macOS 27.2.1（Darwin 27.2.0 arm64），Node 26.12.0，无头 Chromium 159.0.8154.6；冒烟拦截外部请求，下文注明的升级起点除外。

- **完整门禁（US-132 AC16）**：`pnpm nx run aiao-desktop:verify --skip-nx-cache --parallel=1` 通过（2026-12-01 16:07～16:35）。web 单测 200 个文件、2,680 项通过，覆盖率 statements 93.97%、branches 86.95%、functions 94.15%、lines 95.97%，逐文件门槛通过；主冒烟 54 组、`e2e-fixtures` 与 `e2e-aiao-code-files` 全部通过；需求门禁认可 51/56。本机直连 vivari.run 会超时，门禁带 `HTTPS_PROXY`、`NO_PROXY=localhost,127.0.0.1,::1` 与 `NODE_USE_ENV_PROXY=1` 运行（`aiao-vscode:runtime-hosts` 要下载运行时文件）。
- **门禁里修掉的两处既有用例问题**：`calendar-drafts` 把事件写死在 2026-11-17、18，日历打开时显示当月，12 月起找不到事件而超时——改为当月 17、18 日；`aiao-code-files` 用 `fill()` 改 Aiao Code（Monaco）里的文件，只替换了输入区承载的当前行，原文件 `before\n` 的结尾换行被留下、断言不等——改为按用户做法全选再输入。两处都与本次功能改动无关，修后单跑通过。[aiao-code-files 报告](evidence/2026-12-01/aiao-code-files.json)
- **旧库升级（US-132 AC14）**：起点是 i18n 之前的固定生产部署 `ea491599`（主包 `main-S7IAT7SU.js`，index.html SHA-256 `592e8383d1b9…`，构建里最大的 schema 字面量 `2026112301`），浏览器经系统代理访问该部署，同一来源再拦截为当前产物。在 `aiao-desktop/apps/e2e` 下运行 `AIAO_DESKTOP_PREVIOUS_URL=https://ea491599.aiao-desktop.pages.dev node src/smoke.mjs --group=upgrade-previous --parallel=1 --report=…`，11 项全为 `true`：升级补建 `i18n$messages`、`i18n$missing_messages`、`i18n$remote_messages`、`i18n$settings` 与 `rxdb$rxdb_grant_state`，原有的表全部保留；用户数据与文件正文保留，版本记录写为 `2026112601`；再开一次不报缺表；切回起点产物显示 “Aiao Desktop needs to be updated”，版本记录不变；换回当前产物数据完整。[报告](evidence/2026-12-01/upgrade-previous.json)
- **首屏体积（US-132 AC15）**：口径是 Angular `initial` 预算，即 index.html 脚本的静态 import 闭包加全局样式的原始字节，告警线 1,300,000 B。基线 `33e1b164` 的正式构建为 1,485,580 B（Angular 报超出 185.58 kB）；本次 1,297,801 B，逐文件 gzip（level 9）403,731 B，构建不再告警，余量约 2.2 KB。做法：sqlite 适配器边界改为第一次连库时下载（2 个 chunk，仍在开机画面期间下载，归壳层），Quick Look 与「显示简介」面板改为打开时下载。体积只证明打包边界，本次没有做冷启动耗时对比，不据此声称启动更快。lazy-loading 组的 `startupLoadsOnlyShellScripts` 核对适配器 chunk 不在首屏静态闭包、开机时按需下载，Quick Look 与「显示简介」面板首屏不下载。[报告](evidence/2026-12-01/smoke-us132-us212.json)
- **文件简介与打开方式（US-212）**：file-management 组通过。本次补的断言：简介面板的图标、大小与修改时间三行，点面板外面关闭；键盘打开时焦点进入面板、Tab/Shift+Tab 不漏出、Esc 后焦点回到原条目；Always Open With 设定的默认应用在聚焦搜索与终端 `open` 中同样生效。同一份报告含 language（中英切换、区域格式）与 calendar-drafts。[报告](evidence/2026-12-01/smoke-us132-us212.json)
- AC13 的中文年月日快速添加输入补了单测（`calendar-input.spec.ts`）。
- 线上生产已是含 i18n 的构建（主包 `main-NKWJS4ND.js`，schema `2026112601`，2026-12-01 核对）；本次改动尚未发布。

## 2026-11-23 终端、GitHub Desktop 与 Aiao Code 共用仓库（ADESK-US-211）

在 `c106a8c93` 加本次工作区改动的正式构建上，桌面 Chromium 验证了终端建仓、两类目录拖入、GitHub API 远端读回、跨源编辑和冲突草稿。远端使用受控 API 夹具。验收范围为本地正式产物。[逐项结果、环境与复验命令](evidence/2026-11-23/git-workspace.md)

## 2026-11-22 桌面冷启动与首次使用时加载（ADESK-US-130）

在 `da37458be` 基线上构建了对照产物与包含本次改动的工作区产物。两份构建均使用 `pnpm nx run aiao-desktop-web:build --configuration=production`。静态脚本闭包与 CSS 从 1,422,344 B 降至 1,274,337 B，逐文件 gzip（level 9）从 440,729 B 降至 398,798 B。现有 initial 告警线为 1.30 MB。 限速 Chromium 的冷启动中位数从 14.837 s 降至 13.379 s，缩短 1.458 s（9.8%）。产物标识、逐文件字节与 SHA-256 见[构建与冷启动比较](evidence/2026-11-22/startup-comparison.json)。

- 无头 Chromium 159.0.8154.6，Darwin 24.6.0 x64，Intel Core i9-9900K，Node 26.13.0。网络检查从空库进入 `?boot=0` 开始，拦截外网，独立查看首次打开与重复打开的请求。生产构建通过了应用、浮层、通知小组件、窗口关闭期间返回的请求和加载失败检查。[懒加载报告](evidence/2026-11-22/lazy-loading.json)
- 开机与锁屏、保存亮度后的首屏、状态面板键盘焦点和真实 Service Worker 的离线重开均有浏览器检查。[外壳报告](evidence/2026-11-22/shell-interaction.json)、[PWA 报告](evidence/2026-11-22/pwa.json)
- 浏览器检查使用 `pnpm nx run aiao-desktop-e2e:e2e --args='--group=lazy-loading --parallel=1'`。将组名换为 `shell-interaction`、`pwa` 可复验外壳与离线路径。
- 同一产物在 `disk-terminal` 与 `local-mail` 组通过。`file-management` 首轮等待导入文件超时，独立复跑通过。Web 和 E2E 的 lint、Web 类型检查及产品需求门禁均通过。Web 串行单测通过 1,903 项，全项目逐文件覆盖率门禁在并行开发的 Git 工作区、Git 邮箱等模块报告缺口。 SQLite 适配器串行运行时有 5 项 OPFS 恢复中断测试超时，独立复跑同一文件通过 59 项，跳过 13 项。
- 对照命令为 `pnpm nx run aiao-desktop-e2e:compare-initial --args='--baseline-dist=<基线 browser 目录> --baseline-sha=da37458be --current-sha=<被测产物标识> --measure-startup'`。耗时取两个版本交替先后的五次新上下文采样中位数，起点为导航开始，终点为跳过开机后首次显示 Finder 内容和 Dock 图标。使用本地静态服务，CDP 模拟 30 ms 网络延迟与上下行 10 Mbps，关闭 GPU、HTTP 缓存和 Service Worker。体积按文件直接计算。

## 2026-11-21：浏览器会话恢复与 GitHub 工作台收尾

本次收尾完成 ADESK-US-128 和 ADESK-US-209。故事 YAML 现为 46 条 `Done`、1 条 `In Review`、0 条 `In Progress`、0 条 `Backlog`。唯一保留的人工验收是 ADESK-US-108 的 VoiceOver 播报，按用户要求延期。

### ADESK-US-128 浏览器关闭后恢复工作区

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --output-style=static` 通过，浏览器会话租约、快照写入、损坏数据和关闭释放由单测覆盖。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --args="--group=browser-session-restore --parallel=1 --report=../../requirements/evidence/2026-11-21/browser-session-restore-green.json" --output-style=static` 通过。
- [browser-session-restore-green.json](evidence/2026-11-21/browser-session-restore-green.json) 为持久 Chromium 上下文的正式证据。浏览器进程重启恢复、持久配置、损坏快照从新桌面启动、最近活跃标签页胜出、活跃标签页不重复恢复、显式关闭不恢复、单窗口失败不阻塞均为 `true`。

### ADESK-US-209 GitHub 应用与 OPFS Git 工作区

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --output-style=static`、`typecheck` 和 `lint` 通过。web 覆盖率为 statements 94.94%、branches 88.98%、functions 95.95%、lines 96.88%。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --args="--group=github-app --parallel=1 --report=../../requirements/evidence/2026-11-21/github-app-green.json" --output-style=static` 通过。
- [github-app-green.json](evidence/2026-11-21/github-app-green.json) 的 28 项检查全部为 `true`，没有页面错误。
- 详细范围、环境和证据边界见 [US-209-evidence.md](stories/application/ADESK-US-209-evidence.md)。

生产构建通过，同时保留两个既有预算提示。Initial bundle 约 1.39 MB，高于 1.30 MB 预算约 85.77 KB；`github.scss` 约 7.28 KB，高于 4 KB 组件样式预算。它们没有阻断构建，本次没有扩大范围处理。

## 2026-11-20：废纸篓重设计回归（ADESK-US-110 增量）

废纸篓生命周期已按 macOS 风格收口。桌面和 Finder 的删除动作进入 `~/.Trash`，Dock 使用真实目录状态显示空满，Finder 提供 Empty Trash 和数量，永久清倒经过确认框，取消会保留条目，Put Back 与 Restore to Folder 继续保留原位置和冲突处理。

- `pnpm nx run aiao-desktop-web:test --skipNxCache --output-style=static -- --run src/app/services/file-system.spec.ts src/app/services/desktop-items.spec.ts src/app/apps/finder/finder-keys.spec.ts --coverage.enabled=false`：3 个测试文件、95 条用例通过。
- `pnpm nx run aiao-desktop-web:lint --output-style=static`、`pnpm nx run aiao-desktop-e2e:lint --output-style=static`、`pnpm nx run aiao-desktop-web:typecheck --output-style=static`：全部通过。
- `pnpm nx run aiao-desktop-web:build --output-style=static`：正式构建通过。Angular 仅提示初始 bundle 超出既有预算 45.78 kB。
- `pnpm nx run aiao-desktop-e2e:e2e --output-style=static -- --group=file-management`：文件管理组通过，包含 `trashShortcutMovesItem` 和 `emptyTrashRequiresConfirmation`。
- `pnpm nx run aiao-desktop-e2e:e2e --output-style=static -- --group=applications-protection`：预装应用保护组通过，包含 `emptyTrashCannotRemovePackage` 和 `trashArtworkReflectsContents`。

完整 web 单测首次并发运行受测试环境缺少 Web Locks 影响，`DesktopData` 相关用例失败；按仓库约定串行复跑废纸篓相关测试通过。该环境失败不涉及废纸篓业务断言。

## 2026-11-18：Settings 分区搜索（ADESK-US-127）

ADESK-US-127 自动验收完成：Settings 本地分区支持按名称搜索，空结果和清空恢复可用，点击结果后右侧标题与面板跟随选择。各面板完整系统 API、远程账号、权限中心和跨设备同步仍未接入。

- `pnpm nx run aiao-desktop-web:test -- --coverage.enabled=false --run src/app/apps/settings/settings-data.spec.ts`：Settings 搜索模型 3 条用例通过。
- `pnpm nx run aiao-desktop-web:typecheck` 和 `pnpm nx run aiao-desktop-e2e:lint`：通过。
- `pnpm nx run aiao-desktop-e2e:e2e --args='--group=settings-workflow --parallel=1 --report=../../requirements/evidence/2026-11-17/aiao-settings-workflow-green.json'`：5 项全绿，`initialSections`、`searchesBySection`、`emptySearch`、`clearsSearch` 和 `sectionFollowsSelection` 均为 `true`，无页面错误；报告见[证据](evidence/2026-11-17/aiao-settings-workflow-green.json)。

本次 E2E target 依赖任务已完成生产构建；本轮未发布。

- 最终无警告生产构建上的三组搜索回归：`pnpm nx run aiao-desktop-e2e:e2e --args='--group=stocks-workflow --group=fontbook-workflow --group=settings-workflow --parallel=1 --report=../../requirements/evidence/2026-11-17/aiao-search-workflows-final.json'`，17 项全部通过，报告见[证据](evidence/2026-11-17/aiao-search-workflows-final.json)。

## 2026-11-18：Font Book 字体族搜索（ADESK-US-126）

ADESK-US-126 自动验收完成：Font Book 本地字体族支持按名称搜索，空结果和清空恢复可用，筛选后详情标题与示例文字跟随当前字体。系统字体安装、删除和冲突管理仍未接入。

- `pnpm nx run aiao-desktop-web:test -- --coverage.enabled=false --run src/app/apps/font-book/font-book-data.spec.ts`：Font Book 搜索模型 3 条用例通过。
- `pnpm nx run aiao-desktop-web:typecheck` 和 `pnpm nx run aiao-desktop-e2e:lint`：通过。
- `pnpm nx run aiao-desktop-e2e:e2e --args='--group=fontbook-workflow --parallel=1 --report=../../requirements/evidence/2026-11-17/aiao-fontbook-workflow-green.json'`：5 项全绿，`initialFamilies`、`searchesByFamily`、`emptySearch`、`clearsSearch` 和 `detailFollowsSelection` 均为 `true`，无页面错误；报告见[证据](evidence/2026-11-17/aiao-fontbook-workflow-green.json)。

本次 E2E target 依赖任务已完成生产构建；本轮未发布。

## 2026-11-18：Stocks 本地搜索与演示数据声明（ADESK-US-125）

ADESK-US-125 自动验收完成：Stocks 本地自选股支持按代码或公司名搜索，空结果和清空恢复可用，筛选后详情跟随当前股票；页面明确显示 `Demo data · No live market feed`，推算的 Open、High、Low 标为 demo。实时行情、交易和远程同步仍未接入。

- `pnpm nx run aiao-desktop-web:test -- --coverage.enabled=false --run src/app/apps/stocks/stocks-data.spec.ts`：Stocks 搜索模型 3 条用例通过。
- `pnpm nx run aiao-desktop-web:typecheck`、`pnpm nx run aiao-desktop-web:lint` 和 `pnpm nx run aiao-desktop-e2e:lint`：全部通过。
- `pnpm nx run aiao-desktop-e2e:e2e --args='--group=stocks-workflow --parallel=1 --report=../../requirements/evidence/2026-11-17/aiao-stocks-workflow-green.json'`：7 项全绿，`initialWatchlist`、`searchesBySymbol`、`searchesByCompany`、`emptySearch`、`clearsSearch`、`detailFollowsSelection` 和 `declaresDemoData` 均为 `true`，无页面错误；报告见[证据](evidence/2026-11-17/aiao-stocks-workflow-green.json)。

本次 E2E target 依赖任务已完成生产构建；本轮未发布。

## 2026-11-18：Freeform 笔迹保存与失败保护（ADESK-US-124）

ADESK-US-124 自动验收完成：Freeform 画笔输入真实写入 SQLite；INSERT 失败时错误可见且失败笔迹保留，Retry 可恢复写入；DELETE 失败时原画板保留，Retry 可恢复清空；刷新后已保存笔迹继续存在。

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --coverage.enabled=false src/app/apps/freeform/freeform-ink.spec.ts --output-style=static`：Freeform 笔迹状态单测通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:typecheck --output-style=static`、`NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:lint --output-style=static` 和 `NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:lint --output-style=static`：全部通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:build --configuration=production --output-style=static`：正式构建通过。
- `E2E_TRACE=1 NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --group=freeform-workflow --parallel=1 --report=/tmp/aiao-freeform-workflow-green.json --output-style=static`：6 项全绿，`strokePersists`、`failedInsertKeepsStroke`、`retryPersistsStroke`、`failedClearKeepsStrokes`、`retryClearsStrokes` 和 `survivesReload` 均为 `true`，无页面错误；归档报告见 [aiao-freeform-workflow-green.json](evidence/2026-11-17/aiao-freeform-workflow-green.json)。

本地 Freeform 单画板范围已关闭；橡皮擦、选区、撤销/重做、图层、协作、导出、云端同步和远程账号仍未接入。

## 2026-11-18：备忘录新建文件夹（ADESK-US-123）

ADESK-US-123 自动验收完成：Notes 支持通过侧栏按钮或 File 菜单新建用户文件夹，目录真实写入 SQLite；选中自定义目录后新建笔记归属正确，重复名称被拒绝，刷新后目录和笔记继续存在；schema 升至 `2026111802`，旧库由 RxDB 补建 `desktop$note_folder`。

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --coverage.enabled=false src/app/apps/notes/notes-model.spec.ts src/app/data/schema-version.spec.ts src/app/data/schema-fingerprint.spec.ts --output-style=static`：模型、schema 和指纹检查通过；随后使用 `UPDATE_SCHEMA_SNAPSHOT=1` 更新实体指纹快照。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:typecheck --output-style=static`、`NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:lint --output-style=static`、`NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:lint --output-style=static` 和生产构建通过。
- `E2E_TRACE=1 NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --group=notes-folders --parallel=1 --report=/tmp/aiao-notes-folders-green.json --output-style=static`：4 项全绿，`folderPersists`、`noteUsesFolder`、`duplicateNameIsRejected` 和 `folderSurvivesReload` 均为 `true`，无页面错误；归档报告见 [证据](evidence/2026-11-17/aiao-notes-folders-green.json)。

## 2026-11-18：提醒事项列表筛选与动态统计（ADESK-US-122）

ADESK-US-122 自动验收完成：Reminders 五个侧栏列表已按本地记录筛选，统计随 SQLite 数据变化，Flag/Unflag 真实持久化，旧库通过 `2026111801` 补齐 `flagged` 字段；远程提醒服务、自定义列表和自然语言日期解析未接入。

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --coverage.enabled=false src/app/apps/reminders/reminders-model.spec.ts src/app/data/schema-version.spec.ts --output-style=static`：34 条用例通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:typecheck --output-style=static`、`NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:lint --output-style=static` 与 `NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:lint --output-style=static`：通过。
- `E2E_TRACE=1 NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --group=reminder-filters --parallel=1 --report=/tmp/aiao-reminder-filters-green.json --output-style=static`：1 组全绿，Today/Scheduled/All/Flagged/Completed 统计与筛选、Flag/Unflag 均通过；归档报告见 [aiao-reminder-filters-green.json](evidence/2026-11-17/aiao-reminder-filters-green.json)。
- 既有 `reminder-drafts` 回归组重新通过，失败草稿、关闭等待、重试、完成状态和键盘持久化仍有证据；本轮未发布。

## 2026-11-18：备忘录置顶与取消置顶（ADESK-US-121）

ADESK-US-121 自动验收完成：Notes 工具栏、File 菜单和右键菜单可切换 Pin/Unpin，状态通过真实 SQLite 持久化，置顶优先排序和 US-116 的冲突保护继续生效；New Folder 已由 US-123 补齐。

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --coverage.enabled=false src/app/apps/notes/*.spec.ts --output-style=static`：23 条用例通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:typecheck --output-style=static`：通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:lint --output-style=static`：通过。
- `E2E_TRACE=1 NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --group=notes-actions --parallel=1 --report=/tmp/aiao-notes-actions-green.json --output-style=static`：1 组全绿，`pinPersists = true`、`unpinPersists = true`，无页面错误；归档报告见 [aiao-notes-actions-green.json](evidence/2026-11-17/aiao-notes-actions-green.json)。

## 2026-11-18：Contacts 搜索与本地编辑流程（ADESK-US-120）

ADESK-US-120 自动验收完成：Contacts 搜索、非法草稿保留、真实 SQLite 创建/更新/删除和编辑冲突保护全部通过；远程联系人账号、电话、消息和邮件发送未接入。

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --coverage.enabled=false src/app/apps/contacts/contacts-model.spec.ts src/app/apps/contacts/contacts-data.spec.ts --output-style=static`：2 个文件、9 条用例通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:typecheck --output-style=static`：通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:lint --output-style=static`：通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:build --configuration=production --output-style=static`：正式构建通过。
- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:lint --output-style=static`：通过。
- `E2E_TRACE=1 NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --group=contacts --report=/tmp/aiao-contacts-green.json --output-style=static`：5 项全绿、无页面错误；归档报告见 [aiao-contacts-green.json](evidence/2026-11-17/aiao-contacts-green.json)。

本地 Contacts 核心编辑范围已关闭；远程通讯录、头像上传、电话、消息、邮件和跨设备同步仍未接入。

## 2026-11-18：Calendar 事件草稿与失败保护（ADESK-US-119）

ADESK-US-119 自动验收完成：严格日期/时间输入、失败创建与更新、关闭等待、重试、并发冲突、Save a Copy、删除失败保护、键盘路径和刷新持久化全部通过；远程日历账号、邀请与同步未接入。

- `NX_NO_CLOUD=true pnpm nx run aiao-desktop-web:test --coverage.enabled=false src/app/apps/calendar/calendar-draft.spec.ts src/app/apps/calendar/calendar-input.spec.ts src/app/services/calendar-records.spec.ts src/app/services/calendar-store.spec.ts --output-style=static`：4 个文件、73 条用例通过，见 [单测日志](evidence/2026-11-17/calendar-unit-green.txt)。
- `E2E_TRACE=1 NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --group=calendar-drafts --report=/tmp/aiao-calendar-drafts-green.json --output-style=static`：11 项全绿，无页面错误，`noViolations = []`；归档报告见 [aiao-calendar-drafts-green.json](evidence/2026-11-17/aiao-calendar-drafts-green.json)。
- `E2E_TRACE=1 NX_NO_CLOUD=true pnpm nx run aiao-desktop-e2e:e2e --group=calendar-drafts,persistence,apps,a11y,shell-interaction,document-workflow --report=/tmp/aiao-calendar-final.json --output-style=static`：6 组全绿，无页面错误；归档报告见 [aiao-calendar-final.json](evidence/2026-11-17/aiao-calendar-final.json)。
- 失败状态截图 [aiao-calendar-failure.png](evidence/2026-11-17/aiao-calendar-failure.png) 已目视检查；本轮未发布。

US-118 本地邮件草稿自动验收完成：真实 Drafts 保存、失败保留、跨页冲突与副本、搜索和分享内容，十五项正式构建检查及关联回归通过；真实邮件收发未接入。见[证据](evidence/2026-11-17/README.md#a06-本地邮件草稿us-118)。

US-117 本地会话草稿保护自动验收完成：逐会话输入、稳定 ID、真实写入失败和关闭等待，十四项浏览器检查与相关回归通过；真实通讯仍未接入。见[证据](evidence/2026-11-17/README.md#a06-本地会话草稿与范围us-117)。

US-116 备忘录编辑保护完成本地自动验收：单测、原覆盖率门槛、lint/typecheck，六组正式构建回归通过，含真实跨页冲突、SQLite 失败与保存副本。详见[原始证据](evidence/2026-11-17/README.md#a06-备忘录保存与编辑保护us-116)。

US-115 提醒事项草稿保护完成本地自动验收：1544 条单测与覆盖率门槛、lint/typecheck，五组正式构建回归通过。真实 INSERT/UPDATE 失败、写锁等待、重试及刷新重开均有[原始证据](evidence/2026-11-17/README.md#a06-提醒事项草稿保护us-115)。未发布，A06 其余应用继续。

## 2026-11-17：完整备份、恢复与中断保障

ADESK-US-111 自动验收完成，schema `2026111702`。备份、故障、旧库与旧构建升级共 58 项通过；相关文档、宿主、无障碍、多页和窗口回归通过，Finder 一次超时单独复验 15 项通过。web 1441 条与原覆盖率门槛、lint/typecheck/需求检查通过；公共 sqlite-wasm 的 1086 条在关闭浏览器文件并发后完整通过。范围、命令、失败和复验原始日志见[证据 A03](evidence/2026-11-17/README.md#a03-完整备份恢复与存储健康adesk-us-111)。本次未部署；下文早期范围限制保留为当时结论。

## 2026-11-17：Finder 文件管理与废纸篓恢复

ADESK-US-110 自动验收完成：15 项文件管理检查、对话框键盘与 axe、六组关联回归、真实旧构建升级，以及 1390 条单测和全部原覆盖率门槛通过。schema 从 `2026111301` 升到 `2026111701`，记录废纸篓原位置；导入每批上限 256 MiB。命令、源状态、真实产物和失败过程见[本轮证据](evidence/2026-11-17/README.md#a02-finder-文件管理adesk-us-110)。尚未发布，完整备份恢复继续按 A03 推进。

## 2026-11-17：文档保存与未保存内容保护

ADESK-US-109 自动验收完成：15 项文档浏览器检查、30 项跨页检查（五轮并发）、1375 条单测和覆盖率门槛、lint/typecheck 通过。新建保存、另存后刷新恢复、冲突保留草稿、整批关闭和重启取消均有证据；命令、提交基线、环境与原始结果见[本轮证据](evidence/2026-11-17/README.md)。尚未发布，自动完成计划的其他任务仍在继续。

## 2026-11-16：Bun 与 Python 终端交互补齐

修复 Python REPL 未恢复项目目录与 pip 包、`input()` 只读到首字符，以及 Bun `-e` 无法 `require()` 已安装依赖的问题。REPL 复用脚本会话并回写文件，Bun eval 从项目目录解析模块；worker 缓存参数更新到 4。

正式构建上 `terminal-runtimes`、`terminal-packages` 与 `disk-terminal` 三组共 58 项检查通过，无页面错误；运行时脚本 20 条测试与产品 / e2e 的 lint、脚本门禁通过。范围、修复前失败与最终报告见[本轮证据](evidence/2026-11-16/README.md)。本轮未发布线上。

## 2026-11-15：Python 与终端运行时补齐

已接入 Python 3.14 / pip、72 个固定 Python wheel、Ruff、TypeScript 7 和 SQLite 的同源资源。`terminal-runtimes` 在全新浏览器上下文、外网阻断的正式构建上通过全部 22 项：脚本与桌面文件、pip 安装与跨进程导入、科学计算与常用库、质量工具、退出码、顶层 await、TypeScript 编译、Bun 和两个 SQLite 模块。结果见[运行时报告](evidence/2026-11-15/terminal-runtimes.json)。

固定版本 SDK 补丁修复宿主资源路由、Ruff 模块导入、Pyodide 异步执行的 SystemExit 和 pip 的假成功；普通 VM 端口路由与 pip 失败路径有回归测试。资源脚本 16 条测试通过，行/函数覆盖率 100%、分支 96.39%；发布检查逐文件验证全部运行时资源。范围与边界见[终端资源说明](../scripts/vivari/README.md)，失败过程与最终门禁见[本轮证据](evidence/2026-11-15/README.md)。本轮没有发布线上。

完整产品 `verify` 退出码为 0，58 个任务成功（24 个本地缓存命中），总耗时 7 分 48 秒；完整 Chromium 冒烟 26 组全部通过（412.2 秒），另有 1 组夹具自检通过。前端 92 个测试文件、1,348 条用例、类型检查、lint、构建与密钥扫描全部通过。见[最终校验日志](evidence/2026-11-15/verify-runtimes-green.txt)。

## 2026-11-15：终端包管理器资源补齐

修复 Node 能启动、npm 因 `/vendor/npm-pack.bin` 漏部署而无法首次加载的问题。资源按 Vivari 1.3.0 上游固定版本与源包 SHA-512 生成，构建和开发共用前置任务；发布检查拒绝资源缺失、HTML、损坏包和错误版本。

`aiao-desktop:runtime-test:coverage` 通过，脚本行覆盖率 92.71%、分支 91.43%、函数 90%；`aiao-desktop:deploy-test` 通过。Chromium 全新上下文中，npm/npx、pnpm、Yarn、Corepack 的加载与版本查询、npm 安装固定 registry 依赖、Node 执行安装后模块均通过。Yarn 使用 `yarn versions --json`；`yarn --version` 的上游退出日志问题保留。测试 registry 由夹具拦截，不证明任意真实 registry 或第三方依赖都兼容。

前端单测 92 个文件、1,348 条用例与完整浏览器冒烟 25 组通过。首轮 `verify` 唯一失败是旧开发配置断言未包含新增的 vendor 前置任务；同步断言后单独复跑 `dev-test` 通过，未重复运行已通过的完整浏览器套件。

命令和正式构建浏览器报告见[本轮证据](evidence/2026-11-15/README.md)。本轮没有发布线上。

## 2026-11-15 当前结论

本轮只验收桌面Chrome（[D-19](decisions.md#d-19只验收桌面-chrome)）。当前21条Done、1条In Review；两项回溯基线例外已按[D-20](decisions.md#d-20接受两项回溯基线例外并批准本次正式发布)接受，正式发布及线上复验已完成，真实物理键盘已完成逐项记录，当前只剩 VoiceOver 一项 AC，用户于 2026-11-15 指示延期至后续验收，见[延期记录](evidence/2026-11-15/voiceover-deferral.json)。

本轮覆盖全部22个已立项故事，不包含尚未立项的后续方向。故事YAML是状态真相源：21条Done、1条In Review。实现、AC验收、依赖关闭和生产发布分别记录；不能把已有源码写成尚未实现，也不能因本地通过就声称已经发布。

每份证据保留实际执行时的SHA与工作区状态，后续源码变更及试验撤回也按对应报告追溯；环境为Apple M1 Max、Darwin 27.2.0 arm64、Node 26.12.0、pnpm 12.16.1。逐项检查、浏览器版本、产物摘要和命令见[证据索引](evidence/2026-11-14/README.md)。全部自动化完成后的最终汇总保留在同目录，不修改历史记录中的测量口径。

最终执行 `NX_NO_CLOUD=true pnpm nx run aiao-desktop:verify --skip-nx-cache --parallel=2 --output-style=static`，含根目标在内56个任务全部通过，退出码0，命令包装器实测347.906秒。web 92个测试文件/1348个用例与e2e脚本53个用例通过；默认Chromium 24组、479项检查全部通过，301.4秒。原始输出见[本轮聚合日志](evidence/2026-11-14/verify-browser-support-3.txt)和[元数据](evidence/2026-11-14/verify-browser-support-3-metadata.json)，[Chromium检查对象](evidence/2026-11-14/chromium-browser-support-verify.json)从该日志原样提取，不伪造日志未输出的逐组outcomes。首次聚合的懒加载夹具异常和修复见[完整记录](evidence/2026-11-14/browser-support.md)，失败日志保留。

[本轮覆盖率](evidence/2026-11-14/coverage-summary-browser-support.json)：语句98.61%、行99.31%、函数98.82%、分支95.35%，统计范围内逐文件行/语句均超过80%。本地验证不代替远端CI、历史流程评审、人工验收或本次正式发布。故事与剩余AC的机器视图见[收尾汇总](evidence/2026-11-14/closeout-summary.json)。

| 需求   | 已取得的证据                                                                                                                         | 剩余关闭条件                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| US-006 | 逐文件行/语句80%门槛、正常覆盖率和负向失败；verify与CI test接线                                                                      | 本地聚合门禁已通过；未触发远端流水线或合并        |
| US-007 | 外网清单、说明页、Safari发送提示、源码主机扫描正反例；external-content正式构建检查                                                   | 无独立人工验收项                                  |
| US-008 | 检查组和夹具自检；原七组键集合对照；独占调度中位数0.77004倍；GPU三轮                                                                 | D-20已接受流程例外；首次拆分1.10543倍失败报告保留 |
| US-106 | 真实旧生产部署建库→同Origin切换当前产物，用户文件正文等数据完整；缺表、连续升级、中断、降级和旧页拒写                                | 依赖已关闭；B0之前旧部署不可作为新库的回滚目标    |
| US-205 | Applications、投影升级/下线、Finder与终端保护、Dock固定/运行态/排序/拖放及键盘等效操作                                               | 依赖已关闭，故事Done                              |
| US-206 | 运行时与种子懒加载、统一能力、生命周期、权限、文件面板及凭证版本检查；initial体积回溯对照通过                                        | D-20已接受流程例外，全部硬依赖已关闭              |
| US-104 | 布局、层叠、路径、最小化、按需内容、视口和多页隔离                                                                                   | 依赖已关闭，故事Done                              |
| US-105 | 并发写安全、三页收敛、文件/设置/备忘录、终端独立、目标消失后的失败                                                                   | 依赖已关闭，故事Done                              |
| US-107 | shell-interaction、正式构建检查及[九组真实键盘与界面入口人工记录](evidence/2026-11-14/manual-chrome-acceptance.md)；原始事件单独保留 | 已关闭；目标组合未送达的边界已同步能力矩阵        |
| US-108 | ARIA 树、纯键盘流程、焦点交接；动画中还原的确定性红绿回归                                                                            | VoiceOver V01～V14 按用户要求延期，AC#6 未验收    |
| US-005 | Chrome/Chromium两轮24组、479项全过，窄屏与触屏仿真通过；浏览器范围按D-19收敛                                                         | AC与全部硬依赖已关闭，故事Done                    |
| US-004 | 域名绑定及两入口只读核对；实际Chrome中同站项目与已有GitHub登录对照；真实Aiao Code两种组合验收                                        | 本次上传、两个入口及后续95文件复验完成，故事Done  |

### 本轮发现并修复的回归

关闭和最小化开始时立即交接焦点，动画收尾不抢走后来打开的窗口焦点；已保留窗口管理单测红绿记录。随后固定最小化动画在中途，证明Dock还原请求被busy吞掉，再允许还原中断最小化并清理旧onfinish。`a11y`、`window-layout`、`host-filesystem`三组并发的[绿报告](evidence/2026-11-14/animation-restore-green.json)全部通过。

文件面板在输入前等待可见及初始焦点，覆盖确认退出后等待保存输入框重新取得焦点。完整运行曾把目录列表活查询滞后时的安全拒写误当成Esc失败；[确定性红报告](evidence/2026-11-14/file-panel-list-red.json)显示存储层正确返回FILE_CHANGED且磁盘保留原文。现单独检查滞后列表绝不覆盖，再等文件行可见后验证覆盖确认；[三组并发绿报告](evidence/2026-11-14/file-panel-list-green.json)与两个非默认引擎的定向复验通过，原有键盘断言未放宽。

启动台Enter误用尚未刷新的旧网格，已用当前筛选数据修复；FaceTime的[确定性红](evidence/2026-11-14/app-search-enter-red.json)与[三组并发绿](evidence/2026-11-14/app-search-enter-green.json)保留。随后补齐Dock点击Maps后的开窗前置条件、Spotlight读取AX树前的结果与选中状态等待；[定向报告](evidence/2026-11-14/dock-a11y-state-green.json)全部通过。完整运行中的失败报告在证据索引独立保留。

冒烟与线上Aiao Code报告曾从e2e子目录用相对路径采集git status，导致changes为空；本轮修为仓库顶层路径。早期报告的空changes字段不证明工作区干净，其SHA、实际产物摘要和本台账的workspace标记一起使用，不回写伪造历史字段。

### 真实线上边界

发布前的真实旧生产部署为 `d650c06f-2ad5-4c8c-9345-a5b8a30be1e9`，Cloudflare记录Source `bcfaa45`不保证当时无工作区修改。升级验收只在独立浏览器上下文里用网络加载旧部署，再在同一HTTPS Origin路由到当前本地产物；该历史升级测量没有发布或修改线上资源。

同站项目与已有登录已在用户实际Chrome配置中核对，使用唯一验收项目并恢复原项目；记录已脱敏，未执行登录/OAuth。该结论不表示两个桌面Origin的数据共享。

双域名隔离验收通过真实终端复制创建用户文件并读回正文：新Origin没有旧Origin的用户文件、文件夹或备忘录；返回旧Origin后用户文件正文、文件夹、备忘录与设置完整。抽取共享文件操作后再次执行，9项全部通过，见[最终双域名报告](evidence/2026-11-14/domain-storage-final.json)。此前旧部署覆盖种子文件及终端写入产生的 `Storage file meta not found` 两份失败报告保留；复制路径通过不表示旧部署缺陷已修，该历史报告不作为本次发布证据；本次发布后的新结果见下方。

### 本次正式发布与线上复验

[D-20](decisions.md#d-20接受两项回溯基线例外并批准本次正式发布)授权后，已上传生产部署 `b093f8b2-9bc7-492c-9a8b-1928f8397ada`，源提交 `b6827b105`，产品源码未在本轮改变。入口SHA256为 `2f142ced7f1617a3463d1c008c5e0f8b5836934b8d4bf16b5df2248fa6ec873c`。

[原始发布日志](evidence/2026-11-14/release-production.txt)与[元数据](evidence/2026-11-14/release-production-metadata.json)保留退出码1：上传成功，两个生产入口核对通过，独有部署地址的5个文件下载超时。随后对同一部署进行[只读逐文件复验](evidence/2026-11-14/release-curl-reconciliation.json)，95个公开文件的长度、SHA256与跨源隔离响应头全部通过，没有重复上传；97个产物中的`_headers`和`_redirects`由托管消费，不作为公开文件下载。原失败没有改写成命令通过。

[两个生产入口](evidence/2026-11-14/release-entrypoints.json)均为200、无重定向、入口字节与候选产物一致。[双域名存储隔离](evidence/2026-11-14/release-domain-storage.json)9项及[真实线上Aiao Code](evidence/2026-11-14/release-aiao-code.json)9项通过，页面错误集合为空。

[本机Google Chrome入口核对](evidence/2026-11-14/release-chrome-entry-provenance.json)使用Chrome 157.0.8103.52、全新临时配置，确认Finder可见与跨源隔离成立。自定义域名对浏览器响应额外插入367字符、指向`static.cloudflareinsights.com`的模块脚本，原构建字符未删除、主模块未变；因此浏览器入口摘要为`a23d249747af4e6cfc0cdb8604d570324c1f27dbeaca8134bf34bfd029fc85fc`。该差异有原始响应的前后公共片段长度、额外脚本地址与摘要，不凭“运行正常”推断二者逐字节相同。本次产物、部署与剩余人工项见[发布收尾记录](evidence/2026-11-14/release-closeout.json)。

### 尚未证明

- US-008 #10与US-206 #7的实现前流程缺失已按[D-20](decisions.md#d-20接受两项回溯基线例外并批准本次正式发布)接受一次例外；回溯测量仍只描述实际2026-11-14的测量，不改写历史。
- US-107 #8 已由用户物理按键并逐项记录完成，未收到目标组合的情况与人工确认的替代入口分别保留；US-108 #6 仍需 VoiceOver V01～V14 的真实逐步播报。先前检查时 VoiceOver 未运行，启动超时没有产生验收结果，当前开启状态仍待用户确认；操作清单不是实测记录。
- 用户明确要求“只验收 chrome 就够了”，已在[D-19](decisions.md#d-19只验收桌面-chrome)记录并同步US-005、能力矩阵与README。Chrome/Chromium两轮完整报告各479项通过；Safari、Firefox、WebKit的[历史复验](evidence/2026-11-14/browser-support.md)与未完成观察保留，不再构成本轮必验阻塞。US-005的AC与全部硬依赖已关闭。
- 本次生产部署已上传并完成后续线上复验。当前版本写入schema 2026111301；B0之前旧部署不具备降级保护，升级后不能回滚到它。原命令打印的旧部署回滚提示不能据此当作可用的数据回滚点。
- 配额耗尽、OPFS完全不可用、抹掉中断、数据导出导入、完整离线、真实移动端仍不在本轮已立项交付的证明范围。已验收的目标删除/改名/抹掉后保存失败，不代表这些其他失败路径也已验证。

[Safari 再次游戏检查](evidence/2026-11-14/safari-game-probe.json)是范围收敛前的历史观察：未确认的输入、锁定、错误集合或根因没有改写为通过。浏览器范围以[范围调整记录](evidence/2026-11-14/chrome-only-scope.json)为准；D-20之后的当前待关闭AC以[需求汇总](evidence/2026-11-14/closeout-summary.json)为准。

## 2026-11-12～13 历史证据

以下记录保留原始日期、命令与数字，用于追溯既有Done故事；当前实现与验收以2026-11-14记录为准。早期行没有完整提交信息的，不追补假定SHA。

## 结构门禁与构建

| 故事与 AC       | 验证层级    | 入口                                                                                                                                       | 当前结论                                                                                                                            |
| --------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| ADESK-US-001 #1 | 文档 / 夹具 | `aiao-desktop:requirements-test`、`aiao-desktop:requirements-check`；[check-requirements.spec.mjs](../scripts/check-requirements.spec.mjs) | 通过：当前目录通过门禁；夹具覆盖 ADESK 前缀、仓库根的平台引用、拒绝 `DESKTOP` 与其他产品前缀、Done 故事的 AC、失效链接              |
| ADESK-US-001 #2 | Nx 项目发现 | `pnpm nx show project aiao-desktop`、`aiao-desktop-web`、`aiao-desktop-e2e`                                                                | 通过：root 分别为 `aiao-desktop`、`aiao-desktop/apps/web`、`aiao-desktop/apps/e2e`，tags 与 targets 可读                            |
| ADESK-US-001 #3 | 检索 / 构建 | `git grep` 旧目录与旧项目名；`aiao-desktop-web:build`                                                                                      | 通过：无残留引用；产物在 `dist/aiao-desktop/apps/web`，初始包 1.09 MB（传输约 256 kB）                                              |
| ADESK-US-001 #4 | 依赖图      | `pnpm nx graph --file=<json>`；检索 e2e 源码的导入                                                                                         | 通过：产品内只有产品根 → web、产品根 → e2e、e2e → web 三条隐式依赖；web 没有产品内依赖；e2e 只导入 Node 内置模块与 `playwright`     |
| ADESK-US-001 #5 | affected    | `pnpm nx show projects --affected --files=<file>`                                                                                          | 通过：改 `aiao-desktop/apps/web/src/main.ts` 列出 web、e2e 与产品根；改 `aiao-desktop/requirements/roadmap.md` 只列产品根           |
| ADESK-US-001 #6 | 安全门禁    | [check-web-secrets.spec.mjs](../scripts/check-web-secrets.spec.mjs)；`aiao-desktop:audit-secrets`                                          | 通过：夹具覆盖五类密钥形状、不回显取值、跳过二进制文件、产物目录缺失时失败；真实产物 10 个文本文件无命中                            |
| ADESK-US-001 #7 | 聚合门禁    | `pnpm nx run aiao-desktop:verify --skip-nx-cache`                                                                                          | 通过：2026-11-13 连同依赖共 51 个任务（web 引入平台包后多了上游的类型检查与构建），约 74 s                                          |
| ADESK-US-001 #8 | CI 接入     | `pnpm nx show projects --withTarget=e2e`（以及 `test`、`audit-secrets`、`lint`、`typecheck`、`build`）；按 CI 测试 lane 的步骤本地复跑     | 通过：e2e 在 `e2e`；产品根在 `test` 与 `audit-secrets`；web 在 `lint`、`typecheck`、`build`；带覆盖率参数跑产品根的 `test` 照常通过 |

## 本地开发入口

| 故事与 AC               | 验证层级                            | 入口                                                                                                                 | 当前结论                                                                                                                                                              |
| ----------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADESK-US-002 #1、#2、#9 | 本机实跑                            | `AIAO_DEV_OPEN=false pnpm nx dev aiao-desktop --output-style=stream`；运行中再跑 `dev-ports`；停止后用 `lsof` 查端口 | 通过：四个任务按序就绪，4410 返回 200，导航页可用；端口检查报出 Web 开发服务器与开发导航两处占用后失败；停止后三个端口全部释放                                        |
| ADESK-US-002 #3～#8     | 浏览器（Chromium 驱动导航页）/ HTTP | 导航页、`/status.json` 与 `serve-static`                                                                             | 通过：两种状态（预览未启动 / 已启动）的徽标正确；复制按钮写入剪贴板；开发服务器上 `crossOriginIsolated` 为 true；403 / 405 / 404 与响应头符合预期；390 宽没有横向滚动 |
| ADESK-US-002 #10        | Node 测试                           | `aiao-desktop:dev-test`（[services.spec.mjs](../scripts/dev/services.spec.mjs) 等 4 个文件）                         | 通过                                                                                                                                                                  |

## 单元测试

| 故事与 AC    | 验证层级  | 入口                                                                                              | 当前结论                                                                                                                                                                                                                                                                            |
| ------------ | --------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADESK-US-102 | Node 单测 | `aiao-desktop-web:test`（`vitest.config.mts`，Node 环境）                                         | 通过：覆盖路径与种类、目录树组装、内置磁盘与文件格式（PDF 读回、WAV、占位文件头、Info.plist）、卷的首次复制 / 保留 / 抹掉、终端同步的差异与双向同步（内存磁盘加假虚拟机）、对已安装 `@vivari/core` 的 sh 打补丁后在宿主 Node 上实跑、补充命令在临时目录里实跑，以及各应用的数据转换 |
| ADESK-US-103 | Node 单测 | [saltline.spec.ts](../apps/web/src/app/apps/saltline/saltline.spec.ts)（`aiao-desktop-web:test`） | 通过（2026-11-13）：登记为单窗口内置应用且在启动台里；入口是相对地址，与桌面同源；入口文件随构建发布，`<title>` 就是登记名；游戏不引用外部脚本、样式与媒体。登记表的内置应用数由 `desktop-apps.spec.ts` 断言                                                                        |

## 浏览器冒烟

| 故事与 AC           | 验证层级                                                                                          | 入口                                                             | 当前结论                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ADESK-US-101 #1～11 | 浏览器：Chromium 无头、正式构建、视口 1440×900、外网请求全部拦截                                  | `aiao-desktop-e2e:e2e`（[smoke.mjs](../apps/e2e/src/smoke.mjs)） | 通过：输出 JSON 的全部检查项为 true，`unopened` 为空，没有页面错误；冒烟约 26 s                                                                                                            |
| ADESK-US-102 #1～14 | 浏览器：同上，全新浏览器配置（OPFS 为空，首次打开写入内置内容），中途刷新一次                     | `aiao-desktop-e2e:e2e`（同一个脚本，接在 US-101 的检查之后）     | 通过（2026-11-13）：`diskState` 13 项与 `persistence` 6 项全部为 true，没有页面错误；整份冒烟约 43 s                                                                                       |
| ADESK-US-103 #1～#8 | 浏览器：同上；#1～#7 用替身页顶替 `/saltline.html`，#8 换回真游戏（无头 Chromium 只有软件 WebGL） | `aiao-desktop-e2e:e2e` 的 `game` 检查组                          | 通过（2026-11-13）：`game` 13 项全部为 true，`unopened` 为空，没有页面错误；真游戏约 40 s 启动到标题画面，整份冒烟约 115 s。首轮暴露启动台的延时聚焦会抢走新窗口的焦点，修复后连跑两轮通过 |
| ADESK-US-103 #9     | 浏览器：本机 Chrome 157（Apple M1 Max，ANGLE Metal）、正式构建，脚本驱动                          | 从启动台打开游戏 → 开始行动 → 点击画面 → Esc → 最小化            | 通过（2026-11-13）：15.7 s 到标题画面（画质 high）；指针锁定生效、约 60 帧每秒，Esc 后暂停；游戏开着时从 Dock 打开计算器 65 ms；最小化后游戏循环仍每秒 60 帧（已知限制，见 D-15）          |

## 应用体系与集成应用

| 故事与 AC                                 | 验证层级                                                                                  | 入口                                                                                                                                                                     | 当前结论                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ADESK-US-201 #1～#3                       | Node 单测                                                                                 | `aiao-desktop-web:test`（[desktop-apps.spec.ts](../apps/web/src/app/services/desktop-apps.spec.ts)）                                                                     | 通过：真实登记表合规（系统入口、内置应用与集成应用各就各位，数量由单测断言）；14 种不合规登记逐项报出应用与字段；允许来源只有 `https://vscode.aiao.io`                                                                                                                                                                                                                                                                                                                                                                   |
| ADESK-US-202 #9（其余失败原因）           | Node 单测                                                                                 | [web-app-failure.spec.ts](../apps/web/src/app/apps/web-app/web-app-failure.spec.ts)                                                                                      | 通过：加载失败、超时、应用自报、整页导航与其他错误的文案；只有运行中的失败交给窗口显示                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Orbit 的 `focus()` 与加载后未握手即失败   | 浏览器单测（Chromium）                                                                    | `orbit:test`（[runtime.browser.spec.ts](../../packages/orbit/src/__tests__/runtime.browser.spec.ts)）                                                                    | 通过：5 个文件、46 个用例；入口 404 时 3 秒宽限后以 `LOAD_ERROR` 失败，不等 60 秒就绪时限                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ADESK-US-201 #4～#7、ADESK-US-202 #1～#10 | 浏览器冒烟：Chromium 无头、正式构建、外网全部拦截，替身应用顶替 `https://vscode.aiao.io/` | `aiao-desktop-e2e:e2e`（[smoke.mjs](../apps/e2e/src/smoke.mjs) 的 `integratedApp` 检查组）                                                                               | 通过：`integratedApp` 25 项全部为 true，`everyAppOpens` 的 `unopened` 为空，没有页面错误；整份冒烟约 60 s。缩放检查做过反证：不给 iframe 设 `pointer-events: none`，指针一进 iframe 就丢了跟踪                                                                                                                                                                                                                                                                                                                           |
| ADESK-US-203 #1～#6                       | 浏览器（Chromium 无头）、桌面正式构建、真实网络                                           | `aiao-desktop-e2e:verify-aiao-code`（[verify-aiao-code.mjs](../apps/e2e/src/verify-aiao-code.mjs)）                                                                      | 通过：发布前用 `--vscode-dist` 指向带握手与 CORP 的本地产物，6 项全过；当时的线上版本缺 CORP，窗口按预期显示「vscode.aiao.io didn’t connect」。Aiao Code 发布（Pages 部署 `408194ed`，源 `4e9de996`）后对线上重跑，6 项全过：就绪 3.3 s，WebContainer 终端 5.4 s 运行，重开 1.4 s，桌面与应用都没有错误。线上入口带恰好一个 `Cross-Origin-Resource-Policy: cross-origin`，`/ngsw.json` 与本地产物逐项一致；发布前访问过的浏览器目录里旧 Service Worker 先降级放行到网络（页面已跑新版），约 40 s 后装好新版本恢复 NORMAL |
| ADESK-US-203 Dock 图标                    | 2026-11-20，基于 `a458373de` 的工作区，macOS 15.7.9，Chromium 158.0.8127.18 无头          | `pnpm nx run aiao-desktop-e2e:e2e --args='--group=shell --group=applications'`                                                                                           | `shell.fileBackedIcons` 通过。正式产物 `dist/aiao-desktop/apps/web/browser` 的 Dock 从独立 PNG 加载并解码出 256 × 256 的 Aiao Code 图标。                                                                                                                                                                                                                                                                                                                                                                                |
| ADESK-US-204 #1～#6                       | 浏览器冒烟：同上，替身分标准与透明两种                                                    | `aiao-desktop-e2e:e2e` 的 `transparentWindow` 检查组与 `integratedApp.standardKeepsChrome`                                                                               | 通过：`transparentWindow` 10 项全部为 true；拖动层盖住替身标题栏空白、挖掉按钮；双击与绿色按钮切换缩放；前台状态推到应用                                                                                                                                                                                                                                                                                                                                                                                                 |
| ADESK-US-204 #7、#8                       | Node 单测与浏览器单测（Chromium）                                                         | `orbit:test`（[window.spec.ts](../../packages/orbit/src/__tests__/window.spec.ts)、[window.browser.spec.ts](../../packages/orbit/src/__tests__/window.browser.spec.ts)） | 通过：7 个文件、57 个用例；标准窗口隐藏装饰被拒、参数校验；真实 iframe 里拖动区挖掉按钮，布局变化重报，停止时清空                                                                                                                                                                                                                                                                                                                                                                                                        |
| ADESK-US-204 #9、#10                      | 浏览器（Chromium 无头）、桌面正式构建、本地产物与线上 vscode.aiao.io                      | `aiao-desktop-e2e:verify-aiao-code --vscode-dist=…`                                                                                                                      | 通过：发布前对本地产物 9 项全过（就绪 0.5 s、终端 3.6 s、重开 1.1 s）；Aiao Code 发布（Pages 部署 `22477575`）后对线上 9 项全过（就绪 2.9 s、终端 4.5 s、重开 1.9 s），桌面标题栏收起，Aiao Code 自绘红黄绿                                                                                                                                                                                                                                                                                                              |

## 发布

| 故事与 AC               | 验证层级                                                     | 入口                                                                                                                                                                                                                                                                   | 当前结论                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADESK-US-003 #1         | Node 单测 + 本地 Pages 模拟                                  | `aiao-desktop:deploy-test`（[config.spec.mjs](../scripts/deploy/config.spec.mjs)、[dist-check.spec.mjs](../scripts/deploy/dist-check.spec.mjs)）；`wrangler pages dev` 托管正式构建（与线上同一份资源服务代码）                                                        | 通过：随构建发布的 `_headers` 与发布配置一致；模拟下 `/` 与 `.wasm` 带 COOP / COEP，`.wasm` 是 `application/wasm`；`/saltline.html` 加 `_redirects` 后直接 200（不加是 308 到 `/saltline`）；不存在的路径回 `index.html` 且 200，所以线上对账比字节                                                                                                                                                                        |
| ADESK-US-003 #2、#3、#9 | Node 单测 + 本机实跑                                         | `aiao-desktop:deploy-test`（[dist-check.spec.mjs](../scripts/deploy/dist-check.spec.mjs)、[deploy.spec.mjs](../scripts/deploy/deploy.spec.mjs)）；`pnpm nx run aiao-desktop:deploy --dry-run`                                                                          | 通过：deploy-test 41 个用例，随产品根的 `test` 与 `verify` 运行；dry-run 经 Nx 转发参数，20 个文件 13.0 MB，只打印将执行的命令                                                                                                                                                                                                                                                                                             |
| ADESK-US-003 #4、#6、#7 | 真实 Cloudflare 账号：本机 wrangler OAuth 登录（账号 Jimmy） | `pnpm nx run aiao-desktop:deploy`（2026-11-13 首次）                                                                                                                                                                                                                   | 通过：新建项目 `aiao-desktop`（先用一次性的 scratch 项目实测 `--force` 与结构化输出，用完删除），上传 18 个文件，部署 `b79247e9`；生产地址入口页一致，但部署地址当时 TLS 握手失败（子域名证书未签发，用 curl 对照老项目的同类地址确认不是本机网络问题），由此加了「先等地址连得上」；之后重跑，部署 `467bbfe5` 的 18 个文件逐字节一致且均带 COOP / COEP                                                                    |
| ADESK-US-003 #5         | 同上                                                         | 第二次 `deploy`                                                                                                                                                                                                                                                        | 通过：识别出已存在的项目，打印上一版生产部署 `b79247e9`（源 `bcfaa45`）；没有文件重新上传（18 个已存在）；整条命令约 25 s（构建与密钥扫描命中缓存）                                                                                                                                                                                                                                                                        |
| ADESK-US-003 #8         | 同上                                                         | `deploy --preview`                                                                                                                                                                                                                                                     | 通过：Preview 部署 `18c9bffa`，别名 `preview.aiao-desktop.pages.dev` 入口页一致；生产部署列表的最新一条仍是 `467bbfe5`                                                                                                                                                                                                                                                                                                     |
| ADESK-US-003 #10        | 浏览器（Chromium 无头）、线上桌面加线上 vscode.aiao.io       | `aiao-desktop-e2e:verify-aiao-code --desktop-url=https://aiao-desktop.pages.dev`                                                                                                                                                                                       | 通过：9 项全过，就绪 1.9 s、终端 2.9 s、关闭后重开 1.3 s，桌面与应用都没有错误                                                                                                                                                                                                                                                                                                                                             |
| ADESK-US-003 #11、#12   | Node 单测（含真实子进程）、本机 `pnpm exec` 实测             | `aiao-desktop:deploy-test`（[run-process.spec.mjs](../scripts/deploy/run-process.spec.mjs)、[live-check.spec.mjs](../scripts/deploy/live-check.spec.mjs)、[deploy.spec.mjs](../scripts/deploy/deploy.spec.mjs)、[config.spec.mjs](../scripts/deploy/config.spec.mjs)） | 通过：deploy-test 75 个用例。超时终止整个进程组（含孙进程）、忽略 SIGTERM 时升级 SIGKILL、转发 SIGINT；经真实 `pnpm exec` 实测，超时后它之下的 node 进程已结束；别名在传播窗口内轮询到一致即通过，超时才失败并带已等待时间，404 与网络错误不等；X-Frame-Options 由 config.spec 校验与 `_headers`、开发服务器、`serve-static`、冒烟静态服务器一致。没有对真实 Cloudflare 账号发布，真实上传超时与传播窗口留到下次发布时观察 |

## 2026-11-16：PWA 增量验收

| 日期 / 源码                                     | 环境                                                                             | 命令与证据                                                                                                                                        | 结论                                                                                                                                                                                                                        |
| ----------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16；`1111da18b6` 加本次未提交工作区改动 | Apple M1 Max / darwin 27.2.0 arm64 / Node v26.12.0 / 无头 Chromium 158.0.8127.18 | `aiao-desktop-e2e:e2e --group=pwa,terminal-runtimes`；[报告](evidence/2026-11-16/pwa-terminal.json)、[命令与复跑记录](evidence/2026-11-16/pwa.md) | PWA 14 项、终端 30 项全部通过，页面错误为空。正式构建、类型、lint、1,353 个 web 单测与覆盖率门槛通过。首次 verify 的终端启动超时经隔离复跑和联跑通过；路线图漏记已补齐并复验需求门禁。首次 verify 退出码 1 的原始记录保留。 |

本轮只交付 US-009 的本地代码与自动验收；没有生产发布、原生安装对话框或物理键盘实测。现有线上发布结果与 US-108 的 VoiceOver 保留不变。

2026-11-17 A04 增量：[US-207](stories/application/ADESK-US-207-approved-app-catalog.md) 已完成。批准目录与版本管理 15 项生命周期检查、9 组关联回归、1481 条单测、原覆盖率门槛和 lint/typecheck/需求检查通过，见[当日证据](evidence/2026-11-17/README.md#a04-批准应用目录与版本管理adesk-us-207)。正式目录为空，实际发布版本由运营提供；schema 已升至 2026111703，本次未发布。

## 2026-11-17 运行能力与内置应用自动验收

A05 的 US-112、US-113、US-208 与 A06 的 US-114 完成本地自动验收并归档于[当日证据](evidence/2026-11-17/README.md)，本节补收其验收结论；命令、原始日志与失败保留以证据 README 为准。

- US-112 运行状态与隐藏资源管理：真实可见性模型、游戏内嵌桥接、音频失败与异步切换、加载前隐藏和用户暂停保留，运行时与游戏两组正式构建检查通过；七组关联回归与专用 Chrome GPU 报告通过。GPU 鼠标锁定与物理输入边界保留。
- US-113 本地壁纸与真实天气地图状态：8 项离线资源检查与 PWA、a11y、lazy-loading 三组关联回归通过；修复天气按钮 1.07:1 对比度并复验 4.5:1 门槛。天气与地图成功响应为受控夹具，不称真实外网验收。
- ADESK-US-208 / US-412 Aiao Code 显式文件复制：桌面故事按产品约定完成 AC；10 项浏览器检查与 6 组关联回归通过，单测 1295 条、覆盖率门槛与 lint/typecheck 通过。应用侧 US-412 保持 In Review 待评审合并（见[应用侧状态](../../apps/aiao-vscode/requirements/status-overview.md)）。
- US-114 内置内容复制与打印：Preview 文本 PDF 复制全文、图片复制文件名、Mail 复制实际邮件文本、Photos 复制图片地址；实际读回系统剪贴板，拒绝路径受控注入。10 项浏览器检查与 6 组关联回归通过，118 文件 1534 条单测与覆盖率门槛通过。未验证系统打印机、纸张与物理键盘。

## US-108 本机读屏验收记录

### 2026-11-14 自动验收

纯键盘导航、Finder菜单路径、窗口切换/最小化/还原、role/name与ARIA树更新由 `a11y` 验收。本轮先固定最小化动画中途的红测试，再修复 busy 吞掉还原和旧完成回调隐藏窗口的问题；三组并发回归通过。

原始记录：[animation-restore-red.json](evidence/2026-11-14/animation-restore-red.json)、[animation-restore-green.json](evidence/2026-11-14/animation-restore-green.json)、[focus-red.txt](evidence/2026-11-14/focus-red.txt)、[focus-green.txt](evidence/2026-11-14/focus-green.txt)、[Chromium最终聚合检查](evidence/2026-11-14/chromium-verify.json)；执行环境、命令和证据边界见[证据索引](evidence/2026-11-14/README.md)与[验收台账](#us-108-本机读屏验收记录)。

AC#6 仍缺真实VoiceOver逐条播报记录。已提供14步操作清单；2026-11-14检查时VoiceOver未运行，启动尝试没有形成实际播报证据。

### 2026-11-15 人工验收延期

用户明确要求「VoiceOver 跳过 未来再说」，本轮停止 AC#6 的真实读屏验收，V01～V14 未执行。故事保持 In Review，AC#6 保持未验收；该决定不豁免验收标准，也不构成读屏通过的证据。后续按 [VOICEOVER.md](../apps/e2e/VOICEOVER.md) 重新记录环境、初始设置与逐条实际播报，见[延期记录](evidence/2026-11-15/voiceover-deferral.json)。
