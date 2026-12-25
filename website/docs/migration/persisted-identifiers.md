# 落盘与跨进程标识符改名（rxdb → rx）

0.0.30 在[包改名](/migration/package-rename.md)之后，把写进数据库、磁盘与跨进程协议里的 `rxdb` 也改成了 `rx`：系统表、Supabase 参考 SQL 的表与函数、触发器、事务级设置、Realtime 频道、桌面数据目录与临时文件后缀等。本地库由新客户端第一次打开时自动升级；Supabase 服务端要由运维执行一次改名脚本，并且**先于客户端升级**。少数参与编码、内容寻址与派生 id 的值刻意保留旧名，见[冻结的名字](#冻结的名字)。

## 改了什么

| 对象                    | 之前                                                                                        | 之后                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 系统表与派生名          | `rxdb_change`、`rxdb_branch`、`rxdb_migration` …；索引 `idx_rxdb_*`，触发器 `update_rxdb_*` | `rx_change`、`rx_branch`、`rx_migration` …；`idx_rx_*`、`update_rx_*`                       |
| SQLite 物理表名         | `rxdb$rxdb_change`                                                                          | `rx$rx_change`                                                                              |
| PGlite schema           | `"rxdb"."rxdb_change"`                                                                      | `"rx"."rx_change"`                                                                          |
| 系统实体名              | `'RxDBChange'`、`'RxDBBranch'`、`'RxDBSync'`、`'RxDBMigration'` …                           | `'AiaoRxChange'`、`'AiaoRxBranch'`、`'AiaoRxSync'`、`'AiaoRxMigration'` …                   |
| 迁移表行名前缀          | `__rxdb_system_schema__:`、`__rxdb_change_codec__:`、`__rxdb_capability__:` …               | `__rx_system_schema__:`、`__rx_change_codec__:`、`__rx_capability__:` …                     |
| Supabase 表、函数与策略 | `public.rxdb_*`（6 表、全部 RPC、触发器、`rxdb_changes_receive` 等策略）                    | `public.rx_*`                                                                               |
| 事务级设置（GUC）       | `rxdb.sync_enabled`、`rxdb.captured_deletes`、`rxdb.insert_changes`、`rxdb.transaction_id`  | `rx.sync_enabled` …                                                                         |
| Realtime 频道与报错前缀 | `rxdb:changes`、`rxdb:changes:bucket:<区>`；`rxdb: …`                                       | `rx:changes`、`rx:changes:bucket:<区>`；`rx: …`                                             |
| 桌面目录与文件后缀      | `rxdb-data`、`rxdb-files`、`rxdb-pglite`；`.rxdb-tmp`、`.rxdb-lock`                         | `rx-data`、`rx-files`、`rx-pglite`；`.rx-tmp`、`.rx-lock`                                   |
| 小程序的库文件          | 默认目录 `rxdb-wa-sqlite`，文件名前缀 `rxdb-`，后缀 `.rxdb-reserve`                         | `rx-wa-sqlite`、`rx-`、`.rx-reserve`                                                        |
| 恢复标记与 Tauri 命令   | `rxdb$restore_in_progress`、IndexedDB 库 `rxdb-pglite-restore`；`rxdb_desktop_request`      | `rx$restore_in_progress`、`rx-pglite-restore`；`rx_desktop_request`                         |
| 备份归档                | `format: 'rxdb-backup'`，版本段键 `rxdb`                                                    | 写 `rx-backup` 与 `rx`；两种都能读                                                          |
| 参考 SQL 文件名         | `01-rxdb-system-tables.sql`、`production/rxdb-change-grants.sql` …                          | `01-rx-system-tables.sql`、`production/rx-change-grants.sql` …（对照见 `docker/README.md`） |

用户自己的 `dbName`、`dataDir`、实体与业务表名一律不动。浏览器里的库留在原处，桌面与小程序的库文件怎么处理见[下一节](#本地库打开时自动升级)。

## 本地库：打开时自动升级

新客户端第一次打开一个旧库时，适配器在读迁移表**之前**把旧名系统对象就地改成新名，再照常做系统 schema 迁移。不需要运维动作，也不需要改应用代码。

- **按目录判断，不看版本号**：旧名在、新名不在才改；只有新名或都没有（新库、已经升级过的库）什么都不做。停在系统 schema 7、8、9 的库走同一条路径。新旧两套名字同时存在且旧名那套有数据时报错、什么都不动，不会自作主张挑一套。
- **原子**：改名、重建触发器与改写迁移表行名在同一个事务里。中途失败整体回滚，库停在旧名的完整状态，下次打开再试。另一个标签页或进程正占着这个库时，升级拿不到锁，报 `AiaoRxSystemMigrationLockError`，关掉其他窗口重开即可。
- **系统 schema 升到 10**：升级后旧客户端（0.0.28、0.0.29）打开这个库，得到 `UnsupportedRxDBSystemVersionError`（库是 10，它们只认到 7 或 9），不会把库当成新库重建，业务数据不受影响。为此升级会在旧名的迁移表里留一张只含版本水位的墓碑表，不要手工删除；旧客户端被拒之前顺手建出的几张空旧名表，新客户端下次打开时清掉。同一个库的所有标签页、窗口与设备上的应用要一起升级。
- **加密库**的密钥环表与系统表在同一事务里改名，原口令照常解锁；新旧两张密钥环表并存时报错，不会另起一个新密钥环。
- **Tauri 宿主**（crate `aiao-rx-tauri`）在打开任何库之前把 `rxdb-data`、`rxdb-files` 改成新名。新旧目录并存、旧目录又不是空的，就拒绝启动并报告，交给人工核对，一个目录都不动。旧名处是普通文件的不算旧目录，不动它。
- **Electron 的目录由应用自己的主进程决定**，`@aiao/rx-adapter-electron` 不读也不改目录名。照旧示例用 `rxdb-data`、`rxdb-files`、`rxdb-pglite` 上线的应用，可以保留原目录名。要换新名，就在打开任何库之前按上一条的规则自己改名，做法见示例应用的 [`desktop-legacy-directories.ts`](https://github.com/aiao-io/aiao/blob/main/apps/dev-rx-electron/src-electron/desktop-legacy-directories.ts)。只改代码里的目录名、不改磁盘上的目录，应用会打开一个空库，旧数据看起来没了，而且不报错。
- **小程序**（`@aiao/rx-adapter-miniprogram`）打开库时逐个文件升级：复制成新名、读回核对、再删旧文件，中途被打断的下次接着做。新旧两份都在、又不是升级中断留下的，就报错交给人工核对。
- **全文搜索**的 FTS 触发器里写死的函数名由搜索插件的漂移检测重建；其余业务表触发器在升级事务里重建。

升级是单向的：升级过的库只能由 0.0.30 及之后的客户端打开。需要保留回到旧版本（0.0.29 或 0.0.28）的退路时，**升级前先用当时的旧版本导出一份备份**。

## 按身份分开的本地库：身份摘要也变了

[每个身份一个本地库](../collaboration/sync.md#每个身份一个本地库)用身份摘要认主人。0.0.29 取摘要时用的域字符串是 `'rxdb-identity'`，0.0.30 起是 `'rx-identity'`，同一个身份算出来的摘要因此不同。摘要写在两个地方：库里的身份绑定，和按身份算出的库名。前者升级后自动处理，**后者要应用自己处理**。

**谁受影响**：在 0.0.29 上做过下面任何一件事的应用。从 0.0.30 起才开始用的不受影响；0.0.28 及更早没有这些功能，也不受影响。

| 在 0.0.29 上                                                                          | 库里的绑定 | 库名       |
| ------------------------------------------------------------------------------------- | ---------- | ---------- |
| 声明了 `identity`                                                                     | 自动改写   | 看下面两行 |
| 没声明 `identity`，但连着 Supabase 同步过（同步插件会把第一次同步的会话身份绑进库里） | 自动改写   | 不变       |
| 用 `getRxDBIdentityDatabaseName()`、`scopedDatabaseName()` 等按身份算库名             | —          | 要应用处理 |

### 库里的绑定：自动改写

0.0.31 之后的版本认得 0.0.29 的摘要：原主人打开库（没声明 `identity` 的，是原会话第一次同步）时照常通过，并在一个事务里把绑定改写成现行摘要；中途失败整体回滚，下次再改。换一个身份打开或同步，仍然被拒，绑定不变。0.0.29 导出的归档按同样的规则核对：原主人能恢复，别人不能。

0.0.30 与 0.0.31 不认旧摘要：原主人打开旧库得到 `AiaoRxIdentityMismatchError`，没声明 `identity` 的库同步时得到 `IdentityMismatchError`。库里的业务数据没有动，升级到之后的版本即可，不要因为这个报错删库。

### 库名：先找旧库，再决定用哪个名字

`getAiaoRxIdentityDatabaseName()` 对同一个身份给出的名字与 0.0.29 不同，它只算名字，不知道本机有没有旧库。`getLegacyAiaoRxIdentityDatabaseName()` 给出 0.0.29 用的名字。创建实例之前先看旧库在不在，在就继续用旧名字：

```ts
import {
  cloneEntityClasses,
  getAiaoRxIdentityDatabaseName,
  getLegacyAiaoRxIdentityDatabaseName,
  type AiaoRxIdentity,
  type LocalAiaoRxAdapter
} from '@aiao/rx';

// 只探测、不连接：createDatabase 是应用自己建 AiaoRx 实例并登记适配器的函数
async function existsOnDevice(dbName: string, identity: AiaoRxIdentity): Promise<boolean> {
  const probe = createDatabase(dbName, identity, cloneEntityClasses(entities));
  const adapter = (await probe.getAdapter('wa-sqlite')) as LocalAiaoRxAdapter;
  if (!adapter.inspectStorage) throw new Error('这个后端判断不了本机有没有这个库');
  return (await adapter.inspectStorage()) !== 'missing';
}

async function resolveDatabaseName(identity: AiaoRxIdentity): Promise<string> {
  const name = getAiaoRxIdentityDatabaseName('todo', identity);
  const legacyName = getLegacyAiaoRxIdentityDatabaseName('todo', identity);
  if (!(await existsOnDevice(legacyName, identity))) return name;
  // 两个库都在：新名字的库里可能有没推送的变更，先打开它推完。newDatabaseSettled 读应用自己记的标记，见下面的说明
  if ((await existsOnDevice(name, identity)) && !newDatabaseSettled(identity)) return name;
  return legacyName;
}
```

- **继续用旧名字没有期限**：名字里的 16 位只用来区分库，核对身份看的是库里的绑定。这段判断要一直留着，直到确定没有设备还存着旧库。
- **基础名与当时逐字相同**。当时用 `scopedDatabaseName(base, identity)` 的，它会去掉 `base` 首尾的空白，这里传去掉之后的；用 `SupabaseSession` 的，身份取 `session.snapshot.identity`。
- **`inspectStorage()` 不建库、不改库**。后端不提供它（例如库在 Electron、Tauri 宿主里）或对当前存储位置报错时，由应用用自己的办法确认旧库在不在，例如在宿主里看库文件；不要靠「连接一次」判断，那会建出一个空库。
- **已经用 0.0.30 或 0.0.31 打开过、新名字的库里也有数据**：本机有两个库，平台不合并它们。先用新名字打开，把里面没推送的变更推完，由应用记下「新库处理完了」的标记（示例里的 `newDatabaseSettled`），再改用旧名字。不记标记的话，新库一直在，每次都会先打开它，旧库永远轮不到。两个库的待推送变更都推完之前，不要删任何一个。没有接远端的应用要自己把一边的数据读出来写进另一边，写完再记标记。
- **[从此设备移除此账户数据](../collaboration/sync.md#从此设备移除此账户数据)**：`removeAiaoRxIdentityData()` 只删列给它的库。旧名字的库也要列进去，否则它留在设备上。

**不处理会怎样**：应用按新名字打开一个空库。推送过的数据会从远端重新拉下来；在旧库里还没推送的变更不会出现，看起来像丢了，其实还在旧名字的库里；没有接远端的应用则像是全部数据都没了。旧库不会被自动打开、搬走或删除。

## Supabase 服务端：先升级服务端，再升级客户端

服务端不保留旧名兼容别名。新客户端连接时先问 `rx_server_protocol()`：服务端还没有它、却有改名前的 `rxdb_server_version()`，连接直接报

```text
SupabaseConfigError: The Supabase server still runs the reference SQL of 0.0.29 or earlier … run docker/sql/production/rx-rename-upgrade.sql …
```

而不是每个请求各报一次 `PGRST202`。旧客户端连到改过名的服务端，所有 RPC 都找不到函数，实时通知也订不到，同步停住，本地数据不受影响，升级客户端即可恢复。所以顺序是：

1. **备份**数据库（`pg_dump` 或 Supabase 的备份）。
2. **停写**：关掉会写日志的后台任务，提示用户暂停编辑。在线客户端会在升级后报错并停止同步，本地写入保留，升级客户端后照常推送。
3. **在一个事务里**执行改名脚本、补齐脚本、新版 02 与 04、自己的覆盖、生产权限脚本：

   ```bash
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f docker/sql/production/rx-rename-upgrade.sql \
     -f docker/sql/production/rx-sync-access-upgrade.sql \
     -f docker/sql/02-rx-sync-functions.sql \
     -f docker/sql/04-rx-utils-functions.sql \
     -f path/to/your-overrides.sql \
     -f docker/sql/production/rx-change-grants.sql
   ```

4. **升级客户端**。

改名脚本做的事：

| 步骤       | 内容                                                                                                                                                                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 前置与幂等 | 按目录探测：`public` 下没有 `rxdb_*` 表与函数就什么都不做（新库或已升级），整批可以重复执行。旧名与新名并存（例如在旧库上先跑过新版 01）直接报错、一个对象不动。`lock_timeout` 5 秒，取不到旧名系统表的锁就整批回滚，稍后重试                                                                               |
| 改名       | 6 张系统表及其约束、索引与序列；**每张登记过同步的业务表**上的 `rxdb_sync_trigger`、`rxdb_timestamp_trigger`；名为 `rxdb_*` 的策略（含 `realtime.messages` 上的接收策略）。`ALTER … RENAME` 保留对象身份：数据、序列当前值、远端身份、权限、属主、RLS（含 FORCE）与发布成员都不变，客户端的拉取游标照常有效 |
| 函数       | `public.rxdb_*` 函数按签名逐个改名；之后把**所有**函数体里对旧名、旧事务设置与旧频道的引用改写成新名。平台函数随后被新版 02、04 重放覆盖；你自己的函数（例如函数体里查 `public.rxdb_change` 的）就此跟上新名                                                                                                |
| 提交前核对 | 提交时检查整批是否完整：旧名对象没有被重建、函数体不再引用旧名、接收策略已改成新频道（生产权限脚本执行过）、新版 04 已重放、扩展点没有被冲回默认；有一项不满足，整批回滚并逐条列出原因                                                                                                                      |

其余几份文件的作用：`rx-sync-access-upgrade.sql` 给从 0.0.28 升上来的库补齐之后新增的系统对象（分区列、登记表、分支所有者、远端身份、变更历史），更新的库上什么都不做；新版 02、04 重建全部平台函数；生产权限脚本收紧权限并把 Realtime 接收策略改成 `rx:changes` 频道，必须最后执行。使用 Supabase SQL Editor 时，把 `BEGIN;`、这几份文件的完整内容与 `COMMIT;` 放在**同一次执行**里。PostgREST 的 schema cache 由改名脚本末尾的 `NOTIFY pgrst` 刷新；仍报找不到函数时再执行一次 `NOTIFY pgrst, 'reload schema';`。

从 0.0.28 升上来的库，升级后还要按[日志同步迁移说明](./supabase-sync-access.md#3-为旧分支补登所有者)为仍在使用的非 main 分支补登所有者，表名写 `rx_*`。

### 覆盖过的扩展点

覆盖过 `rx_caller_buckets()`、`rx_caller_grants()` 或 `rx_caller_can_edit()` 的部署：新版 02、04 会把它们恢复成平台默认。先把自己的覆盖文件里的 `rxdb_` **改成 `rx_`**，放在 04 之后、生产权限脚本之前。

改名脚本记下这三个函数改名前的定义，提交时它们与之前不一致（被冲回了默认）就拒绝提交，错误里附上改名前的定义，照着补进覆盖文件即可。覆盖文件还写着旧名时，它会在改名之后又建出一个 `rxdb_*` 函数，同样被拒。确认某个函数本来就是较早版本的平台默认、可以换成新默认时，在同一事务里加上：

```sql
SET LOCAL rx.rename_upgrade_accept = 'rx_caller_can_edit';
```

改写过其他平台函数（如 `rx_enable_sync_for_branch`）的部署同样要在 04 之后重新加载自己的版本；这类函数不在核对之列。

### 分区列 `rxdb_bucket` 不改名

已经按授权分区同步的业务表，生成列 `rxdb_bucket` 保持原名：它被 RLS、视图与日志快照引用。新版 02 两个列名都认，`rx_sync_entity."bucketColumn"` 记着每张表的实际列名，同步触发器与按区拉取都按它读。新建的分区表用 `rx_bucket`。同一张表上两列并存时，登记与写入都会报错。

### 只部署了授权函数的库

只执行过 `rx-identity-grants-only.sql`（只接身份与授权）的库：同一个事务里执行改名脚本、新版 `rx-identity-grants-only.sql` 与自己对 `rx_caller_grants()` 的覆盖。业务表的写策略按对象身份引用 `rx_caller_scopes`，改名后照常生效。

### 产品库

- **aiao-media**：新增迁移 `030-rx-rename-upgrade.sql`，安装页提供 `upgrade-rx-rename.sql`（schema 29 → 30）。更早的库先按安装页的顺序升到 29（这些升级包仍按旧名执行），再执行它；数据库到 30 之后再发布新版应用。
- **Admin 模板**尚未上线，直接以新名部署，不提供改名迁移。

## 回退

- **执行中失败**：整批在一个事务里，自动回滚，库停在旧名状态，修正后重新执行即可。
- **已提交后要回到 0.0.29**：先把客户端回退到 0.0.29 的构建，再对称改名回去（同样的对象清单，`rx_` → `rxdb_`），最后重放 0.0.29 版的 02、04 与生产权限脚本。日志行的格式没有变，回退前后写入的变更都能被拉取。没有提供现成的回退脚本，回退前先在库的副本上演练。
- **本地库**：改名是单向的。要回到旧版本，用升级前导出的备份在那个旧版本里恢复。

## 冻结的名字

下面这些值参与变更编码、内容寻址、身份摘要或派生 id，改名会让存量数据解不开、指纹对不上或 id 变了，所以刻意保留原样，不要在自己的代码里替换它们：

| 值                                        | 作用                                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| `__rxdb_change_id__:`                     | 本地变更行 `entityId` 的编码前缀，触发器写入、适配器读出时解码                                |
| `$rxdbChangeValue`                        | `patch` / `inversePatch` 里 bigint 与二进制值的信封键，落库形态参与提交内容指纹               |
| `rxdb.commit.*.v1`、`rxdb.working-tree.*` | 提交与物化的哈希域，域串里的 `v1` 兼作算法版本，服务端也会复算；另有两个固定的操作 id         |
| `RXDBBAK`                                 | 备份归档文件头的魔数                                                                          |
| `rxdb-junction:v1:`                       | 多对多关联行确定性 id 的派生名字空间，id 已落在本地库与服务端表里                             |
| `'rxdb-identity'`、`'rx-identity'`        | 身份摘要的域串，前者只用来认 0.0.29 的绑定与库名，见[上文](#按身份分开的本地库身份摘要也变了) |
| 业务表的 `rxdb_bucket` 列                 | 见[上文](#分区列-rxdb_bucket-不改名)：存量列名永久识别                                        |

## 备份兼容

- 0.0.29 及更早导出的归档（`format: 'rxdb-backup'`，版本段键 `rxdb`）照常能恢复：恢复出来的是旧名库，恢复后第一次打开按[本地库](#本地库打开时自动升级)的规则自动升级。归档的系统 schema 版本在 7 到当前版本之间都接受。
- 新导出的归档写 `rx-backup` 与 `rx`，0.0.30 之前的客户端读不了。要在旧客户端上恢复，用旧客户端导出。

## 开发校验

- `pnpm audit:persisted-identifiers`：账本 `requirements/persisted-identifiers.json` 里每个落盘值的状态与代码锚点（冻结值必须仍在原文件里）。
- `pnpm audit:legacy-names`：旧名只许出现在账本登记过的地方（冻结值、迁移模块、历史记录）。
- 完整清单与分级见仓库中的 [`requirements/persisted-identifiers.json`](https://github.com/aiao-io/aiao/blob/main/requirements/persisted-identifiers.json)。
