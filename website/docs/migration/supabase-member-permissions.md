# Supabase 成员权限

> 0.0.30 起服务端对象改名为 `rx_*`（表、函数、触发器与 Realtime 频道），本页按改名之前的 `rxdb_*` 书写。还没改名的库直接按[落盘与跨进程标识符改名](/migration/persisted-identifiers.md)的整批命令升级，它已包含本页的服务端变更；已改名或新装的库把本页的 `rxdb_` 读作 `rx_`。只部署了授权函数的库同样先改名，见那一页的「只部署了授权函数的库」。

US-234 在远端加了两个函数，说明调用者在各作用域上有哪些成员权限：`rxdb_caller_grants()` 一个作用域一行，`rxdb_caller_scopes(p_permission)` 列出带有某项权限的作用域键。业务表的写策略与远端变更历史的判定都可以经它们读同一份授权，同一个租户里就能分出管理员（能改）与员工（只能看）。用法见 <a href="/docs/adapters/supabase#配置成员权限">Supabase 适配器的配置成员权限</a>。

平台默认不改变任何人能做的事：anon 没有作用域，登录用户只在自己的 `user:<auth.uid()>` 上有 `read + edit`。同步日志、读授权（`rxdb_caller_buckets()`）与已有的写策略都不变，已有客户端不升级也照常同步。

## 变化

| 对象                                          | 变化                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `rxdb_caller_grants()`（04）                  | 新函数，返回 `scope text, permissions text[]`；部署方按自己的成员表 `CREATE OR REPLACE` 覆盖 |
| `rxdb_caller_scopes(p_permission text)`（04） | 新函数，读 `rxdb_caller_grants()`，返回带有这项权限的作用域键数组；写在 RLS 里按语句求值一次 |
| 生产权限脚本                                  | 两个新函数收回 `PUBLIC`，授给 `anon`、`authenticated` 与 `service_role`；anon 调用得到空结果 |

## 升级

### 1. 更新服务端 SQL

04 与生产权限脚本在同一个事务里执行，任一步失败整批回滚。04 每次执行都会把 `rxdb_caller_can_edit` 恢复成平台默认（远端变更历史的判定，见<a href="/docs/adapters/supabase#按自己的权限模型判定">按自己的权限模型判定</a>），覆盖过它的部署把自己的覆盖放在生产权限脚本之前：

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-caller-can-edit.sql \
  -f docker/sql/production/rx-change-grants.sql
```

只做这一步就够了：平台默认的授权与现有的写策略、历史判定都对得上，没有人多出或少了权限。使用 Supabase SQL Editor 时，把 `BEGIN;`、几份文件的完整内容和 `COMMIT;` 放在**同一次执行**中。

### 2. 按成员权限区分管理员与员工（可选）

要在同一个租户里分出管理员与员工，按顺序做三件事，放进同一个事务：

1. 成员表加权限列（取值限定在自己的权限集合里，缺省只读），覆盖 `rxdb_caller_grants()`，按成员行补上 `tenant:<租户 id>` 与它的权限；
2. 业务表的写策略从「是成员」改判「在该作用域有 `edit`」：`= ANY((SELECT public.rxdb_caller_scopes('edit'))::text[])`；
3. `rxdb_caller_can_edit` 的覆盖同样改判 `edit`，员工看不到远端变更历史。

示例与成员表的列权限、改权限的 RPC 见<a href="/docs/adapters/supabase#配置成员权限">配置成员权限</a>。顺序不能反：写策略先改判 `edit`、覆盖还没装上时，`rxdb_caller_scopes('edit')` 只有调用者自己的 user 区，租户里的写入全部被拒，直到覆盖装上（不会放宽）。

加权限列的时候，已有成员一律拿到缺省权限。原来能改的成员要在同一个事务里补上 `edit`，否则升级之后他们的推送都会被拒：

```sql
UPDATE app.tenant_members SET permissions = ARRAY['read', 'edit', 'manage']::text[]
WHERE (user_id, tenant_id) IN (SELECT user_id, tenant_id FROM app.tenant_admins);  -- 换成你认定管理员的方式
```

降权立即生效：被降权的成员在本机还没推送的修改，推送时被拒（`42501`，回执为被拒），本机按远端对齐。

### 3. 客户端

不需要升级。要按权限显隐写入口的界面，在连接时、每次拉取与改了成员关系之后调一次 `supabase.rpc('rxdb_caller_grants')`；它只决定入口给不给，能不能写以服务端的 RLS 为准。

也可以把判定交给引擎：给实体声明作用域与所需权限（[按作用域的成员权限](/model-definition/permissions.md#scoped-member-permissions)），Supabase 适配器在连接时、同步每一轮进门时读 `rxdb_caller_grants()`，本机当场拒绝越权的写，界面可以订阅 `rxdb.grants.snapshot$`。这样的客户端要在第 1 步装好之后再上线：服务端没有 `rxdb_caller_grants()` 时，连接报 `SupabaseConfigError`（`The server has no public.rxdb_caller_grants() …`），按第 1 步部署之后重新连接即可。没有实体声明作用域的客户端不读这个函数，不受影响。

以后每次重新执行 04（例如别的升级），`rxdb_caller_grants()` 与 `rxdb_caller_can_edit` 都会回到平台默认：同第 1 步，把覆盖放进同一个事务、生产权限脚本之前。

## 只接身份与授权：最小安装

实例里没有实体经 Supabase 同步时（实体全部只存本地，共享数据由应用经自己的服务端命令改变，例如只经审核合并），适配器只为身份核对与授权快照连上 Supabase（US-238）：连接时只调 `rxdb_caller_grants()`，不做 RLS 自检、不订阅变更频道、不问分区，误调同步入口报 `SupabaseConfigError`。这样的项目不需要 01～04 与生产权限脚本，只装授权函数，自己的覆盖放在同一个事务里、文件之后：

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/production/rx-identity-grants-only.sql \
  -f path/to/your-caller-grants.sql
```

