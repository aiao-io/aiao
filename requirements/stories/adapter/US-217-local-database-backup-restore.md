---
id: US-217
title: 本地数据库一致性备份与恢复
status: Done
priority: High
epic: epic-004-future-features
created: 2026-09-15
updated: 2026-10-06
tags: [adapter, backup, restore, local-first]
---

<!--
INVEST 检查清单:
- [x] Independent: 不依赖工作树 / commit graph；备份边界基于现有本地数据库
- [x] Negotiable: 归档布局、资源预算和 adapter 接口在 plan 阶段冻结
- [x] Valuable: 用户可保存一致的数据库状态，并在迁移或误操作后恢复
- [x] Estimable: 阶段 A 已验证 PGlite 有界流水线与 IndexedDB 原子恢复，契约冻结在技术笔记
- [ ] Small: 涉及多种存储引擎，按 A / B / C 分阶段，不拆子故事文件
- [x] Testable: 各阶段复用公共契约，并覆盖运行时失败、进程中断及恢复后行为
-->

# 用户故事：本地数据库一致性备份与恢复

## 作为/我想要/以便

**作为** 使用本地适配器保存业务数据的应用开发者
**我想要** 在数据库运行期间生成可验证的一致备份，并安全恢复到兼容的新存储位置
**以便** 在设备迁移、存储损坏或误操作后恢复数据库状态，明确知道备份是否完整、恢复是否成功，以及哪些外置内容需要另行备份

## 现状与证据

Electron SQLite、Electron PGlite 与 Tauri SQLite 的故事均将数据库导入、导出、热备份和损坏修复排除在范围外：
[US-207](./US-207-desktop-local-database.md)、[US-208](./US-208-electron-pglite-data-directory.md)、
[US-210](./US-210-tauri-sqlite-local-database.md)。桌面文件存储的验收路径是退出应用后复制整个应用数据目录，
见 [US-504](../plugin/US-504-electron-local-file-storage.md) AC#3 与
[US-505](../plugin/US-505-tauri-local-file-storage.md) AC#3；这不是可由应用调用的一致性备份接口。

浏览器侧连这条路都没有。仓库里唯一的数据库导出入口曾是 DevTools Settings 的数据库下载：它在 OPFS 里搜索 SQLite 文件直接热拷贝。
[US-904](../future/US-904-devtools-native-storage-contract.md)（`Done`）把它作为不安全入口停用，browser / Electron / Tauri 的
`settings` provider 对 `export` 恒回 `export_unsupported`（[`read-only-settings.ts`](../../../packages/rx-devtools/src/provider/read-only-settings.ts)），
并在 Out of Scope 写明「可靠导出需要 adapter 参与阻止重连并生成一致快照，必须另立故事」——本故事就是那条故事。
PGlite 自带的 `dumpDataDir()` / `loadDataDir` 在仓内也没有调用方，复验：
`grep -rlE 'dumpDataDir|loadDataDir' packages/*/src apps/*/src --include='*.ts'` 无结果。

本故事只认领数据库快照与恢复。`rx-plugin-storage` 管理的外置文件内容不属于数据库归档；
调用方必须能识别该限制，不能在外置文件未备份时报告“完整应用备份成功”。

加密库的认证域由 [`AiaoRxAdapterPGlite.#initEncryption()`](../../../packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts)
传入 `rx.config.dbName`，[`buildAAD()`](../../../packages/rx-adapter-encrypted/src/envelope.ts)
将数据库认证域纳入认证数据。因此，移动存储位置与更改加密身份是不同操作，首版只支持前者。

## 交付阶段

| 阶段 | 状态 | 交付                                                                                                                    | 必过 AC          | 门禁                                                                        |
| ---- | ---- | ----------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------- |
| A    | ✅   | PGlite 快照格式、导出与恢复，冻结公共契约。已交付；AC#9 / AC#14 的保留由阶段 C 关闭                                     | AC#1～15         | 先验证有界内存、事务一致性及目标存储的原子恢复；冻结首批兼容组合与资源预算  |
| B    | ✅   | SQLite 共享层适配器（wa-sqlite / sqlite-wasm / sqlite / sqliteai）。已交付；AC#16 的 WAL 实跑由阶段 C 的桌面 host 关闭  | AC#1～14、16～17 | 复用 A 的公共契约；四个 adapter 的承诺组合通过 transaction / WAL 一致性验证 |
| C    | ✅   | Electron / Tauri SQLite 与 Electron PGlite host。已交付；三 OS packaged smoke 与跨 OS 恢复由 `release-desktop.yml` 跑绿 | AC#1～14、18～21 | host 一致快照及流传输通过公共契约；三 OS packaged smoke 全绿                |

AC#1～14 是公共契约，从阶段 A 起执行，后续每个新增支持组合都必须通过。一个 PR 只交付一个阶段。
尚未交付的组合必须明确拒绝备份和恢复请求，不得回退成直接复制活动数据库文件。
拒绝行为通过测试不等于该组合已支持，也不能据此将其所属阶段标为完成。

## 范围边界

### In Scope

- 从已连接的本地数据库生成有版本、有完整性校验的快照；以一个已提交事务边界为准。
- 保存全部持久化数据库状态，包括用户表、关系、系统表、变更历史、数据库对象及适配器内部元数据；恢复后能够继续读写和使用原有历史。
- 恢复到未使用、未连接且可独占的兼容目标存储；兼容性由明确的支持矩阵判定。
- 对加密字段保持存储态密文，保留解锁必需的非秘密元数据；密钥、口令及 key provider secret 不进入归档。
- 使用流式或等效有界内存方式处理大型数据库，支持取消，处理输入 / 输出错误、空间不足及恢复时的进程中断。
- 通过可判别的结果和错误表达兼容性、完成状态、恢复限制及外置文件边界。

### Out of Scope

