# @aiao/supabase-sql

参数化的 Supabase SQL 模板（Node 端，零依赖）。五套已在产品里验证过的数据库设计按参数渲染成迁移 SQL，由使用方提交进自己的迁移目录；每套模板都在干净的 Supabase 兼容 PostgreSQL 上验收过，换掉表名、函数名、作用域键与策略之后同一套用例照样通过。

| 模板            | 导出                                     | 口径                                                                                                                                              |
| --------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `caller-grants` | `callerGrantsSql`                        | 成员表（六项权限）、`rx_caller_grants()` 一个作用域一行、`authenticated` 执行、只按成员表裁决、撤权即时生效；`rx_caller_scopes(text)` 供 RLS 使用 |
| `members`       | `membersSql`                             | 成员命令：列成员、改权限（给空即移出）、退出；授予不超出授予者自己的权限、不能调整权限更多的成员、有效成员必须有 read、至少留一名 manage、代次    |
| `audit-archive` | `auditArchiveSql`、`auditArchiveCronSql` | 热表只插不删；`archive_audit()` 按天数或保留条数分批移入归档，重复与重叠执行不产生重复事件；合并只读投影；pg_cron 调度脚本                        |
| `invitations`   | `invitationsSql`                         | 令牌只存摘要；已验证的目标邮箱才能预览、接受与拒绝；接受原子消费、重复接受返回原结果；重发换令牌、旧链接失效；撤回与拒绝                          |
| `quota`         | `quotaSql`                               | 限额覆盖值 + 用量列（可加成员份额）；计量函数用一条条件 UPDATE 同时检查与扣减，并发请求不可超额                                                   |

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

每个渲染函数都接受 `parts`（只输出其中几部分，例如已有成员表时只要 `['grants']`；授权函数归应用、只要成员表与作用域时取 `['members-table', 'scopes']`，作用域函数前加一句 `SET LOCAL check_function_bodies = off`，授权函数可以晚于它装）、`transaction`（默认包一层 `BEGIN` / `COMMIT`）与 `header`（文件开头的注释行）。参数里的表名与函数名必须带 schema、只用小写字母数字下划线；不合规时抛 `SqlTemplateError`，不会生成半截 SQL。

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

## 占位符约定

模板在包内 `templates/*.sql`，`readTemplate(name)` 读原文，`renderTemplate(source, values)` 渲染：

- `{{名称}}` 换成同名的字符串取值（由渲染函数从参数算出：标识符已校验、字面量已转义）；
- 独占一行的 `-- {{#名称}}` … `-- {{/名称}}` 在取值为 `true` 时保留，`-- {{^名称}}` … `-- {{/名称}}` 在 `false` 时保留；可以嵌套，标记行不进输出；
- 没有取值的占位符、类型不对的取值与没闭合的块一律报错，输出里不会留下 `{{`。

## 验收

`pnpm nx run supabase-sql:test-postgres` 起两个一次性 `supabase/postgres` 容器（与 Supabase 项目同一镜像：`authenticated` / `anon` 角色、`auth.uid()`、pg_cron），前置脚本只补 GoTrue 维护的 `auth.users.email_confirmed_at`，装五套模板后逐条断言；第二个容器用全部改名的参数（两个分区列、另一个 schema、换掉表名 / 函数名 / 作用域键 / 列名 / 令牌入参，成员命令锁的分区表键列另起名、不核邮箱）跑同一套用例。
