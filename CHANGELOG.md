## 0.1.0（日期待定）

Supabase 的同步日志改由服务端照真正落库的行来写：别的设备拉到什么，数据库里就是什么。已经在用的库要升级一次：一条命令、一个事务，跑完就好，没有要手工补的步骤。0.0.31 至 0.1.0 的客户端配新脚本照常同步，不用改代码。0.1.0 的客户端跟 0.0.33 一样同步；配合新日志的客户端改动（认服务端版本、当次拿到数据库改过的值等）不在这一版，放在之后的版本。→ [升级 Supabase 服务端到 0.1.0](https://docs.aiao.io/docs/migration/supabase-server-change-log)

### 升级时要做的事

**用 Supabase 同步的：服务端要单独升级一次，建议先升级服务端，再上线新客户端。** 0.0.30 至 0.0.33 的库先后不限：0.1.0 的客户端连它照常同步，只是没有这一节的改进。0.0.29 及更早（表名还是 `rxdb_*`）的库必须先升级服务端，新客户端连不上它。之后的版本会要求一律先升级服务端。只升级 npm 包不会改服务端。SQL 文件不在 npm 包里，从 GitHub 仓库 `aiao-io/aiao` 取和发布版本同一个标签的那一份。不用 `@aiao/rx-adapter-supabase`、只接了身份与授权，或者实体都只存本机的，不用做。

**1. 生成补齐脚本。** 用 `@aiao/supabase-sql` 新增的 `entityTablesSql()`，照应用的实体定义生成：没登记同步的表、缺的列、存成文本的 JSON 列，都由它补上。几个应用共用一个库的，每个应用生成一份。→ [生成补齐脚本](https://docs.aiao.io/docs/migration/supabase-server-change-log#生成补齐脚本)

**2. 备份，先在副本上跑一遍。** 记下要停多久：从执行到提交，`public` 里的表读写都等着，在 Supabase 上登录也等着。小库一两秒，旧日志每一万条大约三四秒，机器快慢会差几倍。

**3. 执行这一条命令。** 没有覆盖过函数的，去掉 `your-overrides.sql` 那一行：

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-overrides.sql \
  -f path/to/entity-tables.sql \
  -f docker/sql/production/rx-change-log-rebuild.sql \
  -f docker/sql/production/rx-change-grants.sql
```

- **表名还是 `rxdb_*` 的（0.0.29 及更早）:** 最前面加上 `-f docker/sql/production/rx-rename-upgrade.sql`。
- **有要人定的，会停下来:** 例如没有分区、却限制了谁能读的表。脚本一次列全再报错，什么都没改；处理完，把整条命令再跑一遍。→ [停下来的几种情况](https://docs.aiao.io/docs/migration/supabase-server-change-log#停下来的几种情况)
- **升级之后发现有问题的:** 可以退回旧版脚本，日志与业务数据都不删。→ [退回旧版](https://docs.aiao.io/docs/migration/supabase-server-change-log#退回旧版)

**4. 升好之后，先拉再推。** `sync()` 就是这个次序；只调用 `push()` 的应用，先拉一次。没有分区的表，每台设备第一次拉取时整份重新下载一次，撤销记录清空一次，没推的修改留着。

**所有 `@aiao/*` 一起升级到同一个版本。** 它们之间从这一版起只认同一个精确版本，只升其中几个会提示版本冲突。→ [平台包之间只认同一个版本](https://docs.aiao.io/docs/migration/v1#平台包之间只认同一个版本)

**用 `@aiao/rx-adapter-sqliteai` 的：多装一个包。** 运行 `npm install --save-exact @sqliteai/sqlite-wasm@3.50.4-wasm.1.0.0-sync.1.2.4-vector.1.2.0-memory.1.3.6`。它有单独的许可证，闭源或商用要自己向对方取得许可。→ [SQLiteAI 适配器要多装一个包](https://docs.aiao.io/docs/migration/v1#sqliteai-适配器要多装一个包)

**用 wa-sqlite 适配器的：改取 wasm 的路径。** 应用里从 `wa-sqlite/dist/…` 取文件的（Vite 的 `?url` 导入、复制脚本、Angular 的 `assets`），换成 `@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm` 与 `@aiao/rx-adapter-wa-sqlite/wa-sqlite.wasm`；`package.json` 里直接写着 `wa-sqlite` 的，删掉那一行。锁文件是 pnpm 10 生成的，又要换到 pnpm 11 或更高的，先处理锁文件。→ [wa-sqlite 的文件随适配器发布](https://docs.aiao.io/docs/migration/v1#wa-sqlite-的文件随适配器发布)

### ⚠️ Breaking Changes

- **全部 `@aiao/*`（互相只认同一个版本）:** 它们之间的 `dependencies` 与 `peerDependencies` 从 `^<版本>` 改成精确版本，第三方依赖不变。以前从 `0.1.x` 起会新旧混装，核心比插件新时包管理器也不提示；现在版本不一致时，npm 第一次安装报 `ERESOLVE`，pnpm 给出 peer 警告。
- **rx-angular / rx-react / rx-vue（图 hook 搬家）:** `useGraphNeighbors`、`useCountNeighbors`、`useGraphPaths` 改由新包 `@aiao/rx-plugin-graph-angular`、`-react`、`-vue` 导出，名字、参数、返回值都没变；类型 `GraphPath`、`GraphQueryResult`、`NeighborResult` 从 `@aiao/rx-plugin-graph` 导入。三个框架包不再要求安装 `@aiao/rx-plugin-graph`，没用图的应用可以卸掉它。→ [图绑定拆包](https://docs.aiao.io/docs/migration/graph-bindings-split)
- **rx-adapter-sqliteai（`@sqliteai/sqlite-wasm` 由应用安装）:** 从普通依赖改成必装的 peer，版本不变。我们的包是 MIT，以前 `dist/assets/` 里却带着它的代码与 WASM，它的许可文件是修改过的 Elastic License 2.0；现在不带了。
- **rx-adapter-wa-sqlite / rx-adapter-miniprogram（不再装 `wa-sqlite`）:** 引擎文件随适配器发布，安装适配器不会再带上 `wa-sqlite` 这个包，从它里面取文件的旧写法失效。引擎的版本与文件内容没有变，数据库不用动。
- **Supabase 参考 SQL（推送前多查几样）:** 对不上的整批拒绝，错误码 `RX002`，报错说出表名和列名：表没有登记同步，给了表里没有的列（值是空的不算），新建的编号是大写的 uuid，源变更的实体和这张表登记的不是同一个，源变更的类型不是新增、修改、删除。修改留在设备上，处理好之后自动接着推；大写 uuid 的新建要在设备上删掉重建。前两种，跑过补齐脚本就不会碰到。→ [推送报 RX002](https://docs.aiao.io/docs/adapters/supabase#推送报-rx002)
- **Supabase 参考 SQL（没留下来的写入报被拒）:** 新建被触发器丢掉、修改被改回原样、删除被拦下，推送结果里报被拒，`reason` 是 `denied`，设备换回数据库里的那一条；以前报成功。
- **Supabase 参考 SQL（日志与历史的条数）:** 一次推送里同一条记录改几次，合成一条日志、一条历史，每一列最后改的时间记在新增的列 `rx_change."columnTimes"`。没有改到行，就没有日志。直接读 `rx_change`、`rx_change_history` 的代码要跟着改。
- **Supabase 参考 SQL（日志的内容）:** 登录用户没有读取权限的列不进日志，只留在远端变更历史里；整张表一列都没让他读的除外。
- **Supabase 参考 SQL（02 与 04 要配套）:** 只换了其中一份的，推送停下并报 `RX006`，点名哪一份过旧。→ [推送报 RX006](https://docs.aiao.io/docs/adapters/supabase#推送报-rx006)

### 🚀 Features

- **rx-adapter-wa-sqlite:** 新增两个子路径 `./wa-sqlite-async.wasm` 与 `./wa-sqlite.wasm`，就是适配器自己用的那份引擎文件。
- **Supabase 参考 SQL（日志照落库的行写）:** 触发器改过的列、列的默认值、删掉父记录时外键被置空的子记录，别的设备都拉得到。推送的值被数据库改过的，推送的那台设备下次拉取时也收到。→ [日志照落库的行写](https://docs.aiao.io/docs/adapters/supabase#日志照落库的行写)
- **Supabase 参考 SQL（日志排好先后）:** 新增和修改，父在前、子在后；删除，子在前、父在后；让出唯一值的，排在占用它的前面。设备一次拉一页，停在哪一条之后都存得下。
- **Supabase 参考 SQL（重推靠回执认出来）:** 收下的每条源变更在 `rx_push_receipt` 留一行，按推送的账号分开记，换了 `clientId` 也认得出，不会写第二遍。→ [重推不会写第二遍](https://docs.aiao.io/docs/adapters/supabase#重推不会写第二遍)
- **Supabase 参考 SQL（升级与退回）:** 新增 `docker/sql/production/rx-change-log-rebuild.sql`，照业务表把升级之前的日志重做一次；新增 `docker/sql/production/rx-change-log-downgrade.sql`，退回旧版脚本时用。
- **supabase-sql:** 新增 `entityTablesSql()`，照实体定义生成补齐旧库的脚本。→ [照实体定义补齐旧库](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md#照实体定义补齐旧库)

### 🩹 Fixes

- **rx-adapter-wa-sqlite / rx-adapter-miniprogram（安装失败）:** npm 12 与 pnpm 11 起的默认设置下装得上了。以前依赖一个网址，报 `EALLOWREMOTE` 或 `ERR_PNPM_EXOTIC_SUBDEP`。
- **rx-adapter-wa-sqlite（`OPFSWriteAheadVFS`）:** 这个实验性的 VFS 现在能用了。以前第一次连接、建表时就报 `disk I/O error`：它不支持先读后写的 `BEGIN`，写事务改成用 `BEGIN IMMEDIATE` 开始。别的 VFS 不变。
- **随包附上第三方许可证:** `rx-admin-react`、`rx-adapter-sqlite`、`rx-adapter-sqliteai`、`rx-adapter-sqlite-wasm` 与 `rx-adapter-miniprogram` 的产物里带着第三方代码，包根的 `LICENSE` 现在附上对方的许可证全文。
- **Supabase 参考 SQL（实体里没声明的列）:** 新建时由数据库填默认值，以前存成空的。
- **Supabase 参考 SQL（按授权分区同步的表）:** 要删的那条远端已经没有时，推送不再以 `23502` 停住：两台设备先后删掉同一条、自己删成了却没收到答复、推送之前删掉又用原来的 id 恢复，都推得上去。以前停在这里的，服务端升级之后再推送一次就好。在子分支上新建的记录仍推不上去，合并回 `main` 再推送；在子分支上改过或删过、`main` 上已经先删掉并推送的记录，子分支也仍推不上去，见 [推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)。
- **Supabase 参考 SQL（按条件同步的表）:** 改了之后才符合条件的记录，别的设备拉到的是整行。记录离开条件之后才删掉的，设备也收到删除；以前收不到，等它的上级也删掉、它的名字给了别人，那台设备就再也拉不动。
- **rx / rx-adapter-sqlite-core / rx-devtools / rx-plugin-storage / rx-plugin-working-tree / rx-test（vitest 版本）:** 声明的 vitest 范围从只认 4.1.11 改成 `^4.1.0 || ^5.0.0`。以前应用装着别的版本，npm 和开了严格 peer 检查的 pnpm 都报冲突、装不上，没用过 `/testing` 入口的也一样；`rx-test` 还会另装一份 4.1.11，连带同一个文件里别的套件也断言失败。共享测试套件在 Node 里用 4.1.0、4.1.12、5.0.0、5.1.2 跑过，备份峰值内存、wasm 客户端选项和存储检查三组除外；浏览器里只用 4.1.11 跑过。
- **rx-adapter-sqlite / rx-adapter-sqlite-wasm / rx-adapter-sqliteai（`/testing` 入口）:** 不再夹带一份 vitest 4.1.11 的代码。
- **rx-adapter-sqliteai（`/testing` 入口的持久档）:** 装成 npm 包之后能在 Vite 开发服务器里打开 OPFS 库。以前 Worker 的地址指到站点根目录下的 `/assets/`，取不到文件。
- **rx / rx-plugin-querycache / rx-plugin-sync（产物）:** 不再夹带一份 RxJS 的代码，只用应用装的那一份。`rx-plugin-querycache` 的 `index.js` 从 40 KB 减到 11 KB，`rx-plugin-sync` 少 26 KB，`rx` 少 11 KB（gzip 之前）。
- **rx-client-generator（生成次序）:** 一个 `entities` 模式匹配到的文件改为按路径排序，生成的文件不再随 `glob` 的版本变化。提交了生成文件的项目，升级后重新生成一次，实体的先后会变，内容不变。`glob` 同时升到 `^15.0.20`，带上上游的安全修复。
- **rx-collaboration（界面）:** 按住按钮还没松开时，页面恰好刷新，这次点击不再丢失。分支页、「更新前的历史」、「我的修改」、概览、搜索、登录页，和顶栏、状态栏里的菜单与提示都是这样。「我的修改」里展开着的技术详情，刷新后不再自己收起。
- **rx-collaboration（分支页）:** 窗口窄一些时（左侧导航展开着，约 1140～1360 像素宽），分支名被挤得看不见、分区标题折行并压到旁边的列。现在放不下整张表时，每条分支排成一张卡片，名称看得见。团队分支所有者的邮箱太长时截断，不再压到旁边的列，鼠标停在上面看全文。
- **rx-collaboration（装进已有业务的数据库）:** 平台 SQL 没装或太旧时，报错写明要放进应用自己的迁移。太旧的那一条按次序列出步骤，不要逐个手工执行；步骤里包括放回协作包的 `rx_caller_grants()`，和应用自己也有登记了日志的表时要执行的补齐脚本（`entityTablesSql()`）。

### 🚧 Known Issues

- **升级之前就离线的设备:** 这期间如果两条记录互换过唯一值，或者子记录把唯一值让给了父记录，回来之后可能拉不动，要清空本机数据重新下载。清空之前先单独调用一次 `push()`，不然没推的修改会跟着丢。升级之前也是这样；已经同步到最新的设备和新设备不受影响。
- **用大写 uuid 建过的记录:** 升级那一刻设备手里还有没推的修改或删除时，那台设备上会多出一条旧的，要清空本机数据重新下载。
- **按条件同步、升级那一刻还没拉到最新的设备:** 不知道某条记录已经不符合条件，会留着旧的那条。
- 其余几条见 [已知限制](https://docs.aiao.io/docs/migration/supabase-server-change-log#已知限制)。

### 📖 Documentation

- **wa-sqlite:** 安装页的复制脚本改成从适配器取文件。
- **SQLiteAI:** 最前面写明上游的许可。更正几处照着做打不开库的写法：OPFS 只能在 Worker 里用，还要两个跨源隔离响应头；WASM 的文件名是 `sqlite3.wasm`。→ [SQLiteAI 适配器](https://docs.aiao.io/docs/adapters/sqliteai)
- **Supabase:** 新增升级到 0.1.0 的一页。以前各篇迁移指南里分开写的升级步骤，都改成这一条命令；要升到 0.0.32、0.0.33 的，照那一版的步骤。
- **版本策略:** 写明 `@aiao/*` 之间的依赖是精确版本，怎样把全部 `@aiao/*` 一起升，以及版本不一致时 npm 与 pnpm 各会怎么提示。→ [包之间的依赖](https://docs.aiao.io/docs/versioning#包之间的依赖)
- **rx-collaboration:** 说明书补上装进已有业务的数据库时要知道的事：平台 SQL 由应用自己的迁移升级，安装之前先核对连的是哪个库，新包没装上时怎样只退应用，`admin_private.catalog_item_ids` 能不能删，包里哪些是测试支持文件。

## 0.0.33 (2026-12-29)

两台设备改了同一条记录，拉取时按字段合并：改的字段不同的都留下，同一个字段后改的算数。推送被拒、本机退回远端之后，切换分支不会再把被拒的值带回来；推送已经越过的改动不再能重做，不会留下只有本机有、推不上去的改动。几条记录互换唯一值，切换分支、合并、拉取与导入都写得进去了；给实体加字段，旧库连接时自动补列；保存完马上关掉的标签页，别的标签页也看得到它写的内容。本地库不用迁移（系统 schema 仍为 10，change codec 仍为 1），也不用在服务端执行 SQL。各包之间按同一个补丁版本声明依赖，`@aiao/*` 须一起升级到 0.0.33。→ [0.0.33 迁移指南](https://docs.aiao.io/docs/migration/v1#0033)

### 升级时要做的事

**1. 用过分支、又遇到过推送被拒的，处理一遍旧记录。** 0.0.32 及更早的版本没有把「退回远端」记进变更日志，升级也不会补记。这些记录切走分支再切回来，仍会显示被拒的值，有的切走之后切不回来。从没用过分支（自己建的、别人建的都算），以后也不打算用的，不用管。

- **最省事的做法:** 先把没推送的改动推完，再换一个新库重新拉取。
- **不想换库的，逐条处理，次序不能反:** 先在切走分支之前处理改过的和删过的。改过的，把那次改过的字段都再改一次；删过的，把任意一个字段改成别的值，已经切走、它又没了的用原来的 id 重建。处理完并推送之后再切走，新建的又回来了，再删一次、再推送。推送被接受还是又被拒都行，之后来回切换都与远端一致。
- **按分区同步的表:** 又回来的新记录不要删，删了这张表之后每次推送都失败，换新库处理。
- **已经切不回来的:** 先推送没推送的改动，停在别的分支上也能推送，再换一个新库重新拉取。
- 哪些记录要处理，用[迁移指南](https://docs.aiao.io/docs/migration/v1#0033)里的代码列出来。

**2. 自己查 `AiaoRxChange` 的，认一下 `remoteId` 为 `0` 的条目。** 推送被拒之后，变更日志里会多出这种条目，它是本机退回远端的那一步，远端没有，也不会推送。跟着父记录改了外键的子记录也会各有一条，它们自己没有被拒，不在 `lastRejections` 里。拿 `remoteId` 不为空当作「推送过」的代码，要把 `0` 排除；查待推送的（`remoteId` 与 `rejectedAt` 都为空）不受影响。

**3. 启用提交之后切过分支、又用 `rebindRemoteBackend()` 改绑过远端的，每条分支切过去先拉完、提交一次，再用 `discard()`。** 0.0.32 及更早的版本改绑之后，会把早就有的记录记成「新增」，升级也不会改过来；这时 `discard()` 会从本机删掉它们，下次推送还会删到远端。之后也不要用 `restore()` 恢复到改绑之前的提交。→ [恢复](https://docs.aiao.io/docs/migration/supabase-remote-backend#恢复)

**4. 改过实体字段的，先用旧库连接一次再发布。** 打开旧库时现在会比对表的列与实体。实体删掉了必填又没有默认值的字段、旧列还在，或者新加的字段平台补不了的，`connect()` 抛 `AiaoRxColumnDriftError`，一次列全，库停在升级之前，数据不动。以前是连接成功、之后写入才失败。照报错在迁移里处理，再连接。→ [表的列与实体对不上时](https://docs.aiao.io/docs/migration/schema#表的列与实体对不上时)

### ⚠️ Breaking Changes

没有移除任何导出。下面是行为变化，和要跟着改的类型。

- **rx-plugin-sync（冲突按字段合并）:** 没传 `conflictResolver` 的，两边改了同一条记录时不再整条取舍，每个字段各比各的编辑时刻。所有设备都升级之后才都这样合，没升级的设备拉取时仍整条取舍。→ [冲突解决](https://docs.aiao.io/docs/collaboration/sync#冲突解决)
- **rx-plugin-sync（删父记录与放子记录）:** 一边删了父记录、一边往它下面放子记录的，拉取之后父记录留下，不论谁先谁后；远端已经没有它的，推送时重新建回去。以前本机刚放进去的子记录会跟着删掉。父记录的唯一值已经给了别的记录时留不住，子记录按外键的 `onDelete` 处理：`CASCADE` 的一起删掉，别人放进去的也算，这次删除会推送到远端，并发出 `CONFLICT_DETECTED`。→ [父行与子行](https://docs.aiao.io/docs/collaboration/sync#父行与子行)
- **rx-plugin-sync（重新建回去的记录，作者换人）:** 它的 `createdBy`、`updatedBy` 换成把它建回去的登录用户，别的设备拉取之后也跟着换。只准作者修改的表，原来的作者从此改不了它。→ [重新建回去的行](https://docs.aiao.io/docs/collaboration/sync#重新建回去的行)
- **rx-plugin-sync（在子分支上拉取）:** 父分支上还没推送、子分支看得到的改动，以前总是赢，现在与停在父分支上拉取一样按字段合并；自定义 `conflictResolver` 也会收到它们。→ [在子分支上拉取](https://docs.aiao.io/docs/collaboration/sync#在子分支上拉取)
- **rx-plugin-sync（自定义 `conflictResolver`）:** 传了的仍整条取舍，不按字段合并，显式传入 `LWWConflictResolver` 的也一样。返回 `KEEP_LOCAL` 时，只有别人改过的字段现在也写进本机，以前会跳过。两边都删了、父记录因为子记录而留下、合出来的记录写不进去，这三件事不问它。→ [自定义解决器](https://docs.aiao.io/docs/collaboration/sync#自定义解决器)
- **rx-plugin-sync（`CONFLICT_DETECTED` 与 `conflictsResolved`）:** 只算这几种：两边改了同一个字段；一边删、一边改；合出来的记录写不进去；父记录的唯一值给了别的记录、外键又是 `CASCADE`，新放进去的子记录跟着删掉。以前只要改的是同一条记录就算。最后一种在 `conflicts` 里带 `removedWith`，值是那条父记录的实体键。事件改在数据写进本地之后才发，没有写成的不发。
- **rx-plugin-sync（变更日志的 `createdAt`）:** 重新建回去的记录，本机日志里补记的那条新建，时间是 1970 年 1 月 1 日。有外键指着这张表时，远端 `rx_change` 里的时间会加上 5000 年，没升级的设备才不会又把它删掉。自己读日志的，按 `id` 排先后。
- **rx-plugin-sync（被拒的改动，子分支一起退）:** 子分支里也有这次被拒的改动时，即使没停在上面，也一起退回远端。子分支自己改过的字段、自己新建的记录不动。代价是：被拒的新记录，子分支没碰过的，从子分支上也会消失，内容只剩在变更日志里。以前切到那条子分支还看得到。→ [推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)
- **rx-plugin-sync（被拒的新建，`main` 上当场删掉）:** 子分支接着改过它、或往它下面放过东西的也一样。子分支上留着完整的一条，合并回 `main` 时整条带过去、再推送一次。只改过它的，合并之前别的设备在这条子分支上看不到它。以前它留在 `main` 上，会挡住拉取。
- **rx-plugin-history（重做）:** 撤销之后，推送已经越过的改动不能再重做，`redo()` 什么也不写。有改动被拒的推送之后，重做历史清空，和推送成功时一样；没推送的撤销不受影响。
- **rx / rx-model（类型）:** `redoBarrier$` 多了一种 `{ reason: 'passed_by_push' }`，它没有 `branchIds`，读 `branchIds` 之前要先判断 `reason`；`rx-model` 的 `EntityListHistoryState.redoBarrier` 跟着变宽。`undoBarrier$` 不变。
- **rx-model（三端）:** 新增一条文案 `history.redoPassed`。自己提供翻译目录的要补上，没补的显示中文。
- **rx-plugin-history（合并）:** `previewMerge()` 的 `conflict.kind` 多了 `missing_parent`，穷举它的代码要补分支。合并牵涉到被拒之后退掉的记录、而引用的父记录带不过去时，只有这几条不合，其余照常；以前整次合并失败。这时 `deleteSource: true` 不删源分支，原因在 `sourceDeleteError`。逐条合并（`strategy: 'normal'`）的 `merged` 会加上整条带过去的记录数。→ [对比与合并预览](https://docs.aiao.io/docs/collaboration/branch#对比与合并预览)
- **rx-plugin-history（切换分支时的实体事件）:** 监听 `EntityLocalCreatedEvent`、`EntityLocalUpdatedEvent`、`EntityLocalRemovedEvent` 来跟踪切换分支的要留意：两条分支上一样的记录与字段，一般不再发事件；删掉又恢复的记录，一般不再是一条删除加一条新建，而是一条修改或没有事件；修改事件的 `inversePatch` 现在是切换之前那条分支在变更日志里的值，拉取到的值不进变更日志。
- **rx（连接时比对列）:** 旧库的列与实体对不上、平台又补不了时，`connect()` 抛 `AiaoRxColumnDriftError`，见上面「升级时要做的事」第 4 条。
- **rx（`MigrationType.up` 的参数类型）:** 从 `TransactionExecutor` 变成 `MigrationExecutor`。照常写迁移的不用改；自己直接调用 `up()` 的，跟着改类型。
- **rx（迁移写下的内容）:** 不再能被用户撤销。
- **rx / 本地适配器（默认值）:** 切换分支、恢复删掉的记录、打开可写检出位、拉取时重放加字段之前的旧记录，缺的字段按表里那一列自己的默认值补，列上没有的可空字段留空，不再用实体现在声明的默认值另生成一个；必填字段仍取声明的默认值。默认值是当前时间的字段，SQLite 系列单条新建与 PGlite 都改成写入时由客户端填。
- **自己写本地适配器的:** 不继承基类的，要实现 `upgradeEntityTables()`，缺了它 `connect()` 会报错并点名。
- **本地适配器（`mergeChanges()` 的 `localChanges`）:** 自己直接调用它的要留意：关掉触发器时，两种数据库都把 `localChanges` 写进变更日志；加密字段要传加密之后的值，传明文会报错。以前 PGlite 忽略这个参数。
- **rx（活查询，多个标签页）:** 有标签页关闭、刷新或崩溃时，留着的每个标签页都把正在订阅的查询重读一遍，不管离开的那个写没写过；100 毫秒之内离开的并成一次。查询很重的页面会多出这几次。→ [事件来源](https://docs.aiao.io/docs/model-query/query-realtime#事件来源)
- **wa-sqlite / sqlite-wasm / 小程序适配器（空的二进制值）:** 空的 `Uint8Array` 存成零长度的字节，读回来仍是空的 `Uint8Array`；以前存成 `NULL`，非空字段保存时报约束错误。以前已经存成 `NULL` 的认不回来，需要时重新赋值保存。

### 🚀 Features

- **rx-plugin-sync（按字段合并）:** 离线各改各的，联网之后改的字段不同的都留下，不用配置。一边删、一边改的，后做的算数。合出来的记录违反实体上声明的 `checks`、唯一约束或外键时，整条归一边，不会卡住拉取；放哪边都重名的原样不动，改了名才推得上去，别人改的值先放着。→ [冲突解决](https://docs.aiao.io/docs/collaboration/sync#冲突解决)
- **rx / 本地适配器（给实体加字段）:** 可空的字段、有常量默认值的字段、可空的单值关系，旧库下次 `connect()` 时自动补列，连同普通索引、外键与取值检查，大多不用写迁移。SQLite 系列与 PGlite 一致。→ [给实体加字段](https://docs.aiao.io/docs/migration/schema#给实体加字段)
- **rx（迁移）:** `up()` 里可以用 `executor.addColumn()` 先补列再回填，回填照常进变更日志；用 `executor.dropColumn()` 删旧列，用到它的索引与平台的触发器一起处理；用 `executor.ensureSchema()` 建新实体的表。跳过几版直接升级也能跑完。→ [补列的同时回填](https://docs.aiao.io/docs/migration/schema#补列的同时回填)、[删列](https://docs.aiao.io/docs/migration/schema#删列)
- **rx（`PEER_LEFT_EVENT`）:** 别的标签页离开时派出这个事件，带离开的那几个连接的 `clientIds`。自己按实体事件维护状态的，收到它时重读一次。
- **自己写适配器的:** 读得到别的标签页提交内容的，覆写 `seesPeerCommits` 返回 `true`，标签页离开时才会重读；默认 `false`，与以前一样。
- **rx-plugin-search:** `createSearchHandle()` 新增可选参数 `subscribeRereads`，用来接上「需要重读」的通知。

### 🩹 Fixes

**拉取**

- **rx-plugin-sync（拉取报外键错误）:** 本机删了父记录、还没推送，别人又往它下面放了子记录的，拉取不再报外键错误，父记录留下。

**推送被拒之后**

- **rx-plugin-sync / rx-plugin-history（切换分支）:** 被拒的改动退回之后，来回切换分支，`main` 仍与远端一致；停在子分支上推送、被拒的是 `main` 的改动时也一样。以前改过的又变回被拒的值，删掉的又没了，新建的又回来了，待推数却是 0。
- **rx-plugin-history（切不回来）:** 被拒之后又用了同一个唯一值、父记录已经被删掉、或者子分支又删掉或挪走过那一条时，切走之后切得回来。以前每次都报唯一冲突或外键错误。
- **rx-plugin-sync（拉取卡住）:** 新建被拒、子分支又改过它，之后别人删掉它的父记录或用了同一个唯一值，`main` 的拉取不再报错。
- **rx-plugin-history（合并）:** 合并与合并预览不再把「退回远端」当成新改动带进目标分支，别人后来改的值不会被盖回去。子分支上把记录挪到某条父记录下面，而那条父记录改的编号被拒、退回原值的，合并时这次挪动照样带过去，挂在父记录现在的编号上，挪动推送过没有都一样。
- **rx-plugin-sync（退回父记录时带动的子记录）:** 外键引用的不是 `id`、又带 `onUpdate: CASCADE` 或 `SET_NULL` 的，父记录那个字段的修改被拒、退回时，数据库会顺带改掉它下面子记录的外键。这一步现在也记进变更日志，子分支上的子记录也一样。以前没有记，来回切换分支会报外键错误，或者让子记录挂到别的父记录下面。几条父记录接连换用同一个值、都被拒时，远端已经收下的子记录以远端为准，不再跟着原来的父记录走。
  - 被拒的新父记录接用了别的父记录让出的编号：退回时不再把远端还在的子记录一起删掉。
  - 外键没写 `onUpdate` 的子记录挂在被拒的编号下面：那条子分支不再切不过去。
- **rx-plugin-history（切换分支）:** 切换分支只写两条分支之间不一样的内容。以前改了又改回去的字段、删掉又恢复的记录也照日志写一遍，切走再切回来，拉取到的新值会被旧值盖掉。两条分支上本来就不一样的字段仍会这样，见 Known Issues。下面三种，两边一样也照日志写：
  - 父记录在这次切换里改了被引用的字段，或者删掉又重建过：它下面子记录的外键没有变化也照写，不然数据库会让它们挂错或清空。
  - 这次切换经过的改动里，有记录删掉之后又用原来的 id 新建：同一趟里删掉又恢复的记录也整条重写。没有 `createdAt` 的记录认不出是恢复，按新建算。
  - 旧版本留下的被拒记录：整条照写。被拒的删除，之后又改过那一条的，不再当成删掉了：切换分支后各字段都对得上，合并也不会删掉目标分支上的那一条。
- **rx-plugin-working-tree（启用了提交的）:** 子分支跟着退回时，那条分支的工作树里也有对应的 `remote_sync` 条目。以前 `status()` 说没有改动，`commit()` 还会把被拒的值存进去。
- **rx-plugin-working-tree（切过分支的库）:** 别人新建的记录，拉下来没提交就改了它、别人又把它删了，这时先推送、被拒、再拉取，`discard()` 不再把它加回来。

**互换唯一值**

- **rx / 本地适配器（索引被复合外键引用）:** 几条记录互换或轮换同一个唯一值，那条索引又被复合外键引用着的，切换分支、合并、撤销重做、拉取、导入、恢复与放弃现在都写得进去。用表达式、生成列、`method` 或 `dialects` 声明的唯一索引，互换也写得进去了。以前整批不写，抛 `AiaoRxUniqueHandoverError`。已经导入不了的提交，把导入的设备升级之后就能导入，不用重新提交。→ [唯一值换手](https://docs.aiao.io/docs/model-definition/constraints#唯一值换手)
- **rx / 本地适配器（子记录挂错、被连带删掉）:** 几条父记录接力改被引用的编号时，子记录不再悄悄挂到别的父记录下面；删掉父记录、编号由别人接手时，留在原编号的子记录不再一起被删；外键引用同一张表时，一条记录不会成了自己的上级。写完会核对，不对就退回重写，仍写不对的整批不写，抛 `AiaoRxUniqueHandoverError`。拉取过、撤销过，或者合并时当前分支也改过的，看不出子记录该跟着谁，见 Known Issues。
- **本地适配器（子记录有自己的唯一索引或 `checks`）:** 父记录换编号时，子记录被带动的那一刻过不了自己的约束，现在退回重写，写得进去；以前整批报约束错误。

**工作树与提交**

- **rx-plugin-working-tree（提交里的外键）:** 撤销、重做或合并分支改了父记录被引用的值，数据库连带改写了子记录，提交时照业务表写下子记录真正的外键。以前写的还是旧值，别的设备导入之后，子记录可能挂到别的父记录下面。以前已经提交的不会自动改正，导入它们与 0.0.32 的结果相同；提交里混着拉取来的改动时也不改。
- **rx-plugin-working-tree（改绑远端）:** `rebindRemoteBackend()` 之后从头重拉，早就有的记录不再记成「新增」，`discard()` 不会把它们删掉。用旧版本改绑过的，见上面「升级时要做的事」第 3 条。
- **rx-plugin-working-tree（`bigint` 与二进制字段）:** 启用提交之后，改 `bigint` 字段不再报错，改二进制字段退得回、导得出。以前存坏的二进制值，读的时候自动还原。0.0.32 及更早版本提交过的二进制改动，旧版本的设备仍导不进去，要先升级。

**升级旧库**

- **rx-adapter-pglite（加密的枚举字段）:** 列上带着明文取值检查，密文写不进去。新建的表不再带，旧库打开时删掉。
- **rx / 本地适配器（改默认值）:** 改了常量默认值之后，切换分支、恢复删掉的记录不再把旧记录换成新的默认值。
- **rx-adapter-sqlite 系列（复合外键）:** 被引用的几列后来才声明唯一索引的，打开库时补上。以前打得开，但外键两头的表都写不了。
- **rx（当前时间默认值）:** 重放旧的新增记录时，必填又以当前时间为默认值的字段，不再存进 `CURRENT_TIMESTAMP` 这串文字。
- **rx（从 0.0.29 及更早升级）:** 迁移写一张正要加列的表，不再失败。

**多个标签页**

- **rx（活查询）:** 一个标签页保存完马上关掉、刷新或崩溃，别的标签页的列表会自动补上那一行，工作树的 `status$`、待推数、重做按钮与搜索也跟着变。以前要重新载入才看得到；数据一直在库里，没有丢。需要 Web Locks（HTTPS 或 localhost）；各标签页各有一份内存副本的存储（PGlite 的 `idb://` 与内存、SQLite 的内存库）和以前一样。

**界面**

- **rx-collaboration（界面）:** 焦点停在复选框或开关上时，后台刷新列表不再让焦点掉到页面开头。

**撤销与重做**

- **rx-plugin-history / rx-model（重做）:** 推送已经越过的改动，重做时不再只写进本机。重做按钮停用并说明原因，要改回来就再改一次。→ [重做的改动必须推得上去](https://docs.aiao.io/docs/collaboration/undo-redo#3-重做的改动必须推得上去)
- **rx-plugin-sync（推送途中重做）:** 一步操作里移走文件、删掉文件夹，撤销之后推送，推送途中又重做的，文件不再跟着文件夹在远端被删掉。在另一个标签页里重做也一样，没赶上这一轮的留到下一次推送。
- **rx-plugin-sync（`SyncType.QueryCache` 离线补发）:** 补发途中撤销或重做，改动不再只留在本机或只留在远端。补发失败时，推送位置停在失败那条之前、最后一条已经发完的改动上：撤销掉的改动，排在它后面的仍可重做，排在它前面的不能，原因由 `redoBarrier$` 给出。
- **rx-plugin-sync（`SyncType.QueryCache` 离线补发的先后）:** 同一条记录补发过之后再重做，或者补发途中又改、又删，本机的改动不再输给自己刚写到远端的那一版。以前这次改动会被丢掉、列进 `conflicts`，删掉的记录还会回来。别的客户端在补发途中改了同一个字段的，仍按冲突规则处理，不会被盖掉。→ [推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)
- **rx-plugin-history（PGlite 上的撤销）:** 推送或拉取刚结束就接着改的那一步，现在撤销得了。

### 🚧 Known Issues

- **rx-plugin-sync（只写在服务端的检查约束）:** 实体上没有声明的约束，合并时看不到。两边各改一个字段、合起来违反它的，每次推送都报 `23514`，这台设备上这张表的改动都推不上去，改动都留着。把同一条约束也写进实体的 `checks` 就不会遇到；已经推不上去的，把涉及的字段改成服务端收的值再推送。→ [合出来的行写不进去时](https://docs.aiao.io/docs/collaboration/sync#合出来的行写不进去时)
- **rx-plugin-sync（`SyncType.QueryCache` 离线补发）:** 不按字段合并，仍是整次改动比先后。
- **rx-plugin-sync（旧版本留下的被拒记录）:** 不会补记，见上面「升级时要做的事」第 1 条。
- **rx-plugin-sync（推送被拒）:** 能避开的，办法见[推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)。
  - 被拒的新记录只留在子分支上，而别人删掉了它的父记录（推送之前或之后都算），或者用了同一个唯一值：拉取到之后就切不到这条子分支，`main` 不受影响。先在子分支上把它挪走或改名就不会遇到。已经切不过去的，在 `main` 上用原来的 id 重建父记录，或给占着唯一值的那一条改名，再把子分支合并回来。
  - `main` 上新建的记录还没推送、子分支已经往它下面放了记录（新建的、挪进去的都算），而这次新建被拒：别的设备拉不下来这条子分支，合并回 `main`、推送被接受之后才恢复。推送之前，先在子分支上把这些记录挪到别的父记录下面。
  - 推送被拒、退回之后，`main` 上还没有别的改动被接受就分出子分支：别的设备切得过去，但在那条子分支上看不到它自己以前在 `main` 上推送过的改动，再拉取也不出现，`main` 上不受影响。
  - 几个字段一起受 `checks` 约束，`main` 上改了它们、被拒，子分支又改过其中一个：停在子分支上推送每次都报约束错误，切回 `main` 推送就能结清，之后切不到那条子分支。在 `main` 上把这几个字段改成与它凑得到一起的值，再把子分支合并回来。
  - 三种退不回去的情形还在，另外多一种：要改回原来的编号，下面却还有按编号引用它、外键又没写 `onUpdate` 的记录。见[推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)。现在按分支各自判断，退不回去的那条分支来回切换不报错。
  - 在子分支上撤销更晚的那次改动，会露出父分支被拒的值，`main` 不受影响。把那个字段再改一次。
  - 外键引用的是编号这类字段时，改了父记录的编号、推送还没结束就往它下面放记录，而这次改号被拒：再推送一次，放进去的那条也被拒，新建的从本机消失。先推送编号，被接受了再往下面放。
  - 同一张表里按编号互相引用的树，几条接力换用编号、一起被拒时，推送可能每次都以 `AiaoRxUniqueHandoverError` 停下，改动都留着。把报错点名的几条先改成临时编号推送一次。
- **rx-plugin-sync（另一个标签页正在推送时撤销）:** 撤销正在推送的改动，远端收下了，本机却退回去了，之后不会再推。补救办法见[推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)。
- **rx-plugin-history（切换分支会盖掉拉到的值）:** 0.0.32 也有，这一版范围变小了。同一个字段在两条分支上不一样，之后又拉到了别人对它的新改动：切走再切回来，它会变回本机变更日志里的旧值，不报错，再拉取也不恢复。分出分支之后本机新建的记录，别人后来改过的整条变回新建时的样子，别人删掉的又出现。把它改成远端现在的值，保存并推送，以后再切换就不会变回去；也可以推完本机改动后换一个新库重新拉取。
- **rx-plugin-history（切换分支时丢子记录）:** 把子记录移走、删掉父记录、用原来的 id 重建父记录，再把子记录挪回去，外键是 `CASCADE` 的：切到这之前分出的分支，子记录会从本机消失，切回来、再拉取都不恢复，远端不受影响。0.0.32 也一样。重建时换一个新的 id 就不会遇到；已经少了的，换一个新库重新拉取。外键是 `RESTRICT` 的，PGlite 上切不到那条分支，报外键错误，数据不丢。
- **rx-plugin-sync（`SyncType.QueryCache` 离线补发）:**
  - 发过哪些改动、每条写成了什么样，只记在补发的那个页面的内存里。刷新页面、或由另一个标签页来补发之后，仍按补发写到远端的时间比：重做回来的、补发途中又改的那一步可能被判成比远端旧，出现在 `conflicts` 里，再改一次那一条即可。
  - 一次补发没发完（中间有一条失败）时，已经发成功的改动有的还能撤销，但只退回本机，远端不变，也不报错。撤销的是新建或删除，下次联网查询又变回来；撤销的是修改，本机停在旧值，再查询也不会对齐。要改回去，就直接再改、再删或再建一次，不要用撤销。0.0.32 也一样。已经撤销了的，补救办法见[推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)。
  - 新建已经写进远端、响应却没收到，还没恢复联网又在本机删掉它：删除不会发出去，恢复联网后一查询，它又出现。再删一次即可。0.0.32 也一样。
- **rx-plugin-working-tree（切过分支的库）:** 启用提交能力之前在别的分支上拉到、当前分支还没拉过的记录，当前分支拉到它时仍会记成「新增」；这时 `discard()` 会把它从本机删掉，下次推送还会删到远端。0.0.32 也一样。避开的办法：每条分支切过去之后，先拉完、提交一次，再用 `discard()`；一次提交只对当前分支，和之后从它的最新状态分出的分支有效。提交之后也不要用 `restore()` 整个恢复到这之前的提交。
- **rx-plugin-working-tree（改绑远端）:** 一条记录在别的分支上拉到、没提交，那条分支又删掉了，重拉时会当成早就有的，`discard()` 不会撤掉它。不要的话自己删掉。
- **rx-plugin-history / rx-plugin-working-tree（父记录接力改编号，又有子记录新挂到换了手的编号上）:** 拉取过、撤销过、一次撤销或重做好几步，或者合并时当前分支在分叉之后也改过，就可能看不出子记录该跟着谁：互换的整批不写，抛 `AiaoRxUniqueHandoverError`；接力改编号的不报错，子记录跟着原来的父记录走。这种改动分两次做，先换编号并保存，再挂子记录。
- **rx（必填改成可空）:** 平台不改旧列的约束，连接时也不报错。之后在旧库上存空值会报错；要同步的，别的设备把它留空之后，这些设备整轮拉取都失败。要在同一版里加一条迁移放开旧列。0.0.32 也一样。→ [必填改成可空](https://docs.aiao.io/docs/migration/schema#必填改成可空)
- **rx（字段改名）:** 没写改名迁移的，旧值留在旧列里，新字段为空。→ [在迁移里改名、删列](https://docs.aiao.io/docs/migration/schema#在迁移里改名删列)
- **rx（还没升级的设备）:** 拉取到新字段时会丢掉它，升级之后也不会再拉一次。`SyncType.QueryCache` 早先缓存的记录，新字段为空，等服务端那一条变了才更新。
- **互换唯一值仍写不进去的几种:** 整批不写，抛 `AiaoRxUniqueHandoverError`；在分支上互换、合并回来再推送的，服务端报 `23505`。先把涉及的几条改成临时值、保存并推送，再改成最终的值。→ [唯一值换手](https://docs.aiao.io/docs/model-definition/constraints#唯一值换手)

### 📖 Documentation

- **冲突解决:** 重写这一节，写明按字段合并的规则、父记录什么时候留下，和自定义解决器管哪些。
- **同步策略、分支、工作树:** 写明推送被拒之后各条分支是什么样子、合并时怎样带回被拒的新记录，删掉已经修好的限制，并补上旧版本留下的被拒记录怎么处理。

## 0.0.32 (2026-12-27)

这一版以修复为主：修好了同步、切换分支与工作树里会让本机数据出错、丢记录或一直卡住的一批问题；PGlite 用 IndexedDB 存储时，保存返回就已经写入；表单与详情的错误改为显示在字段旁；`EntityList` 可以接服务端的筛选与分页。本地库不用迁移（系统 schema 仍为 10，change codec 仍为 1）。各包之间按同一个补丁版本声明依赖，`@aiao/*` 须一起升级到 0.0.32。要改代码的地方，迁移指南里附有改前改后的写法。→ [0.0.32 迁移指南](https://docs.aiao.io/docs/migration/v1#0032)

### 升级时要做的事

**1. Supabase 服务端：手动执行 SQL。** 只升级 npm 包不会改服务端。下面的 SQL 文件不在 npm 包里，从 GitHub 仓库 `aiao-io/aiao` 的 `v0.0.32` tag 取，不要用以前下载的旧文件。

- **用参考 SQL 同步的部署:** 在同一个事务里重新执行整份 `docker/sql/04-rx-utils-functions.sql` 与 `docker/sql/production/rx-change-grants.sql`，中间装回自己覆盖过的函数；没有覆盖过的，去掉下面命令的中间那一行。函数签名与表结构不变。不做也能用新版客户端，只是「改名后用旧名新建」这类改动仍推不上去，日志的读取策略也没有提速。

  ```bash
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
    -f docker/sql/04-rx-utils-functions.sql \
    -f path/to/your-overrides.sql \
    -f docker/sql/production/rx-change-grants.sql
  ```

  - `04-rx-utils-functions.sql` 会把 `rx_caller_grants()` 与 `rx_caller_can_edit()` 恢复成平台默认，覆盖过的一定要装回去。`@aiao/rx-plugin-team` 的 `08-default-grants.sql` 也算覆盖；它自带 `BEGIN` 与 `COMMIT`，放进这个事务时先去掉这两行。
  - 服务端 SQL 还没到 0.0.31 的，按[从旧版本升级](https://docs.aiao.io/docs/adapters/supabase#从旧版本升级)整批执行；库里还是 `rxdb_*` 旧名（0.0.29 及更早）的，那一批要先执行改名脚本，见同一节。

- **用过 `auditArchiveSql()` 的库（安全修复）:** 执行过 `projection` 部分（`parts` 默认就含）的，升级 `@aiao/supabase-sql` 后重新生成 SQL，作为一份新迁移执行；只补投影时用 `parts: ['projection']`。视图的列、类型与授权不变，直接替换旧视图。用 Admin 模板部署的库，先把检出更新到 v0.0.32，再执行 `pnpm nx run rx-collaboration:install`；在 0.0.31 的检出里重新安装，装的还是旧视图。
- **把同步的读请求分到只读副本的:** 改走主库，否则在分支上拉取仍可能漏掉变更。→ [同步游标](https://docs.aiao.io/docs/adapters/supabase#同步游标)

**2. 用 PGlite 的，改构建配置。**

- **Vite 6：** 要写 `worker: { format: 'es' }`，只用 IndexedDB 或内存模式也一样，否则生产构建报 `Invalid value "iife" for option "worker.format"`。Vite 8 不用写；Vite 7 没有测过。
- **Vite 用 OPFS 模式的（包括 Vite 8）：** 还要写 `optimizeDeps: { exclude: ['@aiao/rx-adapter-pglite'] }`，否则开发模式可能取不到 Worker，`connect()` 抛 `WORKER_START_FAILED`。→ [PGlite 的 Vite 配置](https://docs.aiao.io/docs/adapters/pglite#vite)
- **Angular CLI 用 OPFS 模式的：** 要自己加一个 Worker 文件、传 `worker` 选项，并在 `angular.json` 的 `assets` 里复制 PGlite 的 WASM 与数据文件，否则 `connect()` 抛 `WORKER_START_FAILED`。→ [OPFS 模式](https://docs.aiao.io/docs/adapters/pglite#angular)
- 以前手工复制到站点 `/assets/` 的 `pglite.browser.worker-*.js` 可以删掉。

**3. 自己也装了 PGlite 的，把 `@electric-sql/pglite` 固定成 `0.5.12`。** `@aiao/rx-adapter-pglite` 与 `@aiao/rx-adapter-electron` 以前接受 `^0.5.x`，现在只认这一个版本。

**4. 用 Tauri 的，把 `src-tauri/Cargo.toml` 里 `aiao-rx-tauri` 的 `tag` 改成 `v0.0.32`。** Rust 宿主不随 npm 包更新，只升级 `@aiao/*` 拿不到它的修复。

**5. 在 0.0.29 上按身份算过库名的应用，要改代码找旧库。** 先用新增的 `getLegacyAiaoRxIdentityDatabaseName()` 看旧库在不在，再决定用哪个名字，否则打开的是一个空库。→ [库名：先找旧库，再决定用哪个名字](https://docs.aiao.io/docs/migration/persisted-identifiers#库名先找旧库再决定用哪个名字)

- **用 0.0.30 或 0.0.31 打开过的设备，可能同时有新旧两个库：** 平台不会合并它们。先用新名字打开，把没推送的修改推完，由应用记下「新库处理完了」，再改用旧名字；不记的话每次都会先打开新库，旧库永远轮不到。两个库都推完之前，哪个都不要删。
- **调用 `removeAiaoRxIdentityData()` 时：** 把旧名字的库也列进去，否则它会留在设备上。

**6. 检查本机数据：已经出错的不会自动恢复。** 升级只保证以后不再出错。按下面的次序做。

- **推送之前，先看有没有不该有的删除:** 用过 `squash` 合并、导入或恢复提交的，本机可能多记了一条删除，推送后远端和其他设备也会删掉那条记录。连接之后订阅 `rx.versionManager.pushableHistories$`，在每一项的 `changes` 里找 `type` 为 `DELETE` 的。这份清单只含当前分支，推送却会带上它的每一级上级分支，所以要从当前分支一直查到 `main`，逐个切过去看。不是自己删的，先不要推送：切到这条删除所在的分支，照它的 `inversePatch`（删除之前的内容）用原来的 id 把记录建回来，再推送。里面的外键还是原来的父记录，父记录换过的要改成现在的；加密字段在里面是密文，要先解开。查法与解法的代码见[迁移指南](https://docs.aiao.io/docs/migration/v1)的第 6 步。
- **启用了工作树提交的（调用过 `rx.workingTree.enable()`）:** 本来就有、却在工作树里显示为「新增」的记录，不要提交，也不要放弃：放弃会把它从本机删掉，之后还会推送出去。拿不准旧值对不对的修改，先提交，不要放弃。
- **在迁移里手写加过列的:** 用 0.0.31 或更早的版本加列之后，对新列的改动可能只写进了本机，没有推送，升级后不会自己补上。要让远端拿到，把那一列改成别的值保存，再改回来保存，然后推送；原值再存一遍不算改动。升级之后也不要再用旧版本打开同一个库，它会把触发器改回旧结构。→ [重建管不到的事](https://docs.aiao.io/docs/migration/schema#重建管不到的事)
- **sqlite-wasm 用 `readonly: true` 打开库的:** 升级后先用读写方式打开一次，否则 `connect()` 报 `attempt to write a readonly database`，数据不受影响。以后改了实体或迁移、或者别的版本打开过这个库，也要这样做一次。
- **一直卡住的，再试一次:** 拉取、推送或切换分支每次都报同样的外键、唯一冲突或 `Missing DELETE inverse patch` 错误的，升级后多半再试一次就好，不用清库，没推送的修改还在。推送改名、接力改名报 `23505` 的，要先做完第 1 步。仍然报错的，对照下面的 Known Issues。
- **开过子分支的，逐条切过去先拉取、再推送一次:** 以前在子分支上改了没推送，又回 `main` 推送过同一张表的，子分支更早的改动可能没有上传。从没推送成功过的，这一次会自动补上；推送成功过的不会补，待推数也看不出来。先拉取，才不会用很早以前的改动盖掉别人后来改的值；拉取之前要先把漏掉的列出来留底。查法和补法见 [迁移指南](https://docs.aiao.io/docs/migration/v1) 0.0.32 升级步骤的第 6 步。
- **数据已经不对的，换一个新库重新拉取:** 常见的样子是远端已经是新值、本机还显示旧值，远端删掉的记录还在本机，或者早就有的记录在工作树里显示为「新增」。先把没推送的改动推上去，再换库；本机的提交历史不会带过去。换库是指改一个 `dbName`，或者用本地适配器的 `dropStorage()` 删掉旧库再重新连接（PGlite 的 OPFS 模式不支持删库，只能改名）。PGlite 自己写了 `dataDir` 的，要改的是 `dataDir`：写死的路径不随 `dbName` 变。应用自己指定了 `clientId` 的，重新连接之前换一个没用过的。

### ⚠️ Breaking Changes

没有移除任何包导出，去掉的是几个界面组件的公开成员。下面说的「SQLite 系适配器」指 wa-sqlite、sqlite-wasm、sqlite、sqliteai、小程序、tauri，以及用 SQLite 的 electron；「三端」指 Angular、React、Vue。

**错误与事件**

- **rx / 本地适配器（唯一冲突）:** 实体写入撞上唯一约束，不论单条还是批量，都抛 `AiaoRxUniqueViolationError`。以前只有单条保存撞上 `unique: true` 的属性才是它（sqliteai 与 sqlite 连这种也不是），联合唯一、条件唯一、`normalized` 唯一索引、一对一或唯一外键的冲突，以及所有批量写入，抛的都是适配器的原始错误。
  - 新错误没有 `code`，原始错误在 `cause` 里，消息文字不变。PGlite 上按 `error.code === '23505'` 判断的代码，改成 `error instanceof AiaoRxUniqueViolationError`。
  - 新增的 `fields` 列出约束涉及的全部字段（外键写作 `${关系名}Id`），`field` 只是第一个。提示用户之前先看 `fields.length`：大于 1 时，重复的是这几个字段的组合。
  - 切换分支、撤销重做、合并、导入与恢复提交、拉取时真有重复，抛的也是它。以前切换分支与撤销重做包在「switch branch … failed」的适配器错误里，其余几种抛数据库的原始错误。
  - 主键冲突、直接执行的 SQL，以及用表达式、生成列、`method` 或 `dialects` 声明的唯一索引，保存时仍抛原始错误；这类索引在切换分支、拉取等时撞上，抛新增的 `AiaoRxUniqueHandoverError`，见 Known Issues。→ [唯一约束的错误](https://docs.aiao.io/docs/model-definition/constraints#条件唯一)
- **SQLite 系适配器（主键冲突）:** 单条保存只撞上已有的主键时，抛适配器的原始错误（消息以 `UNIQUE constraint failed: 表.id` 结尾），不再是 `field` 为 `id` 的 `AiaoRxUniqueViolationError`，与 PGlite 和批量写入一致。靠它判断「这条已经存在」的代码，改为保存前先按 id 查。同时还撞上别的唯一约束时，SQLite 报的是那条约束。
- **本地适配器（删除事件）:** 拉取、切换分支等重放一批改动时，库里本来就没有的行不再发删除事件，也不动实体缓存；以前两边都会照变更清单发一条，带的是历史里的旧值（没有旧值时，SQLite 系带空对象，PGlite 直接报错）。跟着父记录级联删掉的子记录确实删了，照样发事件，带着删之前的样子。
- **rx-plugin-sync（销毁实例或断连）:** 还没结束的拉取与推送一律以 `AiaoRxError` 结束。以前可能抛适配器自己的错误（例如 SQLite 的 `adapter_disconnected`），它现在在 `cause` 里，靠它判断的代码改读 `error.cause`。
- **rx-plugin-history（合并事件）:** 合并成功之后，`MergeBranchCommitEvent` 的监听器抛错时，不再补发 `MergeBranchFailedEvent`。错误仍从 `mergeBranch()` 抛出，但合并已经生效，不要再合一次。

**写入与存储**

- **rx-adapter-pglite（IndexedDB 存储）:** `save()` 与事务等数据写进 IndexedDB 才返回，每次写入因此多等一次落盘，读取不受影响。更看重写入速度、能接受刷新时丢掉最后几次写入的，传 `relaxedDurability: true`：写入在后台落盘，断开连接也不等，落盘失败不报；已经打开它的应用行为不变。没有打开的，浏览器空间不足时，写入会抛带下面两个错误码之一的错误：
  - `DURABILITY_LOST`：写入已经提交，只是还没写进持久存储，**不要重做**。切换分支、合并、撤销与重做遇到它也一样；合并时遇到它，不会接着删源分支。用 `@aiao/rx` 新增的 `isDurabilityLostError(error)` 判断。
  - `STORAGE_NOT_WRITABLE`：空间腾出来之前，读照常，写入不执行，腾出空间后要重做。→ [写入何时落盘](https://docs.aiao.io/docs/adapters/pglite#写入何时落盘)
- **rx-plugin-sync / history / storage 配 PGlite（IndexedDB 存储）:** 这几个插件遇到「已提交、没落盘」时，都按已经生效处理，再把错误交给应用；0.0.31 不报错，刷新后可能退回旧状态。
  - 拉取与推送：这一批按已经成功处理，结果里的条数照算，下次从这一批之后接着同步，撤销历史也照常清空；错误另外抛出（拉取是带进度的 `AiaoRxPartialSyncError`）或列在结果的 `failures` 里。已知存储写不进去时，推送、首次推分支与 QueryCache 重放在发往远端之前就停下，报 `STORAGE_NOT_WRITABLE`。
  - `mergeBranch({ deleteSource: true })`：删没删成源分支只看 `sourceDeleted`。以前有 `sourceDeleteError` 就表示没删成，现在两个可以同时有。撤销之后再保存、这次保存没落盘的，重做栈照样清空。
  - 文件存储：操作照样走完（新内容保留，重命名走完，删除的文件照常删掉），最后抛 `DURABILITY_LOST`，`watch()` 也会收到这次改动。提交之前就出错的，操作整个撤回：存储写不进去的抛 `STORAGE_NOT_WRITABLE`，腾出空间后重做；碰到更早的写入没落盘的，抛不带错误码的错误，原错误在 `cause` 里。`clear()` 删完其余文件再抛出；存储一直写不进去时停在第一个没删掉的文件上，抛 `STORAGE_NOT_WRITABLE`，腾出空间后要再清一次。
- **rx-adapter-pglite（适配器的 `saveMany()`）:** 新记录的主键与已有的行重复，或同一批里 id 重复时，抛主键冲突、整批回滚；以前会直接改写已有的行。已保存过的实体只写改过的字段，没有改动的不写，库里那一行已经不在时，不再重新插入，这条什么都不写，也不报错。靠它覆盖已有行的代码，改成先查出来再更新。`entityManager.saveMany()` 不受影响。
- **SQLite 系适配器（写锁被长时间占着）:** 别的连接占着写锁时，写入会退避重试，现在过了 8 秒就不再重来。等更久才放开的锁，以前可能等得到，现在会报忙，应用要自己重试。桌面端（Electron、Tauri）约 5 秒报 `database_busy`，以前最坏要四十多秒；wa-sqlite 用默认的 IndexedDB 存储时约 20 秒报 `database is locked`，以前最坏要两分多钟；前面还有别的读写在排队等锁时，它们的等待也要加上。sqlite-wasm 的默认配置照旧，把 `idbLockTimeout` 调大过的，重试次数会变少。
- **SQLite 系适配器（读不再经过 `transaction()`）:** 仓库的读方法改走新增的 `runInReadTransaction()`。靠覆写或监视 `transaction()` 观察读的代码改看它；覆写仓库读方法、又在里面写库的，把写挪到 `transaction()`。
- **rx-adapter-electron:** SQLite 宿主的变更事件（`postChange`）改为事务提交之后才派发，回滚的事务不派发；以前事务写了一半就可能发出。把事件转发给其余窗口去重查的应用不用改代码；事务进行中不再陆续收到事件，提交后一次收齐。

**同步与协作**

- **rx / rx-plugin-sync（`clientId`）:** 自动生成的 `rx.context.clientId` 每次重新连接本地库都会换新，要用时现读，不要存下来。应用自己指定的不会被改动，删库后要在重新连接之前换一个没用过的。
  - 重新连接或刷新页面之后，用 `sync()` 先拉后推，不要直接 `push()`：已经推上去但没收到回执的那一批会再推一次，直接推可能盖掉别人在这期间的修改。
  - 推送途中本地库重新连接过、自动生成的 `clientId` 已经换新的，还没发出的部分停下并报错，消息含 `Push stopped: the client id changed after the local changes were read; push again.`。没推完的变更留着，用 `sync()` 接着推。→ [clientId 冲突](https://docs.aiao.io/docs/adapters/supabase#clientid-冲突)
- **rx-plugin-sync（推送的结果与次序）:**
  - 挪动子记录被远端拒绝时，旧父记录的删除也不发，两条都算被拒，本机一起恢复。旧父记录那条的 `reason` 是 `dependency`、`code` 是 `23503`，`dependsOn` 指向没挪走的那条；它由客户端判定，不来自远端。被拒的是还没推过的新记录，或者子记录只在本机中途经过那个父记录的，父记录也照样留下：远端的答复分不清子记录现在挂在哪里。多留的再删一次即可。
  - 改动被远端拒绝时，本机当场退到远端的样子，别的分支上有同一条没推的改动时也退；以前遇到这种情况就不退。在子分支上推送的，子分支自己改过的字段留着。有几种情况留在原处不动，见下面的已知问题。
  - 推送途中又改了被拒的那一条时，这次照样报被拒，本机先不动；下一次推送连同后来的改动一起再推，仍被拒才对齐成远端的样子。所以同一条可能报两次被拒。
  - 推到一半停下的仓库，`success` 仍是 `false`、`failed` 是剩下的条数，但 `pushed` 里的已经记为推送过：不再出现在待推清单里，也不能用撤销收回。被拒的同样如此：不能再撤销，「从此设备移除此账户数据」统计待推数时也不再算它。
  - 因为关联的仓库推送失败而没有推的仓库，`failed` 与 `originalCount` 现在是它自己待推的条数，以前是 0，`push()` 汇总的 `failed` 随之变大。没有待推变更的仓库不再算失败。
  - 推送开始之后才写下的改动，统一留到下一次推送；以前可能只带上其中一部分。
  - 有旧父记录要最后才删时，请求会多一次；唯一值换手排不出先后时，按写入的先后分段推送，每多一段，涉及的表各多一到三次。几条分支的改动，先推完上级分支再推子分支；同一次请求里，被引用的记录排在前面。没有这些情况的，请求条数不变。自己实现远端适配器、按 `mergeChanges` 的调用次序写断言的，要跟着改。
- **rx-plugin-sync（QueryCache）:** 重放离线编辑时，先记下推送进度，再把被远端拒绝的本地改动换回远端的内容。没换回来的，进度退回去、照常抛错，下一轮重新处理。有两种情况 `flushQueryCacheOutbox()` 不再抛错，计数与冲突照样返回，只在 `failures` 里多一条 `entityId` 为 `null` 的记录；已经推上去的都不要再推：
  - `DURABILITY_LOST`：已经提交、没有落盘，只在 PGlite 的 IndexedDB 存储上出现。
  - `AggregateError`：没换回来，进度也退不回去，两个错误都在里面，本地缓存可能还是旧的。
- **rx-plugin-history（待推数）:** `pushableCount$` 与 `pushableHistories$` 改为在写入之后隔约 100 毫秒重算，间隔里的写入并成一次；推送、拉取完成时仍立刻重算。写入后固定等几十毫秒就读数的测试，改为等它变到预期值。
- **rx-plugin-team（带 `landing` 的拉取）:** 失败的拉取也可能已经把当前分支切回主干，失败的结果不带 `landing`。`afterCommitId` 要给应用自己保存的「上一次成功落地的拉取的 `head`」，不要用本机主干头或失败结果的 `head`，否则会漏报已合并的分支。
- **自己写适配器的:** 重放改动时先执行全部删除的本地适配器，会丢掉挪走的子记录，改用新增的 `orderUniqueWrites()` 排先后（见 Features）。本地适配器的 `transaction()` 与 `switchBranch()` 抛出 `code` 为 `DURABILITY_LOST` 的错误时，核心与插件一律当作已经提交，已经回滚的失败不要用这个码。远端适配器的 `pullChangesBatch()` 如果按分支拆成几次请求，要自己补上几次读取之间的提交。自己拼 `SwitchVersionSqlResult`（`@aiao/rx-adapter-sqlite-core`）的，改用 `convertSwitchResultToSql()` 生成；单独调用 `dispatch_switch_events()` 的，要先执行其中的删除。

**界面组件（`rx-model` 与三个框架绑定包）**

- **EntityList:**
  - 换 `namespace` / `name` 时重新载入当前的 `initialFilter`，以前换了实体就没有初始条件。
  - `dataSource.view` 改为可选，不给时行内没有查看入口。它返回 Promise 时，列表把 Promise 完成当作详情已关闭：用键盘打开的，这时把焦点放回原行，用鼠标打开的不动焦点；打开后就完成的异步函数（如 `router.navigate()`）不要直接返回它的 Promise。
  - 自己直接调用 `source.view(id)` 的代码要先判断有没有；直接调用 `source.formatters[字段](值)` 的，补上整行作第二个参数。
  - Angular 的 `EntityListComponent` 与 Vue 的 `EntityList`（经模板引用）去掉 `pendingErrorCount`，改用 `pendingHint`，它直接给出「确定」不可用的说明文字；`pendingQueryValid` 改为只读。
- **详情里的错误提示:** 错误摘要取代原来底部的错误区，`data-testid` 仍是 `entity-detail-errors`，`role` 从 `alert` 改为 `group`。停在表单上、只有单个字段出错时它不出现，提示显示在字段旁；按 `entity-detail-errors` 或它的 `role="alert"` 找重名这类提示的测试要改。加载失败仍显示在这里。Angular 的 `EntityDetailComponent` 去掉 `formErrors`、`saveError`、`displayedFormErrors`，没有替代成员；要自己展示错误的，改用 `/headless` 的详情控制器，读快照的 `issues` 与 `saveFailure`。
- **输入时机:** 没通过解析的输入（如 JSON 框里没写完的内容）留在控件里，算未保存的输入，修正之前不能保存；以前会作废它，按上一个合法值保存。
  - Angular 与 Vue 的文本控件改为逐键解析，`fieldChanged` / `field-changed` 与未保存输入的通知在打字时就发出，不再等失焦或回车。
  - 长整数、二进制、数组、JSON 与键值控件的 `validationErrors` / `validation-errors` 也会在打字途中发出，没写完的 JSON 每按一个键发一次。收到就弹提示的宿主要去掉弹窗，表单自己会在字段旁显示错误。
- **保存失败的文案:** 改为受控文案，不再拼数据库原文，也不再统一加「保存失败：」；只有分支不符和记录已被删除还带这个前缀。`formatEntitySaveError()` 的返回内容随之改变，它的元数据参数要传完整的 `EntityMetadata`（用 `getEntityMetadata(...)` 取）。判断错误种类用新增的 `attributeEntitySaveFailure()`，不要匹配文案。
- **`EntityDetailController`:** 要给 `save()` 或 `saveEntityDetail()` 传新增的 `{ metadata: getEntityMetadata(实体) }`，唯一冲突这类失败才能归到字段；不传时都按表单级处理，只出现在摘要里。归到字段的失败，改相关字段才清除，以前改任意字段都清；`close()` 也会清除。保存期间切换语言或字段配置，不再使这次保存作废。保存期间改过草稿、之后才失败的，只要相关字段仍是提交时的值，或失败没有归到字段，也会记进快照，以前一律不记。
- **`EntityFormController`:** `setData()` 与 `setEntity()` 改为返回是否真的重置了。在 React 里写成 `useEffect(() => form.setData(data), [data])` 的，要给函数体加花括号，否则类型检查不通过，返回值还会被当成清理函数。字段变成只读或隐藏时，丢弃它没通过解析的输入，不再挡住提交。
- **类型多了必填成员:** `EntityFormSnapshot` 多了 `visibleErrors`；`EntityDetailSnapshot` 多了 `saveFailure`、`issues`、`summaryVisible`；`EntityFormEvent` 多了 `visibilityChanged`、`focusRequested`、`submitRejected` 三种，`reset` 多了必填的 `reason`。自己构造这些对象的测试替身要补上，穷举事件类型的代码要补分支。
- **翻译:** 新增 20 条文案（保存失败、平铺筛选、列表取数），`detail.uniqueFieldConflict` 的措辞也改了。自己提供翻译目录的应用要补上，没补的显示中文。自己实现 `ModelI18n` 的，`resolve()` 请一并返回命中目录的 `locale`，否则一句话里的多个字段名按中文连接。
- **产物文件:** 各包改为每个源模块一个文件。自己写 `@source` 扫描 `rx-model-angular/fesm2022/*.mjs` 的，要改成 `fesm2022/**/*.mjs`，否则会漏掉组件的样式；只引入包里 `tailwind.css` 的不用改。不要引用 `dist/` 里的文件路径，它们不是公开入口。

**服务端与工具包**

- **supabase-jwt（只影响 JWKS 模式）:** 公钥缓存有了有效期，默认 10 分钟，由新增的可选参数 `jwksMaxAgeMs` 调整（必须是正的有限数，否则创建时抛 `configuration`）。运行中的服务要一直能访问 JWKS 地址：取不到时最多沿用两个有效期，之后按不可用拒绝；以前取到一次就一直用。到期后的下一次校验会先重新取公钥，端点不应答时最多等 `timeoutMs`（默认 5 秒），在意延迟的把它调小。
- **rx-client-generator:** 依赖的 `glob` 从 `^13.0.7` 升到 `^14.0.9`，带上上游的安全修复。运行它要 Node 20，或 22 以上，Node 18 不再支持。公开 API 与 `entities` 的常用写法不变。

### 🚀 Features

- **rx-model（三端）`EntityList` 接服务端数据:** `dataSource` 新增 `remote`，筛选与分页交给服务端；另有 `filterFields`、`flatFilter`、`refresh`、`error`。`formatters` 的第二个参数是整行，`align` 设置列对齐。都是可选的，不给时照旧。带 `remote` 时不能再给非空的 `fixedQuery`（会抛错），固定范围写进自己的 `load`；列表也不提供排序与分组。
- **rx-model（三端）平铺筛选:** `QueryBuilder` 新增 `flat`：只用「且」连接、不分组，同一字段的同一操作符只能用一次；控制器对应 `setFlat()`。字段可用 `operators` 限定操作符，用 `enumLabels` 给枚举值显示名。
- **rx-model（三端）字段旁的错误提示:** 保存被唯一、CHECK 或区间排他约束拒绝时，提示显示在各个相关字段旁。
  - 离开字段就显示它的错误，不必等到提交；切到关系页签被校验挡住时，聚焦第一个出错字段。
  - 只涉及一个能改的字段时聚焦它。涉及几个能改的字段（如联合唯一）、问题不止一条，或归不到能改的字段时，页签条下方出现错误摘要并获得焦点；保存期间切到关系页签的，只有一个字段出错也出摘要。用户已经把焦点移到别处的，不抢焦点。
  - 有摘要时，摘要获得焦点，由读屏随焦点读出；没有移焦点的（例如用户已经把焦点移到别处），才由 `role="status"` 的状态区播报；只有单个字段出错时，由字段旁 `role="alert"` 的提示播报。
  - 单独使用的 `EntityForm` 自己显示校验错误，不需要宿主把 `validationErrors` 传回 `fieldErrors`，仍然传回的会合并去重；提交失败时聚焦第一个出错字段。
- **rx-model（自己写界面的）:** 详情控制器的快照用 `issues` 与 `summaryVisible` 给出还没解决的问题；`/headless` 新增 `saveIssueFieldErrors()` 把保存失败按字段展开。提交或保存失败、界面渲染完之后，调用控制器的 `focusIssues()` 决定焦点去哪里；点摘要里的一条时调用 `focusField()`。表单控制器新增 `visibleErrors`、`touchField()`、`requestFocus()` 等。根入口与三个框架绑定包另外导出了默认表单、详情与列表自己用的一批辅助函数和类型，不影响现有代码。→ [保存失败与错误摘要](https://docs.aiao.io/docs/entity-model/headless#保存失败与错误摘要)、[何时显示字段错误](https://docs.aiao.io/docs/entity-model/headless#何时显示字段错误)
- **rx-model（三端）首屏更小:** 用 esbuild 分包的应用（如 Angular 生产构建），首屏从根入口只取文案、`cn` 这类轻量符号时，不再带上整个包与 VTable 表格；`/headless` 也只带用到的模块。`@aiao/utils`、`clsx`、`uuid` 不再打进 `@aiao/rx-model` 的产物，由包管理器按已有的依赖声明安装。公开导出、类型与入口路径不变。
- **SQLite 系适配器（读不等写）:** 另一个窗口或标签页正在写时，读马上返回已提交的数据，以前要等对方提交，等不到就报忙；`@aiao/rx-plugin-graph` 的邻居与路径查询也一样。
  - 适用：electron、tauri，以及 wa-sqlite、sqlite-wasm 用默认的 IndexedDB 存储、各标签页各开一条连接时。多个标签页经 SharedWorker 共用一条连接，或用 `OPFSCoopSyncVFS`（sqlite-wasm 的 `vfs: 'opfs'`）时，读仍要等对方的事务结束；sqlite、sqliteai 与小程序的读以前就不拿写锁，照旧。
  - 自己发的只读 SQL 用新增的 `adapter.readQuery()`；`query()`、`rawQuery()` 与 `transaction()` 仍按写处理。→ [事务执行器](https://docs.aiao.io/docs/model-mutation/transaction#事务执行器c2-契约)
- **rx-adapter-pglite（OPFS 模式）:** 安装版的 `opfs-ahp://` 能用了。Worker 由使用方的打包工具带进产物，不用再手工复制到 `/assets/`；新增子路径 `./worker` 与选项 `worker`，Angular CLI 要由应用自己创建 Worker。Worker 起不来或打不开库时，`connect()` 抛错误码 `WORKER_START_FAILED`，以前一直等待。包里不再带约 51 MB 的 Worker 文件。→ [OPFS 模式](https://docs.aiao.io/docs/adapters/pglite#opfs-模式实验性)
- **rx-plugin-working-tree（按上限拆分提交）:** `commit(message, { limit })` 与 `diff({ commitLimit })` 遇到互换唯一值、互相引用的几条，放进同一个提交，别的照旧拆；以前报「工作树存在循环引用或唯一键循环转让」，一条也提交不了。
- **supabase-sql:** `invitationsSql()` 多一个可选参数 `previewGate`，不给时生成的 SQL 不变。
- **自己写适配器的:** `@aiao/rx` 新增 `orderUniqueWrites()`、`uniqueWriteFieldsOf()`、`writesUpdatesBeforeInserts()`，给重放的删除、插入与更新排先后：唯一值先让出、后接手，子记录先离开、父记录再删。新增 `uniqueConstraintsOf()` 与 `toEntityUniqueViolationError()`，把数据库的唯一冲突换成 `AiaoRxUniqueViolationError`；新增常量 `DURABILITY_LOST_ERROR_CODE`。`@aiao/rx-adapter-sqlite-core` 新增 `retryWhileSqliteBusy()`，撞锁时按平台同一组间隔重试。用触发器记变更日志的本地适配器，可以实现新增的可选方法 `rebuildChangeTriggers()`，在迁移改表之后按新结构重建触发器，并删掉表改名后留下的旧触发器；它与引导指纹在同一个事务里，事务由第二个参数传入。不实现也照常能用。

### 🩹 Fixes

0.0.31「Known Issues」里写明随下一版发布的九项都已修复，下面以「0.0.31 已知问题」标出。已经出错的数据怎么办，见上面的[升级时要做的事](#升级时要做的事)。

**会丢数据或让数据出错的**

- **rx-adapter-pglite（0.0.31 已知问题）:** 用 IndexedDB 存储时，`save()` 与事务返回时数据已经写进 IndexedDB，之后刷新或关掉页面不再丢失刚保存的内容，也不用先等 `disconnect()`。直接调用适配器的 `saveMany()` 遇到重复主键时抛错，不再悄悄覆盖已有的行。两处的行为变化见 Breaking Changes。
- **rx-plugin-sync（在分支上拉取，0.0.31 已知问题）:** 两次读取之间提交的上级分支变更不再漏掉。0.0.30 同样如此；已经漏掉的升级后不会自动补回。在 `main` 以外的分支上调用 `pullRepository()`、拉取按条件同步的实体、按分区增量拉取，装了工作树插件时第一次切到只拉过元数据的远端分支，或用没有实现 `pullChangesBatch()` 的适配器时，拉到新变更后每个仓库（或分区）每取一页最多发 `2 × 分支数 - 1` 个请求，以前是分支数，分支数含当前分支和它的各级上级；其余情况不变。同步的读请求要走主库，见升级第 1 步。
- **rx-plugin-sync（新建分支后第一次拉取）:** 接着父分支当时的进度拉，不再把全部变更从头重拉。以前重拉会让本机推送过的值被别人更早的值盖回去，远端已删的记录留在本机；启用了工作树的，已提交的记录还会显示成「新增」，放弃它会把记录删掉并推送出去。0.0.30、0.0.31 都有。
  - 旧版本建好、还没拉取过的分支，下一次拉取时自动接上进度，在上面推送过的也一样。
  - 新分支的待拉数从父分支的进度算起，不再显示全部历史。第一次拉取前多一次远端请求，核对别的设备有没有更早往这条分支推过。
- **rx-plugin-sync（推送之后再拉取）:** 本机刚推送的值不再被别人更早的值盖回去。以前别的设备先改了同一行、本机还没拉到就推送了自己的修改，下一次拉取会写回别人的旧值，远端是对的、本机一直显示错的。0.0.30、0.0.31 都有，与有没有分支无关。
  - 只用 `sync()` 的也可能遇到：它先拉后推，但拉完到推完之间别的设备推送了同一行，或者积压一页拉不完（默认只拉一页，返回 `hasMore: true`）就接着推送时，结果一样。
  - 现在本机后来推送的字段不动，别人改的其他字段照常写入；本机后来删掉或重建的行，更早的变更不写。在子分支上，分出来之前在上级分支改了、还没推送的值也留着；分出来之后在上级分支改的仍不会带进子分支，与以前一样。没推送的改动照旧按冲突规则裁决。只在本机推过同一行、而那条不在正拉的这一页里时，才多发请求核对。
- **rx / 本地适配器（挪走的子记录）:** 同一批改动里既把记录挪到别的父记录下面、又删掉原来的父记录，切换分支、`squash` 合并、撤销重做、导入与恢复提交、拉取时，挪走的记录不再丢失。以前先删父记录：外键是 `CASCADE` 的，挪走的记录一起被删，不报错；外键是 `RESTRICT` 的，在 PGlite 上报 `23001`，分支切不过去。没有挪走的记录照旧跟着父记录处理。拉取时，按分区同步或关掉了子表同步的除外，见已知限制。0.0.30、0.0.31 都有。
  - 父表和子表不在同一次请求里拉时也一样修好了：同步插件会把那个子表的变更补拉到这条删除为止，放进同一个事务，所以 `pullRepository()` 可能顺带写入没有点名的仓库，条数计在点名的仓库上。没有这种删除时，请求数不变。→ [拉取时删父行](https://docs.aiao.io/docs/collaboration/sync#拉取时删父行)
  - 升级不会补回已经丢掉的记录，但内容多半还在：本机写的，新建与修改仍在变更日志里（删掉那条分支会一起删掉日志）；推送过或从远端拉来的，远端那一行还在，新设备重新拉取能拿到。
- **rx-plugin-sync（挪走子记录又删旧父记录，一起推送）:** 挪走的子记录不再丢。以前先推删除：外键是 `CASCADE` 的，远端把还没挪走的子记录一起删掉，之后每台设备都没有了；外键是 `RESTRICT` 的，推送停住，或旧父记录又回来。现在旧父记录等子记录挪走之后才删，按分区同步的实体也一样。以前已经丢掉的不会自动补回，内容多半还在本机的变更日志与远端的 `rx_change` 里。→ [推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)
- **rx-plugin-sync（挪进后来才新建的父记录）:** 先建的文件夹挪进后建的文件夹，以及两张表互相引用、先写了引用方的，一起推送时不再被远端以外键不存在拒绝；以前被拒之后，本机会把这些记录和它们下面的内容一起删掉。
- **rx-plugin-sync（推送到一半断开）:** 一次推送分成几次请求、中途断开时，已经收到的回执照样记下，再推只发剩下的。以前同一个仓库的回执整批作废，接着在本机改了再推，可能把还在用的记录连带删掉，或者把远端退回旧值。
- **rx-plugin-sync（推送时唯一值换手）:** 删掉旧记录后用它的名字新建、几条接力改名、两条经过临时值互换，以及旧记录的名字被新的父记录接手、子记录又要挪过去的，分几次保存之后推得完了；以前有几种会停在 `23505`，每次重推都一样。→ [推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)
- **rx / 本地适配器（在迁移里手写改表）:** 用 `ALTER TABLE` 加列之后，新列的改动照常进变更日志，能同步，也能撤销。以前不进日志，也不报错：SQLite 系要到下一次批量写入或切换分支才恢复，PGlite 要到下一次拉取或切换分支。在 PGlite 上改名或删列之后，这张表原有的行也不再改不了、删不掉。
  - 用旧版本改过表的库，升级后第一次打开时一起修好。每个库的这一次打开会比平时慢一点，表越多越明显：100 张表时粗测，SQLite 约多 0.15 秒，PGlite 约多 0.4～0.7 秒；之后恢复正常。同一个库由几个实体不同的页面轮流打开的，每次轮换都会重建一次。
  - 迁移里给表改过名的，重挂触发器之后每次保存不再记两条变更，撤销的步数也不再翻倍。实体改成 `log: false`、又删了列的，PGlite 上这张表不再写不进去。
  - 换过结构再换回来的库（应用回滚过一次，或者某一版删了字段、后来又加回来），打开时也会重建。
  - 迁移里回填的值仍不进变更日志：别的设备拿不到；用了分支的，建分支之后新建的行切走再切回来，回填的值会变空。改在 `connect()` 完成之后用 `save()` 回填，每条分支各写一次。→ [连接之后给新列回填](https://docs.aiao.io/docs/migration/schema#连接之后给新列回填)
- **rx-plugin-sync（整数主键）:** 主键是整数的实体，本机还没推送的改动照样参加冲突裁决；以前会直接被别人的变更盖掉，冲突数是 0。
- **rx-plugin-sync（子分支上的改动没推出去）:** 在子分支上改了、还没推送，回 `main` 改了同一张表并推送，再切到子分支推送：子分支上更早的改动现在照样推得上去。以前推送报成功，却一条不发，待推数停在原处；之后在子分支上再改一次并推送，待推数归零，更早的那些仍没有上传，别的设备看到的是旧值，漏掉的是父记录时还会每次拉取都报外键错误。0.0.31 有这个问题。以前漏掉的要自己补，见上面的升级步骤。
- **rx-plugin-sync（子分支推不动）:** 在子分支上新建、`main` 推送过同一张表之后又删掉的记录，不再单独发一条删除上去。以前按分区同步的表会因此每次推送都报 `23502`，子分支上这张表的改动都推不上去；别的表只是多发一条。0.0.31 有这个问题。
- **rx-plugin-sync（在 `main` 和子分支上改了同一行）:** 在子分支上一起推送、`main` 那条被远端拒绝时，子分支改过的字段不动，没改过的退到远端的样子；子分支删掉的不再补回来。以前会照远端把整行删掉或盖掉，而子分支那条已经推送成功，只有这台设备显示错。在 `main` 上新建、没推送就分出子分支，又在子分支上删掉的，一起推送后，别的设备打开这条子分支不再多出这条记录；以前已经推上去的不会改。
- **rx-plugin-sync（推送被拒之后的本机）:** 下面几种以前会丢数据或停住。
  - `main` 上新建的文件夹被拒、子分支已经把别的记录挪到它下面：那些记录不再跟着它从本机删掉。以前切回 `main` 看到原来的文件夹是空的，删掉它，远端的也没了。0.0.31 也一样。
  - 把记录挪进别人已经删掉的文件夹，先拉取、后推送：被拒之后补回原来的位置，不再从本机消失。
  - 一次推送里有被接受的、也有被拒的，本机这次没写成回执：被接受的不再重发。以前会再发一遍，盖掉别人在这期间改的新值，0.0.31 也一样。
  - 要退回的父记录本机已经没有、唯一值被别的记录占着，或者给已经看不到的文件夹改名：推送不再每次都失败。
- **rx-plugin-sync（撤销历史）:** 带条件的 `pushRepository()` 途中拉取改写了本地数据、随后又失败时，撤销历史照样清空，不会再撤销到合并之前。
- **rx-plugin-working-tree（拉取后放弃改动）:** 提交之后拉取、再 `discard()`，退回提交时的样子。以前工作树里记的旧值照抄远端日志，放弃时可能写回本机从没提交过的旧值；别的设备删掉又用同一个 id 重建的记录会记成「新增」，放弃会把它删掉；两种都不报错，还会推送出去。
- **rx-plugin-working-tree（跟着父记录变的子记录）:** 拉取时远端删掉了父记录，本机跟着置空外键或一起删掉的子记录，现在都进工作树。以前只记父记录的删除，`discard()` 之后父记录回来了，子记录的外键仍是空的，或者整条不见，`status()` 却报告没有改动。以前漏记的不会补上；没推送的子记录，内容还在提交历史和本机的变更日志里。
- **rx-plugin-working-tree（从提交建分支）:** 提交时所在的分支删掉后，只要提交还在当前分支（或 `sourceBranchId`）的历史里，`createBranchFromCommit()` 照常建分支；以前抛「分叉点所在的分支 … 不在库里」。删掉之后又建过同名分支的，以前建出的分支数据不对，已经建出来的不会自动改正，要删掉重建。→ [从提交建分支](https://docs.aiao.io/docs/plugins/rx-plugin-working-tree#从提交建分支)
- **rx-model（三端）多存的子记录:** 在详情里新建父记录时，加进来又移除的子记录，保存后不再进库，多对多的也不再关联上。移除的是已有记录时，只解除关联，记录本身不动。以前多存进去的不会自动清掉。
- **rx-model（三端）旧值盖掉别处的修改:** 编辑保存只写用户改过的字段，别处改过的其他字段不再被打开表单时的旧值覆盖。保存被拒后取消、换记录或关闭表单，表单写进共享实例、又没有落库的值会还原。
- **rx（清空本地库，0.0.31 已知问题）:** 清库之后可以在同一个页面里直接重新连接，不用再刷新。应用自己指定了 `clientId` 的，重新连接之前要换一个没用过的。

**一直卡住的**

- **rx / 本地适配器（唯一值换手）:** 改名后又用旧名新建一条、几条接力改名、两条互换取值，切换分支、合并、撤销重做、导入与恢复提交、拉取时都写得进去了。以前明明没有重复也报唯一冲突，切不回分支、拉不下来，新设备进不来。0.0.30、0.0.31 都有；升级后再试一次就能恢复。互换时会在同一笔事务里先拆掉那一条唯一索引，写完按原定义重建，真有重复照样报错、整笔撤回。仍排不开的几种见 Known Issues。→ [唯一值换手](https://docs.aiao.io/docs/model-definition/constraints#唯一值换手)
- **Supabase 参考 SQL（要手动执行 SQL）:** 改名后或删掉后用旧名新建、接力改名的改动，推得上去了；以前整批报 `23505`，这批修改一直推不上去。0.0.30、0.0.31 都有。没重装服务端 SQL 的，这类改动照旧推不上去，留在本地；重装之后再推一次就好。
- **rx-plugin-sync（父记录在远端删掉）:** 外键可空的子记录还指着它时，拉取照着置空，不再每次都报外键错误停在原地。以前一个设备把子记录挪到某个父记录下面、另一个设备没看到就删了那个父记录，第三个设备就会卡住；一个设备在父记录下面新建子记录、又删掉父记录再一起推送的，也是这样。父记录在远端还在、只是本地没有的，以及子记录读不到的（可能没有读权限），照旧报错。
- **rx-adapter-pglite（`Missing DELETE inverse patch`）:** 拉到的删除对应的行本机早已没有，或刚跟着父记录级联删掉时，拉取照常往前走；最常见的是别的设备删了父记录、服务端级联带走子记录，之后再拉就每次都报错，0.0.30、0.0.31 都有。在 `main` 上改了一行、没推送就分出子分支，子分支又拉到别人对这一行的删除，之后推送也不再每次失败。升级后再拉取或推送一次就好。SQLite 系适配器没有这两个问题。
- **rx-plugin-sync（删了子记录又删父记录）:** 必填外键（默认 `RESTRICT`）的子记录与父记录在别的设备上先后删掉时，PGlite 上不再报 `23001`，这个仓库又拉得下来了。子表按分区同步或关掉了同步的除外，见已知限制。
- **SQLite 系适配器（打开库，0.0.31 已知问题）:** 打开库时撞上另一个标签页或窗口占着的锁，会退避重试，锁放开就照常打开；以前直接报 `database is locked`（系统迁移时是 `AiaoRxSystemMigrationLockError`），要刷新才恢复。锁一直不放时仍报原来的错误，只是报得晚一些：sqlite-wasm 在主线程上从约 0.25 秒变成约 4.8 秒；wa-sqlite 用默认的 IndexedDB 存储时，对方卡在提交途中的约 10 秒，对方的事务一直开着的约 20 秒。这时关掉占着锁的标签页或窗口，再重新打开。
- **rx / rx-plugin-sync（0.0.29 的本地库，0.0.31 已知问题）:** 认得 0.0.29 写下的身份摘要，原主人重新打得开自己的旧库，库里的绑定自动改写；声明了 `identity` 的应用，也能恢复自己在 0.0.29 导出的备份，不再以 `incompatible_archive` 拒绝。换一个身份仍然被拒。按身份算库名的应用还要自己改代码；「从此设备移除此账户数据」要把旧名字的库也列进去。→ [身份摘要也变了](https://docs.aiao.io/docs/migration/persisted-identifiers#按身份分开的本地库身份摘要也变了)
- **rx-adapter-tauri（Rust 宿主）:** 启动时遇到叫 `rxdb-data` 或 `rxdb-files` 的普通文件，不动它、照常启动；以前会报 `open_failed`，或者把它改名后建目录失败。旧名处是目录或符号链接时照旧。要先做完升级第 4 步才有。照抄过 Electron 演示应用 `desktop-legacy-directories.ts` 的，要自己跟着改。

**同步、协作与界面**

- **rx（活查询，0.0.31 已知问题）:** 绕过实体直接改库、再调用 `notifyExternalUpdate()` 时，活查询不再漏推这次更新。以前改动没有动 `updatedAt`、通知到达之前另一个查询又先读到了新行，界面会停在旧值，刷新页面才看到新值；数据本身没有错。0.0.30 同样如此，升级后不用另外处理。
- **rx-plugin-history（待推数）:** 推送刚完成就又改一条时，待推数与待推清单会及时刷新；以前会停在旧值，靠它们启用的推送按钮一直禁用。修改本身没有丢。
- **rx-plugin-sync（按分区同步的实体）:** 推送之后又改了同一行、还没推就再拉取时，自己刚推的那条不再算冲突。以前会计入 `conflictsResolved` 并派发 `ConflictDetectedEvent`。默认的裁决会留下本机后来的改动，数据没错；自定义裁决交回 `KEEP_REMOTE` 的，那次还没推送的改动会被盖掉，也不再推送。
- **rx-plugin-team（带 `landing` 的拉取，0.0.31 已知问题）:** 要分几页、中途失败时，先落地已经导入的各页，再交回失败；以前这几页里的压缩合并不会落地，接着拉也不再报出。
- **supabase-sql / Admin 模板（审计归档，0.0.31 已知问题，要手动执行 SQL）:** `auditArchiveSql()` 生成的合并只读投影收紧了权限判断。执行步骤见[升级时要做的事](#升级时要做的事)。
- **Supabase 参考 SQL（性能，要手动执行 SQL）:** 变更日志 `rx_change` 与实时通知的读取策略，改为每条语句只调一次 `rx_caller_buckets()`；以前每读到一行都再调一次，覆盖过它、要查成员表的部署，拉 1000 行就查 1000 遍。可见的行不变，客户端不用改。只想要这一项的，服务端 SQL 已是 0.0.31 时单独重跑 `docker/sql/production/rx-change-grants.sql` 就行。→ [更新日志的读取策略](https://docs.aiao.io/docs/adapters/supabase#更新日志的读取策略)
- **rx-plugin-storage（重命名与撤回）:** 一次重命名涉及的元数据改在一笔事务里写。文件重命名已经生效、只剩旧目标的备份删不掉时，不再撤回重命名，错误照抛，存储根里会留下 `.rx-storage-rollback-*` 文件。撤回做不成时保留备份，错误消息写明内容现在在哪；以前复制式的目录重命名会把备份一起删掉。`fetch()` 失败、临时文件又删不掉时，抛的仍是原来的错误。
- **rx-adapter-pglite（`removed` 标记）:** 删除过的记录重新保存、撤回删除或切换分支后又出现时，实体的 `removed` 会清掉，与 SQLite 适配器一致；以前一直是 `true`，按它显示的界面会把记录当成已删除。
- **error-reporting:** 敏感键名改为按词识别（如 `refreshToken`、`DB_PASSWORD`），数据库报错里的 `(列)=(值)` 有一列敏感就整段替换，上报内容里被替换的部分会变多。带引号、中间有空格的敏感值现在整段替换，用户名为空的连接串（如 `redis://:口令@主机`）也会替换口令；以前前者会留下空格后面的部分，后者可能原样上报。
- **supabase-jwt:** 公布的公钥里有一把无法导入时跳过它，其余照常使用。
- **rx-model（三端）`EntityList`:** 不分组时行序号不再全部是 0；没有操作列的列表（如多对多选择）不再冻结最后一列；一条没填好的筛选条件只算一处，以前可能算成两处。
- **rx-model-react:** 拖动行重排后，保存期间表格不再闪回旧顺序；数组与 JSON 控件打字时不再重排内容。
- **rx-model（三端）迟到的保存失败:** 保存途中取消、换记录或关闭表单，之后才到的失败不影响界面，但照样上报；以前 Vue 与 Angular 在部分情形下不上报。
- **rx-model / rx-plugin-sync / rx-plugin-team（Angular 开发构建）:** 用到 `EntityList` 的页面，以及同步或团队插件与日期控件打进同一个包的页面，不再报 `_a` 已声明而白屏。包里的顶层名字不再改短，文件略大，应用自己压缩后不受影响。

### 🚧 Known Issues

- **rx（在迁移里改名、删列）:** 0.0.31 也有下面两处限制。
  - 直接改列名只适合没有分支、也不同步的库。用了分支的，建分支之后新建的行切走再切回来，这一列会变空，必填的则切不回来；要同步的，还没推送的改动推出去仍是旧列名。这两种应用改为加一个新列，连接之后再回填，旧列先留着。
  - 改名、删列都要先删触发器再改表，触发器要等全部迁移跑完才重建。PGlite 上改名或删列之后，同一次打开里再写这张表会失败；SQLite 系上 `DROP COLUMN` 那一句自己就会失败。逐版升级测不出来，跳过几版的用户才会碰到。表也改过名的，新旧两个名字的触发器都要删。→ [在迁移里改名、删列](https://docs.aiao.io/docs/migration/schema#在迁移里改名删列)
- **rx（把必填字段改成可空）:** 已经发布过的必填字段改成可空，旧库里的列仍是非空的，`connect()` 不报错。0.0.31 也一样。
  - 之后在这些设备上存空值会失败。要同步的应用，别的设备把这个字段留空或清空后，这些设备的 `pull()`、`sync()` 每次都失败，别的实体也拉不下来；单独的 `push()` 不受影响。
  - 要在同一版里用迁移把旧列放开。已经卡住的设备，升级到带着迁移的版本就能接着拉取，没推送的改动还在。→ [必填改成可空](https://docs.aiao.io/docs/migration/schema#必填改成可空)
- **rx（后来加的字段，旧记录补默认值）:** 加字段之前新建的记录，变更日志里没有这个字段。切换分支、恢复、拉取时重新写入这些记录，填的是实体现在声明的默认值。0.0.31 也一样。
  - 改过默认值的，旧记录会跟着变；默认值是函数的，每次都重新算；同一条分支合并第二次，会盖掉在目标分支上填的值。都不报错。避开的办法：已经发布的默认值不要改，合并过的分支不要再合并。
  - 字段是唯一的、又有固定默认值：几条旧记录补上同一个值，撞上唯一约束，切换或拉取每次都失败。后来加的唯一字段设成可空、不给默认值，连接之后再逐条填。
  - 默认值写成 `'CURRENT_TIMESTAMP'` 的：SQLite 系上旧记录的这一列读出来是空的，PGlite 上整批写不进去。新加的日期字段不要写它，改用函数，例如 `() => new Date()`；已经发布成这样的，也改成函数，旧记录会在重新写入时填当时的时间。SQLite 系上手写加列时不要写 `DEFAULT CURRENT_TIMESTAMP`：表里有数据就加不上。
- **rx（开着多个标签页）:** 一个标签页保存完马上关掉、刷新或崩溃（约 0.1 秒之内），数据已经写进库里，别的标签页却可能收不到通知：列表、计数、搜索与看板结果、工作树状态、待推数和重做按钮停在旧的样子，等下一次写入或重新载入才更新。数据没有丢，待推的改动照样推得上去。PGlite 用 IndexedDB 存储的除外：要重新载入才看得到，同时开着几个标签页还会互相盖掉已经保存的内容，见下面 rx-adapter-pglite 那一条。0.0.31 也一样。wa-sqlite 用 SharedWorker 的不受影响。
- **rx-plugin-history（切换分支会盖掉拉到的值）:** 拉到的值不进变更日志，切换分支时会被本机的旧值盖掉。不报错，待推数是 0，再拉取也不恢复。0.0.31 也一样。
  - 本机改过一个字段，之后又从远端拉到了别人对它的新改动：切到别的分支再切回来，这个字段可能变回拉取之前的旧值，别的分支上改过它的也会这样。本机新建的记录，别人后来改过的，整条可能变回新建时的样子；别人已经删掉的，可能又出现。
  - 切换之后先核对，不要拿显示的旧值去覆盖远端：把字段改成远端现在的值，保存并推送，以后再切换也不会变回去。只等别人再改一次不够，拉到之后是对的，再切走切回来又会变旧。也可以推完本机改动后换一个新库重新拉取。
- **rx-plugin-history（升级后马上撤销）:** 迁移里写进已有列的值算在这次打开的撤销范围内：升级后什么都没改就调 `undo()`，这些值会被撤掉。0.0.31 也一样。避开的办法：迁移跑完之后断开再连接一次，或者重新打开应用，再提供撤销；断开时别的标签页要先关掉。
- **rx / 本地适配器（唯一值换手，排不开的几种）:** 下面几种仍写不进去，整笔撤回，抛新增的 `AiaoRxUniqueHandoverError` 或 `AiaoRxUniqueViolationError`。
  - 互换取值的那条唯一索引被复合外键引用：拆不了，抛 `AiaoRxUniqueHandoverError`，消息写明表、索引和记录。
  - 自己引用自己的表里，一条记录从要删的父记录下面挪出来、又接手它的编号，而这个编号被外键是 `CASCADE` 或 `RESTRICT` 的复合外键引用：同样抛 `AiaoRxUniqueHandoverError`。SQLite 系上外键是 `RESTRICT` 的，0.0.31 写得进去。
  - 用表达式、生成列、`method` 或 `dialects` 声明的唯一索引：平台算不出每条记录占着什么值。改名后或删掉后用旧名新建，写得进去；互换写不进去；几条接力改名，接手的那条排在让出的前面就会撞上。撞上时抛 `AiaoRxUniqueHandoverError`，真有重复时抛的也是它，原始错误在 `cause` 里。
  - `saveMany()` 只调整先后：同一批里互换，或删掉一条再用它的名字，仍抛 `AiaoRxUniqueViolationError`，要分两次保存；互换的，第一次先把其中一条存成临时值。
  - 推送到 Supabase 时互换：经过临时值、分几次保存的推得上去；写在同一个本地事务里的，整批报 `23505`，一行不写，修改留在本地。两张表互相引用、补写的外键指着还在等旧名的记录时，也是这样。新父记录接手旧父记录的名字、子记录搬过去、再删掉旧父记录的，同样是分几次保存的推得上去，写在同一个本地事务里的不行，先给新父记录换个名字再推送。→ [rx_mutations](https://docs.aiao.io/docs/adapters/supabase#rx_mutations)
  - 在分支上互换了唯一值、再合并回来的，推送时也算写在同一个本地事务里：分支上经过临时值、分几次保存的也一样，整批报 `23505`。先把这几条都改成临时值推送一次，再改成最终的值推送。
  - 避开的办法：先把涉及的几条都改成临时值并保存，停在这一步去切换、合并或推送，写进去之后再改成最终的值；要推送的，等别的设备都拉到临时值，再推送最终的值。先改回最终的值再切换或推送没有用：只看每条记录最后的样子，中间那一步不算。拉取时已经报错的，在改动它们的设备上改成临时值并推送，拉到之后再改成最终的值。真有重复的，改掉重复的值。→ [唯一值换手](https://docs.aiao.io/docs/model-definition/constraints#唯一值换手)
- **rx / 本地适配器（父记录的编号换手，子记录可能丢失或挂错）:** 只影响用复合外键引用父记录编号的表，在切换分支、合并、撤销重做、导入与恢复提交、拉取时出现，都不报错。避开的办法：新编号用没用过的，不要接手同一批里让出来的。
  - 外键是 `onDelete: CASCADE` 的，删掉旧父记录、由另一条接手同一个编号、子记录仍留在这个编号下：子记录会跟着旧父记录一起删掉。0.0.31 也一样。
  - 外键声明了 `onUpdate: CASCADE` 的，几条父记录接力改编号，或改掉编号之后新建一条用旧编号的：子记录可能挂到另一个父记录下面，自己引用自己的表里还可能挂到自己下面。0.0.31 遇到其中多数会报唯一冲突、整批不写，也有几种同样会挂错。已经挂错的，把子记录挪回去再保存。
  - 外键声明了 `onUpdate: CASCADE` 的，提交之后父记录换过编号、子记录又放回了原来的编号：`restore()` 之后子记录可能挂到另一个父记录下面。0.0.31 也一样。恢复之后先核对这些子记录，挂错的挪回去再提交。
- **rx-plugin-working-tree（含互换的提交，别的设备导入不了）:** 同一个提交里几条记录互换唯一值，而那条唯一索引被复合外键引用，或者用表达式、生成列、`method` 或 `dialects` 声明时，别的设备 `importCommits()` 会抛 `AiaoRxUniqueHandoverError`，整批不写；它后面的提交也进不来，全新的设备也一样。后一类索引上，几条接力改名也可能这样。产生它的设备提交时没有提示。
  - 事先避开：分两次提交，先提交临时值，再提交最终的值。只保存临时值、不提交没有用。
  - 已经有这种提交的，借一条临时分支导入，再切回来。→ [含互换的提交导入不了](https://docs.aiao.io/docs/plugins/rx-plugin-working-tree#含互换的提交导入不了)
  - 0.0.31 上普通的唯一索引也会这样；把导入的设备升级到 0.0.32，普通唯一索引的那些提交就能导入，不用重新提交。
- **rx-plugin-working-tree（按上限拆分提交）:** 两种情况仍拒绝，一段都不写，消息写明是哪几条、怎么绕开：互换唯一值、互相引用的那一组自己就超过上限；一条记录要先从被删的父记录下面挪走，而接手父记录唯一值的正是它自己，或者它挪去的新父记录。前一种调大上限；互换唯一值的，也可以先把这几条的唯一值都改成临时值提交一次，再改成最终的值。后一种把消息点名的那几条改成临时值提交一次，再改成最终的值。
- **rx-plugin-sync（父记录在远端删掉，仍会报外键错误的）:** 上面的置空修复管不到下面几种，拉取仍会停在原地。0.0.31 也一样。
  - 外键是 `SET DEFAULT` 的，或是复合外键。
  - 变更发生在 `main` 以外的分支上，而父记录早先已经删掉。
  - 本机删了父记录还没推送，别的设备又往它下面加了子记录：先单独 `push()`，再拉取。
  - 装了工作树插件，第一次切到只拉过元数据的远端分支：这一步按远端日志原样重放，不照着置空。日志里有这种子记录、父记录在本机也已经没有时，切不过去，再试也一样。
- **rx-plugin-sync（挪走的子记录，按分区同步或关掉了子表同步）:** 父表或子表按分区同步，或者子表被单独关掉了同步时，外键是 `CASCADE` 的，拉取时挪走的子记录仍会跟着旧父记录删掉。子表按分区同步或关掉了同步、外键是 `RESTRICT`（必填外键的默认值）的，不论子记录是挪走还是删掉，在 PGlite 上每次拉取都报 `23001`，停在原地。避开的办法：按分区同步的，先 `pullRepository(命名空间, 子表, { includeRelated: false })`，再 `pull()`，挪去的新父记录本机还没有时不管用；关掉了同步的，打开子表的同步再拉取。
- **rx-plugin-sync（父表和子表都按分区同步，拉取时）:** `config.entities` 里父表写在前面时，外键是 `RESTRICT` 或 `NO_ACTION` 的，别人把子记录挪走、再删掉旧父记录，旧父记录会留在本机；把子记录连同父记录一起删掉，本机这两条都会留着。两种都只在第一次拉取报 `kept … local row(s)`，之后不再报，再拉取也清不掉；外键是 `SET_NULL` 的，别人给父记录换了分区，本机子记录的外键会变成空，再拉取也补不回来。
- **rx-plugin-sync（按分区同步的实体）:** 下面几处不在这一版的修复里。
  - 新分支第一次拉取仍从快照开始。
  - 在 `main` 以外的分支上，拉到的是 `main` 现在的那一行：会盖掉在这条分支上推送过的值，也会带进本机在 `main` 上后来推送的修改。
  - 自定义冲突裁决看到的 `remote.patch` 是整行，不是别人改的那几个字段；按字段判断的裁决会把每一次都当成撞上。
  - 主键是整数、又收回分区或更换过滤条件而整批清理时，同一行既从快照、又从分区日志拉到过的，仍可能连同没推送的改动一起删掉。先推送，再改分区或过滤条件。
  - 要删的记录远端已经没有时，推送以 `23502` 失败（报错里有 `has no bucket`），这张表后面的改动都推不上去，本机的改动都留着。别人先删了同一条，或者自己删成了、响应没收到，都会这样。推送刚失败、还没拉取也没刷新的，撤销这次删除就能继续推；别的时候撤销不起作用，要请人在远端用原来的 id 补回那一条，再推送。0.0.31 也一样。
  - 在子分支上新建的记录推不上去，同样报 `23502`。合并回 `main` 再推送。推送之前用 `restoreEntity()` 或原来的 id 来回删除、恢复同一条，也会这样，见 [推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)。0.0.31 也一样。
  - 在子分支上改过或删过的记录，`main` 上已经删掉它、先推送了的，子分支再推送也报 `23502`。切到 `main`，用原来的 id 重建它并推送，再切回子分支推送；之后可以在 `main` 上再删掉。0.0.31 在这时可能不报错，但子分支的改动漏推了。
- **rx-plugin-sync（刚推送的值仍可能被盖掉）:** 同一个库开着两个标签页，一个读完远端还没写入时，另一个恰好推送，这一次仍可能盖掉刚推送的值。推送成功但回执没收到、那条变更又落在后面几页时，认不出是自己推的，照旧按冲突规则裁决。
- **rx-plugin-sync（推送被拒）:** 每一种的避开办法见 [推送顺序](https://docs.aiao.io/docs/collaboration/sync#推送顺序)。
  - 切走分支再切回来，被拒的改动可能又出现，待推数却是 0，再推再拉都不恢复；合并也会把它带进别的分支。改过的，要有人再改到同一个字段才恢复；新建的又回来了，再删一次并推送（按分区同步的表先别删，会让这张表之后每次推送都失败）；删掉的又没了，别人再改也不会回来，要用原来的 id 重建，或者推完本机改动后清空本地库、重新同步。0.0.31 也一样。
  - 有三种退不回去，推送照样完成，那一条留在原处，显示的可能还是被拒的值，等别人或自己再改它：它在远端的父记录本机没有，包括别人刚建、还没拉取的；它在远端的唯一值本机被另一条占着；要从本机删掉它，下面却还挂着别的记录。第一种在推送之前先拉取就不会遇到（`sync()` 就是这个次序）；已经留下的，先拉取，再改一次被拒的那个字段、再推送，整条就退回去。被拒的是挪动、又没退回去时，先别删旧父记录：子记录在远端还挂在它下面，外键是 `CASCADE` 的会一起删掉。
  - 还有两种有意留着不动：别的分支删掉或重建过这一条；被拒的是新建、别的分支又接着改过它，而它的父记录没有被别人删掉。前一种最常见的是在 `main` 上改了、没推送就分出子分支，子分支又删掉它，0.0.31 有时会退回。显示着被拒的值的，把那个字段再改一次并推送，仍没有权限的改成远端现在的值；本机已经没有这一条、远端还在的，用原来的 id 重建并推送。
  - 新建因为没有权限被拒、子分支又改过它的，这一条留在本机；之后别人删掉它的文件夹（外键是 `RESTRICT` 的）或用了同一个名字，拉取每次都报错。先在子分支上把要保留的内容抄到新建的一条里，再切到 `main`，把它挪走或改名，然后拉取；下一次推送之后，它会从本机所有分支消失，在那之前可能切不到子分支。在 `main` 上推送的，0.0.31 也一样；停在子分支上推送的，0.0.31 当场就把它删掉，拉取不报错，子分支上改的内容也没了。
  - 在别人已经删掉的文件夹下新建、被拒之后，切到别的分支就切不回来，每次都报外键错误。先拉取，确认文件夹还在，再往里新建。0.0.31 也一样。
  - 分出分支之后，把旧记录挪进后来没有了的文件夹（被别人删掉了，或者它也是新建的、一起被拒），挪动被拒、退回原处：切到先前分出的分支，就切不回来，每次都报外键错误。切走之前，先把它挪到另一个位置并推送，只改名不行。0.0.31 上外键是 `CASCADE` 的切得回来，但那条记录已经从本机丢了。
  - 被拒、退回去之后，又用同一个名字新建了一条，或者删掉了那次要挪去的文件夹：切到更早分出来的分支，就再也切不回来，每次都报唯一冲突或外键错误。重建时换一个没用过的名字，那个文件夹先不要删；已经同名重建的，切走之前先给它改名。0.0.31 也一样。
  - 删除被拒，它的名字却已经在子分支上给了新记录的，切不到那条子分支，每次都报唯一冲突。在 `main` 上给旧记录改名，再把子分支合并回来。0.0.31 也一样。
  - 几个字段一起受 `checks` 约束，`main` 上改了它们、被拒，子分支又改过其中一个的：在子分支上推送每次都报约束错误，本机的改动都留着。切回 `main` 推送就能结清，之后可能切不到那条子分支。
  - `main` 上新建的记录还没推送、子分支已经有记录挂在它下面，而这次新建被拒的：别的设备拉不下来这条子分支，合并之后挂着的记录也推不上去；在 `main` 上推送的，之后切不到这条子分支，把它合并回 `main` 也会整个报外键错误。推送前先在子分支上把这些记录挪到别的父记录下面。只有在子分支上挂上去的才这样做：在 `main` 上就挪进新文件夹的，子分支上不要单独挪走，否则被拒之后切不回 `main`；要挪，就在推送之前把 `main` 上的也挪出来。0.0.31 也一样。
  - `main` 上新建的记录还没推送就分出子分支，又在 `main` 上删掉它、推送：子分支上还看得到，别的设备在子分支上却看不到，推送照样报成功。子分支还要用的，先别在 `main` 上删。0.0.31 也一样。
  - 子分支上的记录放在某个父记录下面，`main` 上却删掉这个父记录、先推送了：子分支推得上去，别的设备拉取这条子分支每次都报外键错误。两边各新建一条同名的也一样，报唯一冲突。在子分支上把它挪走、改名或删掉，再推送。0.0.31 在这时可能不报错，但子分支的改动漏推了。
  - 旧记录的改名被拒，它的名字却已经给了新记录的，推送每次都停在 `23505`，本机的改动都留着。给新记录换个名字再推送。带 `normalized` 的唯一索引，远端的名字与本机另一条只差大小写的，也一样。
  - 新建一条记录、放在别人已经删掉的父记录下面，后来又挪到别处，同一次推送里还有唯一值换手、日志要分几段的：它和它下面的新记录都被拒，远端没有写进去，本机也删掉了。被拒清单里看得到，要重新建。没有换手的照常推上去。
  - 启用了提交能力的，没停在上面的子分支不会跟着退：切过去后 `status()` 可能报没有改动，表里却是被拒的值，提交也可能把它存进历史。切过去之后先核对被拒的那几条，再提交。0.0.31 也一样。
  - 在 `main` 上的改动被拒之后马上分出的子分支，别的设备打得开，但会少 `main` 上的一部分内容，主要是那台设备自己在 `main` 上改过的。先在 `main` 上再做一次能推上去的改动并推送，再分出子分支。0.0.31 也一样。
  - 一次推送里没有一条被接受时，重做历史不清空：接着重做，按单条记录撤销过的那次改动可能不再推送；重做之后又撤销的，本机可能停在被拒的值上。是修改的，再改一次那一行并推送就恢复；是新建或删除的，照下面「推送前后撤销、重做」里的办法。0.0.31 也一样。
  - 旧版本留下的被拒的改动不会再处理：那时没有退回去的，本机仍是被拒的值，升级不会改回来。等别人或自己再改到那个字段，或者推完本机改动后清空本地库、重新同步。
- **rx-plugin-sync（推送）:** 下面几处不在推送次序的修复里。
  - 子表被单独关掉了同步，或用 `includeRelated: false` 只推父表的，看不到子表还没推的挪动，外键是 `CASCADE` 的，挪走的子记录仍会跟着旧父记录在远端删掉。先打开子表的同步，或把关联的表一起推。
  - 新建已经写进远端、响应却没收到，接着在本机删掉它再推送的，远端那条会留下，别的设备上多出来。0.0.31 也一样。
  - 挪动已经写进远端、响应却没收到，接着撤销这次挪动、又删掉它本来要挪去的父记录的，外键是 `CASCADE` 的，远端那条会跟着删掉。0.0.31 也一样。推送报错、不知道写进去没有的，先再推送一次，推成之后再挪回来或删除，不要撤销。
  - 两台设备挪动了同一条记录，拉取时按冲突规则留下本机的，接着又删掉对方挪去的那个父记录：外键是 `CASCADE` 的，远端那条会跟着删掉。0.0.31 也一样。先把留下的挪动推送上去，再删父记录。
  - 外键是 `SET NULL` 或 `SET DEFAULT`、唯一索引把空值也算重复的表：把记录挪走或改名、再删掉旧父记录，而外面已有一条同名的，推送每次都停在 `23505`，本机的改动都留着。0.0.31 也一样。先用 `pushRepository(命名空间, 子表, { includeRelated: false })` 单独推子表，再 `push()`；子表是另一张表、挪去的父记录又还没推送过的，撤销这次删除，推送之后再删。
  - 两张表互相引用、或同一张表里父子两条一起删掉，又用原来的 id 重建，一次推送又超过一批的，会停在 `23505`，本机的改动都留着。把 `batchSize` 调大再推送。
  - 新建已经写进远端、响应却没收到，接着给它改名、用旧名新建一条、再把它挪到新的那条下面的，会停在 `23505`，本机的改动都留着。先拉取一次再推送。
  - 同一张表里两条新记录互相引用（例如双向链表的前一条与后一条），两条都会被远端以外键拒绝，本机也跟着删掉。先新建并推送，再补上其中一边的引用。
  - 用表达式唯一索引或排他约束的表，算不出一条记录占着什么值：有旧父记录要最后才删，或有记录删掉后用原来的 id 重建时，就按写入的先后分段，请求会比需要的多。
  - 同一个库开着两个标签页、都在推送，其中一个推到一半停下时，可能把另一个刚推好的几条退回中间的样子，之后不会再推，要重新改一次。
  - `SyncType.QueryCache` 恢复联网后的重放，仍是先推删除、后推新建与修改。
- **rx-plugin-sync（推送前后撤销、重做）:** 同一个库开着几个标签页的，别的标签页推送途中和推送之后，都不要在这个标签页重做更早的撤销，要恢复就重新改一次。下面几处除了写明的，0.0.31 也一样。
  - 把子记录挪走、删掉旧父记录，又撤销了这两步的：推送刚开始时按重做，可能只推上去「删父记录」。外键是 `CASCADE` 的，子记录会在远端跟着删掉，本机随后也没有了。推送期间先停用重做；推完也不要重做这两步，重新挪一次、再删一次。
  - 单独撤销了某条记录的改动，之后推送过同一张表，再重做这次改动的，可能只写在本机：不计入待推数，也不再推送。推送途中按重做、待推的改动互相抵消而一条也没发，或者是在另一个标签页里推送的，会遇到。在子分支上，0.0.31 的下一次推送多半会带上它，这一版不会。重做的是修改的，把那个字段再改一次并保存、推送，就恢复。重做的是新建的，不要再改它：推送会被拒，本机那条也会删掉；照它的内容用新的 id 另建一条并推送，再删掉原来那条（按分区同步的表先别删，会让这张表之后每次推送都失败）。重做的是删除的，用原来的 id 建回来并推送，再删一次。
  - `SyncType.QueryCache` 正在重放离线改动时按撤销，正在发送的那条会在本机退回，远端仍是改过的；重放途中或之后重做更早撤销过的改动，只写在本机，不再发送，重放中途失败的也一样。重放途中不要撤销；重放之前撤销过的，重放途中和之后都不要重做，要恢复就重新改一次。已经不一致的，是修改就把那个字段再改一次，是新建或删除就照上一条的办法。
- **rx-plugin-working-tree（`binary` 与 `bigint` 字段）:** 实体里有这两种字段的，先不要启用提交能力。0.0.31 也一样。
  - 改过 `binary` 字段的：`discard()`、`restore()` 和读取提交内容都会报 `Invalid AiaoRX binary change value`，一处没提交的改动就会让别的记录也放弃不了；导出的提交别的设备导入不了。
  - 保存有值的 `bigint` 字段会报 `Do not know how to serialize a BigInt`，整笔保存撤回。
- **rx-plugin-working-tree（切过分支的库）:** 下面几处都不报错，0.0.31 也一样；从没切过分支的库，后两种以前也会遇到，这一版已经修好。
  - 在别的分支上先拉到父记录的删除、再切过来的，跟着变的子记录仍会漏记。
  - 启用提交能力之前就有、之后没在当前分支提交过的字段，与远端日志对不上时，记的旧值仍照远端日志，放弃时可能写回不对的旧值。
  - 启用提交能力之前在别的分支上拉到、当前分支还没拉过的记录，当前分支拉到它时会记成「新增」；这时 `discard()` 会把它从本机删掉，下次推送还会删到远端。避开的办法：先拉完、提交一次，再用 `discard()`；提交之后也不要用 `restore()` 整个恢复到这之前的提交。
  - 调用 `rebindRemoteBackend()` 之后会从头重拉，启用提交能力之前就有、之后没在当前分支提交过的记录会记成「新增」；这时 `discard()` 会把它们从本机删掉，下次推送还会删到远端。避开的办法：改绑之前先提交或放弃没提交的改动，改绑之后先拉完、提交一次，再用 `discard()`。这样提交之后，不要再用 `restore()` 整个恢复到改绑之前的提交：这些记录会被当成后来新增的，从本机删掉，不提交、直接推送也会删到远端。只恢复几行的，用 `entities` 点名，不受影响；已经恢复了的，推送或同步之前先看 `diff()`，有不该有的删除就 `discard()`，记录会回来。
  - 别人新建的记录，拉下来没提交就改了它，别人又把它删了，这时本机先推送、被拒、再拉取，`discard()` 会把这条记录加回来，下次推送又在远端重新建出来。避开的办法：先拉取再推送（`sync()` 就是这个次序），或者推送之前先提交。
- **rx-plugin-working-tree（只读字段）:** 别的设备删掉又用同一个 id 重建时换掉的只读字段，放弃之后退不回来，而 `status()` 照样报告没有改动。
- **rx-plugin-working-tree（从提交建分支）:** 提交时所在的分支已经删掉的，有三种情况仍会拒绝：导入进来的变更被撤销过（重做之后就能建）；提交只在合并进来的那条分支的历史里；它之后导入的提交改过加密列。
- **rx-adapter-wa-sqlite / rx-adapter-sqlite-wasm / rx-adapter-miniprogram（空的二进制值）:** 长度为 0 的 `Uint8Array` 会存成 `NULL`：可空字段读回来是没有值，必填字段报 `NOT NULL constraint failed`。0.0.31 也一样，已经存成 `NULL` 的补不回来。避开的办法：没有内容时存 `null`，必填字段至少存一个字节。
- **rx-adapter-pglite（IndexedDB 存储，会丢数据）:** 同一个库只在一个标签页里打开。两个标签页同时开着时，后落盘的一页会盖掉另一页已经保存的内容，不报错，也找不回来；只读取数据的标签页也会盖掉。适配器目前不拦第二个标签页，要在应用里拦。0.0.31 也一样。→ [同一个库只在一个标签页里打开](https://docs.aiao.io/docs/adapters/pglite#同一个库只在一个标签页里打开)
- **rx-adapter-pglite（OPFS 模式）:** 同一个库只在一个标签页里打开。开着多个标签页时，其中一页断开或关闭后，其余页可能不再收到数据变化，或者打不开库，重新连接才恢复。→ [OPFS 模式](https://docs.aiao.io/docs/adapters/pglite#opfs-模式实验性)

### 📖 Documentation

- **Supabase:** 写明远端列名就是属性名，并改正「按授权分区同步」的示例。以前的示例把 `tenantId` 建成 `tenant_id` 列，照着建表的，新增时这一列是空的，修改时整批推送失败。→ [声明业务表分区](https://docs.aiao.io/docs/adapters/supabase#声明业务表分区)
- **加密适配器:** 写明目前只用于不同步的本地库：与云同步叠加时，换设备后解不开同步过来的内容。→ [加密适配器](https://docs.aiao.io/docs/adapters/encrypted)
- **sqlite-wasm:** 安装命令里的 `@subframe7536/sqlite-wasm` 改为与适配器一致的 `1.3.1`。
- **PGlite 示例的库名改正了:** 以前的示例写 `db.dbName`，这个属性不存在，取到的是 `undefined`。照它上线的应用，数据都在 `idb://rx-undefined` 里：不要直接换成新示例，要把 `dataDir` 写成 `'idb://rx-undefined'` 才接着读得到。前缀用的是 `idb://rxdb-` 的，数据在 `idb://rxdb-undefined`，就写成 `'idb://rxdb-undefined'`；拿不准时，在浏览器开发者工具的 IndexedDB 列表里看库名。→ [PGlite](https://docs.aiao.io/docs/adapters/pglite)
- **PGlite、Headless 与迁移指南:** 新增写入何时落盘、OPFS 模式的构建配置、保存失败与错误摘要、唯一值换手、0.0.29 旧库的处理办法，以及 0.0.32 的升级步骤与改前改后的写法。
- **英文文档:** 补齐 Supabase、工作树、PGlite 与多篇迁移页。

## 0.0.31 (2026-12-23)

首次发布团队协作插件（`@aiao/rx-plugin-team` 与三端绑定）和四个 Supabase 服务端公共包，补齐工作树的分支、浅导入与状态流，并加上按身份移除本机数据的入口。系统 schema 仍为 10、change codec 仍为 1，不迁移本地库。各包之间按同一个补丁版本声明依赖，`@aiao/*` 须一起升级到 0.0.31。

### ⚠️ Breaking Changes

没有移除任何导出。下面几处是类型变宽、多了必填项或事件改名，改法见[迁移指南的 0.0.31 一节](https://docs.aiao.io/docs/migration/v1)。

- **rx / rx-plugin-sync / rx-plugin-history:** `PullResult` 与 `PullRepositoryResult` 多了必填的 `pulledRecords`（同一事务的变更算一条）。自己构造这两个对象的代码（测试替身、自定义同步编排）要补上。`SyncHistoryBridge.incrementPullableCount(count)` 换成 `incrementPullableRecords(changes)`。待拉数（`pullableCount$`）改按记录计，连到没升级的 Supabase 服务端时照旧按行计。→ [Supabase 待拉数按记录计](https://docs.aiao.io/docs/migration/supabase-pull-record-count)
- **rx-plugin-working-tree / rx-plugin-replay:** `restore()`、`checkBranchFromCommit()`、`createBranchFromCommit()` 与 `restoreToCommit()` 的拒绝原因多了 `beyond_shallow_boundary`，`CommitImportResult` 多了 `branch_checked_out`；穷举这些原因的代码要补分支。`CommitLogPage` 多了必填的 `shallow`，`WorkingTreeAsyncStates` 与三端 `useWorkingTree()` 的返回值多了六格状态，自己构造它们的测试替身要补上。
- **rx-model（三端）:** `CapabilityDeniedReason` 与 `EntityWriteBlockedReason` 多了 `read-only-host`。`EntityFormController.setRelatedEntityProvider()` 刷新候选时改发 `relatedItemsChanged`，不再发 `reset`；`EntityFormFieldSnapshot` 多了必填的 `hidden`。

**浅导入与旧客户端：** 用过浅导入（下文，可选）的库不要再用 0.0.30 的客户端做提交、丢弃、恢复或切分支：它会把「父提交没有下载」判成提交图损坏，并把那条分支持久标成只读。启用之前先让同一个库的所有客户端（包括还开着的旧标签页）升级。

### 🚀 Features

- **rx-plugin-team（新包）:** Supabase 上的团队协作：成员与六项权限、邀请、团队私有频道与在线状态、提交图的远端交换（按预期头上传、分页下载），以及仅经变更请求写入主干（不可变的合并候选、三方字段合并、按清单检查、审核聚合、原子合并并写审计）。参考 SQL 随包在 `sql/`，服务端入口是 `./server`，测试用的内存实现在 `./testing`。三端绑定 `@aiao/rx-plugin-team-angular`、`-react`、`-vue` 提供 `useTeamChannel`、`useTeamPull` 等同名入口。
- **supabase-jwt（新包）:** 用 WebCrypto 在本地校验 Supabase access token，JWKS（ES256 / RS256）与 HS256 显式二选一；Node、Deno 与 Workers 跑同一份代码。
- **error-reporting（新包）:** 服务端错误先脱敏再上报，自带控制台与 HTTP 收集器两种上报器。
- **supabase-sql（新包）:** 按参数生成迁移 SQL 的模板：授权快照、成员命令、审计归档、邀请与配额。
- **supabase-dev（新包）:** 本地 Supabase 的开发配套：幂等初始化、用完即删的隔离栈、只监听本机的开发导航页。
- **rx:** `removeAiaoRxIdentityData()` 从此设备移除一个身份的全部本机库：先核对待推送内容，再请其他标签页放开连接，最后逐库删除，任何一步拦下都一个库也不删。其他标签页默认随即断开，应用可用新选项 `onStorageReleaseRequest` 拒绝。
- **rx / 本地适配器:** `storageUsage()` 按库读占用的字节数，`inspectStorage()` 不连接、不建库就能判断库在不在、有没有数据；支持范围随后端与 VFS 不同，不支持时明确抛错。`@aiao/rx-adapter-tauri` 支持 `dropStorage()`。
- **rx-plugin-working-tree（三端）:** `useWorkingTree()` 新增建、删、列出、对比分支，全部分支的汇总，以及把远端提交导入非激活分支；`useWorkingTreeStatus()` 随每次写入（含其他标签页）推送状态。`importCommits()` 与 `importCommitsToBranch()` 支持浅导入，首次载入只取最近一段历史。`createBranchFromCommit()` 可用 `sourceBranchId` 指定源分支。
- **rx-model（三端）:** `EntityList` 新增 `readOnly`、`readOnlyReason`、`undoEnabled` 与 `rowDecoration`；默认列表与详情改用公开的控制器，`createRepositoryListController()`、`saveEntityDetail()` 等可直接用来搭自定义界面。

### 🩹 Fixes

- **rx-adapter-sqlite-wasm:** 页面自己卡过 250 毫秒时，没人占的锁不再被误判为被占而报 `database is locked`。浏览器存储配额用尽时报 `SQLITE_FULL`，不再是笼统的 IO 错误。
- **rx-adapter-sqlite-core:** `COMMIT` 撞上写锁时退避后只重发 `COMMIT`，不再让整笔事务失败。
- **rx:** 授权快照落库后读回的是真正的取得时间，先开始、后写完的刷新不再盖掉更新的授权。
- **rx-plugin-working-tree:** 推送常见的线性增量导出只读新增的那一段提交，不再走完整条历史。
- **rx-plugin-board（三端）:** 记下的看板晚于首个快照出现时也会恢复；恢复备份时空间不足、上次恢复中断都有明确提示。
- **rx-admin（三端）:** 在偏好抽屉里拖动顶栏部件、容器自动滚动之后放手，顺序照常保存。
- **rx-model:** 宿主没有调用 `dispose()` 时，查询构建器的控制器也能被回收。
- **rx-client-generator / rx-plugin-working-tree:** 发布包不再带没有用到的测试夹具声明。

### 🚧 Known Issues

- **rx-adapter-pglite:** 用 IndexedDB 存储（`store: 'idb'`）时，`save()` 与事务返回时数据还没写进 IndexedDB。一般约 0.1 秒内写入（开发机实测）；关掉变更日志的实体（`log: false`）要等到这个库的下一次读写或断开连接。在那之前刷新或关掉页面，刚保存的内容会丢失；另一个标签页此时调用 `inspectStorage()` 也看不到它。需要确保写入时，离开前先等 `disconnect()` 完成。0.0.30 同样如此。已在 main 修复，随下一版发布；升级后返回时就已写入，不用再等（显式打开 `relaxedDurability: true` 的除外）。→ [写入何时落盘](https://docs.aiao.io/docs/adapters/pglite#写入何时落盘)
- **rx-plugin-sync（在分支上拉取）:** 当前数据分支不是 `main` 时，一次拉取会对它和它的各条上级分支分别发请求。这几次请求之间，如果别人先后在上级分支和当前分支上提交，上级分支的那条变更会漏掉，以后也不补，没有报错。
  - 受影响：在 `main` 以外的分支上调用 `pullRepository()`、拉取按条件同步的实体、按分区增量拉取，或用没有实现 `pullChangesBatch()` 的自定义远端适配器。一直停在 `main` 上的不受影响。0.0.30 同样如此。
  - 自查：同一条记录在服务端已经更新，在用过其他分支的设备上却是旧的，或者没有。
  - 已在 main 修复，随下一版发布。升级后不再漏；已经漏掉的不会自动补回，目前没有验证过的补救办法。
- **rx / rx-plugin-sync（0.0.29 的本地库）:** 0.0.30 与 0.0.31 不认 0.0.29 写下的身份摘要，原主人用不了自己的旧库。
  - 受影响：在 0.0.29 上声明过 `identity`、没声明但连着 Supabase 同步过，或者按身份算过库名的应用。
  - 自查：打开库报 `AiaoRxIdentityMismatchError`，同步报 `IdentityMismatchError`，或者打开的是一个空库。旧数据还在原来的库里，不要因此删库。
  - 已在 main 修复，随下一版发布。升级后库里的身份绑定会自动改写。按身份算库名的应用还要改代码：先用新增的 `getLegacyAiaoRxIdentityDatabaseName()` 找旧库，再决定用哪个名字。→ [身份摘要也变了](https://docs.aiao.io/docs/migration/persisted-identifiers#按身份分开的本地库身份摘要也变了)
- **supabase-sql（审计归档）/ Admin 模板:** `auditArchiveSql()` 生成的合并只读投影要换成新的。
  - 受影响：执行过这份 SQL、且 `parts` 含 `projection`（默认就含）的库，以及用 Admin 模板部署的库。
  - 已在 main 修复，随下一版发布。只升级包不够：升级后要重新生成并执行 SQL；Admin 模板先把检出更新到带修复的版本，再执行安装步骤 `pnpm nx run rx-collaboration:install`。
- **rx-plugin-team（带 `landing` 的拉取）:** 拉主干要分几页、中途失败时，已经导入的那几页里的压缩合并没有落地。
  - 自查：分支在服务端已经合并，本机却还停在这条分支上；从失败结果的 `head` 或本机主干头接着拉，也不再报出这次合并。
  - 已在 main 修复，随下一版发布。升级后 `afterCommitId` 要给应用自己保存的「上一次成功落地的拉取的 `head`」。
- **rx（活查询）:** 一次更新没有改动 `updatedAt`，通知到达之前另一个查询又先读到了新行，活查询会漏推这次更新，界面停在旧值。
  - 受影响：绕过实体直接改库、再调用 `notifyExternalUpdate()` 的应用。0.0.30 同样如此。
  - 自查：刷新页面后才看到新值。
  - 已在 main 修复，随下一版发布，升级后不用另外处理。
- **rx-adapter-pglite（适配器的 `saveMany()`）:** 新记录的主键与库里已有的行重复时不报错，直接覆盖那一行；同一批里主键重复时以最后一条为准。
  - 受影响：直接调用 PGlite 适配器 `saveMany()` 的代码。`entityManager.saveMany()` 不受影响。0.0.30 同样如此。
  - 已在 main 修复，随下一版发布。升级后遇到重复主键会抛错、整批回滚；靠它覆盖已有行的代码要改成先查出来再更新。已经被覆盖的内容不会恢复。
- **SQLite 系适配器:** 另一个标签页提交到一半卡住、一直占着锁时，本页打不开同一个库，报 `database is locked`，刷新后才恢复。
  - 受影响：同一个库开着多个标签页或多条连接的应用。
  - 已在 main 修复，随下一版发布。升级后打开时会等一会儿再试；锁一直不放仍会报错，关掉占着锁的标签页再刷新。
- **rx / rx-plugin-sync（清空本地库）:** 清空本地库后请刷新页面，再继续使用。
  - 受影响：接了远端同步、清空或删掉本地库之后，不刷新页面就接着用的应用。以前推送过的记录可能拉不回来；头几条新写入可能显示已推送，服务端却没有收到。
  - 已在 main 修复，随下一版发布。升级后可以在同一个页面里直接重新连接；应用自己指定了 `clientId` 的，重新连接之前要换一个没用过的。

### 📖 Documentation

- 各包的主页与 README 链接改为 [docs.aiao.io](https://docs.aiao.io)。

## 0.0.30 (2026-12-18)

改名发布：包名、公开 API 与落盘 / 跨进程标识符一起从 `rxdb` 改为 `rx`，系统 schema 从 9 升到 10。这也是仓库迁到 [aiao-io/aiao](https://github.com/aiao-io/aiao) 后的第一个版本，提交历史从这里重新开始。上一版是以旧包名 `@aiao/rxdb*` 发布的 `0.0.29`，也是这次迁移的桥接版本；0.0.29 及更早的发布记录见旧仓库 [aiao-io/rxdb 的 CHANGELOG](https://github.com/aiao-io/rxdb/blob/main/CHANGELOG.md)。

### ⚠️ Breaking Changes

- **包改名:** `@aiao/rxdb` 与对应的 `@aiao/rxdb-*` 发布包迁到 `@aiao/rx` 前缀（`@aiao/rx`、`@aiao/rx-{angular,react,vue}`、`@aiao/rx-adapter-*`、`@aiao/rx-plugin-*`、`@aiao/rx-{model,admin,i18n}*`、`@aiao/rx-{client-generator,devtools,taro,test}`），按[包改名迁移指南](https://docs.aiao.io/docs/migration/package-rename)更新依赖、导入与子路径。仓库内私有项目同步改名：Admin 模板 `@aiao/rx-admin-template-*`、DevTools 扩展 `rx-devtools-extension`、模块 `@modules/rx-devtools-panel`。文档站迁到 `docs.aiao.io`（旧域名 301），仓库迁到 `aiao-io/aiao`。
- **rx（公开标识符）:** 公开 API 的类名、函数名、类型名与导出名里的 `RxDB` 改为 `AiaoRx`（小驼峰 `aiaoRx`），如 `RxDB` → `AiaoRx`、`provideRxDB` → `provideAiaoRx`、`useRxDB` → `useAiaoRx`、`RxDBAdapterPGlite` → `AiaoRxAdapterPGlite`、`rxDBPluginSync` → `aiaoRxPluginSync`、`RxDBUniqueViolationError` → `AiaoRxUniqueViolationError`；实例属性 `rxdb` 改为 `rx`（如 `adapter.rx`），全大写常量 `RXDB_*` 改为 `RX_*`，`handle_rxdb_change` 改为 `handle_rx_change`，Angular 选择器、`data-testid` 与 CSS 类的 `rxdb` 前缀改为 `rx`。签名与行为不变。→ [package-rename「公开标识符改名」](https://docs.aiao.io/docs/migration/package-rename)
- **rx / rx-adapter-\*（落盘标识符）:** 系统表结构从 9 升到 10：系统表与物理名（`rxdb_*` → `rx_*`，SQLite `rxdb$rxdb_*` → `rx$rx_*`，PGlite schema `rxdb` → `rx`）、系统实体名（`'RxDBChange'` → `'AiaoRxChange'` 等）、迁移表行名前缀（`__rxdb_system_schema__:` → `__rx_system_schema__:` 等）、密钥环表、恢复标记、桌面数据目录与临时文件后缀（`rxdb-data` → `rx-data`、`.rxdb-tmp` → `.rx-tmp` 等）、Tauri 命令 `rxdb_desktop_request` 一并改名。本地库在新版本第一次 `connect()` 时按目录探测自动升级（停在 7、8、9 的库同一条路径，单事务、失败整体回滚），Tauri 宿主在打开库之前改目录名，新旧并存时拒绝启动、交人工核对；Electron 的目录由应用自己决定，适配器不改目录名，只改代码里的名字会打开一个空库。升级会在旧名迁移表里留一张只含 `__rxdb_system_schema__:10` 的墓碑：**0.0.29（系统 schema 9）及更早的客户端打开升级后的库会被拒绝**（`UnsupportedRxDBSystemVersionError`），同一个库的所有客户端须一起升级，没有降级路径。Tauri 的 `DesktopHost::new` 改为返回 `Result`。变更行前缀 `__rxdb_change_id__:`、值信封键 `$rxdbChangeValue`、哈希域 `rxdb.commit.*` / `rxdb.working-tree.*`、多对多连接行 id 前缀 `rxdb-junction:v1:`、备份魔数 `RXDBBAK` 刻意不改。→ [persisted-identifiers](https://docs.aiao.io/docs/migration/persisted-identifiers)
- **rx（备份）:** 新备份写 `format: 'rx-backup'` 与版本段键 `rx`，0.0.29 及更早的客户端读不了；旧归档（`rxdb-backup` / `rxdb`，系统 schema 7 起）照常能恢复，恢复后首次打开自动升级。要保留回退到 0.0.29 的退路，升级前先用旧版本导出一份。→ [persisted-identifiers](https://docs.aiao.io/docs/migration/persisted-identifiers)
- **rx-adapter-supabase:** 参考 SQL 的表、函数、触发器、策略、事务级设置与 Realtime 频道从 `rxdb_*` / `rxdb.*` / `rxdb:changes` 改为 `rx_*` / `rx.*` / `rx:changes`，`docker/sql` 文件名随之改为 `01-rx-system-tables.sql`、`production/rx-change-grants.sql` 等。服务端不留旧名别名，须**先于客户端**执行 `docker/sql/production/rx-rename-upgrade.sql`，再按迁移页顺序重放新版 02、04 与生产权限脚本。新客户端 `connect()` 先探 `rx_server_protocol()`（返回 `{ protocol: 1, release: '0.0.30' }`），服务端仍是 0.0.29 或更早的参考 SQL 时抛带升级指引的 `SupabaseConfigError`；旧客户端连到改过名的服务端会同步停住，升级客户端即可恢复。存量用户表上的分区列 `rxdb_bucket` 不改名、继续识别。→ [persisted-identifiers](https://docs.aiao.io/docs/migration/persisted-identifiers)