- 不同 adapter 之间或不同数据库引擎之间的数据迁移、格式转换及 schema / change-codec 自动升级。
- 覆盖或合并非空数据库、选择性恢复实体、JSON / CSV 导入导出。
- 加密认证域更名、密钥轮换、恢复时解密再加密；密钥生命周期仍由 [US-803](../future/US-803-local-encryption.md) 管理。
- 远端权威适配器（HTTP / Supabase）及实验性微信小程序适配器。
- `rx-plugin-storage` 的外置文件本体、任意应用文件、整机 / 应用设置备份。
- 损坏数据库的自动修复；损坏或不完整归档只允许拒绝，不得猜测性恢复。
- 桌面任意路径授权、系统文件选择器和备份 UI；调用方提供受控的输入 / 输出流及目标位置。

## 恢复与完成语义

### 目标与独占

“空目标”指不存在或不含任何数据库内容的未使用存储位置。已初始化的引擎目录、系统表或元数据，即使没有业务记录，也不视为空目标。
恢复入口不能依赖先执行会建表或迁移的普通 `connect()`；目标配置与预期 schema 由调用方预先提供。

内存目标只承诺当前实例内可用；实例结束后须从归档重新恢复。跨重启的持久化及未完成状态检查只适用于持久化目标，
内存目标以新实例重新恢复同一归档验证独立可用性。

“未连接”覆盖所有可能访问同一底层存储的实例、标签页、窗口和进程。必须先取得目标的独占使用权，再检查空状态，
并保持独占直到恢复完成或失败处理结束；期间其他连接及恢复请求必须被拒绝。无法保证独占的组合不得声明支持恢复。

### 校验与失败原子性

归档必需元数据与目标配置在写入目标数据库前完成兼容性检查。全量摘要、载荷格式及归档声明与实际数据库状态的一致性，
必须在恢复库对普通连接可见前验证完成；允许使用隔离的临时存储，不要求整份归档驻留内存。

恢复只有在数据库完整、验证通过并完成该后端承诺的持久化后，才可对普通连接可见。失败时不暴露半恢复库，
不修改已有数据库，也不删除其他操作或应用拥有的文件。可处理的错误应清理本次临时资源并允许重试；若清理失败，
须返回可判别的待清理状态并拒绝连接，后续可安全清理后重试。

恢复进程中断后，重新打开目标只能得到完整且已验证的恢复库，或可判别的未完成状态；未完成状态必须支持安全清理后重试，
不得通过自动初始化将半恢复内容掩盖为空库。中断可能发生在完成持久化但尚未返回成功结果时，重新打开的判定不得依赖原调用进程仍存活。

### 成功与取消

备份成功要求快照、元数据和完整性信息全部生成，并且输出端确认完成；只创建流或写出部分内容不算成功。
输出端确认的具体含义及持久化责任须在 API 文档中明确。恢复成功要求满足前述校验、持久化和可连接条件。
成功提交边界前的取消必须终止操作并执行失败处理；已完成操作不会因迟到的取消回退。错误不得返回成功结果，不完整输出不得被恢复入口接受。

备份失败或取消后，源数据库仍可正常读写，不遗留本操作持有的事务、锁或句柄；成功快照之后发生的源库写入不属于该归档。

### 加密与兼容性

加密库允许更换设备或物理存储位置，但必须保留原数据库认证域（当前为 `rx.config.dbName`）及实体身份。
认证域写入归档元数据，并在恢复前匹配；不匹配时拒绝。保留 `rx_db_keyring` 的 salt、kid、KDF 标识、verifier 等非秘密元数据。
备份和恢复不要求解锁，恢复库默认保持锁定；缺少或错误的密钥只导致解锁失败，不改变已恢复的密文。

支持矩阵必须逐项列出 adapter 标识、源 / 目标存储后端、运行环境、引擎版本 / 必需扩展、AiaoRX 版本以及 system schema / change-codec 版本。
相同引擎或相同 adapter 族不自动代表兼容；首版只承诺矩阵中同一 adapter 的组合。
归档记录格式版本、上述兼容性信息、schema 指纹、加密认证域（适用时）及完整性摘要。
schema 指纹的规范化规则与必需元数据在 plan 阶段冻结；未知版本、缺失依赖或未声明的组合必须拒绝。

## 验收标准

