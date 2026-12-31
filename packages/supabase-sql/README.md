# @aiao/supabase-sql

参数化的 Supabase SQL 模板（Node 端，零依赖）。五套已在产品里验证过的数据库设计按参数渲染成迁移 SQL，由使用方提交进自己的迁移目录；每套模板都在干净的 Supabase 兼容 PostgreSQL 上验收过，换掉表名、函数名、作用域键与策略之后同一套用例照样通过。第六套读应用的实体定义，升级旧库时把服务端的表补齐，见[照实体定义补齐旧库](#照实体定义补齐旧库)。

| 模板            | 导出                                     | 口径                                                                                                                                              |
| --------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `caller-grants` | `callerGrantsSql`                        | 成员表（六项权限）、`rx_caller_grants()` 一个作用域一行、`authenticated` 执行、只按成员表裁决、撤权即时生效；`rx_caller_scopes(text)` 供 RLS 使用 |
| `members`       | `membersSql`                             | 成员命令：列成员、改权限（给空即移出）、退出；授予不超出授予者自己的权限、不能调整权限更多的成员、有效成员必须有 read、至少留一名 manage、代次    |
| `audit-archive` | `auditArchiveSql`、`auditArchiveCronSql` | 热表只插不删；`archive_audit()` 按天数或保留条数分批移入归档，重复与重叠执行不产生重复事件；合并只读投影；pg_cron 调度脚本                        |
| `invitations`   | `invitationsSql`                         | 令牌只存摘要；已验证的目标邮箱才能预览、接受与拒绝；接受原子消费、重复接受返回原结果；重发换令牌、旧链接失效；撤回与拒绝                          |
| `quota`         | `quotaSql`                               | 限额覆盖值 + 用量列（可加成员份额）；计量函数用一条条件 UPDATE 同时检查与扣减，并发请求不可超额                                                   |
| `entity-tables` | `entityTablesSql`                        | 照应用的实体定义补齐服务端的表：登记同步、加列并从变更日志填值、把存成文本的 JSON 改成 `jsonb`；没建的表一次列全再报错；再跑一次什么都不变        |

## 安装

```bash
pnpm add -D @aiao/supabase-sql
```

## 生成迁移

模板只在生成期使用：写一个小脚本按参数渲染，把输出写进迁移目录，结果随迁移一起评审、提交。

```ts
import { writeFile } from 'node:fs/promises';
import { callerGrantsSql, invitationsSql } from '@aiao/supabase-sql';

const members = { table: 'team_private.members', partition: ['team_id'] };

await writeFile(
  'supabase/migrations/202612180001_team_grants.sql',
  callerGrantsSql({ members, scope: 'team:{team_id}', header: ['由 @aiao/supabase-sql 生成，不要手改'] })
);
await writeFile(
  'supabase/migrations/202612180002_team_invitations.sql',
  invitationsSql({
    members,
    invitationsTable: 'team_private.invitations',
    partitionTable: { table: 'team_private.teams', titleColumn: 'name', titleKey: 'team' }
  })
);
```

前五套的渲染函数都接受 `parts`（只输出其中几部分，例如已有成员表时只要 `['grants']`；授权函数归应用、只要成员表与作用域时取 `['members-table', 'scopes']`，作用域函数前加一句 `SET LOCAL check_function_bodies = off`，授权函数可以晚于它装）、`transaction`（默认包一层 `BEGIN` / `COMMIT`）与 `header`（文件开头的注释行）。参数里的表名与函数名必须带 schema、只用小写字母数字下划线；不合规时抛 `SqlTemplateError`，不会生成半截 SQL。

### 作用域键与成员表

授权快照、邀请与配额共用一份成员表形状：分区列（文本）、`user_id`、`email`、`permissions text[]`、`generation`、`active`、生成列 `can_read`（启用且带 `read`）与 `seq`。作用域键按模式拼出，花括号里是分区列：

```ts
callerGrantsSql({
  members: { table: 'org.people', partition: ['org_id', 'unit_id'] },
  scope: 'org:{org_id}/unit:{unit_id}'
});
// SELECT 'org:' || m.org_id || '/unit:' || m.unit_id AS scope, m.permissions …
```

RLS 策略经 `rx_caller_scopes(权限)` 读同一份快照：

```sql
CREATE POLICY notes_write ON app.notes FOR INSERT TO authenticated
  WITH CHECK (('team:' || team_id) = ANY ((SELECT public.rx_caller_scopes('edit'))::text[]));
```

### 成员命令

成员命令模板与授权快照模板共用成员表，规则与平台参考实现 [`@aiao/rx-plugin-team`](../rx-plugin-team/README.md) 的成员命令相同；作用域键前缀随 `scope`，参考实现是 `team:`，`dev-rx-supabase` 演示按 `tenant:` 生成：

```ts
membersSql({
  members: { table: 'public.demo_tenant_members', partition: ['tenant_id'] },
  // 命令先锁分区表的行；键列与分区列不同名时按顺序给出
  partitionTable: { table: 'public.demo_tenants', columns: ['id'] },
  scope: 'tenant:{tenant_id}',
  verifiedEmail: false,
  functions: {
    list: 'demo_private.tenant_member_list',
    setPermissions: 'demo_private.tenant_set_permissions',
    leave: 'demo_private.tenant_leave'
  }
});
// SELECT demo_private.tenant_set_permissions('xinghe', '<user id>', ARRAY['read', 'edit'], 3)  -- 最后一个是预期的代次
```

改权限带预期的代次，过期报 `conflict`；失败以异常报出，消息是固定的错误码：`forbidden`、`invalid`、`conflict`、`state`、`not_found`。`verifiedEmail`（默认 true）要求改权限的调用者邮箱已验证；列成员按授权快照判读权限，与 `callerGrantsSql` 的同名参数一起决定是否核邮箱。

### 审计归档

```ts
auditArchiveSql({
  hotTable: 'public.audit_events',
  partition: { table: 'team_private.teams', columns: ['team_id'] },
  columns: [
    { name: 'actor_id', type: 'text' },
    { name: 'action', type: 'text' },
    { name: 'details', type: 'jsonb' },
    { name: 'created_at', type: 'timestamptz' },
    { name: 'seq', type: 'bigint' }
  ],
  writerRoles: ['service_role'],
  projection: { view: 'public.audit_all', scope: 'team:{team_id}' }
});
auditArchiveCronSql({
  archiveFunction: 'public.archive_audit',
  jobName: 'archive-audit',
  schedule: '*/10 * * * *',
  olderThan: '90 days'
});
```

归档函数 `archive_audit(p_older_than interval, p_keep_latest integer, p_batch integer)` 只给迁移所有者；调用方反复调用直到返回值小于 `p_batch`，pg_cron 调度每次只移一批。

投影是 `security_barrier` 视图：热表与归档表先在子查询里合并，作用域在外层判定一次，可能泄露内容的筛选条件只在读者可读的行上求值；键列的等值筛选与序号列的范围筛选照样走两张表的索引。

**从 0.0.31 升级：** 0.0.31 生成的投影在 `UNION ALL` 的两支里各判一次作用域。PostgreSQL 会展平这种视图，把读者的筛选条件推到作用域判定之前，`security_barrier` 不起作用：没有权限的登录用户读不到行，但能用会报错的筛选条件（例如以反斜杠结尾的 `LIKE` 模式）逐段猜出看不到的事件内容。用过 `projection` 部分的库，升级后要重新生成 SQL，并作为一份新迁移执行；只补投影时用 `parts: ['projection']`。视图的列、类型与授权不变，`CREATE OR REPLACE VIEW` 直接替换旧视图。

### 邀请

`tokenArgument: 'token'`（默认）时，预览、接受与拒绝收链接里的原始令牌，摘要在函数里算；创建与重发由数据库生成令牌，只在返回值里出现一次。命令失败以异常报出，消息是固定的错误码：`forbidden`、`invalid`、`exists`、`conflict`、`state`、`not_found`、`declined`、`voided`、`expired`。身份不满足（邮箱未验证、不是目标邮箱、令牌不对）一律 `forbidden`，不消耗邀请。

应用另有准入判断（例如账号停用）时，用 `previewGate` 给出判断函数的名字（带 schema，返回 `boolean`）：预览把成员表的分区列按顺序以 `text` 传给它，例如 `app.preview_admitted(p_team_id)`，它不答 `true` 时预览返回空，与身份不满足一样。预览以定义者的权限执行，这个函数不必授给客户端。它只管预览，创建、接受与拒绝的准入由应用自己加。

### 配额

```ts
quotaSql({
  limitsTable: 'team_private.quota_limits',
  usageTable: 'team_private.quota_usage',
  partition: ['team_id'],
  metrics: [{ usage: 'storage_bytes', limit: 'quota_storage' }],
  meterRoles: ['service_role']
});
// SELECT team_private.consume_quota('t1', 4096, NULL)  -- 第三个参数是部署级默认限额
```

### 照实体定义补齐旧库

升级服务端时，旧库的表不一定跟得上应用的实体定义：有的没登记同步，有的缺列，有的把 JSON 存成了文本，有的必填的列允许为空。新版服务端遇到没登记的表、表里没有的列，会拒绝这张表的推送（`RX002`）。`entityTablesSql` 读实体定义，生成一份把它们补齐的 SQL，跟着升级一起跑完，不用再手工补。

#### 生成

```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { getEntityMetadata, SyncType } from '@aiao/rx';
import { entityTablesSql } from '@aiao/supabase-sql';
import { Project, Tag, Todo } from '../src/entities';

await mkdir('supabase/upgrade', { recursive: true });
await writeFile(
  'supabase/upgrade/entity-tables.sql',
  entityTablesSql({
    entities: [Project, Tag, Todo].map(getEntityMetadata),
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: 'supabase' } },
    header: ['由 @aiao/supabase-sql 生成，不要手改']
  })
);
```

- `entities`：应用的全部实体，不同步的也传。外键列的类型要看对方的主键，多对多的中间表由两端的关系推出来，不用另外传。
- `sync`、`syncOverrides`：与 `new AiaoRx()` 里写的一样，`syncOverrides` 里的实体类换成 `getEntityMetadata(实体类)`。只补走变更日志的实体（`full`、`filter`）；只存本机的、查询缓存和只读远端的都不动。
- 有的插件自己会加实体（例如图的边表），只有实例里才有：先 `rx.init()`，再传 `rx.config.entities.map(getEntityMetadata)`。
- `notify`（默认 true）：末尾通知 PostgREST 重新加载结构缓存。
- `parts` 与 `transaction` 不适用：升级命令把几份脚本放在一个事务里，这一份自己不开事务。

实体类用了装饰器，Node 不能直接执行这样的 TypeScript，这个脚本要经会编译装饰器的工具跑（例如 `tsx`）。实体改过之后重新生成，不要手改输出。

#### 放在升级命令的哪一步

放在平台的 `02`、`04` 与应用自己的脚本之后、重建日志之前，用这些表的所有者账号执行。平台的脚本在仓库的 `docker/sql/`，在仓库根执行。先后次序、要停多久、怎么退回，见[升级 Supabase 服务端到 0.1.0](https://docs.aiao.io/docs/migration/supabase-server-change-log)。

```bash
# rx-rename-upgrade.sql 只有 0.0.30 之前装的库才要；your-overrides.sql 是应用自己的脚本，里面不能有 BEGIN / COMMIT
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

次序不能换：登记用的函数来自 `02`；重建日志照业务表写，要等列和值都补齐。先停写再跑：命令一开头就把 `public` 的表和同步的表全部锁住，到整条跑完才放开，这段时间读写都等着。

开头那句关掉这次连接的语句时限：填值和重建日志各是一整条语句，表大时要跑几分钟，Supabase 托管库的账号默认有时限。

每做一件报一行，已经齐了的不报，再跑一次一行也没有：

```text
NOTICE:  rx: added public.todos.note as varchar, 2 of 3 rows filled from the change log
NOTICE:  rx: added public.todos."projectId" as uuid, 1 of 3 rows filled from the change log
NOTICE:  rx: changed public.todos.extra from text to jsonb
NOTICE:  rx: public.todos.done now has the default 'false'::boolean
NOTICE:  rx: public.todos."projectId" now references public.projects (id) ON DELETE SET NULL
NOTICE:  rx: registered public.tags as Tag
```

- 加的列都允许为空：旧版应用推上来的行可能没有这一列。类型与 PGlite 适配器在设备上建表用的一致，声明了默认值的带上默认值；`createdAt`、`updatedAt` 带 `now()`。默认值写成函数的，每次算出来的不一样，当作没有声明。
- 旧日志里有值的，填每条记录最后的那个；没有值的，取声明的默认值。填值不触发业务表的触发器，不动更新时间，也不写日志。外键指着的那一行已经不在的不填：设备存不下指向空处的行。
- 加上的外键列照声明的关系建外键（`onDelete`），以后对方那一行删掉，数据库和设备上的结果才一样。建不了的报一行原因，接着做。不建索引：大表上常按它查的，自己建。
- 应用要求必填、表里却允许为空又没有默认值的列，带上声明的默认值。已经空着的行，由后面重建日志那一步填上，照样不动更新时间。
- 早先建的多对多中间表没有 `id`，照两端的编号推出来，与设备算的是同一个。这一项要用 `extensions` 里的 `uuid-ossp`，Supabase 默认就有。
- 多出来的列、别的类型不一致，都不动。原来就有的列，里面的值也不动：加列之前设备推过的值还在旧日志里的，由后面重建日志那一步列出来问要不要。
- 这一份漏在命令外面，或者几个应用先后升级的，把它加进命令，整条再跑一遍就补上；只补跑这一份不行，日志要跟着重建。升级之后自己登记过表、加过列、改过列名的，也是整条再跑一遍。

#### 什么情况会停下来

先把每一行试着换算一遍，有问题就一次列全再报错，什么都不改。处理完，把整条升级命令重跑一遍。

| 报错里的这一行                                                                                                            | 原因                                                                                | 怎么处理                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public.invoices (Invoice): no such table`                                                                                | 服务器上没有这张表                                                                  | 先建表，写好谁能读、谁能写；这要人定，脚本不代建                                                                                                                                                   |
| `public.legacy (Legacy): no "id" column`                                                                                  | 同步靠 `id` 认行                                                                    | 给表加上 `id` 主键                                                                                                                                                                                 |
| `public.todos: authenticated has privileges on single columns only, add these columns and grant them first: note varchar` | 登录用户只能按列读写这张表，新列给不给要人定                                        | 在自己的脚本里（命令里的 `your-overrides.sql`）照列出的类型加上列（`ADD COLUMN IF NOT EXISTS`，这份脚本以后还要再跑）、写好授权，或者改成授权整张表                                                |
| `public.todos.extra: 2 of 3 rows are not JSON, for example id …`                                                          | 要改成 `jsonb` 的列里有不是 JSON 的行                                               | 改正这几行，或者清成空                                                                                                                                                                             |
| `public.todos.extra: the default is not JSON`                                                                             | 这一列的默认值不是 JSON                                                             | 改正或去掉默认值                                                                                                                                                                                   |
| `public.todos.prio: a logged value does not fit integer, …`                                                               | 设备写过的值，实体声明的类型装不下                                                  | 改实体的声明再重新生成；或者自己先加上这一列、填好值，脚本就不再动它                                                                                                                               |
| `public.todos.kind: required by the application, 2 of 3 rows have no value, for example id …`                             | 应用要求必填，又没声明默认值，加上的列有的行没有值可填：设备存不下这样的行          | 在实体上声明默认值再重新生成；或者自己先加上这一列、填好值；不要的行就删掉。外键指着的那一行已经不在的，说的是 `the value of 2 of 3 rows is missing or points to a row that is gone`，处理办法一样 |
| `public.todos.price: declared as double precision, devices cannot read it from a money column`                            | 表里的类型写进日志以后设备读不了：布尔列声明成了别的，金额列（`money`）声明成了数字 | 改表里的类型，或者改实体的声明                                                                                                                                                                     |
| `public.memos: inherits from public.papers, change these columns yourself first: data jsonb, level integer`               | 这张表用 `INHERITS` 继承了别的表，继承来的列单独改不了                              | 自己在上级那张表上加列、改类型，再跑                                                                                                                                                               |
| `public.tasks: declared as Todo, another script of this command declares it as Task`                                      | 几个应用把同一张表声明成了不同的实体，一张表只能登记成一个                          | 各应用用同一个实体名                                                                                                                                                                               |
| `public.todos: view public.todo_list uses extra, which becomes jsonb`                                                     | 要改成 `jsonb` 的列还被视图、策略、触发器的条件、生成列这些用着，PostgreSQL 不让改  | 另写一份脚本先删掉它，排在这一份前面，在同一条命令的末尾再建回来；这两步只做这一次，不要写进 `your-overrides.sql`。脚本不代建：原来授给谁、谁拥有，只有你知道                                      |
| `public.todos: constraint … does not work once extra is jsonb, …`                                                         | 用着这一列的约束或索引，改成 `jsonb` 以后建不起来                                   | 同上，建回来时照 `jsonb` 的写法                                                                                                                                                                    |

后面重建日志那一步另有自己的检查，见[停下来的几种情况](https://docs.aiao.io/docs/migration/supabase-server-change-log#停下来的几种情况)。

生成时就能看出来的问题，`entityTablesSql` 直接抛 `SqlTemplateError`：没有要同步的实体、关系的另一端没传进来、属性类型或 `onDelete` 不认识、两个实体用同一张表、名字超过 63 字节。

## 占位符约定

模板在包内 `templates/*.sql`，`readTemplate(name)` 读原文，`renderTemplate(source, values)` 渲染：

- `{{名称}}` 换成同名的字符串取值（由渲染函数从参数算出：标识符已校验、字面量已转义）；
- 独占一行的 `-- {{#名称}}` … `-- {{/名称}}` 在取值为 `true` 时保留，`-- {{^名称}}` … `-- {{/名称}}` 在 `false` 时保留；可以嵌套，标记行不进输出；
- 没有取值的占位符、类型不对的取值与没闭合的块一律报错，输出里不会留下 `{{`。

## 验收

`pnpm nx run supabase-sql:test-postgres` 起两个一次性 `supabase/postgres` 容器（与 Supabase 项目同一镜像：`authenticated` / `anon` 角色、`auth.uid()`、pg_cron），前置脚本只补 GoTrue 维护的 `auth.users.email_confirmed_at`，装五套模板后逐条断言；第二个容器用全部改名的参数（两个分区列、另一个 schema、换掉表名 / 函数名 / 作用域键 / 列名 / 令牌入参，成员命令锁的分区表键列另起名、不核邮箱）跑同一套用例。

`entity-tables` 不在这条命令里：它要先有平台自己的表。用例在包的测试里（`pnpm nx test supabase-sql`），用 PGlite 装上仓库的 `docker/sql` 后真跑生成的 SQL。
