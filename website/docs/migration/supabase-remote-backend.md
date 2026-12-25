# Supabase 远端身份与远端重置

> 0.0.30 起服务端对象改名为 `rx_*`（表、函数、触发器与 Realtime 频道），本页按改名之前的 `rxdb_*` 书写。还没改名的库直接按[落盘与跨进程标识符改名](/migration/persisted-identifiers.md)的整批命令升级：其中的 `rx-sync-access-upgrade.sql` 会补建远端身份表，不必再手工执行下文第 1 步；已改名或新装的库把本页的 `rxdb_` 读作 `rx_`。

`@aiao/rx-adapter-supabase` 拉取远端变更时，以 `rxdb_change` 的自增 `id` 为游标。这个 `id` 只在同一个库里单调：
库被推倒重建，或者变更日志被 `TRUNCATE ... RESTART IDENTITY` 清空之后，`id` 从头计数，已有客户端的游标会越过新库的全部 `id`：

- 拉取静默返回 0 条，`SyncState` 里没有任何错误；
- 推送照常进行，本地变更被写进一个缺少它们前情的库。

## 修复

远端多了一个身份值，客户端把它和游标存在一起：

- 参考 SQL 新增单行表 `public.rxdb_backend` 与读取函数 `rxdb_backend_id()`。库重建时这张表跟着重建，生成新值；
  `TRUNCATE rxdb_change` 时，触发器 `rxdb_change_rotate_backend_id` 也会换一个新值。
- 本地 `AiaoRxSync` 新增可空列 `remoteBackendId`（系统表结构 9，连接时自动补列）。第一次与远端交换数据时，
  已有的同步记录绑到远端当前的身份上，之后新建的记录在创建时就带上它。
- `@aiao/rx-plugin-sync` 每次与远端交换数据之前先比对。只要有记录绑在别的身份上，同步就停下，本地数据一行不动：
  拉取、推送、待拉计数等入口抛 `RemoteBackendMismatchError`，错误同时写进 `rxdb.syncState` 的 `lastError`，
  三端的 `useSyncState()` 都能读到。
- 同步途中被重建同样停下：拉回的每一轮、推送的回执在落库之前再比对一次，游标与推送水位都不推进。
  前面已经落库的轮次照常算进度，抛出的是 `AiaoRxPartialSyncError`，`cause` 是 `RemoteBackendMismatchError`。
  分支物化把远端身份与截止 id 一起冻结，首次物化（本地还没有同步记录）也认得出冻结之后的重建。

插件不会自动改绑。远端地址被改到另一个项目时，报的也是这个错误；这时自动改绑，会把别人的数据拉进本地，还会把本地待推变更推过去。

## 恢复

确认新远端就是要同步的那一个之后，显式改绑，再从头拉一遍：

```ts
import { AiaoRxPartialSyncError } from '@aiao/rx';
import { RemoteBackendMismatchError } from '@aiao/rx-plugin-sync';

try {
  await rxdb.syncManager.sync();
} catch (error) {
  // 同步途中被重建时，已落库的轮次照常算进度，远端身份错误挂在 AiaoRxPartialSyncError 的 cause 上
  const cause = error instanceof AiaoRxPartialSyncError ? error.cause : error;
  if (!(cause instanceof RemoteBackendMismatchError)) throw error;
  // cause.boundBackendIds：本地游标所属的旧身份；cause.backendId：远端此刻的身份
  if (await confirmRemoteReset(cause)) {
    await rxdb.syncManager.rebindRemoteBackend();
    await rxdb.syncManager.pull({ fetchAll: true });
  }
}
```

`rebindRemoteBackend()` 在一个事务里清空所有不属于新远端的拉取游标，并改绑到新身份：

- 下一次拉取从头全量拉；
- 推送水位不动：还没推的本地变更照常推出，已经推到旧远端的不会重推。想把这部分数据放回新远端，属于恢复，不属于同步，请用备份与恢复；
- 改绑成功后，`lastError` 里那条远端身份错误随之清掉。