| 对象                                                                | 最小安装                                      | 完整安装         |
| ------------------------------------------------------------------- | --------------------------------------------- | ---------------- |
| `rxdb_caller_grants()`                                              | 需要：文件装上平台默认，按自己的成员表覆盖    | 04 装上平台默认  |
| `rxdb_caller_scopes(p_permission text)`                             | 随文件装上；业务表的写策略经它判权限          | 04               |
| 两个函数的执行权限                                                  | 随文件收回 `PUBLIC`，授给 anon、authenticated | 生产权限脚本     |
| 日志表 `rxdb_change`、分支表 `rxdb_branch`、远端身份 `rxdb_backend` | 不需要                                        | 01               |
| 拉取、推送与直写入口（`rxdb_pull_changes`、`rxdb_mutations` 等）    | 不需要：共享数据没有直写通道                  | 02、04           |
| 分区 `rxdb_caller_buckets()` 与变更频道的 `realtime.messages` 策略  | 不需要                                        | 02、生产权限脚本 |
| RLS 自检 `rxdb_check_rls(jsonb)`                                    | 不需要：没有要查的表                          | 04               |

文件里的两个函数与 04 逐字相同（`rx-adapter-supabase` 的 `identity-grants-only.spec.ts` 检查），以后改为经 Supabase 同步时按完整安装执行 01～04 与生产权限脚本即可：04 把它们重建成同一份平台默认，自己的覆盖照第 1 步放进同一个事务、生产权限脚本之前。

### 从自己的成员表给出授权

函数以调用者身份执行（`SECURITY INVOKER`），成员表要让调用者读得到自己的那几行、读不到别人的。一个团队一个作用域键 `team:<团队 id>`：

```sql
CREATE TABLE IF NOT EXISTS public.team_members (
  team_id text NOT NULL,
  user_id uuid NOT NULL,
  -- 取值限定在自己的权限集合里，缺省只读
  permissions text[] NOT NULL DEFAULT ARRAY['read']::text[],
  PRIMARY KEY (team_id, user_id)
);
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS team_members_read_own ON public.team_members;
CREATE POLICY team_members_read_own ON public.team_members
  FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.team_members FROM anon, authenticated;
GRANT SELECT ON public.team_members TO authenticated;

CREATE OR REPLACE FUNCTION public.rxdb_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
  WHERE auth.uid() IS NOT NULL
  UNION ALL
  SELECT 'team:' || member.team_id, member.permissions
  FROM public.team_members AS member
  WHERE member.user_id = auth.uid()
  ORDER BY 1
$$;
```

成员与权限只经应用自己的服务端命令改（例如 `SECURITY DEFINER` 的邀请、改权限 RPC），客户端没有对成员表的写权限。`CREATE OR REPLACE` 保留函数原有的执行权限，不必再授一次。

### 客户端

实例照样配 Supabase 远端（授权快照的来源），实体各自声明只存本地。继承库级的 `SyncType.None` + 两端会被判成全量同步（让实体自己决定的默认），所以要在实体上或 `syncOverrides` 里显式写只存本地：

```ts
// 一个团队一个本地库：库里每一行都属于 team:<teamId>，实体上不必有团队列（整库一个作用域，US-039）
@Entity({
  name: 'TeamNote',
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' } },
  access: { scope: 'database' },
  permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class TeamNote extends EntityBase {}

const rxdb = new AiaoRx({
  dbName,
  identity: { scope: new URL(supabaseUrl).origin, subject: userId },
  access: { scope: `team:${teamId}` },
  entities: [TeamNote],
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});
```

`identity.scope` 要与适配器报告的项目 origin 逐字相同，带尾斜杠或路径段会被判成另一个身份，连接被拒。

上例按团队分库，实体取库级作用域（`access: { scope: 'database' }`），作用域键由实例的 `access.scope` 给出，与[从自己的成员表给出授权](#从自己的成员表给出授权)里的 `'team:' || member.team_id` 是同一个字符串，见[整库一个作用域](/model-definition/permissions.md#database-scope)。

经 Supabase 同步的实体指：生效配置带远端，同步类型会从远端拉取（`Full`、`Filter`、`QueryCache` 或只读远程）；两端都写却是 `SyncType.None` 的不算。实例里有一个这样的实体，适配器就按完整安装连接（自检、订阅变更频道与分区），服务端也要按完整安装部署。

复验：`pnpm nx run rx-adapter-supabase:test-identity-grants-only-stack` 起一个只装本文件的一次性栈，核对库里没有日志同步的对象，再跑只接身份与授权的真栈用例，最后删掉这个栈。

## 验证

以一个登录用户调 `rxdb_caller_grants()`，应得到自己的 `user:<auth.uid()>` 与 `{read,edit}`；覆盖之后还有所在租户的作用域与权限：

```sql
SELECT pg_catalog.set_config('request.jwt.claims', '{"sub":"<用户 id>","role":"authenticated"}', true);
SELECT * FROM public.rxdb_caller_grants();
SELECT public.rxdb_caller_scopes('edit');
```

在 SQL Editor 里以数据库属主身份执行、又没设 `request.jwt.claims` 时，`auth.uid()` 为空，两个函数都返回空结果。员工身份经 REST 新建本租户的行应得到 `42501`，修改、删除改到零行。