|   # | 阶段 | 前置条件                                                                  | 操作                                                                                                   | 预期结果                                                                                                                     | 状态 |
| --: | :--: | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | :--: |
|   1 | 公共 | 数据库含用户数据、关系、变更历史、系统元数据及数据库对象                  | 创建快照并恢复；持久化目标重启，内存目标在新实例从同一归档恢复；继续写入、读取历史及执行适用的同步操作 | 数据和持久化历史一致；约束、索引、触发器及适用的序列 / 搜索对象正常工作；恢复不产生额外业务变更历史                          |  ✅  |
|   2 | 公共 | 数据库含 bigint、binary、日期、JSON 与 nullable 字段                      | 创建并恢复快照，通过 adapter 读取                                                                      | 所有值及 JavaScript 类型与备份边界时一致，不通过普通 JSON 序列化丢失类型                                                     |  ✅  |
|   3 | 公共 | 存在并发写入和多语句事务                                                  | 在提交 / 回滚期间创建快照，用已知提交顺序验证恢复结果                                                  | 快照对应调用开始至快照捕获完成之间的一个已提交事务边界；包含该边界前全部已提交数据，不含半个事务及未提交数据                 |  ✅  |
|   4 | 公共 | 实体及变更历史含加密字段，分别处于锁定与解锁状态                          | 备份并检查解压后的全部载荷，再恢复；使用原密钥、错误密钥及无密钥分别读取                               | 哨兵明文与密钥不出现在载荷中；检查方法能检出故意含明文的对照归档；原密钥可解锁，错误或缺少密钥时不泄露明文，密文不变         |  ✅  |
|   5 | 公共 | 有完整兼容归档，以及逐项缺失或不兼容的元数据、扩展配置或 schema 指纹样本  | 用预先提供的目标配置校验并恢复                                                                         | 兼容样本可恢复；其余在写入目标库前拒绝，错误指出不兼容项；无需先初始化目标库                                                 |  ✅  |
|   6 | 公共 | 归档截断、内容与摘要不符、格式损坏，或声明与载荷不一致                    | 执行恢复，包括完整性问题直到流末尾才可发现的样本                                                       | 抛稳定错误；不对普通连接暴露恢复库；目标数据库内容保持恢复前状态，临时资源按失败语义清理                                     |  ✅  |
|   7 | 公共 | 归档有效，但目标含业务数据、仅含引擎 / 系统初始化内容，或已被任一实例连接 | 执行恢复                                                                                               | 在写入目标库前拒绝，已有数据、连接和 adapter 状态不受影响                                                                    |  ✅  |
|   8 | 公共 | adapter / 存储组合尚未实现备份或恢复能力，或不在兼容矩阵中                | 分别调用备份及恢复入口                                                                                 | 返回稳定的能力不支持或不兼容错误；不复制活动数据库文件，不产生成功结果或修改目标库                                           |  ✅  |
|   9 | 公共 | 固定运行环境、行 / 字段大小及流缓冲预算，数据库总量逐级增大               | 测量备份和恢复相对同规模空闲数据库的新增峰值内存，包含 JS、WASM、Worker / host 及 IPC 缓冲             | 新增峰值不随数据库总量线性增长，满足 plan 冻结的预算；不能以完整 Blob / ArrayBuffer 包装成流通过验收                         |  ✅  |
|  10 | 公共 | 正在备份或恢复，尚未越过成功提交边界                                      | 在读取、写入及最终完成阶段注入取消、断流、I/O 错误、磁盘满或存储配额不足                               | 返回可判别失败，不报告成功；不完整归档被拒绝；目标遵守失败原子性；释放本操作资源，源库仍可读写；清理失败时明确报告待清理状态 |  ✅  |
|  11 | 公共 | 有效归档正在恢复到持久化目标                                              | 在数据写入、验证、持久化及对外可见的边界前后强制结束进程或 Worker，再用新实例打开目标                  | 只能得到完整且已验证的数据库，或可判别的未完成状态；未完成状态能安全清理并重新恢复；半恢复库不会被连接或自动初始化掩盖       |  ✅  |
|  12 | 公共 | 同一目标存在竞争访问                                                      | 测试两次恢复并发，以及取得独占权前、恢复期间其他实例 / 标签页 / 窗口 / 进程发起连接                    | 同时最多一个操作拥有目标；竞争请求明确拒绝；独占覆盖空状态检查到完成或失败处理，不存在检查后被连接的窗口                     |  ✅  |
|  13 | 公共 | 加密归档含原认证域及 keyring 非秘密元数据                                 | 分别恢复到同认证域的新位置，以及认证域不同的目标                                                       | 前者恢复后保持锁定并可用原密钥解锁，salt / kid / verifier 等完整保留；后者在写入目标库前拒绝，不尝试重新加密                 |  ✅  |
|  14 | 公共 | 数据库启用 rx-plugin-storage 且引用外置文件                               | 请求备份，读取结果及归档元数据，再恢复数据库                                                           | API 结果和归档以可判别字段声明范围仅为数据库、外置文件未包含；文档说明文件须另行备份恢复；不报告完整应用备份成功             |  ✅  |
|  15 |  A   | PGlite 的 memory / IndexedDB / OPFS-AHP 后端能力已逐项声明                | 对阶段承诺的源 / 目标组合运行公共契约；快照后关闭源实例，再从归档恢复                                  | 已支持组合全部通过，不依赖源实例、Worker 或原存储仍存在；未支持组合明确拒绝                                                  |  ✅  |
|  16 |  B   | SQLite 使用 WAL，存在已提交但尚未 checkpoint 的数据及在途写入             | 创建并恢复快照，同时执行公共事务一致性契约                                                             | 保留快照边界前 WAL 中已提交的数据；不直接复制活动主文件而遗漏 WAL，不包含未提交数据                                          |  ✅  |
|  17 |  B   | wa-sqlite、sqlite-wasm、sqlite、sqliteai 的能力矩阵已冻结                 | 四个 adapter 对承诺的组合运行公共契约及 SQLite 契约                                                    | 共享语义全部通过；差异由能力矩阵明确表达；跳过测试或返回不支持不能计为该组合通过                                             |  ✅  |
|  18 |  C   | Electron / Tauri SQLite 或 Electron PGlite host 已连接                    | 创建快照，退出进程，在兼容的新数据位置恢复并启动打包应用                                               | 数据库状态及后续读写正常；归档不依赖源应用数据目录仍存在                                                                     |  ✅  |
|  19 |  C   | 桌面源库存在活动事务、WAL 或 host 侧句柄                                  | 创建快照，分别验证成功、失败和取消路径                                                                 | host 保证事务一致性；源库仍可读写；本操作临时文件、事务、锁和句柄均被释放，清理失败可判别                                    |  ✅  |
|  20 |  C   | Linux、macOS、Windows 打包产物及支持矩阵已就绪                            | 每个平台运行本平台备份恢复 smoke，并验证矩阵声明的跨 OS 组合                                           | 各承诺组合均可恢复，格式语义一致；不依赖开发机路径、未打包依赖或未授权文件系统访问                                           |  ✅  |
|  21 |  C   | 大型归档通过 renderer / host 通道传输，消费者可能缓慢或断开               | 验证背压、取消及通道断开，并在 host / renderer 协议不兼容时发起操作                                    | 传输符合公共内存预算；断开时终止操作并遵守失败语义；错误可判别；协议不兼容时在修改目标前拒绝                                 |  ✅  |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

阶段 A 的验收记录（测试均在 `packages/rx-adapter-pglite/src/__tests__/backup/`，Chromium 真浏览器）：

