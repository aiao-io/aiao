# 升级 Supabase 服务端到 0.1.0

从 0.1.0 起，同步日志由服务端照真正落库的行来写：别的设备拉到什么，数据库里就是什么。触发器改过的列、列的默认值、删掉父记录时外键被置空的子记录，日志里都有。

已经在用的库要升级一次。跑完一条命令就升好，没有要手工补的步骤：缺的列、忘了登记的表、升级之前跟业务表对不上的日志，都由脚本补齐。

> 服务端脚本随 0.1.0 发布。0.1.0 的客户端没有为它改动，跟 0.0.33 一样同步。配合它的客户端改动放在之后的版本，列在[最后一节](#之后的客户端计划中)，都是计划。
>
> 先只升到 0.0.32 或 0.0.33 的，不用本页，照 [v0 → 1.0 升级](/migration/v1.md#版本专属破坏性变更)里那一版的步骤。

## 谁要升级

| 你的库                                                       | 要做什么                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 装过平台的参考 SQL（`docker/sql/` 的 01、02、04），已经在用  | 照本页升级一次                                                                                                                                                                                                                                                                                        |
| 新装的库                                                     | 不用跑本页的命令。依次执行新版的 `01-rx-system-tables.sql`、02、04、`production/rx-change-grants.sql`                                                                                                                                                                                                 |
| 只接了身份与授权（`production/rx-identity-grants-only.sql`） | 不用做，这种部署没有同步日志                                                                                                                                                                                                                                                                          |
| 几个应用共用一个库                                           | 只升级一次。每个应用的[补齐脚本](#生成补齐脚本)都要放进命令里：漏掉的那个应用，没登记的表和缺的列只报一行提醒，不会停下来。以后要补，加进命令再跑一遍。几个应用把同一列声明成不同类型时只提一行，不停下来：缺的列照先执行的那份脚本建，有一份声明成 JSON 的，文本列改成 `jsonb`；默认值以先执行的为准 |
| 不用 `@aiao/rx-adapter-supabase`，或者实体都只存本机         | 不用做                                                                                                                                                                                                                                                                                                |

## 先后次序

1. **建议先升级库，再上线用 0.1.0 客户端的版本。** 0.0.30 至 0.0.33 的库先后不限：0.1.0 的客户端连它照常同步，跟 0.0.33 一样，只是没有本页说的改进。0.0.29 及更早（表名还是 `rxdb_*`）的库必须先升级服务端，新客户端连不上它，见[改名迁移](/migration/persisted-identifiers.md#supabase-服务端先升级服务端再升级客户端)。
2. 升好之后，0.0.31 至 0.1.0 的客户端照常推送和拉取，不用改代码，也不用赶着换。有几处看得出不同，见[现有客户端配新脚本](#现有客户端配新脚本)。更早的客户端没有验过，先升到 0.0.31 或更新的版本。
3. 之后的版本（计划中）连到没升级的库会拒绝同步，没推的修改留在本地，库升好以后接着推。上线那一版之前，每个应用都要先把库升好。

## 升级之后有什么变化

- **日志照落库的行写。** 没有改到行，就没有日志。登录用户没有读取权限的列不进日志，只留在[远端变更历史](../adapters/supabase.md#远端变更历史)里；整张表一列都没让他读的除外，那种表只靠日志下发。
- **一次推送里，同一条记录改几次，合成一条日志、一条历史。** 每一列最后改的时间记在日志的 `columnTimes`。
- **日志排好先后。** 新增和修改，父在前、子在后；删除，子在前、父在后；让出唯一值、让出时段（区间排他）的，排在占用它的前面。设备一次拉一页，停在哪一条之后都存得下。先后照数据库里的约束排，见[日志照落库的行写](../adapters/supabase.md#日志照落库的行写)。
- **没留下来的写入报被拒。** 新建被触发器丢掉、修改被改回原样、删除被拦下，推送结果的 `reason` 是 `denied`，设备照[被拒的推送](../plugins/rx-plugin-sync/README.md#被拒的推送)对齐。
- **日志里的时间写成客户端的样子**：UTC、毫秒、带 `Z`。以前直接改表写的日志是数据库的写法，SQLite 设备拉到后按时间查不到。`date`、`time` 列例外，见[日志照落库的行写](../adapters/supabase.md#日志照落库的行写)。
- **推送前多查几样**，对不上的整批拒绝，错误码 `RX002`，报错说出表名和列名：表没有登记同步；给了表里没有的列（值是空的不算）；新建的编号是大写的 uuid；源变更的实体和这张表登记的不是同一个；源变更的类型不是新增、修改、删除。
- **新建时，实体里没声明的列由数据库填默认值**，以前存成空的。声明了、没赋值的，设备发的是空值，照旧存空；要默认值，写在实体上。
- **重推靠回执认出来。** 收下的每条源变更在 `rx_push_receipt` 留一行，按推送的账号分开记。

## 升级之前

1. **备份，再恢复一份副本，在副本上先跑一遍。** 记下用了多久，把会[停下来](#停下来的几种情况)的几种先处理完。
2. **用直连或会话模式的连接串**，不用事务模式的连接池（Supabase 的 6543 端口）：命令里有会话级的 `SET`。
3. **用建表的账号连。** Supabase 托管的是 `postgres`。换了别的账号会报 `must be owner of …`，整批回滚。
4. **挑人少的时候，先停掉后台任务，请用户停止编辑。** 没推的修改留在设备上，升好以后接着推。
5. **看一遍自己的覆盖脚本。** 改过 `rx_caller_buckets`、`rx_caller_grants`、`rx_caller_can_edit`、`rx_change_broadcast` 这类函数的，都要放进命令里：02、04 会把它们换回平台默认的实现。脚本里不能有 `BEGIN`、`COMMIT`，否则事务提前提交，后面出错就退不回来。`@aiao/rx-plugin-team` 的 `08-default-grants.sql` 也算覆盖，放进来之前先去掉它自带的这两行。这份脚本以后每次升级和退回都要再跑，写成能重复执行的：加列用 `ADD COLUMN IF NOT EXISTS`，建策略之前先 `DROP POLICY IF EXISTS`。只做一次的（例如先删掉一个视图、最后再建回来）另放一份，只加进这一次的命令。
6. **留出空间。** 换下来的旧日志存在 `rx_change_before_rebuild`，和原来的日志一样大。这张表不要删：脚本靠它认出已经重做过，[退回旧版](#退回旧版)也要用它。

## 生成补齐脚本

旧库的表不一定跟得上应用的实体：有的没登记同步，有的缺列，有的把 JSON 存成了文本。`@aiao/supabase-sql` 的 `entityTablesSql()` 读应用的实体定义，写出一份 SQL 把它们补齐。

```bash
pnpm add -D @aiao/supabase-sql
```

```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { getEntityMetadata, SyncType } from '@aiao/rx';
import { entityTablesSql } from '@aiao/supabase-sql';
import { Project, Tag, Todo } from '../src/entities';

await mkdir('supabase/upgrade', { recursive: true });
await writeFile(
  'supabase/upgrade/entity-tables.sql',
  entityTablesSql({
    // 应用的全部实体，不同步的也传
    entities: [Project, Tag, Todo].map(getEntityMetadata),
    // 与 new AiaoRx() 里写的一样
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: 'supabase' } },
    header: ['由 @aiao/supabase-sql 生成，不要手改']
  })
);
```

实体类用了装饰器，这个脚本要经 `tsx` 这类会编译装饰器的工具跑。生成的 SQL 跟迁移一起评审、提交。它只管要同步的实体，做这几件事，再跑一次什么都不变：

- 没登记的表，登记上。
- 缺的列，加上，允许为空，带上应用声明的默认值；外键列照声明的关系建外键。
- 只留在旧日志里的值，填回新加的列。不触发业务表的触发器，不动更新时间，也不写日志。
- 应用要求必填、表里却能空又没有默认值的列，带上声明的默认值。已经空着的行，后面重做日志时填上。
- 应用声明的是 JSON、表里却是文本的列，改成 `jsonb`。

实例里用了 `syncOverrides` 的，这里也要传，实体类换成 `getEntityMetadata(实体类)`。装了会自己加实体的插件（例如图的边表），先 `rx.init()`，再传 `rx.config.entities.map(getEntityMetadata)`。选项与生成时的检查见 [`@aiao/supabase-sql` 的说明](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md#照实体定义补齐旧库)。

## 升级命令

脚本在仓库的 [`docker/sql/`](https://github.com/aiao-io/aiao/tree/main/docker/sql)，取跟发布版本同一个标签的那一份，在仓库根执行：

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

| 次序 | 文件                                    | 做什么                                                                       |
| ---- | --------------------------------------- | ---------------------------------------------------------------------------- |
| 1    | `production/rx-sync-access-upgrade.sql` | 先把要用的表一次锁齐，再补上新的系统表和列                                   |
| 2    | `02-rx-sync-functions.sql`              | 同步触发器，写日志与拉取的函数                                               |
| 3    | `04-rx-utils-functions.sql`             | 推送、回执与历史接口                                                         |
| 4    | `your-overrides.sql`                    | 自己覆盖过的函数。没有就去掉这一行                                           |
| 5    | `entity-tables.sql`                     | 上一节生成的补齐脚本。几个应用共用一个库的，每个应用一行                     |
| 6    | `production/rx-change-log-rebuild.sql`  | 照业务表把升级之前的日志重做一次                                             |
| 7    | `production/rx-change-grants.sql`       | 生产权限。自己另外收紧过日志表权限的脚本，排在它后面：它会重新授权给登录用户 |

- **一个事务。** 任何一步失败，全部回滚，库和升级之前一样。
- **次序不能换。** 02 与 04 要配套：只重跑其中一份旧的，推送会停下，报 `RX006` 并点名哪一份过旧，什么都不写；不经推送直接改表照常记日志。把整条命令再跑一遍就恢复。误跑的是旧的 02，日志会再重做一次。
- **可以重复执行。** 升级过的库再跑一遍，除了下面两种，什么都不变。它要把日志跟业务表从头核对一遍，每十万条日志几秒钟，这期间推送和拉取等着。
- **漏了补齐脚本，或者后来又多了一个应用**，把补齐脚本加进命令，整条再跑一遍就补上。它这次改动了有记录的表，日志就再重做一次。命令里没有补齐脚本的，重做日志时会报一行 `rx: tables and columns were taken as they are, this command had no script of entityTablesSql()`。
- **升级之后自己动过表**，也把整条命令再跑一遍：登记过表，加过列，改过列名，停着触发器改过数据。登记之前就在表里的行，登记时不会补发给设备，再跑一遍才补上；自己加的列是空的，设备以前写过的值还在换下来的旧日志里，脚本列出来问你[要不要填](#后来才加的列)。这几种也会再重做一次日志。
- **日志再重做一次的时候**，没有分区的表，每台设备又重新下载一遍；有分区的，以前升级时补过的行、登记之前就在表里一直没改过的行，再发一遍。[限制了谁能读的表](#限制了谁能读的表)确认过的也再问，把确认带上。
- **每次部署都跑一遍的库**，后台新建记录时，应用要求必填的列要在同一条 `INSERT` 里写上。先插入空的、随后再补，设备可能刚好拉到中间那一条，存不下；脚本认出来就重做一次，下次部署又是这样。每次部署也跑种子脚本的：按授权分区同步的新表，登记之前就有的行原样再存一遍，也会让日志多重做一次，每张这样的表一次。
- **`SET statement_timeout = 0` 要带。** 重做日志是一整条语句，Supabase 托管库的 `postgres` 默认只给两分钟，写在脚本里面不管用。
- **不要重跑整份 `01-rx-system-tables.sql`。** 它末尾给开发与测试库用的 `GRANT ALL ON ALL TABLES IN SCHEMA public` 会连业务表的权限一起放宽。
- **漏跑了重做日志那一份**，权限脚本会给出警告 `rx: the change log written before this upgrade has not been rebuilt yet`。推送和拉取照常，但要马上把整条命令补跑一遍：补跑之前，升级前推过、没等到答复的修改再推一次，服务端认不出来，会盖掉别人后来的修改。
- 只能用 Supabase SQL Editor 的，把 `BEGIN;`、`SET statement_timeout = 0;`、上面各份文件的完整内容（照次序）和 `COMMIT;` 放在**同一次执行**里，不要分开提交。停下来以后要加的 `SET rx.change_log_…;` 写在 `BEGIN;` 后面，也在这同一次执行里，单独执行一次不起作用。旧日志多的库用 psql。

### 从 0.0.29 及更早的版本升级

表名还是 `rxdb_*` 的库，在最前面加上改名脚本，其余不变：

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
  -f docker/sql/production/rx-rename-upgrade.sql \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-overrides.sql \
  -f path/to/entity-tables.sql \
  -f docker/sql/production/rx-change-log-rebuild.sql \
  -f docker/sql/production/rx-change-grants.sql
```

自己的覆盖脚本里，先把旧名 `rxdb_*` 换成 `rx_*`。改名脚本在提交前核对 `rx_caller_buckets`、`rx_caller_grants`、`rx_caller_can_edit`：有一个跟升级之前的写法不一样，整批退回，并打出原来的写法，处理办法见[覆盖过的扩展点](/migration/persisted-identifiers.md#覆盖过的扩展点)。改名还动了哪些东西，见[落盘与跨进程标识符改名](/migration/persisted-identifiers.md)。

### 看输出

屏幕上会有几十行 `NOTICE: … already exists, skipping` 和 `… does not exist, skipping`，不用管。只看 `rx:` 开头的几行（改名脚本的是 `rx-rename-upgrade:`）：

```text
NOTICE:  rx: added public.todos.note as varchar, 2 of 3 rows filled from the change log
NOTICE:  rx: changed public.todos.extra from text to jsonb
NOTICE:  rx: public.todos.done now has the default 'false'::boolean
NOTICE:  rx: public.todos."projectId" now references public.projects (id) ON DELETE SET NULL
NOTICE:  rx: registered public.tags as Tag
NOTICE:  rx: filled done of public.todos with the declared default, 3 rows
```

跑完再确认两样：

```sql
-- changeWriter 与 pushLog 都是 1：02 与 04 都换成了新版
SELECT public.rx_server_protocol();
-- 有这张表：日志已经重做过
SELECT to_regclass('public.rx_change_before_rebuild');
```

升好之后客户端仍报 `Could not find the function …` 的，执行一次 `NOTIFY pgrst, 'reload schema';`，让 PostgREST 重新读一遍函数。

### 停下来的几种情况

有要人定的，脚本一次列全再报错，psql 的退出码是 3，这时库里什么都没改。处理完，把整条命令再跑一遍。

| 报错里的这一行                                                                                                                                   | 原因                                                             | 怎么办                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `public.invoices (Invoice): no such table`                                                                                                       | 应用要同步这张表，服务器上没有                                   | 先建表，写好谁能读、谁能写。这要人定，脚本不代建                             |
| `public.todos: authenticated has privileges on single columns only, add these columns and grant them first: note varchar`                        | 登录用户只能按列读写这张表，新列给不给，脚本不知道               | 在自己的覆盖脚本里照列出的类型加上列（`ADD COLUMN IF NOT EXISTS`）、写好授权 |
| `public.todos.kind: required by the application, 2 of 3 rows have no value, for example id …`                                                    | 应用要求必填，又没声明默认值，有的行却是空的：设备存不下这样的行 | 在实体上声明默认值，重新生成补齐脚本；或者自己填好；不要的行就删掉           |
| `public.notes: its read policies do not open every row to every signed-in user, the change log does`                                             | 没有分区的表，日志所有登录用户都读得到；这张表却限制了谁能读     | 看[下面](#限制了谁能读的表)                                                  |
| `public.todos.color: the table is empty or at the default in 2 rows where devices last wrote something else, for example id …`                   | 设备先推了这一列，表里当时没有，列是后来才加的                   | 看[下面](#后来才加的列)                                                      |
| `public.todos.code: cannot be filled from the change log, duplicate key value violates unique constraint …`                                      | 点名要填的值，表上的约束不让填                                   | 改好跟它撞上的行，或者不点这一列                                             |
| `public.notes.size: named in rx.change_log_fill, but the change log values of 1 rows do not fit the column, for example id …`                    | 点名的列，日志里有几行的值放不下：例如整数列，日志里写的是文字   | 留着点名，再加上下面的确认：放得下的照填，放不下的留空                       |
| `public.todos.kind: cannot be filled with the declared default, new row for relation … violates check constraint …`                              | 空着的行要填声明的默认值，表上的约束不让填                       | 在实体上改默认值，重新生成补齐脚本；或者自己填好                             |
| `public.todos.colour: named in rx.change_log_fill, but there is nothing to fill`                                                                 | 点名的列写错了名字，或者没有要填的                               | 改对名字，或者去掉这一个                                                     |
| `public.old_notes: registered as public."Note" like public.notes, only the rows of public.notes go into the rebuilt change log`                  | 两张表登记成了同一个实体                                         | 核对登记。该同步的确实是后面那一张，就确认                                   |
| `public."Draft": the change log has this entity, no table is registered for it`                                                                  | 没用补齐脚本：日志里有的实体，表没登记                           | 用补齐脚本；应用不再要它的，确认                                             |
| `public.todos.size: the change log has values for it, the table has no such column`、`public.todos.meta: devices write JSON, the column is text` | 没用补齐脚本：表缺列，或者 JSON 存成了文本                       | 用补齐脚本；应用不再要这一列的，确认                                         |

前三种来自补齐脚本，它还会检查别的几样，见 [`@aiao/supabase-sql` 的说明](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md#什么情况会停下来)。其余来自重做日志那一份：逐行看过、照数据库里现在的样子就行的，在第一个 `-f` 前面加一句确认，整条再跑：

```bash
  -c "SET rx.change_log_confirmed = 'on'" \
```

有三种确认了也不放行，要先改好：必填的列空着（两份脚本都会报），要填的值表上的约束不让填，点了名却没有要填的。

#### 限制了谁能读的表

没有[授权分区](../adapters/supabase.md#按授权分区同步)的表，日志所有登录用户都读得到，重做会把这张表的每一行写进去。确认之前，先看日志表上有没有同样的限制：

```sql
SELECT polname, pg_get_expr(polqual, polrelid)
FROM pg_policy
WHERE polrelid = 'public.rx_change'::regclass AND polcmd IN ('r', '*') AND NOT polpermissive;
```

- 有一条 `AS RESTRICTIVE` 的读取策略管着这张表，才能确认。报错的那一行后面也会列出这些策略的名字：`except for what these policies on rx_change hold back: …`。
- 没有，就不要确认。给这张表[声明分区](../adapters/supabase.md#声明业务表分区)，或者先在日志表上加一条同样的限制。声明分区的，分区列、策略和登记都写进这条命令的覆盖脚本，跟升级一起做。不要先在旧库上单独声明：旧版的登记会删掉这张表以前的日志，只留在日志里的值就填不回来了。
- 本来就让所有登录用户读、只是策略没写成 `true` 的表，可以直接确认。

#### 后来才加的列

设备先推了新属性，表里当时没有这一列，值只留在日志和设备上；后来加的列是空的，或者是默认值。留哪一个由你定：

- 要设备写过的值，在第一个 `-f` 前面点名，名字照报错里印的抄。脚本只填列出来的那些行，不触发业务表的触发器，不动更新时间：

  ```bash
    -c "SET rx.change_log_fill = 'public.todos.color, public.todos.size'" \
  ```

- 数据库里的就是对的，照上面那一句确认。两句可以一起写：点了名的填设备写的值，其余的照数据库。答过的列以后不再问。

默认值每次都不一样的列（`gen_random_uuid()`、序列、自增）不问，照数据库的：看不出表里的值是默认的，还是谁写的。

填进去的是设备当时推的值，没经过策略和触发器。管着权限的列（角色、归属、是否公开），先核对再点名。

## 要停多久

- 从执行到提交，`public` 里的表读和写都等着；在 Supabase 上，登录、刷新令牌、上传文件也等着。小库一两秒，旧日志每一万条大约三四秒，机器快慢、表的宽窄会差几倍，以副本上量到的为准。
- 那一刻正在跑的推送，由客户端自动再推一遍。拉取可能报错一次（`42P13`），等得太久的请求按各自的时限报超时（Supabase 默认八秒）。下一轮同步都会补上，不丢东西。
- 一直有人占着表（没结束的事务、长查询、正在备份），等满一分钟就停下来：`rx: other sessions kept using the tables for a whole minute, nothing was changed`。什么都没改，结束那个会话再跑一遍。
- 从 0.0.29 及更早的版本升级，或者退回旧版，第一份脚本不先锁表，碰上正在推送可能报 `deadlock detected` 或 `lock timeout`。同样什么都没改，再跑一遍。

## 每台设备会看到什么

- 不用重新登录，也不用清空本机数据。远端身份不变，设备不会停下来等应用确认。
- 没有分区的表，升级后第一次拉取会整份重新下载一次，撤销记录清空一次。没推的修改留着，按编辑时间比先后。
- 按授权分区同步的表不重新下载，只收到两种行：跟数据库对不上的；登记之前就在表里、一直没有日志的。早先给这种表加过列的，那时就在的行也算对不上：加上的值没有日志。
- 升级后要先拉再推。`sync()` 本来就是这样；只调用 `push()` 的应用，先拉一次。

## 现有客户端配新脚本

0.0.31 至 0.1.0 的客户端不用改代码，下面几处和以前不同：

| 情形                                 | 升级之后                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------- |
| 数据库改过设备推的值                 | 改过的值会回到推送的那台设备，下次拉取时收到。只有创建时间、更新时间不同的不算                |
| 触发器丢掉了新建，或者把修改改回原样 | 报被拒，`reason` 是 `denied`；本地那条换回数据库里的，数据库里没有就删掉。以前报成功          |
| 表没登记同步，或者给了服务端没有的列 | 整批拒绝（`RX002`）：这张表和引用它的表推不上去。修改留在设备上，处理好之后自动接着推         |
| 新建的编号是大写的 uuid              | 同样整批拒绝，要在设备上删掉这条重建。对已有记录的修改和删除不受影响                          |
| 数据库里有、实体里没声明的列         | 新建时由数据库填默认值。以前存成空的                                                          |
| 离线时把同一条记录改了几次           | 历史只留一条：改之前和改之后。以前一次一条                                                    |
| 按条件同步，删掉的记录早已不符合条件 | 设备也收到这条删除，不带内容。以前收不到，那条会一直留在设备上，还可能让它从此拉不动          |
| 0.0.31 的 `sync()` 碰上整批拒绝      | 不抛错，原因在返回值的 `pushResult.failures` 里；单独调用 `push()` 时在返回值的 `failures` 里 |

自己写了 `conflictResolver` 的应用，会多碰到一种[冲突](../collaboration/sync.md#冲突解决)：设备刚推的记录被数据库改了值，用户接着又改了同一条。选「以远端为准」会丢掉接着改的那次，要按编辑时间比。

## 已知限制

- **升级之前就离线的设备**，这期间如果两条记录互换过唯一值，或者子记录把唯一值让给了父记录，回来之后可能拉不动，要清空本机数据重新下载。清空之前先单独调用一次 `push()`：拉取一失败，`sync()` 就不往上推，没推的修改会跟着丢。升级之前也是这样；已经同步到最新的设备和新设备不受影响。
- **用大写 uuid 建过的记录**，升级那一刻设备手里还有没推的修改或删除：那台设备上会多出一条旧的，要清空本机数据重新下载。按授权分区同步的表，建它的那台设备还收不到别人后来的修改和删除，也要这样做。
- **推送之后答复丢了、应用又重启过的设备**：数据库自己填的值、别人后来对同一列的修改，要等那一列下次被改才到。
- **停在非主线分支上的设备**，升级后第一次同步，分支里改过的记录会先显示主线的值，切换一次分支就恢复。分支的修改不丢。
- **按条件同步、升级那一刻还没拉到最新的设备**，不知道某条记录已经不符合条件，会留着旧的那条。
- **按条件同步，记录离开条件之后又改了名、换了上级**，设备不知道。它原来的名字给了别的记录，或者原来的上级删掉了，那台设备会拉不动，处理办法见[清理过期数据](../collaboration/sync.md#清理过期数据)。升级之前也是这样。
- **按授权分区同步的表，登记同步之前就有、后来停着触发器删掉的行**：数据库里没有痕迹，原来的设备上会一直留着，要清空本机数据重新下载。
- **停着同步触发器改过的数据**：没有分区的表，把整条命令再跑一遍就补上。按授权分区同步的表，日志不带内容，要跟[远端变更历史](../adapters/supabase.md#远端变更历史)比，有四种看不出来：那一行的历史清理过；它的日志是升级时补的，之后没再正常改过；升级之后用 `TRUNCATE rx_change` 重置过远端，那一行之后没再正常改过；表是升级之后才登记的，停着触发器导入的行，没跑这条命令就又正常改过。导入数据不要停同步触发器，停过的，导完马上把整条命令跑一遍。
- **清理过旧日志或旧历史的库**：设备写过、那时服务器上还没有这一列的值，脚本可能找不到。补上的列是空的，设备手里仍是自己写的值。
- **`date`、`time` 类型的列**：日志照数据库的写法（`2026-01-01`、`10:00:00`）。实体上是 `PropertyType.date` 的属性建成了 `date` 列的，别的 SQLite 设备拉到的是这种写法，按完整时间做等值查询查不到；把列改成 `timestamptz`。
- **PostgreSQL 的分区表**（`PARTITION BY`），各个分块里有重复的 `id`：重做日志会整批退回，先处理重复。

## 退回旧版

升级之后发现有问题，可以先退回旧版顶一阵。取旧版本标签里的三份脚本，加上新版的退回脚本，一个事务：

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
  -f path/to/previous/docker/sql/02-rx-sync-functions.sql \
  -f path/to/previous/docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-overrides.sql \
  -f docker/sql/production/rx-change-log-downgrade.sql \
  -f path/to/previous/docker/sql/production/rx-change-grants.sql
```

- 从 0.0.29 及更早升上来的，取 0.0.30 到 0.0.33 里任何一版的脚本。0.0.29 的不能用：表名已经改过了。
- 日志一条不删，业务数据不动，设备接着原来的进度拉。
- 退回脚本要跑：旧版认不出升级之前推过的改动，不跑的话，设备重推会写第二遍。漏跑了，下次升级会自己把日志重做好。
- 有一种推送退回之后认不出来：升级之后推的，没有改到任何内容，答复又丢了。设备再推一次，会盖掉别人后来的修改。
- `rx_change_before_rebuild` 会改名留底，名字后面加上退回的时间。这一份也不要删，再升级时要从里面取值。
- 推送与日志回到旧版的行为，只适合短时间用。再升级时照样跑[升级命令](#升级命令)，日志会重新做一遍。
- 0.1.0 及更早的客户端，退回之后照旧同步。已经上线用之后的版本（会核对服务端版本的客户端，计划中）的，就不要退：按计划它连到旧脚本会拒绝同步。

## 之后的客户端（计划中）

下面几样不在 0.1.0 里，放在之后的版本，哪一版还没定：

- 连接时读 `rx_server_protocol()` 的 `changeWriter` 与 `pushLog`，缺一个就拒绝同步，说出哪一份脚本过旧。没推的修改留在本地。
- 数据库改过的值，推送的设备在同一次同步里就拿到。
- 升级时离线、手里的旧数据存不下新日志的设备，自己处理好，不用清空本机数据。
- 新建已经推上去、答复丢了，用户又在本机删掉它：把删除推上去，服务器和别的设备上也删掉。

## 参考

- [Supabase 适配器 · 生产部署](../adapters/supabase.md#生产部署)
- [Supabase 推送回执迁移](/migration/supabase-push-receipts.md)
- [需求故事 US-250](https://github.com/aiao-io/aiao/blob/main/requirements/stories/adapter/US-250-server-written-change-log.md)
