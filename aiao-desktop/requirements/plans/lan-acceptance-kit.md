# 局域网验收套件（ADESK-US-210 / 213 / 214 / 215 / 219 跨机档）

本套件用于在两台真实设备上完成远程目标的局域网验收。A 机跑 Aiao Desktop（本仓库检出的构建），B 机是已授权的远程目标（跑网关）。所有延迟口径按各故事 AC 的「连续采样 30 次取 P95」执行，起算点与终点的定义以故事原文为准。

## 前置

- A、B 两机同一局域网，互通（`ping` 可达），B 机 IP 记为 `LAN_IP`。
- 两机都装 Node 26+ 与 git；B 机另装 Docker（US-215 终端验收需要，见 [网关配置](../../gateway/README.md#远程终端)）。
- A 机检出本仓库并完成 `pnpm install`；B 机只需仓库里的 `aiao-desktop/gateway/`（连同 `test-support/` 与 `package.json` 依赖即可）。

## 第 1 步：B 机启动网关

```bash
# B 机，工作树根目录
mkdir -p /tmp/adesk-remote && git -C /tmp/adesk-remote init -b main
git -C /tmp/adesk-remote remote add origin git@github.com:Example/Notebook.git
echo original > /tmp/adesk-remote/edit.txt && git -C /tmp/adesk-remote add -A
git -C /tmp/adesk-remote -c user.name=Fixture -c user.email=test@example.invalid -c commit.gpgsign=false commit -m base
# 生成含 subjectAltName=IP:<LAN_IP> 的自签证书（SAN 必须是 B 机局域网 IP；网关强制私网地址）
openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/adesk-key.pem -out /tmp/adesk-cert.pem \
  -days 1 -subj /CN=lan-gateway -addext subjectAltName=IP:<LAN_IP>
# 以 TLS 启动插桩网关（混合内容要求跨机宿主页必须 https；监听地址/端口/证书一律经环境变量；
# AIAO_DESKTOP_ORIGIN 填 A 机桌面的实际来源：生产桌面填 https://desktop.aiao.io，本机回环冒烟同样填它
# （A 侧脚本用路由拦截把本地构建顶替成该生产来源；工作台握手只信任该来源的宿主，TLS 网关也只收 https 桌面来源）；
# lan-instrument 是 operator-cli 的超集，自带时间戳端点与编辑驱动，步骤 4/5 共用）
AIAO_DESKTOP_ORIGIN=https://desktop.aiao.io AIAO_GATEWAY_BIND=<LAN_IP> AIAO_GATEWAY_PORT=4499 \
AIAO_GATEWAY_CERT=/tmp/adesk-cert.pem AIAO_GATEWAY_KEY=/tmp/adesk-key.pem \
AIAO_OVERLAY_WORKTREE=/tmp/adesk-remote LAN_TS_PORT=4601 \
ANTHROPIC_API_KEY=fixture-not-a-credential ANTHROPIC_BASE_URL=http://<A 机 IP>:4599 \
AIAO_SHELL_DOCKER_SOCKET=<绝对路径> AIAO_SHELL_IMAGE_ID=<镜像完整 ID> \
node aiao-desktop/gateway/browser/lan-instrument.mjs
```

配对码每次签发后 60 秒有效，只能用一次；第 2 步用过的码不能给第 4 步。仅在隔离验收网段临时开放 4499 和 4601 给 A 机，完成后关闭插桩。时间戳服务随网关绑定指定接口，`/edit` 只用于合成 Git 工作树，不得把插桩服务用于生产。终端验收须同时提供 Docker 套接字与已安装镜像的完整 ID。

## 第 2 步：A 机登记目标并配对

1. 打开受验的 HTTPS 桌面，进入 Settings → 网络 → Remote targets。地址栏的来源必须与 B 机 `AIAO_DESKTOP_ORIGIN` 完全一致（协议、域名和端口）。按第 1 步原样启动时，`pnpm nx serve` 默认的本地 HTTP 来源不是可用替代。只使用按本套件限制作用域的可信测试证书，不关闭系统证书验证。
2. 名称任意、系统环境选 B 机系统、网关地址填 `https://LAN_IP:4499`，勾选 Coding / overlay（与终端，如测 US-215）。
3. 授权声明勾选后 Register target，行内填入 `PAIR_CODE` → Connect，行显示 Connected。

## 第 3 步：US-210 AC#3 / AC#4（连接、断开、重连、未授权）

| 操作                     | 预期                                                                   |
| ------------------------ | ---------------------------------------------------------------------- |
| B 机停掉网关进程         | 目标行显示不可达，状态不是 Connected；正在进行的会话明确失败           |
| 重新启动网关             | 目标行显示未连接；旧配对码不能复用，由 B 机签发新码后手动 Connect 恢复 |
| 换一个错误配对码 Connect | 配对被拒绝，行不进入 Connected                                         |
| 打开会话后查看目标关联   | 会话标出登记目标的名字与地址                                           |

### 在途编码会话恢复（US-213 AC#11 / #12）

不要拿延迟套件的 `Connected` 或自动重试当作会话恢复证据。此段在独立的测试工作区执行，登记目标沿用已授权的 B 机。另开 B 机终端，在 checkout 根目录启动只监听 B 机回环的模型替身，无需真实模型凭据：

```bash
node aiao-desktop/gateway/browser/lan-support.mjs --recovery-model
```

1. 在 B 机用第 1 步的 TLS、地址、端口及桌面来源启动网关。为本轮额外设置 `AIAO_CODING_HISTORY_ROOT`（私有、空的绝对路径，重启时保留）和 `ANTHROPIC_BASE_URL=http://127.0.0.1:4599`（不要指向步骤 4 的 A 机替身）。不要同时开第二个写同一历史目录的网关。
2. 在 A 机从 Remote Coding 选择已登记的 B 机并配对，记录显示的目标名字、地址及连接状态。发送 `LAN recovery: complete`，等待完整回复「桌面」。同一会话再发送 `LAN recovery: hold`；替身会送达「桌面」但保持流打开。等到正文可见、请求仍进行中，记录两轮提示、回复及状态，不存配对码或连接票据。
3. 只在 B 机终止**本轮专用网关**，不关闭模型替身、不删除历史目录。A 机应显示断开或明确失败，不能继续显示已连接。在相同地址、来源和历史目录重启网关后，确认旧配对码被明确拒绝，再签发新码；A 机重选时，同一目标身份应保持不变。
4. 检查原会话回放：完成轮只出现一次、保留原回复，未完整结束的回合保留浏览器在断线前已看到的文字，明确标为 `Reply interrupted`，不能标为完成、主动取消或无声消失。检查继续会话入口，向可恢复会话发送下一条 `LAN recovery: complete` 并取得完整回复，已完成记录仍可读。不可恢复的回合不得假装续上旧流；记录界面的状态和实际提供的处理入口。归档断线前、断线中、重连和续聊四个检查点的截图及设备/版本，按实际结果登记。回环跑通也不抵扣 A/B 两机结果。

## 第 4 步：延迟采样（US-213 AC#14/16、US-215 AC#7、US-214 AC#12、US-219 AC#14 局域网档）

延迟口径的起算点都在 B 机（网关进程内的时间戳），第 1 步的 lan-instrument.mjs 已带时间戳 SSE 端点与编辑驱动，沿用即可。text 和 permission 段需要确定的响应内容和样本数，使用第 1 步配置的模型替身，不使用真实模型凭据；A 机脚本会在指定接口启动该替身。

先在 A 机构建生产产物，再在 B 机按回车生成新配对码，并立即在 A 机执行（配置中的占位值替换为实际值）：

```bash
pnpm nx run aiao-desktop-web:build
LAN_GATEWAY_URL=https://LAN_IP:4499 LAN_TS_URL=http://LAN_IP:4601 LAN_PAIR_CODE=<PAIR_CODE> \
LAN_CERT=/tmp/adesk-cert.pem LAN_MODEL_BIND=<A 机 IP> \
  pnpm nx run aiao-desktop:gateway-lan-latency
```

脚本分五段采样，全部满足才算通过（`--skip` 可跳过已另行取证的段）：

| 段         | 覆盖         | 口径                                                                       | 阈值           |
| ---------- | ------------ | -------------------------------------------------------------------------- | -------------- |
| text       | US-213 AC#14 | 网关收到 SDK 增量（B 机通道时间戳，经 `/session` 校时折算）→ A 机 DOM 更新 | P95 ≤ 300ms    |
| permission | US-213 AC#16 | 网关 `canUseTool` 触发 → 确认卡可见                                        | P95 ≤ 300ms    |
| terminal   | US-215 AC#7  | 网关收到按键/命令输出 → xterm `Terminal.onRender`；按键与输出分别判定      | 各 P95 ≤ 300ms |
| overlay    | US-214 AC#12 | 远程端捕获（B 机心跳轮询）→ A 机 RxDB 行可见                               | P95 ≤ 1s       |
| files      | US-219 AC#14 | 网关发出远程文件确认卡 → 卡上「Allow」完全可见（拒绝，不在 B 机留副本）    | P95 ≤ 300ms    |

脚本打印每段完整样本、P95、跳过的段、前后校时原始值和采用的偏差上界；把输出整段贴回 [ADESK-US-2xx-evidence.md](./) 对应位置。P95 用未四舍五入的值判定，每项必须正好 30 个有效样本；终端与 overlay 还核对两端探针标识。一旦中断、无法配对样本或前后校时区间没有交集，本轮不算通过；把异常记录单列，再重新采集完整样本。

2026-12-04 本机冒烟：overlay 段按生产拓扑（桌面顶替 desktop.aiao.io、TLS 网关回环、SPKI 钉扎）跑通，30 次样本 P95 74.48 ms（阈值 1 s）。期间修掉两个脚本缺陷：`--skip` 只认等号形式导致跳过失效（现同时支持空格形式）；时间戳 SSE 订阅流从不关闭导致脚本无论成败都不退出（现于 finally 销毁流）。text/permission/terminal 三段的模型替身与 Docker PTY 依赖留待异机实测。

2026-12-05 已用同一台 Mac、回环 HTTPS、模型替身和真实 Docker PTY 执行四段全量演练。文本、文件许可、终端按键、终端输出、工作区行各有 30 个样本，P95 分别为 4.99、21.25、34.33、21.02、64.83 ms，均未超过对应阈值。终端等到实际 shell 提示符再开始，并等待阶段就绪标记；探针以当前面板的 xterm 渲染回调为准，不用 DOM 变化或下一帧代替。给终端输出起算点单独注入 400 ms 的偏移后，完整样本的输出 P95 为 419.88 ms，命令按预期退出 1。[前后校时、样本及正反例](../evidence/2026-12-05/lan-latency-loopback-onrender.json)。这是本机演练，**不是异机局域网验收**。

files 段的授权目录默认就是第 1 步的回显工作树（`edit.txt` 所在目录），也可在 B 机加 `AIAO_FILES_ROOTS` 另指；登记目标时脚本会勾选 Files。2026-12-14 本机回环演练（TLS 回环、无模型凭据与 Docker，B 机只开远程文件）取满 30 个样本，P95 30.74 ms，校时偏差上界 2 ms；同次修正了脚本的目标登记流程——它还按旧版设置面板找表单，在现行面板（远程目标独立分节、先点 Add target、目标行先点 Pair…）上 30 秒超时，四个旧分段共用这段流程，异机实测前已一并修好。[演练记录](../evidence/2026-12-14/remote-files-lan-loopback-rehearsal.json)。这同样**不是异机局域网验收**。

## 第 5 步：US-214 AC#9 / AC#10 跨机回显

跨机回显要求工作台（https 公共页）嵌入网关宿主页，浏览器有两道拦截（均已实测复现）：

1. **本地网络访问（LNA）**：Chrome 阻止公共站点访问本地/局域网地址，无头或拒绝授权时报 `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`。真实用户会看到一次性授权提示（「允许 vscode.aiao.io 访问本地网络设备」），点允许即放行；自动化等价于 Playwright 的 `context.grantPermissions(['local-network-access'], { origin: 'https://vscode.aiao.io' })`。
2. **混合内容 + COEP**：https 页面不能嵌非回环的 http iframe（混合内容，`ERR_BLOCKED_BY_RESPONSE`），且工作台带 `COEP: require-corp`，宿主页响应必须同时带 `Cross-Origin-Resource-Policy: cross-origin` 与 `Cross-Origin-Embedder-Policy: credentialless`（网关已内置这两个头）。

因此跨机验收时网关必须走 TLS（第 1 步已在 B 机生成含 `subjectAltName=IP:<LAN_IP>` 的证书并以 TLS 启动），A 机对网关证书做一次性钉扎：

1. 把 B 机的 `/tmp/adesk-cert.pem` 复制到 A 机（路径记为 `LAN_CERT`）。
2. 在 A 机仓库根目录执行以下命令。脚本从证书计算 SPKI 指纹，以 `--ignore-certificate-errors-spki-list` 只钉住 B 机证书，不修改系统信任；测试浏览器单独关闭 LNA 检查，不能证明真实浏览器的一次性授权流程。工作台默认使用发布页 `https://vscode.aiao.io`；未发布所需代码时，先运行 `pnpm nx run aiao-vscode:build:production`，再加 `LAN_VSCODE_DIST="$PWD/apps/aiao-vscode/dist/browser"` 用本地构建替换该来源。先执行 `pnpm nx run aiao-desktop-web:build:production` 并准备上述工作台构建，再向 B 机获取有 60 秒时限的新配对码，避免构建期间过期。

   ```bash
   LAN_GATEWAY_URL="https://$LAN_IP:4499" LAN_TS_URL="http://$LAN_IP:4601" \
   LAN_PAIR_CODE="$PAIR_CODE" LAN_CERT=/tmp/adesk-cert.pem \
   pnpm nx run aiao-desktop:gateway-lan-echo --excludeTaskDependencies
   ```

3. 判定：远程 `edit.txt` 的未提交改动出现在 Aiao Code 文件树与编辑器；超 512KiB 的文件不静默截断，在桌面行与工作台问题面板提示原因。

**生产待办**：正式版桌面（https 或 Tauri 自定义协议）访问局域网网关的宿主页受 LNA 授权与混合内容双重限制：需要网关 TLS + 桌面侧证书钉扎（或桌面代理转发）+ 用户一次性 LNA 授权。Tauri WebView 对 LNA 授权的默认行为需在实机确认。本套件只验收可行性，上线方案另立需求拍板。

## 单独取证：US-413 编辑器局域网延迟

第 4 步的 overlay 段止于桌面 RxDB 行可见，第 5 步的默认回显测试只验证文件树回显、编辑器内容与超限提示。两者都没有记录网关推送到编辑器内容一致的端到端耗时。不得把这些结果标为 US-413 局域网档通过。

US-413 需要在已经打开同一文件的情况下，逐次写入 30 个可唯一关联的版本，记录 B 机网关向宿主页发送该版本变更的时间戳、A 机编辑器显示该版本正文的时间戳，以及运行前后的校时样本。不能用写入时间、捕获时间、文件树断言或 Playwright 轮询返回时间代替。按故事保留全样本与中断记录，P95 不超过 500 ms 才通过。用第 5 步同一命令、同一套已构建产物，加 `-- --measure-editor` 执行，另取新配对码。输出 `lan-workbench-editor` JSON，必须有恰好 30 次对应的发送与实际正文变化；丢失、重复、校时异常或超标应保留失败记录，不能剔除后重新计算。此段仍需真实两机结果。

2026-12-05 的[隔离原型回环分段](../evidence/2026-12-05/aiao-code-lan-editor-phase-trace.json)已按上述端点收齐 30 个样本，两轮 P95 分别为 1125.28 ms、915.98 ms，均未通过。网关取按版本内容的 P95 为 194 ms；浏览器收到回执到编辑器显示的 P95 为 807.43 ms，还需排查工作区处理。另复现旧工作台在一次性票据续发时重建已认证连接（签发数从 1 变 2、宿主认证次数也从 1 变 2），使某次编辑只经全量快照到达、无法算增量样本。隔离修复通过定向单测、构建及新旧双产物正反例：同样续发一次，修复版仍是原连接，且编辑器可读回续发后写入的正文；修复后的独立回环收齐 30 次，P95 为 882.55 ms，仍高于 500 ms。探针和协议修复同步到实际工作树后，以两份正式产物再取满 30 次，P95 为 899.73 ms，门禁退出 1；宿主页及恢复检查、Aiao Code 真实构建文件往返通过。产物和协议源摘要前后一致。Web Git 读取合批后，以 `main-5RXSB3KH.js` 和同一 Aiao Code 产物再次取满 30 次，P95 为 522.52 ms，门禁仍退出 1。以上均为本机回环，不计两机结果。

2026-12-06 用相同桌面与网关，对工作台 HEAD 历史复用前后做 [A/B/B/A 各 30 次本机回环](../evidence/2026-12-06/aiao-code-editor-head-history-qualification.json)：旧版 P95 545.25 / 559.27 ms，候选 443.36 / 440.31 ms。候选仅在已显示的历史与同项目完整 HEAD 匹配时复用。两次候选过了 500 ms 本机门槛，真实两机仍按上文取证。

## 第 6 步：证据回填

把每步的输出（终端截图 + 脚本输出）放到 `aiao-desktop/requirements/evidence/<date>/`，在对应故事的验收标准行把 ⚠️ 改 ✅，并在 [verification-report.md](../verification-report.md) 记录设备信息（系统、架构、IP 段、版本 SHA）。