- AC#1：`backup-roundtrip.spec.ts` 覆盖 memory / IndexedDB 源与目标的四种组合；`rx_change` 逐行一致、索引 / 触发器 / 序列集合一致，
  恢复后唯一约束、`ON DELETE SET NULL` 与新变更的序号接续都经过验证，IndexedDB 目标断开后以新实例重开，内存目标以两个独立实例恢复同一归档。
  同步类型为 None 的库没有远端可推拉，「适用的同步操作」落到同步依赖的本地变更历史；PGlite 未启用搜索插件，没有搜索对象可验。
- AC#2：种子数据含 bigint 边界、70 KB 二进制、日期、JSON 与空值，恢复后按 JavaScript 类型逐字段比较。
- AC#3：`backup-concurrency.spec.ts` 在排队中的多语句事务、回滚事务与单条写入之间发起备份。adapter 的串行队列加上快照期间持有的
  查询锁 / 事务锁，使边界落在队列里的一个确定位置；测试断言它是已知提交顺序的前缀、成对事务不被拆开、回滚内容不出现。
  这两把锁只管本运行时：`idb` 存储上每个连接各有一份内存视图，所以源库还被其他连接持有时（同页面另一个实例、或经 Web Locks
  可见的其他标签页 / Worker）备份报 `target_busy`。视图只在打开时从 IndexedDB 读入，所以「此刻没有对端」还不够：每次打开都在
  标记库里把存储的世代号加一，备份要求本连接打开时独占、且此后世代号没变。长连接在后来的对端提交并关闭后被拒、重连后放行；
  打开时有对端的连接即使对端已关也被拒；独占的长连接跨自身提交照常备份；环境不提供 `navigator.locks.query()` 时报
  `unsupported_combination`。唯一持有者（打开晚于所有写连接）备份时包含此前各连接的提交，以上都由该文件断言。
  快照依赖的 PGlite 未声明内部件（两把互斥锁与 `Module.FS`）在使用前探测，缺失即报 `unsupported_combination`（`pglite-exclusive.spec.ts`）。
- AC#9（保留已由阶段 C 关闭）：`backup-memory.spec.ts` 用按位置生成字节的虚拟文件系统跑完整流水线，数据量 4 MB → 32 MB 时在途字节恒定且不超过两帧
  （2 × 64 KiB）。这是结构性上界，没有测量进程级峰值内存（浏览器不暴露可靠的 WASM + JS 峰值）；PGlite 空闲时本就把整个数据目录放在
  WASM 堆里，这部分属于同规模空闲库的基线。
- AC#10：取消、断流、源 / 目标 I/O 错误、`QuotaExceededError`（备份输出端与恢复的 IndexedDB 提交段各一例）、`lock_timeout` 与
  `cleanup_pending` 均在 `backup-failure.spec.ts`。
- AC#11：`backup-interrupt.spec.ts` 在真实 module Worker 里恢复，到达 `streaming` / `marker-written` / `files-written` / `verified` /
  `persisted` / `returned` 后由主线程 `terminate()`，再以新实例检查状态、清理并重新恢复；「提交之后、关闭落盘完成之前」被杀的
  中间态以「部分文件 + 标记」构造，同样报 `restore_incomplete` 并可清理。
- AC#12：竞争实例以同页面的第二个 AiaoRX 实例代表。独占依赖 Web Locks 与 IndexedDB 标记，两者都按 origin 生效，与请求来自哪个
  标签页无关；浏览器里没有跨进程访问同一 IndexedDB 的路径。
- AC#14（保留已由阶段 C 关闭）：`scope: { database: 'included', externalFiles: 'excluded' }` 是库级常量，写入结果与 manifest 并在往返测试中断言；
  README 与 `AiaoRxBackupResult` 的 TSDoc 说明外置文件须另行备份。没有在启用 `rx-plugin-storage` 的库上实跑一遍。

阶段 B 的验收记录（公共契约写成 `packages/rx-adapter-sqlite-core/src/__tests__/shared-backup-*.suite.ts` 五个共享套件，
四个 adapter 各自的 `src/__tests__/backup/*-backup.spec.ts` 与 sqlite-core 自己的 memdb 后端逐一接入，Chromium 真浏览器）：

- AC#1～8、10～13：与阶段 A 同一组断言搬进共享套件——内存 / 持久化四种源目标组合、`rx_change` 逐行一致、
  索引 / 触发器 / 视图 / FTS5 虚表及 `sqlite_sequence` 与 `user_version` 对象清单一致、恢复后唯一约束与 `ON DELETE SET NULL`、
  变更序号接续、持久化目标断开重开；兼容判定、损坏归档、空目标、能力拒绝、取消与 I/O 故障、`storage_full`、`cleanup_pending`、
  强杀恢复（真实 module Worker 在 `streaming` / `marker-written` / `rows-written` / `verified` / `persisted` / `returned` 被 `terminate()`）、
  并发恢复与恢复中连接、加密库锁定往返与认证域拒绝。
- AC#7 的「仅含引擎初始化内容」：sqliteai 内置扩展每条连接都自建 `_sqliteai_vector` 与 `dbmem_*` 表（部分带初始行）。
  客户端的 `describeBlankDatabase()` 在临时 `:memory:` 连接上描述新建空库，目标的对象清单与内容都与之一致才算空；
  memdb 的 engine 变体（`memdb-engine-backup.spec.ts`）在官方 sqlite-wasm 上模拟同一情形，覆盖「引擎表里写过用户数据的目标被拒」与「引擎表里的用户数据随归档往返」。
  客户端缺少 `setChangeEventsMuted` / `describeBlankDatabase` 时恢复在读归档之前报 `unsupported_combination`（`memdb-restore-capability.spec.ts`）。
