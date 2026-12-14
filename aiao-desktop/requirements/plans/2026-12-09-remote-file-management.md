---
title: 远程文件管理（浏览、操作与复制）设计
date: 2026-12-09
status: Accepted
related: [ADESK-US-210, ADESK-US-213, ADESK-US-214, ADESK-US-215, ADESK-US-111, US-413, US-102, US-712]
---

# 远程文件管理设计：浏览、操作与复制

## 1. 背景与目标

桌面已经能连接「真实电脑」（已授权局域网目标）：cladue 承载远程 Claude 会话（US-213 阶段 B）、Terminal 跑远程 shell（US-215 阶段 B）、overlay 自动回显远程未提交变更（US-214）。缺口是**用户自己**面对远程机器的文件：现在只能看操作者选定的那个 Git 工作树的**索引文件**（cladue「文件」面板，≤8 KiB 只读预览），既看不到授权目录里的其他文件，也没有任何面向用户的写操作或复制能力。

本设计补齐三件事：

1. **看**：浏览操作者授权目录的完整文件树（不限 Git 索引，含未跟踪、非代码文件）；
2. **操作**：新建（文件/文件夹）、重命名、移动、删除，全部经用户确认；
3. **复制**：远程内复制、远程 → 本地（落进桌面虚拟磁盘）、本地 → 远程（上传）。

设计原则：**全部复用既有底座**——远程目标登记与能力声明（US-210）、配对与共享 WebSocket（GatewayConnections）、网关第二道闸与确认卡（US-213 AC#8）、虚拟磁盘导入路径（FileImport/FileOperations）、内置应用登记（app-manifests + registry）。不新建连接通道、不新建安全模型、不新建桌面存储体系。

## 2. 现状盘点

| 既有能力                                                                            | 所在                                                                                                                                                 | 与本设计的复用关系                                                        |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 远程目标登记 + 能力声明（`coding`/`terminal`/`overlay`）                            | [remote-targets.ts](../../apps/web/src/app/services/remote-targets.ts)                                                                               | 新增 `files` 能力；登记时授权，无授权不可见                               |
| 配对码 → 限时会话凭据 → 共享 WebSocket（`/chat`，`ready` 帧后按 `kind` 前缀分派）   | [gateway-connections.ts](../../apps/web/src/app/services/gateway-connections.ts)                                                                     | 新增 `files` 通道，帧前缀 `files_`，与 `shell_` 同构                      |
| 网关第二道闸：文件名白名单、敏感名黑名单、realpath/nlink 防链接逃逸、目录权限位校验 | [workspace-path.mjs](../../gateway/workspace-path.mjs)、[coding-worktree.mjs](../../gateway/coding-worktree.mjs)                                     | 直接复用为 files 通道的裁决层                                             |
| 版本化原子写（mkdtemp staging + rename/link、版本校验后再写）                       | `coding-worktree.mjs` 的 `write`                                                                                                                     | 复用为远程写/覆盖的落盘手法                                               |
| overlay 字节传输（`overlay_read` 64 KiB/次、`stale_version`、版本重新校验）         | [overlay-channel.mjs](../../gateway/overlay-channel.mjs)、[overlay-host-browser.mjs](../../gateway/overlay-host-browser.mjs)                         | 复用为 files 通道的字节读取与复制下载                                     |
| 确认卡（ask → waitForDecision，超时/拒绝语义）                                      | [question-permission.mjs](../../gateway/question-permission.mjs)                                                                                     | 文件操作确认复用同一形态（用户直接操作，不占用会话回合）                  |
| cladue「文件」面板：Git 索引文件树、搜索、8 KiB 文本预览、`@` 引用                  | [coding-files.ts](../../apps/web/src/app/apps/coding/coding-files.ts)、[coding-file-tree.ts](../../apps/web/src/app/apps/coding/coding-file-tree.ts) | 树索引/可见行纯函数提出共用；面板职责不变（服务对话上下文）               |
| 本地虚拟磁盘：DesktopFile、copy/move/import 操作、导入大小校验                      | `apps/web/src/app/disk/`、[file-import.ts](../../apps/web/src/app/services/file-import.ts)                                                           | 远程 → 本地的落点；上传的逆路径                                           |
| 内置应用登记（纯数据清单 + 懒加载 loader）                                          | [app-manifests.ts](../../apps/web/src/app/apps/app-manifests.ts)、[registry.ts](../../apps/web/src/app/apps/registry.ts)                             | 新增「远程文件」应用条目                                                  |
| 远程终端（Docker 隔离 shell）                                                       | US-215                                                                                                                                               | 可选联动：在远程终端打开目录                                              |
| 本地 RxDB（SQLite、live query、变更日志）                                           | US-102、US-214 的 overlay 集合                                                                                                                       | 新增 `RemoteFileIndex` 与 `RemoteTransfer` 两个集合（§6）；界面响应式更新 |

