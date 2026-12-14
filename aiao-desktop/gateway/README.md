# US-213 编码网关

从桌面「cladue」窗口连接本机网关。浏览器只接触配对码和限时会话凭据，不接触模型 API key。发送消息或回答后，网关会向已配置的模型发出请求，可能产生费用。连接任务工作树后，后续消息会继续当前会话。取消或失败后，已保存的会话可继续对话。只有回放记录的会话可查看消息，从「新建」开始另一段对话。本机临时模式可通过「继续这段对话」显式续聊。当前网关支持本机文本、提问和经确认的新建文件和 JavaScript 语法检查。标题栏的「对话视图」可切换普通、思考和详细模式，也可按 `Ctrl+O` 循环切换。普通模式折叠活动细节，思考模式展开模型提供的公开思考摘要，详细模式再展开工具输入和结果。会话历史支持相同的切换。

对照 Claude Desktop 的 **Code** 界面，右侧「会话详情」可分别展开 **Environment** 和 **Context**。Environment 区分所选项目与 Agent 的实际工作目录，不会把隔离目录当作另一份项目。Context 展示该回合完成时的 SDK 估算快照，包括用量、上限和分类，不是底部累计输入／输出 token。请求进行中等待明细，旧网关没有快照时不补造数字。工具集合、系统提示以及 SDK 给出的上限可能与原生 Desktop 不同；这不改变原有的网关授权范围。[本机 DeepSeek 对照](../requirements/plans/ADESK-US-213-evidence.md#claude-desktop-code-交互对照)

独立安装、无终端运行和 Web 配置见 [Gateway 安装包](../apps/gateway/README.md)。

### 本机试用

1. 在仓库根运行 `pnpm nx run aiao-desktop-web:serve-static`，浏览器打开 `http://127.0.0.1:4411`。`localhost` 和 `127.0.0.1` 是不同来源。
2. 在另一个交互终端中配置模型凭据与[固定配对码](#使用固定配对码)，运行 `node aiao-desktop/gateway/operator-cli.mjs`。直接启动操作者进程，不通过任务运行器或日志重定向。默认仅允许上述桌面来源；如用开发服务器，需要在启动网关前把 `AIAO_DESKTOP_ORIGIN` 设置为该桌面的精确 Origin。
3. 在启动台打开「cladue」，输入终端显示的回环端口和配置中的固定配对码。连接后发送消息，按提示作答或拒绝，可取消正在执行的请求。提问等待 60 秒后会自动拒绝。工具卡显示原问题和交给模型的结果摘要。
4. 在操作者终端输入 `revoke` 断开已有会话并停用配对。按回车重新启用同一个码。输入 `quit` 停止网关。关闭窗口不会中断当前任务，重开可返回对话、待处理授权和输入草稿。刷新页面会清空内存中的界面状态，cladue 用已记住的本机配对码自动获取新会话凭据，之后可从网关历史打开旧对话。点击「断开连接」会忘记该本机目标的配对码。仅临时模式的目录和历史随网关正常退出清理。

连接意外中断时，可点击「重新连接」复用有效的配对凭据。重连后会自动打开原对话的网关历史，已送达的部分回复会标为中断。会话凭据失效后，用同一个固定码重新配对。操作者执行 `revoke` 后需先按回车启用配对。

各会话的草稿和新会话草稿分别保存在当前桌面页面。切换回来可继续编辑。网关确认开始处理消息后，cladue 才清空该草稿。发送失败或网关拒收时，草稿可用于重试。

点击已保存会话的标题即可重命名。按 Enter 保存，按 Esc 退出编辑。新标题会显示在标题栏、会话列表和搜索结果中，随该会话保存在网关。按 `⌘K` 或 `Ctrl+K` 可按标题搜索网关里的全部会话。搜索结果分批显示。打开或重连到已有会话时，cladue 先定位到最近 20 条消息。「加载较早的消息」会把旧消息插入上方，并保留当前阅读位置。

#### 使用固定配对码

启动编码网关时必须配置 `AIAO_GATEWAY_PAIRING_CODE`。可以通过启动环境传入，也可以放在 `AIAO_CODING_MODEL_ENV` 指定的私有 `.env` 中。固定码使用 16–64 位字母、数字、下划线和连字符，且至少包含 8 个不同字符，过短或重复字符的码会让网关拒绝启动；可用 `openssl rand -hex 16` 生成。固定码不过期，失败尝试只按每分钟 8 次限速，开放到局域网时它是唯一的认证屏障。网关重启后继续使用同一个值。每次配对签发独立的限时会话凭据，替换该网关上的旧会话。cladue 只记住本机回环目标的配对码（直接填端口或在设置中登记），退出后重新打开时自动连接最近一次使用的本机目标。在「设置 → 工作区」可直接切换其他已保存端口。开发网关启动时可通过 `AIAO_GATEWAY_LOOPBACK_PORT` 固定端口。

#### 使用自定义模型 Base URL

在 macOS 的 zsh 终端中，从仓库根运行下面的命令。输入供应商给出的 Anthropic Base URL、API Key 和你为网关设置的固定配对码。Base URL 保留供应商指定的路径前缀，网关会将它交给 Claude Code，由 SDK 发起 `/v1/messages` 流式请求。远程地址使用 HTTPS，本机回环地址可用 HTTP。

```zsh
(
  unset ANTHROPIC_AUTH_TOKEN
  read -r 'ANTHROPIC_BASE_URL?Anthropic Base URL: ' &&
    read -rs 'ANTHROPIC_API_KEY?API Key: ' &&
    printf '\n' &&
    read -rs 'AIAO_GATEWAY_PAIRING_CODE?Fixed pairing code: ' &&
    printf '\n' &&
    export ANTHROPIC_BASE_URL ANTHROPIC_API_KEY AIAO_GATEWAY_PAIRING_CODE &&
    node aiao-desktop/gateway/operator-cli.mjs
)
```

按供应商要求选择鉴权方式。`ANTHROPIC_API_KEY` 对应 `x-api-key`，`ANTHROPIC_AUTH_TOKEN` 对应 `Authorization: Bearer`，每次启动设置其中一个。上游须支持 Anthropic Messages 流式协议及 SDK 请求的模型。留空 Base URL 时使用 SDK 默认端点。配对后发送一条短消息，看到流式回复和 token 用量即可确认实际模型链路。

#### 选择模型与思考强度

cladue 连上网关后，在聊天输入框右下角选择模型与思考强度（Effort）。「设置 → 模型」里的控件与输入框同步。切换从下一条消息生效，也可以在原会话里继续。已读取的接口目录默认选择第一项，下拉框和发往服务的请求都使用同一模型 ID。断开或切换项目后回到默认。

网关默认用生成请求的同一份凭据读取供应商的 `GET /v1/models`，最多显示 100 个模型。可在输入框旁或设置里刷新列表。供应商返回模型的 Effort 能力时，界面只提供该模型支持且操作者允许的档位。未报告能力时沿用操作者开放的档位，默认开放 `low`、`medium`、`high`、`xhigh`、`max`。

操作者可用 `AIAO_CODING_MODELS` 筛选接口目录（最多 20 个模型编号），用 `AIAO_CODING_EFFORTS` 限制可选档位。两项以逗号分隔。

```zsh
AIAO_CODING_MODELS="claude-opus-5-5,claude-haiku-5-5" \
AIAO_CODING_EFFORTS="low,medium,high" \
node aiao-desktop/gateway/operator-cli.mjs
```

任务工作树由操作者通过 `AIAO_CODING_WORKTREE` 选定。

文件确认卡显示文件名与完整内容。可修改后允许创建，也可填写原因并拒绝。网关只在自身 `workspace/` 子目录新建单层文件，单文件上限 8192 字节，已存在的文件保留原样。「记住」仅对当前连接、当前对话和该文件名生效。断开后需要重新批准。临时网关正常退出时一并清理文件。检查脚本时可修改目标文件名，网关通过 `node --check` 对私有目录里的 `.js`、`.mjs` 或 `.cjs` 文件做语法检查。创建和检查各自记忆许可。

会话默认保存在运行网关的系统账户下：原生 Claude Code JSONL 转录写入 `~/.claude/projects/aiao-coding-<标识>/`，其他网关状态保存在 `~/.aiao-gateway/history/`。cladue 只读取自己范围内的转录，不读取其他 Claude Code 项目或复用其设置、登录信息。相同桌面来源和项目在网关重启后仍可回放和续聊。单项目网关启动时打印实际位置，同一范围同时只允许一个网关使用。

完成配对后，新会话输入区的「工作文件夹」列出网关已授权的仓库。最近打开的文件夹按网关记忆，重新配对后仅在该文件夹仍可选时自动恢复。侧栏历史与 `⌘/Ctrl+K` 搜索都以当前文件夹为准，不需要手动刷新才能看到新完成的会话。

`AIAO_CODING_HISTORY_ROOT` 可指定独立的私有绝对目录，沿用该目录下的转录和状态布局。设置 `AIAO_CODING_TEMPORARY_HISTORY=1` 可让记录随网关正常退出而删除。

### 在任务分支上编码并通过 GitHub 交接

1. 在网关所在机器准备一个独立的 Git 工作树。检查 `origin` 是协作用的 GitHub 仓库，检出任务分支。用绝对路径指定工作树。
2. 从仓库根启动网关。可通过 `AIAO_CODING_MODEL_ENV` 读取只供操作者使用的 `.env`，其中 `BASE_URL` 和 `KEY` 分别作为 Anthropic Base URL 与 API Key，`AIAO_GATEWAY_PAIRING_CODE` 用于桌面配对。

   ```zsh
   AIAO_CODING_WORKTREE=/absolute/path/to/task-worktree \
     AIAO_CODING_MODEL_ENV="$PWD/.env" \
     node aiao-desktop/gateway/operator-cli.mjs
   ```

3. 在 cladue 配对并核对右侧工作区的 GitHub 仓库、任务分支和当前提交。发出任务后，在确认卡核对文件路径和逐行增删。可以修改拟写入的内容，差异会随编辑更新。首版支持在已有目录读取和写入 8 KiB 以内的 UTF‑8 文件。网关在展示提案和写入前都会核对模型读取时的文件版本。
4. 在 cladue 顶部打开「文件」，按路径搜索任务工作树的 Git 索引文件，可只读预览 8 KiB 以内的 UTF-8 文本。在输入框键入 `@` 可搜索工作树路径。用方向键选择并按 Enter 插入引用，或点击候选文件。预览里的 `@` 按钮也可将相对路径追加到草稿。发送后，模型可通过工作树工具读取文件。打开「更改」可逐个核对远程工作树相对当前提交的增删。选中文件可预览两侧各 8 KiB 以内的 UTF‑8 文本。远端操作者审阅后提交并推送任务分支。刷新「更改」可核对剩余的未提交内容。
5. 在 cladue 的工作区面板打开已匹配的本地工作树或克隆同一个分支。在桌面的 GitHub Desktop 获取和拉取更新。cladue 的工作区面板会显示本地 HEAD、已整合的上游提交和版本核对结果。核对后，从「文件」或「更改」打开同一文件。入口只在仓库与分支唯一匹配本地工作树时显示。Aiao Code 会读取本地工作树的最新版本，并保留已打开的编辑草稿。

### 用线上桌面连接本机

如果浏览器也运行在网关所在的机器上，可以直接打开 `https://desktop.aiao.io/`，无需启动本地静态页面。在启动网关前设置 `AIAO_DESKTOP_ORIGIN=https://desktop.aiao.io`，其余按本机试用步骤操作。在「cladue」填写终端显示的端口与配置中的固定配对码；保持默认回环监听，不设置 `AIAO_GATEWAY_BIND`，不做端口转发。

[本机 Chrome 实测](../requirements/evidence/2026-12-05/production-web-loopback.json)在默认权限下完成配对、收发和撤销，无需手动授权。这不代表其他浏览器或局域网目标不需要浏览器授权。

在 cladue 的「工作区」可选择已登记的网页 Git 目录或切换到另一个已登记的真机项目。两向交接以相同 GitHub 仓库和分支为准。网页项目在 GitHub Desktop 提交并推送后，点「同步网页项目已推送的提交到真机」。真机通过 HTTPS 读取已配置的 GitHub 远端，工作树干净且可快进时更新。真机提交推送后，点「把真机提交拉取到此网页项目」。尚无网页副本时从该面板打开克隆窗口。

### 已授权局域网目标

在目标机器的交互终端设置下列环境变量，再运行 `node aiao-desktop/gateway/operator-cli.mjs`。默认启动方式仍使用回环 HTTP。

| 环境变量                    | 内容                                                                     |
| --------------------------- | ------------------------------------------------------------------------ |
| `AIAO_DESKTOP_ORIGIN`       | 打开桌面的精确 HTTPS 来源                                                |
| `AIAO_GATEWAY_PAIRING_CODE` | 编码网关的固定配对码，也可通过私有 `.env` 配置                           |
| `AIAO_GATEWAY_BIND`         | 目标网卡上的私有 IPv4 地址                                               |
| `AIAO_GATEWAY_PORT`         | 目标监听端口，默认 `8443`                                                |
| `AIAO_GATEWAY_CERT`         | PEM 证书链文件路径。叶证书的 IP SAN 包含所选地址，桌面浏览器信任签发机构 |
| `AIAO_GATEWAY_KEY`          | 对应的 PEM 私钥文件路径                                                  |

启动后，在 cladue 点「管理远程目标」，进入「设置 → 网络」，登记终端显示的 HTTPS 地址并授权编码能力。回到 cladue 选择目标并输入配对码。已连接时，可从输入区下方的环境名称打开「切换运行环境」。所选网关认证并报告就绪后，cladue 才切换并开始新任务。配对被拒或取消时，可回到原会话继续编辑草稿。切换成功时，原编码连接的回显票据和宿主页连接会终止。输入 `revoke` 可撤销当前连接。需要恢复历史时，按上节配置目标机器的历史目录。

### 远程终端

在目标机器设置 `AIAO_SHELL_DOCKER_SOCKET` 为本机 Docker Unix 套接字的绝对路径，并将 `AIAO_SHELL_IMAGE_ID` 设为已安装的 Linux 镜像完整 `sha256:` ID。镜像需要提供 `/bin/sh`，且不能声明数据卷。只使用远程终端时可以省略模型凭据。需要编码与终端共用网关时，同时配置模型凭据和固定配对码。

在「设置 → 网络」登记网关来源并授权终端能力。本机回环来源为 `http://127.0.0.1:<终端显示的网关端口>`，局域网使用目标机器显示的 HTTPS 地址。打开桌面 Terminal 的「远程 Shell…」，选择目标并输入配对码。仅启用终端且未配置固定码时，使用网关显示的一次性配对码。同一桌面已配对到该网关时，可直接开启相应通道。

终端运行在隔离 Linux 容器的临时 `/work` 中。Docker 禁止外网、宿主挂载和根卷写入，并限制内存和进程数量。显式关闭、撤销或网关进程退出时，独立进程回收本次创建的容器。同一次配对意外断线后，可在 30 秒内用「重连」补收最多 64 KiB、128 帧的输出。网关重启后重新配对即可开启会话。

运行 `pnpm nx run aiao-desktop:gateway-shell-browser-test` 验证正式构建。提供上述 Docker 变量后，该命令同时检验真实 PTY、尺寸、中断和本机时延，并通过 `docker` CLI 核对旧容器在网关重启时已经回收。`pnpm nx run aiao-desktop:gateway-shell-verify` 可直接检验网关与 Docker。

### 远程文件

[ADESK-US-219](../requirements/stories/application/ADESK-US-219-remote-files.md) 的网关侧（[D-35](../requirements/decisions.md#d-35远程文件管理的协议与授权边界)）。在目标机器设置 `AIAO_FILES_ROOTS` 为一个或多个逗号分隔的绝对目录；未设置时回退 `AIAO_CODING_WORKTREE`，再回退 `AIAO_OVERLAY_WORKTREE`，都没有就不开放。只开放远程文件时可以省略模型凭据，配对用网关显示的一次性配对码。启用后 `ready` 帧带 `files: true`。

- 索引：`files_index { requestId, since?, limit? }` 返回 `{ cursor, reset, more, truncated, roots, upserts, removals }`。不带游标或游标来自别的网关进程时 `reset: true`，桌面应先清掉这个网关的旧索引。目录变化后网关推送 `files_changed { cursor }`；监听漏掉的变化按 10 秒一次的快照比对补上。推送以游标是否前进为准：某个客户端先拉增量、变化已记进快照时，其余已连接的客户端仍会收到推送。
- 读：`files_stat { root, path }` 返回大小、修改时间、版本与 SHA-256；`files_read { root, path, version, offset, length }` 单次不超过 64 KiB，按版本校验。读族不经确认。
- 写：`files_copy { root, path, version, destination }` 先推送 `files_confirm`，桌面回 `files_decision { id, allow }`，60 秒没有回答视为拒绝；允许后推送 `files_progress`，完成时回 `files_copied { path }`，重名按 Finder 规则追加序号，绝不覆盖。`files_cancel { requestId }` 取消挂起的确认或进行中的复制。
- 整理：`files_mkdir { root, parent, name }`、`files_rename { root, path, version?, name }`、`files_move { root, path, version?, destination }`、`files_delete { root, path, version? }` 先核对（文件要带 `files_stat` 读到的版本，目录不带；版本不符回 `conflict`，名字已被占用回 `exists`），再推送确认卡，完成回 `files_done { path }`。删除确认卡带 `entry` 与文件大小或文件夹条目数；文件夹子树里有受保护或敏感的名字时整个拒绝。网关不建回收站。
- 上传：`files_upload { root, destination, name, size, hash, replace? }`（不超过 256 MiB）先核对目标并按大小与 SHA-256 在授权目录里找同内容文件，再推送确认卡；命中时直接复制并回 `files_uploaded { path, deduped: true }`，否则回 `files_upload_ready`，桌面按偏移顺序发 `files_upload_chunk { offset, data }`（解码后单块不超过 24 KiB），网关逐块回 `files_upload_ack { written }`，收满后校验长度与摘要才落盘。`replace` 为读到的版本时原子替换同名文件，否则重名按 Finder 规则改名。取消、乱序块或 60 秒收不到新块都放弃并删掉临时文件。
- 拒绝：`.git`、`.ssh`、凭据与密钥文件等受保护或敏感的名字不出现在索引里；符号链接、硬链接与特殊文件标为不可操作；越界、链接或过期版本一律返回 `files_error { error: refused | missing | conflict }`，裁决在网关进行，不依赖界面。
- 桌面侧：内置应用「远程文件」（`apps/web/src/app/apps/remote-files/`）。索引、传输任务与经手内容存在独立的本地库 `<桌面库名>-remote-files-v1`，不进 Finder 投影与桌面备份。`pnpm nx run aiao-desktop:gateway-files-browser-test` 对正式桌面构建跑 Chromium 回归：登记只授 Files 的目标、键盘浏览、预览占位、复制到「下载」并经 Finder 取回核对字节、同内容免传、确认卡拒绝与允许、增量更新、刷新后恢复与中断任务重试，冻结索引下的 conflict / refused / missing 原因、无授权目录与 zh-CN 文案，以及整理、上传、覆盖、删除与掐断连接后的重连补齐；含两次 axe 扫描，页面出现未捕获异常即失败。

### 局域网延迟测量

在采样窗口前后各请求八次已授权的 `GET /session`。浏览器记录发出和收到响应的 Unix 毫秒值，从响应头 `Aiao-Gateway-Time` 读取网关时间。用「网关时间减浏览器收到时间」与「网关时间减浏览器发出时间」作为偏差区间，每侧再留 1 ms 取整量，分别取前、后各八次的区间交集。前后区间不相交时，这轮样本需要重采。取前后两个上界中较大的值，修正网关事件到浏览器显示的时延，连续采集 30 次，按第 29 个排序值核对 P95 门槛。保留每次校时与事件时间戳，由同一浏览器采集终点。

当前工作树浏览器用例包含这一流程。[本机样本](../requirements/evidence/2026-12-02/overlay-clock-calibration.json)

### 离线回归

`pnpm nx run aiao-desktop:gateway-browser-test` 对正式桌面构建运行 Chromium 回归，涵盖启动、配对失败后重试、流式问答、用量、取消和撤销。只使用回环模型夹具，不能替代真实模型与异机验收。

在仓库根运行 `pnpm nx run aiao-desktop:gateway-test`。该目标通过固定版本的 SDK 启动其自带的 Claude Code 子进程，不需要安装全局 `claude`。测试使用临时工作目录、独立配置、合成凭据和仅监听回环地址的模型夹具。它检查 SDK 发给模型的请求内容，而不只是对事件映射函数喂假数据。

### 驱动约定

- 工作目录和进程环境由网关操作者选定，不能接受浏览器传入的 `cwd`、环境变量或 SDK 选项。
- `text` 是增量；`complete.text` 是最终快照，不应再次追加。`complete.usage` 是本轮输入与输出 token 数，不是账单。
- 默认无工具。提供提问处理器时，声明 `AskUserQuestion`、`mcp__workspace__create_file` 和 `mcp__workspace__check_script`。每条 `tool_result` 对应一个 `tool_use` ID。提问处理器返回回答映射或 `null`；连接中断、异常、超时都不授权。
- 取消会终止本轮 SDK 进程。启用历史留存后，重启并重新配对可以继续已完成的会话。回复中途网关退出时，回放把已送达的部分文字标为中断；它不代表原模型进程仍在执行。跨机恢复仍待双机验收。

### 检查工作树配对

启动网关前，可将 `AIAO_OVERLAY_WORKTREE` 设为操作者选定的 Git 工作树绝对路径。在桌面的网络设置中登记网关，同时授权编码与工作树回显能力。连接后，在 cladue 窗口点击「检查仓库配对」，可查看 GitHub origin、检出分支、当前提交和匹配的本地工作树。切换分支后再次点击即可重新读取。

启用工作树后，配对连接也可以读取该仓库的未提交文件。`overlay_pull` 按 GitHub origin 与分支请求快照，`overlay_ack` 确认已保存的游标，下次 pull 携带已确认游标即可取得变动。`overlay_read` 携带路径、版本、偏移和长度，单次最多 64 KiB。读取时网关重新校验版本，文件已变会返回 `stale_version`。Git 状态读取恰逢提交时，网关丢弃跨版本的采样并重读一次；宿主页遇到 `stale_version` 时，从最后交付的游标重新拉取整批，不发布部分字节。如果下一次读取仍因文件变化而失效，等下次轮询，不把版本变化当成断线。工作树路径始终由操作者配置。当前捕获沿用网关的文件名允许规则，按路径段检查，跳过符号链接与硬链接。

匹配本地工作树后，可在 cladue 窗口手动刷新或勾选「实时更新」。窗口显示已入库的变更类型和 Git 哈希，支持预览 512 KiB 以内的文本。远端提交后，等待本地分支核对的行会显示提示。切换分支后重新检查配对。