- AC#16（保留已由阶段 C 关闭）：备份是同一读事务里的逻辑转储（结构 SQL + `quote()` 行字面量），读的是 SQL 层看到的已提交状态，
  不复制任何数据库文件，因此不存在「主文件与 WAL 不同步」的路径。但四个 adapter 的持久化 VFS（`IDBBatchAtomicVFS` / `idb` / 官方 `opfs` /
  sqliteai `opfs`）都不提供 WAL 需要的共享内存，连接初始化请求的 WAL 被 SQLite 静默保留为 `delete`。共享套件先断言每个后端实际的
  `journal_mode`，`wal` 时才跑「关掉自动 checkpoint、提交、备份、再确认日志里仍有帧」的用例——当前在任何浏览器后端上都被跳过。
  WAL 下的实跑留给阶段 C 的桌面 host。
- AC#17：各 adapter 的能力差异写在 harness 与 README 的矩阵里，跳过的用例都对应声明过的「不适用」，不是承诺组合里的失败：
  wa-sqlite 56 过 / 5 跳（WAL 1、FTS5 1、引擎自建对象 3）；sqlite-wasm 与官方 sqlite 各 57 过 / 4 跳（WAL 1、引擎自建对象 3）；
  sqliteai 60 过 / 1 跳（WAL）。memdb 的强杀用例整组跳过（存储只活在页面的 WASM 实例里），由四个真实 adapter 覆盖。
  wa-sqlite 与 sqlite-wasm 只交付主线程连接：设置了 `worker` / `workerInstance` 或 `sharedWorker` / `sharedWorkerInstance` 时
  备份、恢复、清理都报 `unsupported_combination`（`transport`），由各自的 `*-backup-transport.spec.ts` 断言（2 / 3 例，
  sqlite-wasm 多一例「只传实例、由连接推断传输」）；官方 sqlite 与 sqliteai 的 Worker 维度由 harness 的 `worker: true` 实测。
- 逻辑转储的边角（`memdb-backup-edge.spec.ts`）：行字面量以 `CAST(… AS BLOB)` 读出原始字节，TEXT 不是合法 UTF-8 时在备份侧报
  `unsupported_combination`（`rowText`），不产出恢复端会判 `corrupt_archive` 的归档；库编码不是 UTF-8 时同样拒绝（`encoding`）；
  结构 SQL 在备份时就过一遍恢复端的单语句校验（`sql`），表名 `begin` 的触发器、以 `WITH` / `VALUES` 开头的触发器体、
  `USING "fts5"` 的虚表照常往返。目标打不开按 `classifyBackupIoError` 落 `storage_full` / `io_error`，清理打不开落
  `cleanup_pending`；恢复完整落盘后仅断开失败时，错误信息说明库已完整（`details.field` 为 `disconnect`）。
  空目标判定先比对象清单，再比每表行数，都一致才读行内容，引擎表被写入大量行的目标不会被整库读进内存。
- AC#9：分页前先用 `octet_length()`（SQLite 3.43+，只读记录头里的长度）探出下一批行字面量的字节上界，按每页 256 KiB 预算
  决定取多少行（至少 1 行），大行不会被整段读出来估算；行字面量攒到约 1 MiB 落一个条目，单行上限 32 MiB；恢复逐条目执行
  `INSERT … VALUES`。浏览器后端的库与测试同在一个页面，量不出单独的进程峰值，冻结的预算就是这个结构性在途上界；
  进程级峰值在阶段 C 的桌面 host 上实测。
- 官方 sqlite 与 sqliteai 的 Worker 传输改用 `wrapWithComlinkEndpoint`：每次连接租用 Worker 的一条独立子端口，
  恢复用一条连接写库、释放后 `connect()` 在同一个 Worker 上再开一条。

阶段 C 的验收记录。SQLite 的两个桌面 host 原样接入阶段 B 的共享套件：Electron `node:sqlite` host 起在子进程里
（`packages/rx-adapter-electron/src/__tests__/backup/electron-sqlite-backup.spec.ts`），Tauri 用真实的 Rust stdio host
（`packages/rx-adapter-tauri/conformance/tauri-sqlite-backup.spec.ts`）；共享套件新增 `shared-backup-channel.suite.ts`（AC#21）
与 `shared-backup-memory.suite.ts`（AC#9），只在提供 `foreignHost` / `channelHost` 的桌面 harness 上跑。Electron PGlite host 的
用例在 `packages/rx-adapter-electron/src/__tests__/backup/electron-pglite-*.spec.ts` 与 `electron-pglite-host-backup.spec.ts`，
与浏览器侧逐条对齐：

- AC#1～8、10～13：两个 SQLite host 跑完整套共享断言；PGlite host 分在 `electron-pglite-restore.spec.ts`（往返，源 host 备份完连根目录
  一起删掉）、`-restore-failure.spec.ts`（AC#5～7、10）、`-encryption.spec.ts`（AC#4、13）、`-restore-concurrency.spec.ts`
  （窗口关闭 / 应用退出与跨 host 竞争，AC#11、12）、`-restore-kill.spec.ts`（host 子进程在各阶段被 SIGKILL，新 host 只凭盘上状态判定）。
- AC#9：每档库在新起的 host 进程里先空闲打开读一次峰值常驻内存作基线，再跑备份或恢复读第二次，差值计入引擎页缓存、原生与 JS 分配、
  待回收垃圾与 IPC 缓冲；renderer 一侧按块采样 GC 后仍存活的内存。库 24 / 96 MiB 两档，断言增量低于冻结预算，且大档比小档多出的增量
  不到库增量的一半。SQLite 两个 host 共用 `shared-backup-memory.suite.ts`；PGlite 见 `electron-pglite-backup-memory.spec.ts`。
  内存用例在 vitest 的独立 project 里文件串行、排在其余用例之后（`packages/rx-adapter-electron/vite.config.mts`）：
  与别的文件并行时系统内存压力会改变 RSS 的回收时机，读数不可复现。
- AC#14：`packages/rx-plugin-storage/src/__tests__/database-backup-scope.spec.ts` 在真实的桌面组合上跑（`AiaoRxAdapterElectron` →
  `node:sqlite` host，文件经桌面文件 host 落在同一工作区的 `rx-files/`）：备份结果与 manifest 的 `scope` 声明外置文件未包含，
  归档条目里没有文件内容，恢复到新位置后库里的引用还在、文件本体不在。三个 adapter 的 README 写明文件须另行备份。