## 3. 总体架构

```
桌面浏览器                               远程机器（已授权目标）
┌─────────────────────────────┐         ┌──────────────────────────────────┐
│ 远程文件 应用窗口             │  配对码  │  agent 网关（operator-cli）        │
│ ┌────────┐ ┌──────────────┐ │ ──────▶ │  chat-socket（同一条 WebSocket）  │
│ │ 目标列表 │ │ 文件树+预览    │ │  限时凭据 │   ├─ turnChannel   （编码会话）  │
│ │（登记+  │ │ +传输队列     │ │ ──────▶ │   ├─ shellChannel  （终端）      │
│ │ 能力files│ └──────────────┘ │  files_* │   └─ filesChannel  （本设计）   │
│ │ Gateway-│                  │ ◀────── │        │                        │
│ │ Conn.   │ files_confirm 卡 │         │   第二道闸：授权 roots + 敏感黑名单 │
│ └────────┘                  │         │        ▼                        │
│ 本地 RxDB：文件索引 + 传输任务 │ 游标增量  │   AIAO_FILES_ROOTS 授权目录子树   │
│ （live query 驱动目录树）     │ ◀────── │  （缺省回退 AIAO_CODING_WORKTREE） │
│ 本地虚拟磁盘（Downloads…）    │ 导入路径  │                                  │
│ FileImport / FileOperations │ ◀────── │                                  │
└─────────────────────────────┘         └──────────────────────────────────┘
```

## 4. 网关侧设计

### 4.1 目录授权

- 操作者用 `AIAO_FILES_ROOTS` 声明可浏览的绝对目录列表（逗号分隔）；未设置时回退 `AIAO_CODING_WORKTREE`，再回退 `AIAO_OVERLAY_WORKTREE`。不设置任何目录则 `files` 能力不启用（`ready` 帧不报该能力）。
- 启动时校验每个 root：绝对路径、真实存在、目录权限位私有到操作者（沿用 `privateWorkspace` 的校验口径）。浏览与操作范围 = 各 root 的子树，路径解析一律 `realpath(dirname)` 防符号链接、逐段 `allowedFileName` 校验、`nlink === 1` 防硬链接（全部沿用现有实现）。
- 黑名单在网关裁决层直接拒绝，不依赖界面：`.git`、`.ssh`、`.aws`、凭据/密钥文件（沿用 `workspace-path.mjs` 的 `sensitive` 正则）、Docker 套接字目录等。

### 4.2 通道与协议

`filesChannel`（新文件 `gateway/files-channel.mjs`，与 `shell-channel.mjs` 同构）挂在现有 WebSocket 上。浏览器侧 `GatewayTransport` 的 `Channel` 类型加 `'files'`，帧按 `files_` 前缀分派。桌面配对时按 `ready` 帧报告的 `files` 能力开启通道。

**读族（免确认）**：

| 帧           | 载荷                       | 响应                                                                           |
| ------------ | -------------------------- | ------------------------------------------------------------------------------ |
| `files_read` | `{ path, offset, length }` | `{ bytes, eof }`；单次 ≤ 64 KiB（沿用 overlay 口径）；文本预览按需取前 512 KiB |
| `files_stat` | `{ path }`                 | `{ kind, size, mtime, hash }`                                                  |

目录列举与索引走 `files_index` 帧（Q8 拍板，见 §6）：网关维护授权目录的索引快照与单调游标，桌面带上次的游标请求增量 `files_index { since }` → `{ cursor, upserts, removals, truncated }`，写进本地 RxDB 集合，目录树由本地查询消费。