装了工作树插件的，重拉不会把本机早就有的记录记成「新增」：值没变的不留条目，值变了的记成修改，`discard()` 都不会删掉它们；远端多出来的记录照旧是新增。

- **例外：** 一条记录是在别的分支上拉到的，没提交，那条分支又删掉了，重拉时会当成早就有的，`discard()` 不会撤掉它。不要的话自己删掉。
- **0.0.32 及更早的版本：** 启用提交能力之后切过分支的库，会把早就有的记录记成新增，`discard()` 会从本机删掉它们，下次推送还会删到远端。用这些版本改绑过的，拉完之后先提交一次，再用 `discard()`；升级以后也要先做这一步。提交之后也不要用 `restore()` 恢复到改绑之前的提交：早就有的记录会从本机删掉，推送后远端也会删，升级以后一样。

## 升级

先更新服务端 SQL，再升级客户端。新客户端连到旧版 SQL 时，同步入口会报 `Could not find the function public.rxdb_backend_id`。

依次执行下面三步，每一步都可以重复执行：

1. 建身份表。这一段取自 `docker/sql/01-rx-system-tables.sql`，不必重跑整份 01：

   ```sql
   CREATE TABLE IF NOT EXISTS public.rxdb_backend (
     singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
     id uuid NOT NULL DEFAULT gen_random_uuid(),
     "createdAt" timestamptz(3) NOT NULL DEFAULT now()
   );

   INSERT INTO public.rxdb_backend DEFAULT VALUES
   ON CONFLICT (singleton) DO NOTHING;
   ```

2. 重新执行新版 `docker/sql/02-rx-sync-functions.sql`，装上 `rxdb_backend_id()` 与轮换触发器。
   02 里的函数引用了这张表，所以要先完成第 1 步：

   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/02-rx-sync-functions.sql
   ```

3. 重新执行 `docker/sql/production/rx-change-grants.sql`，收回 `anon` / `authenticated` 对 `rxdb_backend` 的写权限。
   客户端要是能改这一行，就能让所有客户端误以为远端已重置而停止同步：

   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/production/rx-change-grants.sql
   ```

执行完后用下面的查询确认，返回一个 uuid 即可：

```sql
SELECT public.rxdb_backend_id();
```

### 本地库

系统表结构从 8 升到 9，连接时自动补列，旧行的 `remoteBackendId` 为空。升级后，旧版本客户端会拒绝打开这个库，
同一个库的多个标签页、窗口要一起升级。

### 自定义远端适配器

`AiaoRxAdapterRemoteBase` 多了抽象方法 `backendId(): Promise<string>`。返回值在远端重建、变更日志清空并重新计数之后必须改变，
不能用连接地址、项目名这类重建后不变的东西代替。不支持变更日志同步的适配器直接抛不支持错误，不要返回占位值；
`AiaoRxAdapterHttp` 抛的是 `HttpChangelogUnsupportedError`。

## 有意重置远端

- 推倒重建，或 `TRUNCATE public.rxdb_change`：身份自动换新，已有客户端停下来，等应用改绑；
- 只 `DELETE` 日志、不重置序列：`id` 继续递增，游标仍然有效，身份不变；
- 手工 `ALTER SEQUENCE ... RESTART`：认不出来。确实要这么做时，同时换一个身份：

  ```sql
  UPDATE public.rxdb_backend SET id = gen_random_uuid(), "createdAt" = now() WHERE singleton;
  ```

## 升级之前已经发生的重置