- AC#16：两个 SQLite host 都以 WAL 打开库文件，共享套件的「关掉自动 checkpoint、提交、备份、确认日志里仍有帧」在桌面上实跑，
  另有跨进程用例：别的进程在 WAL 里提交的数据进归档，它开着的事务不进（`shared-backup-concurrency.suite.ts`）。PGlite host 在
  读快照期间于本会话唯一的连接上挂一个空事务并先 `CHECKPOINT`，边界前已提交的 WAL 都已落进数据文件（`electron-pglite-host-backup.spec.ts`）。
- AC#18：`apps/dev-rx-electron-e2e/src/backup-restore.spec.ts`（SQLite 与 PGlite 各一轮）与
  `apps/dev-rx-tauri-e2e/src/desktop-backup-restore.spec.ts` 驱动打包产物：源位置连接（启动计数 1）并经公共契约流式备份 → 进程正常退出 →
  删掉整个源数据目录 → 在新建的空目录以 restore 模式启动、恢复、连接（计数 2）→ 普通模式再启动一次（计数 3）。计数只可能从归档里接上。
  两个示例应用的探针只在对应环境变量打开时挂出（`apps/dev-rx-electron/src/app/backup-probe.ts`、`apps/dev-rx-tauri/src/app/backup-probe.ts`）；
  Tauri 的归档由 Rust 自检命令逐块追加到应用数据目录之外的文件，已存在时在建窗之前以配置错误码退出。macOS arm64 本机通过。
- AC#19：成功、失败与取消都断言源库照常读写、host 上不留快照 / 事务 / 目录锁：SQLite 走共享套件的失败与跨进程用例；PGlite 见
  `desktop-pglite-client-backup.spec.ts`（消费方提前结束时 host 侧快照也结束；读完却结束不了快照时不返回成功）、
  `electron-pglite-host-backup.spec.ts`（读取中途文件消失报 `file_not_found` 且快照自动结束；中止时删不掉半个目录报 `cleanup_pending`）
  与 `electron-pglite-transport.spec.ts`。
- AC#20：两个 e2e spec 各带一组「跨 OS 恢复其他平台的归档」用例，由 `RX_BACKUP_IMPORT_DIR` 打开。`release-desktop.yml` 里
  electron-smoke / tauri-smoke 设 `RX_BACKUP_EXPORT_DIR`，把本平台的归档（`<平台>-<adapter>.rx-backup`）与打包产物上传；
  `backup-cross-os` 在三个平台上取回本平台产物与全部归档，恢复其余两个平台产出的每一份（Electron 2 后端 × 2 + Tauri × 2），缺一份即红，
  并挂进 `desktop-gate`。三个平台各恢复另外两个平台的 6 份归档（Electron 两个后端各 2 份、Tauri 2 份），共 18 条全部通过，
  恢复后启动计数接上 2、3；本平台的备份 → 删源目录 → 恢复 → 重启（AC#18）在三个平台的 smoke 里同样通过。
- AC#21：`shared-backup-channel.suite.ts` 在两个 SQLite host 上用计量通道包住传输层：host 或 sink 慢时 renderer 不再取行 / 不再写，
  恢复时 host 慢则输入流不被往下读，整份归档从不以一条消息出现；请求或应答丢失、host 被杀都以 `io_error` 结束，sink 被 abort，
  源库照常读写，目标退回从未恢复过；通道彻底断开时报 `cleanup_pending`，host 退出后由别的连接清理；握手版本差 ±1 时在打开目标之前
  拒绝，目标与输入流一个字节都没动。PGlite 见 `electron-pglite-transport.spec.ts`：任一时刻至多一个数据请求在途，单条消息的 buffer
  不超过公共块大小且各自独占恰好大小的 `ArrayBuffer`（`pglite-host-data-dir.spec.ts`），协议不兼容时恢复在读归档之前拒绝。

## 技术笔记

阶段 A 的方案冻结前必须完成以下验证；不能仅凭原生 API 名称推定能力满足需求：

- **PGlite 内存与一致性**：当前 [PGlite 依赖声明](../../../packages/rx-adapter-pglite/package.json)为 `^0.5.8`。
  本地安装的 0.5.8 中，`dumpDataDir()` 返回完整 `File / Blob`；其 `tarUtils.createTarball()` 汇集目录文件后组装 tar，
  `loadTar()` 通过 `file.arrayBuffer()` 读取完整输入。可在安装包 `dist/*.js.map` 的 `sourcesContent` 中定位这些符号复验。
  必须验证满足公共契约的快照与恢复路径，不能把原生返回值包装为流后宣称有界内存。
- **资源预算**：按支持后端定义新增峰值内存、块大小、最大单字段 / 条目、临时空间需求及测试数据规模；测试计入解压、校验、WASM 与跨进程缓冲。
  后端不满足预算时不得声明支持；容量受限交付必须先调整本故事的阶段范围及 AC，不能在实现中静默缩减。
- **原子恢复**：比较目标独占、隔离验证、持久化和对外可见的实现方式，验证进程中断与清理重试。
  临时存储的授权、空间不足处理及清理责任属于方案的一部分，不预设所有后端都具备文件 rename 能力。
- **契约冻结**：明确归档容器、摘要覆盖范围、schema 指纹规则、兼容矩阵、取消与成功提交边界及稳定错误分类。
  备份可为一致性暂时阻塞写入，但须明确等待、超时及事务内调用的处理，避免死锁或无限等待；公开方法名与传输实现留给 plan 决定。

### 阶段 A 冻结结论

- **不用 `dumpDataDir()` / `loadDataDir`**：两者整份驻留内存（见上）。快照由 `PGliteClient.snapshotDataDir()` 在同时持有
  PGlite 查询锁与事务锁时先 `CHECKPOINT`，再逐文件读 Emscripten 文件系统；运行期文件 `postmaster.pid` / `postmaster.opts` /
  `pg_internal.init` 不入档。Worker / OPFS-AHP / 桌面代理客户端拿不到文件系统，报 `unsupported_combination`。