**内容按需原则**：文件内容默认不传输、不预取、不随索引同步——只在三种「需要的时候」拉取：预览（`files_read` 取前 512 KiB）、复制到本地（`files_read` 全量流式）、上传（hash 协商命中则零字节）。索引集合只含元数据，索引同步的开销与文件大小无关；点开目录/预览大文件都不触发全量传输。

**写族（全部经确认卡）**：

| 帧             | 载荷                                                                   | 备注                                                                                                                                          |
| -------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `files_mkdir`  | `{ path }`                                                             |                                                                                                                                               |
| `files_write`  | `{ path, content?, hash, version\|null, mode: 'create'\|'overwrite' }` | 单文件 ≤ 512 KiB；先做内容寻址协商（§4.4，hash 命中免传 `content`）；创建走 `wx`，覆盖要求带 `files_stat` 读到的版本；落盘走 staging + rename |
| `files_rename` | `{ path, name, version }`                                              | 版本 = 目录或文件的 `files_stat` 快照                                                                                                         |
| `files_move`   | `{ path, destination, version }`                                       | 目标同授权范围内                                                                                                                              |
| `files_delete` | `{ path, version }`                                                    | 确认卡强调不可逆                                                                                                                              |
| `files_copy`   | `{ source, destination, version }`                                     | 网关本地复制；大文件推 `files_progress` 帧                                                                                                    |