客户端升级后第一次同步时，会把已有的同步记录绑到远端当前的身份上。远端如果在升级之前就重建过，这次重建认不出来，
游标照样越过新库的 `id`；绑定之后再调 `rebindRemoteBackend()` 也不会清游标，因为记录已经属于当前身份。
怀疑某个客户端的游标还停在旧库上时，先确认它的本地变更都已推送，再删掉本地库重新同步，从头拉取一遍。
0.0.31 及更早的版本，删库之后要刷新页面再连接；之后的版本在同一个页面里重新连接即可。应用自己指定了 `clientId` 的，要在重新连接之前换一个没用过的，见 [clientId 冲突](../adapters/supabase.md#clientid-冲突)。

## 批读与写入在请求里核对

新版 `docker/sql/04-rx-utils-functions.sql` 给 `rx_mutations` 加了可选参数 `p_backend_id`：给了就先在入口与 `rx_backend_id()` 比一次，写完日志之后再比一次，对不上抛 `RX005`、整个事务回滚，业务行、日志、变更历史与实时通知一条不留，`DETAIL` 是远端当前的身份。`rx_server_protocol()` 随之声明 `pushBackendCheck: 1`。

升级服务端：已有部署在同一个事务里执行新版 04 与生产权限脚本，`psql --single-transaction -f docker/sql/04-rx-utils-functions.sql -f docker/sql/production/rx-change-grants.sql`。新版 04 删掉七参数的 `rx_mutations`、换成八参数版本，权限脚本按新签名重新授权；04 会把 `rx_caller_can_edit` 恢复成平台默认，覆盖过它的部署要在生产权限脚本之前重新加载自己的覆盖。旧客户端不传这个参数，照常推送，响应形状不变。

升级客户端之后，适配器连接时探到 `pushBackendCheck`，同步插件给 `pushRepository()` 的每一批写入带上本地同步记录绑定的身份，回执落库之前不再单独问；协商出批读（`bucketExchange`）时，`pullRepository()` 与不带仓库过滤的 `pull()` 同样由批读在请求里核对。本地同步记录都绑在同一个身份上时，这三个入口进门不问远端；还没有绑定、或绑在不同身份上时照旧先问。对不上时报的仍是 `RemoteBackendMismatchError`。回执证明的是写入当时属于这个远端：远端在最后一批之后、回执落库之前被重建时，这批照常记账，改绑之后不重推，与两次同步之间被重建同一口径。服务端没升级，或连接时协议探针没答上来，客户端照旧单独核对。服务端在客户端连上之后退回旧 SQL，带 `p_backend_id` 的推送报 `SupabaseConfigError`，重连之后按旧协议走。

自定义远端适配器：`AiaoRxAdapterRemoteBase.supportsExpectedBackendId` 默认 `false`。回答 `true` 的实现要让远端在写入的同一个事务里比对 `RemoteMergeOptions.expectedBackendId`，并在 `RemoteMergeResult.backendId` 交回远端读到的身份；身份不同时一行都不能写，`results` 为空。

## 写入带回读取与条件写入

新版 `docker/sql/04-rx-utils-functions.sql` 新增 `rx_mutations_reconcile`：一次写入与推后对账的读取在同一个事务里（US-044），可选按游标做条件写入（US-247）。远端在本机游标之后有别的客户端的改动时，条件写入一行不写、交回从游标读起的那一页。`rx_server_protocol()` 随之声明 `mutationsReconcile: 1`。

升级服务端：与上一节相同，在同一个事务里执行新版 04 与生产权限脚本。新函数只授给 `authenticated`。`rx_mutations` 的签名与响应不变，旧客户端照常推送。

升级客户端之后，`pushRepository(…, { conditional: true })` 在服务端声明了 `mutationsReconcile` 时用新函数：平常一个请求写完，紧接着的 `pullRepository()` 用带回的那一段落库。服务端没升级时协商不出能力，条件推送照原来的先拉后推，结果相同。不带 `conditional` 的推送与从前相同。

产品里清空同一个分区的服务端命令（例如结算清空购物车）要参与条件写入，就在写业务行与日志之前取同一把分区锁：`pg_advisory_xact_lock(hashtext('rx_bucket'), hashtext(<分区>))`。

自定义远端适配器：`AiaoRxAdapterRemoteBase.supportsMergeReconcile` 默认 `false`，同步插件不会给它带读取，条件推送照原来的先拉后推。回答 `true` 的实现要在写入的同一个事务里按 `RemoteMergeOptions.reconcile` 读一页，在 `RemoteMergeResult.reconcile` 交回（与批读同形）；`reconcile.conditional` 为真、游标之后有别的客户端的改动时一行不写，`results` 为空、`conflict` 为 `true`。