- **归档容器**（`@aiao/rx` 核心，供阶段 B / C 复用）：8 字节魔数 `RXDBBAK\x01`，其后是 `类型(1) + 长度(4, BE) + 载荷` 的帧序列：
  manifest → 每个条目一个条目头帧加若干数据帧 → 结束标记。数据帧不超过 `RX_BACKUP_CHUNK_SIZE`（64 KiB），JSON 帧不超过 64 KiB；
  读取方拒绝超限帧。结束标记记录条目数、文件字节数，以及此前全部归档字节的 SHA-256。
- **manifest 与兼容性**：`format` / `formatVersion`、`scope`、adapter（名称、引擎、完整引擎版本、引擎数据兼容键、扩展、源存储）、
  AiaoRX 版本、system schema 版本、change-codec 版本、schema 指纹、加密认证域。比较项为 adapter 名、引擎、兼容键、两个内部版本、
  schema 指纹，扩展只要求目标提供归档用到的全部；AiaoRX 版本、完整引擎版本、源存储与创建时间只记录不比较。
- **schema 指纹**：用户实体的 `namespace` / `name` / `tableName` / `extends` / 属性 / 计算属性 / 关系 / 索引等存储相关字段，
  经规范化 JSON（键按码点排序、丢弃展示文案、bigint / 日期 / 二进制带类型标签）后 SHA-256，与实体声明顺序无关；系统实体不参与。
- **成功提交边界**：备份在输出端 `close()` resolve 后才返回；恢复到内存目标时返回一个只能被指定库领取一次的句柄，
  恢复到 IndexedDB 目标时，验证通过之前 `RestoreIdbFs` 不落盘，提交点是 `pg.close()` 里唯一一次被等待的完整落盘。
- **独占与中断**：Web Locks `rx-pglite-storage:<storageKey>` 覆盖空状态检查到失败处理结束；IndexedDB 库 `rx-pglite-restore`
  里的持久标记在写目标前落下、成功后删除。标记存在时连接与恢复都报 `restore_incomplete`，`cleanupIncompletePGliteRestore()` 先删数据
  再删标记。
- **资源预算**：在途数据不超过两帧；锁等待默认 30 s（`lockTimeoutMs`），在同一 adapter 的事务回调里调用备份会等待自己，靠这个上限脱困。
- **支持矩阵（阶段 A）**：PGlite 主线程客户端的 `memory` 与 `idb://` 两种存储互为源 / 目标；其余存储与客户端形态明确拒绝。

### 阶段 B 冻结结论

- **逻辑转储，不复制文件**：`adapter.backup()` 在 adapter 串行队列里开一个读事务，依次写出 `sqlite/schema.json`
  （全部建表 / 索引 / 视图 / 触发器 / 虚表语句、`user_version`、`application_id`、`sqlite_sequence`）、按表分段的
  `sqlite/rows/<表>/<序号>` 与 `sqlite/summary.json`（每表行数）；虚表只记建表语句，数据随影子表转储。容器、manifest、
  schema 指纹与错误码沿用阶段 A 的核心契约。
- **兼容键**：引擎 `sqlite`、兼容键 `sqlite-3`（逻辑转储只按大版本判定），归档用到的虚表模块逐项要求目标提供。
- **空目标**：对象清单（`sqlite_schema` 里除 `sqlite_*` 以外的 `type:name`）等于客户端 `describeBlankDatabase()` 描述的新建空库，
  且不为空时连结构与全部行也一致。恢复事务里先删掉这些引擎对象，再按归档重建，引擎表里的用户数据随之往返。
- **原子性与中断**：持久化目标在 Web Lock `rx-sqlite-storage:<storageKey>` 内先单独提交标记表 `rx$restore_in_progress`，
  再在一个事务里写结构与行、核对行数 / 系统表水位 / 对象清单后提交，最后删标记。标记存在时连接与恢复都报 `restore_incomplete`，
  `adapter.cleanupIncompleteRestore()` 删掉全部对象（引擎对象在下一次连接时重建）再删标记。内存目标恢复在当前连接上，
  由下一次 `connect()` 接管。恢复期间变更事件被静音，不产生业务变更历史。
- **支持矩阵（阶段 B）**：wa-sqlite `MemoryVFS` / `MemoryAsyncVFS` / `IDBBatchAtomicVFS`；sqlite-wasm `memory` / `idb`；
  官方 sqlite 与 sqliteai 的内存库与 `opfs: true`。其余 VFS 以及 `opfsFallback: 'memory'` 报 `unsupported_combination`。
  同一 adapter 的内存与持久化存储互为源 / 目标。

### 阶段 C 冻结结论

- **SQLite host 复用阶段 B 的逻辑转储**：renderer 侧的 `AiaoRxAdapterSqliteBase` 经桌面协议 v2 在 host 上执行同一套只读事务与分页 SQL，
  恢复前先由 `connectDesktopRestoreTarget` 让本连接取得 SQLite 的文件级独占锁，持有到恢复完成或失败清理结束。协议 v2 为恢复新增 `mute`；
  通道失败在恢复中归为 `io_error`，不与归档损坏混淆。Electron host 开着 defensive，含虚表的库备份与恢复都报 `unsupported_combination`；
  Tauri 的 Rust host 不开，FTS5 照常往返。
- **PGlite host**：`createElectronPgliteHost` 显式传 `backup` 才开启；快照在本会话连接上挂空事务、`CHECKPOINT` 后逐文件读数据目录，
  64 KiB 一块、renderer 取一块 host 读一块；恢复在写第一个文件前落未完成标记，完整性核对、启动校验与逐一 fsync 通过后删除。
  每个数据目录旁有一把跨进程目录锁。引擎版本由不落盘的探针实例回答（`pg.engine`）。