**实现对照（2026-12-14）**：上传没有单独的 `files_write`，与分块上传合成一个帧族——`files_upload`（带大小、摘要与可选的覆盖版本，先协商、再确认）→ `files_upload_ready` → `files_upload_chunk` / `files_upload_ack` → `files_uploaded { deduped }`；整理操作完成统一回 `files_done`。删除前网关数清条目，子树里有受保护或敏感的名字就拒绝。细节见 [网关说明](../../gateway/README.md#远程文件)。

**确认族**：写族请求到达后，网关发 `files_confirm { id, operation, path, destination?, size? }` 到桌面窗口，用户回答 `files_decision { id, allow, name? }`。超时（60 s，沿用现有口径）视为拒绝。删除与覆盖的确认卡文案单独强调不可逆。

**版本与一致性**：`files_stat { path }` 返回 `{ kind, size, mtime, hash }`；写族均要求携带读到的版本，网关在执行前重新校验，变化即回 `conflict`——与「版本校验后再写」的既有惯例一致，保证断线重试不重放、竞态不覆盖。

### 4.3 边界条件

- 二进制文件可 `files_stat`/复制，不可预览（预览面板显示占位与元信息）。
- 符号链接、硬链接、socket、FIFO：索引中标出类型，不可读、不可操作（沿用 `lstat` + `nlink !== 1` 拒绝口径）。
- 写族失败一律回结构化错误（`exists`/`conflict`/`missing`/`refused`），不抛裸异常——对齐 `workspace-server.mjs` 的工具错误口径。

### 4.4 网关内容索引（内容寻址）

- 网关为授权 roots 维护「mtime + size → sha256」索引：首次需要某文件的 hash 时计算并缓存；`mtime + size` 未变视为内容未变（大部分文件不变，索引稳定），变化后下次读取时重算。惰性计算，不做启动全量预扫。
- `files_stat` 返回 `{ kind, size, mtime, hash }`。上传协商：客户端先发 `files_write { hash, … }`（不带 `content`），网关在授权 roots 内查找同 hash 文件，命中则直接从该文件复制到目标路径（link + rename 原子落盘），回 `{ deduped: true }`；未命中回 `{ deduped: false }`，客户端再分块传内容。把本地已有的同一文件传回远程（两端内容相同的常见场景）几乎总是命中——增量来自内容相同，而不是文件相同。
- 命中来源只限授权 roots 内的文件，不建网关侧内容池（避免网关额外持有文件副本；候选阶段再评审）。

## 5. 桌面侧设计

### 5.1 应用登记

- `app-manifests.ts` 新条目：`id: 'remote-files'`，`kind: 'builtin'`，默认不固定 Dock、不出现在 Applications 之外的特殊处理（与 coding 同档）；`registry.ts` 加懒加载 loader。窗口单实例（`single: true`），尺寸与 min 尺寸对齐 Finder。
- `RemoteTargets` 的 `TARGET_CAPABILITIES` 加 `'files'`；登记面板多一项「文件管理」授权勾选。已登记目标缺该能力时，窗口内目标显示为不可用并给出去登记入口（对齐 US-210 AC#3「不伪装为已连接」）。

### 5.2 窗口结构

- 左栏：远程目标列表（身份、连接状态、失败原因与重试——复用 GatewayConnections 的重连语义）。
- 主体：目录树 + 文件列表（树由本地 RxDB 的 `RemoteFileIndex` live query 驱动，§6；`indexWorktreeFiles`/`visibleWorktreeRows` 纯函数提出共用）；文件名过滤；选中文件右侧预览（文本 ≤ 512 KiB，二进制占位）。
- 底部：传输队列（复制/下载/上传任务、进度、取消、失败重试），任务状态持久化于 `RemoteTransfer` 集合，窗口重开不丢。
- 菜单/快捷操作：新建文件夹、新建文件（进预览编辑后保存）、重命名、移动（树内拖拽，同目标内）、删除、复制到…（见 §7）。
- 可选联动：条目「在远程终端打开目录」（US-215 通道把 shell 的 cwd 切到该目录）；「在 cladue 查看该仓库」互链。

### 5.3 断线与错误

- 断线：读写进行中标记失败，不静默重放；重连后由版本校验兜底（网关回 `conflict` 即提示用户刷新）。
- 索引补齐：重连后桌面带本地保存的游标请求增量，断线期间的目录变化自动补齐；游标落后于网关保留的范围时，网关回完整快照（§6）。
- 操作失败回结构化原因，界面显示原因与重试入口，不伪装成功。

## 6. RxDB 的利用与增量传递

**索引层走网关协议 + 本地 RxDB（Q8 拍板，2026-12-14）**：与 [ADESK-US-214](../stories/application/ADESK-US-214-working-tree-overlay-sync.md) 回显一致，网关进程内不运行 RxDB、不用 RxDB 复制协议。网关为授权目录维护索引快照（`{ root, path, kind, size, mtime, hash? }`，主键 `[root, path]`）和单调递增的游标：启动时全量扫描，此后由文件监听把变化按短窗口合并进快照、推进游标，监听不可靠时退回定时快照比对。桌面带上次的游标请求 `files_index { since }`，网关只回这之后的新增、修改与删除；游标早于网关保留的变更窗口时回完整快照并带 `reset`。桌面把结果写进本地 RxDB 集合，目录树由本地查询驱动。**索引只有网关一个写者、桌面只读，不会发生写冲突。** RxDB 网关同步能力仍随平台 US-712 阶段 B 另立，本设计不是它的消费者。

**内容层不用 RxDB replication（沿用仓库既有决策）**：US-214 技术笔记已定「协议不依赖网关 RxDB 或 RxDB replication backend」——该决策针对的是**内容字节**，本设计沿用。原因有三：

1. **replication 的增量是文档级，不是字节级**：把文件内容映射为「一个文件一个文档 + attachment」后，改一行字仍是整文件重传；RxDB 的复制协议不做 rsync 式内容 delta。
2. **git 是代码文件内容的真相源**：overlay 已按「git 状态 + blob oid」判定内容变更；再引入一份文档级内容复制会造成双真相源冲突。
3. **写操作不能走文档同步**：新建/重命名/删除/覆盖必须经用户确认卡由网关裁决执行（§4.2），不能由「文档已变更、复制过去」绕过第二道闸。

**本地 RxDB 集合**：

- **`RemoteFileIndex`**：按游标拉取的索引集合（本地落库，含每个目标的游标），目录树用本地查询订阅，变更到达即响应式更新；断线时已索引部分可离线浏览，重连按游标补齐。
- **内容寻址 blob 索引集合**（`RemoteFileBlob`）：`{ hash, size, desktopPath, stamp }`，记录「本窗口经手过的内容」——复制到本地的文件（含其 `DesktopFile` 路径与版本戳）；预览内容只留内存缓存，不落库。远程 → 本地复制时先比对 `files_stat` 的 hash：命中且本地文件版本戳未变 → 直接从本地文件复制字节，**零传输**；未命中才走 `files_read` 拉取，落盘后登记。同一内容跨目标、跨时间只传一次。版本戳用虚拟磁盘既有的 `modified:size` 口径，戳变即索引失效（弃用重拉），不做后台全盘扫描。
- **`RemoteTransfer`**：复制/下载/上传任务的路径、方向、状态持久化，窗口重开不丢任务与失败原因；进度值留在内存帧，只落状态。
- **增量边界**：索引增量 = 网关游标（快照 + 监听合并，网关单写者）；内容增量 = **文件级内容寻址**（hash 相同零传输：本地 blob 索引 + 网关 mtime/size 索引，§4.4）。滚动哈希分块（超大文件只传变化区间）仍列候选。

## 7. 复制语义（核心）

### 7.1 远程 → 远程（同目标内，含跨目录）

网关本地 `files_copy`，确认卡展示源与目标；大文件推 `files_progress` 进度帧；可取消。跨目录与同目录重名（自动/手动重命名规则沿用 Finder 的 `uniqueName` 口径）都走这一条路径。

### 7.2 远程 → 本地

`files_stat` 先比对内容 hash：本地 `RemoteFileBlob` 索引命中且版本戳未变 → 直接从本地文件复制字节（零传输）；未命中才 `files_read` 流式拉取。落点：**桌面虚拟磁盘**（默认 Downloads，可选任意 Finder 目录，用现有文件夹选择器）。落盘走 `FileImport.importFiles` 同一条导入路径（`DesktopFile` 实体、导入大小校验、toast 提示），因此天然继承：重名处理、磁盘空间校验、回收站语义、US-111 备份与桌面存储规则；落盘后在 `RemoteFileBlob` 登记 `hash ↔ DesktopFile 路径`。大文件分块 + 进度 + 可取消；中断可重试（重开任务重新读取，不做断点续传）。

### 7.3 本地 → 远程

Finder 里选文件（或拖入远程文件窗口）→ 本地算好 sha256，先发 `files_write { hash }` 与网关做内容寻址协商：网关在授权 roots 内找到同 hash 文件即免传内容（§4.4），否则走分块上传帧族（`files_upload_begin/…_chunk/…_end`，与 7.1 的进度帧同构）。网关确认卡展示目标目录、文件名、大小；允许文件名规则与敏感路径在网关裁决（界面只做预检，不承担安全）。覆盖已存在文件必须带版本并经确认。

### 7.4 跨目标复制（A 机 → B 机）

v1 不支持直传：经本地中转（下载到本地虚拟磁盘，再上传到 B 机）。直传列为候选阶段（需要双网关流式转发，收益小、风险大）。

## 8. 与既有故事的边界

- **US-210**：本设计落地其正文预留的「远程 Finder 后续阶段」。建议新建用户故事承接（不塞回已关闭的 210 阶段 A）；210 只加能力声明与登记勾选。
- **US-213 cladue**：不变。cladue「文件」面板继续服务**模型**的工作树上下文（Git 索引、8 KiB、`@` 引用）；本窗口服务**用户**的通用文件管理。两者入口互链，职责不合并。
- **US-214 overlay**：不变。overlay 是「未提交变更的自动回显 + 提交后清理」，以 git 为真相源；远程文件窗口是「用户按需的现场快照」，以文件系统为真相源。复制到本地的文件是普通 `DesktopFile`，**不是** overlay 注入，不参与提交清理。`RemoteFileIndex` 与 overlay 行是两套集合，不互相派生。
- **US-215 终端**：仅可选联动（打开目录）。终端里的改动会经 overlay 照常捕获，与本窗口浏览互不干扰。
- **US-111 备份**：远程 → 本地落盘的文件随桌面磁盘语义备份；远程目标自身不被备份。
- **US-712**：Q8 拍板后本设计不引入网关端 RxDB 与复制协议，索引与内容都走网关协议；RxDB 网关同步能力仍随 US-712 阶段 B 另立，两者互不依赖。
- **安全**：延续 US-213 AC#8 的原则——目录白名单与敏感黑名单在网关裁决，不依赖用户界面，也不因用户确认而放行越界路径。

## 9. 分阶段交付

| 阶段 | 范围                                                                                                                                                                                                                  | 关闭判据                                                                                                                                                                                                                               |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | 网关索引快照与游标增量（监听合并，轮询兜底）+ 第二道闸 + 内容寻址（§4.4）；本地 `RemoteFileIndex`（按游标拉取）/`RemoteTransfer`/`RemoteFileBlob` 集合；窗口浏览/预览；远程内复制；远程 → 本地下载（hash 命中零传输） | 本机档端到端：索引全量构建与增量同步（checkpoint 补齐）、文本预览（≤ 512 KiB）、二进制占位、同 hash 复制免传、复制与下载的进度/取消/失败重试、窗口重开后任务与索引仍在，`gateway-test` 风格回归 + 浏览器 e2e（沿用既有测试底座与夹具） |
| B    | 局域网档：登记目标接入（能力 `files`）、断线恢复（索引游标补齐）、本地 → 远程上传、重命名/移动/删除                                                                                                                   | 按真实授权目标验收；文件操作确认卡延迟沿用 US-213/215 的 P95 口径（本机 ≤ 200 ms / 局域网 ≤ 300 ms，时钟偏移校准复用 LAN 套件）                                                                                                        |
| 候选 | 跨目标直传、Finder 侧栏卷集成、缩略图预览、内容级增量（滚动哈希分块）                                                                                                                                                 | 另行评审                                                                                                                                                                                                                               |

## 10. 拍板结果（2026-12-14）

| #   | 问题                | 结果                                                                                          |
| --- | ------------------- | --------------------------------------------------------------------------------------------- |
| Q1  | 窗口形态            | 独立内置应用「远程文件」；Finder 侧栏卷留作候选                                               |
| Q2  | 删除语义            | 直接删除 + 不可逆确认卡；网关回收站列为候选                                                   |
| Q3  | 远程 → 本地默认落点 | Downloads，可改选任意 Finder 目录                                                             |
| Q4  | 授权目录            | `AIAO_FILES_ROOTS` 显式授权，未设置时回退编码工作树、再回退回显工作树                         |
| Q5  | 读族是否免确认      | 读免确认，写族全部确认                                                                        |
| Q6  | 承载方式            | 新建 [ADESK-US-219](../stories/application/ADESK-US-219-remote-files.md)，US-210 只加能力声明 |
| Q7  | 内容寻址去重范围    | 只查授权目录里的同哈希文件与本窗口经手的内容；内容池与全盘扫描列为候选                        |
| Q8  | 索引同步方式        | 网关协议 + 本地 RxDB（与 US-214 一致），不在网关运行 RxDB，不依赖 US-712 阶段 B               |

约束汇总见 [D-35](../decisions.md#d-35远程文件管理的协议与授权边界)。

## 11. 风险

- 大目录列举性能：懒加载 + 游标分页；索引集合同步上限（沿用 1999 路径口径），超限 `truncated` 标记。
- 索引集合的写入量：游标增量只发变化行；内容不入库，避免本地 RxDB 变更日志膨胀（沿用 overlay 决策）。
- WebSocket 背压：写族帧沿用 128 KiB 缓冲上限检查；大文件一律分块（≤ 64 KiB/帧）与进度帧。
- 网关持有操作者文件系统权限：写族全部确认卡 + 版本校验 + 原子写，不可逆操作单独强调；越界路径网关拒绝（不依赖界面）。
- 监听事件风暴：git 操作（checkout/pull）瞬间改大量文件——网关把监听事件按短窗口合并后再推进游标；监听不可靠时退回定时快照比对。
- 网关部署形态：索引快照与哈希缓存只在网关进程内存里，进程重启后重新扫描；不引入新的运行时依赖，也不在授权目录里写任何文件。
- blob 索引腐烂：`RemoteFileBlob` 指向的本地文件被编辑/删除后索引失效——用版本戳（`modified:size`）前置校验，戳变即弃用并重新拉取；索引行按 LRU 上限清理。
- hash 计算成本：网关按 `mtime + size` 惰性缓存，内容未变不重算；大文件 hash 只在协商时计算一次，客户端上传前算一次并随任务状态复用。
- 与 overlay 的重复数据：两者目的不同（自动回显 vs 手动浏览），不合并；远端同一文件被复制到本地后若再被 overlay 捕获，以 git 语义为准，互不覆盖。