- **资源预算（AC#9）**：新增峰值，单位 MiB。

  | host                                | 备份 | 恢复 | renderer | 实测（macOS arm64）                                                             |
  | ----------------------------------- | ---: | ---: | -------: | ------------------------------------------------------------------------------- |
  | Electron `node:sqlite`              |  256 |  384 |       32 | 库 76 / 303 / 606 MB：备份 90 / 127 / 141，恢复 199 / 220 / 230；renderer 约 11 |
  | Tauri Rust（rusqlite）              |  256 |  384 |       32 | 库 76 / 303 MB：备份 17 / 21，恢复 73 / 73                                      |
  | Electron PGlite（操作本身）         |  256 |  512 |       32 | 库 24 / 96 MiB：备份 70 / 51，恢复 237 / 261；renderer ≤ 6                      |
  | Electron PGlite（`pg.engine` 探针） | 1280 |    — |        — | 新起的 host 上 887～1027                                                        |

  PGlite 探针是一个完整的内存 PGlite 实例，关掉之后 WASM 堆何时还给操作系统取决于 GC 与内核，与操作是否叠在一起不确定，
  所以操作本身在探针被桩掉的 host 上量，探针单独量；最坏情况按两者之和计（备份 1536、恢复 1792）。

- **支持矩阵（阶段 C）**：只承诺同一 adapter、同一 AiaoRX 版本线的组合：system schema / change-codec 版本取 `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION` 的当前值（manifest 按相等比较，低版本客户端产出的归档恢复时报 `incompatible_archive`，见 [`backup-manifest.ts`](../../../packages/rx/src/backup/backup-manifest.ts) 的 `assertAiaoRxBackupCompatible`），归档格式 1、桌面协议 2（`DESKTOP_HOST_PROTOCOL_VERSION`）。

  | adapter           | 源 / 目标存储                | 运行环境                                   | 引擎 / 必需扩展                                          | 跨 OS                                     |
  | ----------------- | ---------------------------- | ------------------------------------------ | -------------------------------------------------------- | ----------------------------------------- |
  | `sqlite-electron` | 应用数据目录下的库文件       | Electron 44 主进程 `node:sqlite`，WAL      | SQLite ≥ 3.43（Electron 44.4.3 实测内置 3.53.4）；无     | Linux / macOS / Windows 两两互通（AC#20） |
  | `sqlite-tauri`    | 应用数据目录下的库文件       | Tauri 2 Rust host（rusqlite bundled），WAL | SQLite ≥ 3.43（rusqlite 0.33 内置 3.48.0）；FTS5         | 同上                                      |
  | `pglite-electron` | 应用数据目录下的 PGlite 目录 | Electron 主进程 worker 线程里的 PGlite     | PGlite ^0.5.8（PostgreSQL 18）；扩展由宿主声明，示例为空 | 同上                                      |

  内存目标、Electron 的虚表库、没有开 `backup` 的 PGlite host、以及协议版本不一致的 renderer / host 组合明确拒绝。
  SQLite 引擎低于 3.43 时分页探测用的 `octet_length()` 不存在，备份以 `io_error` 失败，不产出归档。

备份必须保留数据库内部状态，不能仅用 `findAll()` 导出实体后重建；否则会丢失 `rx_change` 等历史与同步语义。
加密元数据结构以 [`KeyringRow`](../../../packages/rx-adapter-encrypted/src/keyring-storage.ts) 为依据，归档不导出 keyring secret。
新增公开 API 时同步 TSDoc、API baseline、类型兼容测试与覆盖率；核心包覆盖率按 90% 门槛，其他包按 80% 门槛。

## 实现文件

| 阶段 | 路径                                                                                                                                 | 职责                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| A    | `packages/rx-adapter-pglite/`                                                                                                        | PGlite 快照、恢复、目标生命周期与公共契约首批验证          |
| B    | `packages/rx-adapter-sqlite-core/`                                                                                                   | SQLite 共享快照契约与测试套件                              |
| B    | `packages/rx-adapter-wa-sqlite/`、`packages/rx-adapter-sqlite-wasm/`、`packages/rx-adapter-sqlite/`、`packages/rx-adapter-sqliteai/` | 后端接入、能力声明及独占 / 原子恢复实现                    |
| C    | `packages/rx-adapter-electron/`、`packages/rx-adapter-tauri/`                                                                        | host 快照、恢复、流传输及中断清理                          |
| C    | `packages/rx-adapter-sqlite-core/src/desktop/`、`apps/dev-rx-electron-e2e/`、`apps/dev-rx-tauri-e2e/`                                | 桌面协议与 packaged smoke                                  |
| C    | `.github/workflows/release-desktop.yml`                                                                                              | 三 OS packaged smoke 与跨 OS 恢复（`backup-cross-os`）     |
| 横切 | `requirements/api-baseline/`、`packages/rx-adapter-*/src/__tests__/`                                                                 | API 基线、公共契约与兼容矩阵验证；契约实现位置在 plan 冻结 |

## References

- [US-207 Electron 本地 SQLite](./US-207-desktop-local-database.md) — 数据库导入、导出、热备份和修复的边界
- [US-208 Electron PGlite](./US-208-electron-pglite-data-directory.md) — PGlite 数据目录及被排除的备份范围
- [US-210 Tauri SQLite](./US-210-tauri-sqlite-local-database.md) — Tauri host 与单连接事务约束
- [US-504 Electron 文件存储](../plugin/US-504-electron-local-file-storage.md) — 外置文件与数据库的备份域边界
- [US-505 Tauri 文件存储](../plugin/US-505-tauri-local-file-storage.md) — Tauri 应用目录复制验证
- [US-803 本地字段级加密](../future/US-803-local-encryption.md) — 加密字段与密钥生命周期
- [US-904 DevTools 原生本地存储调试](../future/US-904-devtools-native-storage-contract.md) — 停用不安全的数据库下载，把一致性导出留给本故事
