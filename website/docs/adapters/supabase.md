# Supabase 适配器

`@aiao/rx-adapter-supabase` 提供了与 [Supabase](https://supabase.com/) 后端的集成能力，实现本地数据与云端数据库的双向同步、实时订阅和事务性批量操作。

:::warning bigint / binary 不支持远程同步
Supabase adapter 当前不支持 `PropertyType.bigint` 或 `PropertyType.binary` 的远程 CRUD、
push、pull、RPC 与 Realtime。实际绑定 Supabase remote 的实体包含这些字段时，`connect()`
会在网络请求前 fail-fast；绕过连接校验直接访问该远程 Repository 也会立即失败。

只使用本地 adapter 的 bigint/binary 实体可以与其他 Supabase 同步实体共存，不会阻止整个
数据库连接。
:::

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-adapter-supabase @supabase/supabase-js
```

## 核心概念

### 变更追踪

所有数据变更统一记录到 `AiaoRxChange` 表（而非按实体分表），每条记录包含：

- `namespace` / `entity` / `entityId` — 标识变更的实体
- `type` — `INSERT` / `UPDATE` / `DELETE`
- `patch` / `inversePatch` — 正向和反向补丁（用于撤销）
- `clientId` — 发起变更的客户端标识（用于过滤自身变更）
- `createdAt` / `updatedAt` — 推送写入的日志里，`createdAt` 是这条变更在本地的编辑时刻，`updatedAt` 是推送时刻。
  拉取方合并时拿 `createdAt` 去比本机待推变更的编辑时刻，两侧必须是同一种时间。
  普通编辑时刻收进 1970 年到服务器当前时间之间。重建被删父行的时间标记继续保留，见[重新建回去的行](../collaboration/sync.md#重新建回去的行)
- `columnTimes` — 只在远端。一次推送里改了几次的记录合成一条日志，这里记每一列最后改的时间；各列都是同一刻改的不写

### 同步游标

使用 `AiaoRxChange` 表的自增 `id` 作为同步游标（而非时间戳），避免同毫秒内多条变更导致的重复问题。

自增 `id` 在写入时分配、提交时才对其他会话可见。为了让游标不漏行，参考 SQL 给 `rx_change` 挂了语句级触发器
`rx_change_serialize_append`：每个写日志的事务先取同一把事务级咨询锁，持有到提交，于是后提交的变更一定拿到更大的 `id`。
没有这把锁时，先拿到 `id` 却晚提交的事务，会被已经越过它的拉取方永久漏掉，而且不报错。

同步的读请求要走主库，不要分到只读副本。在分支上拉取时，要分几次读当前分支与它的祖先分支，并要求后发的读取看得到先前读取看到过的提交；
读到落后的副本时，祖先分支上的变更可能被游标越过，同样不报错。

代价是写日志的事务从写第一条日志到提交这一段要排队：

- 推送在业务写完成之后才写日志，排队的只是尾段；一行都没改到的推送没有日志可写，不排队；
- 直写业务表的长事务会一直挡住推送，超过调用角色的 `statement_timeout` 时推送失败，下一轮同步重发；
- 直写的多语句事务与推送改到同一行时可能互锁，PostgreSQL 中止其中一个（SQLSTATE `40P01`），适配器的写入重试会重发被中止的推送。

游标只在同一个库里有效：库被推倒重建、或 `rx_change` 被 `TRUNCATE` 之后 `id` 从头计数，旧游标会越过新库的全部 `id`。
所以远端还有一个身份值：单行表 `rx_backend` 的 `id`，经 `rx_backend_id()` 读出（适配器的 `backendId()`）。
库重建时这张表跟着重建、生成新值，`TRUNCATE rx_change` 时触发器 `rx_change_rotate_backend_id` 换新值。
同步插件 `@aiao/rx-plugin-sync` 把它和游标存在一起，对不上就停止同步并报 `RemoteBackendMismatchError`，见[同步策略](../collaboration/sync.md#远端重置)。
批读（`rx_sync_exchange`）与推送（`rx_mutations` 的 `p_backend_id`）在请求里带上本地绑定的身份比对：服务端在 `rx_server_protocol()` 里声明了 `bucketExchange` 与 `pushBackendCheck` 时，按仓库拉取、不带仓库过滤的 `pull()` 与按仓库推送进门不再单独调 `rx_backend_id()`。
服务端还声明了 `mutationsReconcile` 时，条件推送（`pushRepository(…, { conditional: true })`）改调 `rx_mutations_reconcile`：远端在本机游标之后没有别的客户端的改动才写，写完在同一个事务里读回对账要的那一段，见[写入并读取](#写入并读取rx_mutations_reconcile)。

### QueryCache 模式

`fetchMetadata` 只拉取 `{id, updatedAt}` 做新鲜度比较，脏数据再通过 `findByIds` 拉取完整内容，减少 90%+ 的数据传输量。

这条策略下 Supabase 是唯一事实源：写走 `create` / `update` / `delete` 直连远端，成功后才更新本地缓存；
本地**不记 `AiaoRxChange`**，因此没有 push 阶段，也没有 undo/redo 与冲突解决。远端已删除的行在下一次
同步该 `where` 时从本地清除。配置与调用面见[同步策略 · QueryCache 快速入门](../collaboration/sync.md#querycache-快速入门)。

## 按授权分区同步

US-033 把授权和实体筛选拆成两层。业务表的 `rx_bucket` 由数据库生成，决定一行属于哪个授权区。`rx_caller_buckets()` 决定当前调用者能读取哪些区，实体的 `remote.filter()` 只能在这些区内继续缩小范围。

### 声明业务表分区

在业务表上添加生成列。表达式由应用定义，客户端只能写入参与计算的业务列，不能直接改写 `rx_bucket`。

```sql
CREATE TABLE public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visibility text NOT NULL,
  "tenantId" uuid,
  title text NOT NULL,
  "createdAt" timestamptz(3) DEFAULT now(),
  "updatedAt" timestamptz(3) DEFAULT now(),
  "createdBy" text,
  "updatedBy" text,
  rx_bucket text GENERATED ALWAYS AS (
    CASE
      WHEN visibility = 'public' THEN 'public'
      WHEN "tenantId" IS NOT NULL THEN 'tenant:' || "tenantId"::text
      ELSE 'private:unassigned'
    END
  ) STORED
);

SELECT public.rx_enable_sync_for_table('documents', 'public', 'Document');
CREATE INDEX documents_rx_bucket_id ON public.documents (rx_bucket, id);
```

**远端列名就是属性名**，驼峰名要加引号，外键列也一样（如 `"parentId"`）。属性与关系上的 `columnName` 只管本地库的列名，推送、查询与过滤都按属性名访问远端列。属性叫 `tenantId`、远端列却建成 `tenant_id` 时，新增和修改都整批拒绝：错误码 `RX002`，`reason` 是 `unknown_column`，报错说出表名和列名（见[推送报 RX002](#推送报-rx002)）；这一列的值是空的不算。主键列必须叫 `id`，实体的 `id` 属性也不要声明别的 `columnName`，它是上面规则的例外：推送固定用 `id` 列，直接查询、树查询、QueryCache、单条写入与删除，以及同步时按 id 读远端行，都按这个 `columnName` 找远端主键列；`saveMany` 与 `mutations` 遇到这样的实体直接抛 `SupabaseConfigError`。继承 `EntityBase` 的实体还要有 `"createdAt"`、`"updatedAt"`、`"createdBy"`、`"updatedBy"` 四列。

直写、`rx_mutations` 和触发器都会把变更记入对应区。一行从 `public` 换到租户区时，旧区日志先记一条删除，新区日志再记一条新增，两条都不带行内容；能读新区的客户端拉取时，从业务表取到当前行。这样失去授权的一方只会收到移除信号，不会从日志拿到新行内容。

### 配置 caller buckets

内置实现返回以下范围。

- `anon` 返回 `['public']`。
- 有用户身份的 `authenticated` 返回 `['public', 'user:<auth.uid()>']`。
- 租户区需要由应用根据成员关系追加，例如 `tenant:<tenant_id>`。

成员判断应放进 `SECURITY DEFINER` 函数，并固定 `search_path`。成员表至少建立 `(user_id, tenant_id)` 复合索引。策略中的 `auth.uid()` 用 `(SELECT auth.uid())` 包起来，让 PostgreSQL 可以把它按语句求值一次。

```sql
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE app.tenant_members (
  user_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  PRIMARY KEY (user_id, tenant_id)
);

CREATE INDEX tenant_members_user_tenant_idx
  ON app.tenant_members (user_id, tenant_id);

CREATE FUNCTION app.caller_tenant_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app, public
AS $$
  SELECT tenant_id
  FROM app.tenant_members
  WHERE user_id = (SELECT auth.uid())
$$;

REVOKE ALL ON FUNCTION app.caller_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.caller_tenant_ids() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.rx_caller_buckets()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, app, pg_temp
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN ARRAY['public']::text[]
    ELSE ARRAY['public', 'user:' || auth.uid()::text]
      || COALESCE(
        ARRAY(
          SELECT 'tenant:' || tenant_id::text
          FROM app.caller_tenant_ids()
        ),
        ARRAY[]::text[]
      )
  END
$$;
```

生产权限脚本会把 `rx_change` 的 SELECT 策略限制为 `bucket = ANY((SELECT public.rx_caller_buckets())::text[])`，并保留未分区旧日志对 `authenticated` 的读取。应用业务表也要写匹配的 SELECT RLS。推荐把同一个 bucket 条件写在策略里，不要只依赖日志表的 RLS。

```sql
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY documents_select_by_bucket
ON public.documents
FOR SELECT
USING (rx_bucket = ANY((SELECT public.rx_caller_buckets())::text[]));
```

`::text[]` 不能省：`ANY((SELECT ...))` 的双层括号会被当成子查询，逐行拿 `text` 去比 `text[]`，建策略时报 `operator does not exist: text = text[]`。加上类型转换后整体是数组表达式，caller buckets 每条语句只求值一次。

`SECURITY DEFINER` 成员函数的所有者需要能够读取成员表。不要把成员表直接授给客户端角色，也不要在函数里使用可被客户端角色覆盖的 `search_path`。成员关系发生变化而业务表没有写入时，下一轮同步会按新的 caller buckets 加入或退出整个租户区。

重新执行 `02-rx-sync-functions.sql` 会把 `rx_caller_buckets()` 恢复成平台默认（只有 `public` 与 `user:<auth.uid()>`），[升级命令](../migration/supabase-server-change-log.md#升级命令)里有这一步。覆盖装回之前，同步拉取、业务表 RLS 与实时频道都只认默认的两个区：客户端把租户区当成已撤销，清掉本机这些区的数据，覆盖装回之后再整块重拉，期间没有任何报错。所以自己的覆盖要放进升级命令，跟它们同一个事务，紧接在 02、04 后面。

### 在授权区内使用实体 filter

`remote.filter()` 仍然使用 `SyncType.Filter` 的 `RuleGroup`。Supabase 适配器先按 caller buckets 拉取，再在每个已授权区内执行快照和增量 filter。客户端把 filter 改宽，不能扩大 `rx_caller_buckets()` 的授权范围。

```ts
@Entity({
  name: 'Document',
  tableName: 'documents',
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'wa-sqlite' },
    remote: {
      adapter: 'supabase',
      filter: () => ({
        combinator: 'and',
        rules: [{ field: 'visibility', operator: '!=', value: 'archived' }]
      })
    }
  }
})
export class Document extends EntityBase {}
```

每个分区、实体、分支和 filter 指纹都有独立进度。filter 放宽时，新指纹会对每个授权区重新补快照，因此早于当前日志游标、但现在才匹配的行也能拉到。filter 收窄时，旧指纹的数据会在新指纹的所有分区成功拉取后清理。变更让行离开 filter 时会生成本地删除动作。尚未推送的本地变更会保留，避免把离线写入误当成远端过期数据。

一个分区失败不会回滚其他分区的进度。失败分区保留自己的快照点和游标，下次从该分区继续拉取。分区权限被撤销时，本地会删除该分区的已同步行和进度记录。

### 在本机写分区实体

分区实体和普通实体一样可以在本机增删改（US-034）：写入留下带 `patch` / `inversePatch` 的变更，离线也能改，推送之前可以用 `rx.versionManager.history(Entity)` 撤销、重做。推送经 `rx_mutations`，不需要额外的协议：

- 区由服务端按写后的行算：载荷里的 `rx_bucket` 一律不认（它是生成列，推送不写它），分区日志也不带正文。每次修改的完整前后快照记在[远端变更历史](#远端变更历史)里，只对能编辑这一行的成员开放。
- 一行换区（例如公开改成租户内部）时，旧区记一条不带内容的移除、新区记一条写入；只读得到旧区的客户端下次同步时把这一行删掉。
- 能不能写由业务表 RLS 裁决。被拒的修改在本地对齐成远端的样子，被拒清单在 `rx.syncState` 的 `lastRejections` 里（见[被拒的推送](../plugins/rx-plugin-sync/README.md#被拒的推送)）；被移出某个区时，本地清理会跳过未推送的行，这些行随后推送被拒，同样对齐。
- 推送成功之后撤销历史清空，已推送的修改不能再撤销；拉取到远端改写了本地数据之后同样清空。没推送的修改照样待推。
- 与远端的修改冲突时沿用拉取的[冲突解决](../collaboration/sync.md#冲突解决)：默认按字段合并，同一个字段后改的算数。
- 推送的先后与不分区的表相同：把子行挪到别的父行下面、又删了旧父行时，旧父行等子行挪走之后才删，子行换了区也一样（见[推送顺序](../collaboration/sync.md#推送顺序)）。这只管推送；别的设备拉取一次换区时的限制见[拉取时删父行](../collaboration/sync.md#拉取时删父行)。

实体写权限的简写（`'both'` / `'system'`）是静态元数据，分不出身份；按身份在本机判定要给实体声明作用域与所需权限（[本机按成员权限判定](#本机按成员权限判定)）。没有声明时，不该写的身份（例如只读公开数据的 anon）由应用禁用写入口；就算在本机写了也推不上去：anon 不能调用推送。同一个租户里分管理员与员工见[配置成员权限](#配置成员权限)。

### 配置成员权限

caller buckets 只决定能读哪些区。同一个租户里要分出管理员与员工（员工能同步、浏览本租户的全部数据，但不能增删改，也看不到远端变更历史），在写侧按成员权限裁决（US-234）。权限只由服务端 RLS 裁决；客户端读到的授权只用于本机的快速失败与界面上的写入口（[本机按成员权限判定](#本机按成员权限判定)）。

`rx_caller_grants()` 说明调用者在各作用域上有哪些权限，一个作用域一行：

| 列            | 类型     | 含义                                                 |
| ------------- | -------- | ---------------------------------------------------- |
| `scope`       | `text`   | 作用域键，如 `user:<auth.uid()>`、`tenant:<租户 id>` |
| `permissions` | `text[]` | 调用者在这个作用域上的权限，如 `{read,edit,manage}`  |

平台默认（`04-rx-utils-functions.sql`）：anon 零行；登录用户只有自己的 `user:<auth.uid()>`，权限 `read`、`edit`，与历史判定的平台默认 `rx_caller_can_edit_default`「分区实体只认调用者自己的 user 区」同口径。权限名归部署方，参考实现用 epic-015 的六项：`read`（查看）、`edit`（增删改）、`comment`、`review`、`merge`、`manage`（调整成员权限）；管理员是 `read + edit + manage`，员工是 `read`。

`rx_caller_scopes(p_permission)` 返回调用者带有某项权限的全部作用域键，按键排序。写策略与历史判定都经它读 `rx_caller_grants()`，和客户端读到的是同一份结果。两个函数都授给 `anon` 与 `authenticated`，anon 得到空结果。

按自己的成员表覆盖 `rx_caller_grants()`（签名与返回列不变），与[配置 caller buckets](#配置-caller-buckets) 同一模式。接着上面的 `app.tenant_members`：

```sql
ALTER TABLE app.tenant_members
  ADD COLUMN permissions text[] NOT NULL DEFAULT ARRAY['read']::text[]
  CHECK (
    permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[]
    AND 'read' = ANY(permissions)
  );

CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
  WHERE auth.uid() IS NOT NULL
  UNION ALL
  SELECT 'tenant:' || member.tenant_id::text, member.permissions
  FROM app.tenant_members AS member
  WHERE member.user_id = auth.uid()
  ORDER BY 1
$$;
```

成员表不授给客户端，覆盖用 `SECURITY DEFINER` 读它，并且只按 `auth.uid()` 取调用者自己的行。写策略与历史判定写成同一个条件，业务表的三条写策略都判 `edit`：

```sql
CREATE POLICY documents_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));

CREATE POLICY documents_update ON public.documents
  FOR UPDATE TO authenticated
  USING (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]))
  WITH CHECK (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));

CREATE POLICY documents_delete ON public.documents
  FOR DELETE TO authenticated
  USING (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));

CREATE OR REPLACE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN p_namespace = 'public' AND p_entity = 'Document' THEN
      ('tenant:' || (p_row->>'tenantId')) = ANY(public.rx_caller_scopes('edit'))
    ELSE public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
  END
$$;
```

和 caller buckets 一样，`(SELECT …)::text[]` 让成员权限每条语句只求值一次，不按行重复查成员表。读策略不变：员工仍是成员，`rx_caller_buckets()` 照样给他租户区，本租户的数据照常同步。

成员表、授权函数与成员命令的平台参考实现是 [`@aiao/rx-plugin-team`](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md)（US-239）：随包发布的 `sql/` 建团队成员表（六项权限）、按它派生的 `rx_caller_grants()` / `rx_caller_scopes()`（前者是 `SECURITY DEFINER`，邮箱未验证时什么都不交出，验证后交出有 `read` 的有效成员的作用域 `team:<团队>` 与调用者自己的 `user:<uid>`；后者是 `SECURITY INVOKER`，只读前者的结果；成员表不授给客户端），成员命令（授予不超出授予者自己的权限、团队里至少留一名持有部署方配置的权限集合的成员，默认只要 `manage`）、邀请（绑定已验证邮箱、一次性消费，部署方可以把能授予的权限限定为几个组合，持有 `manage` 的成员能读邀请列表，US-341）与按团队授权的私有频道；成员表、授权函数、成员命令与邀请由 [`@aiao/supabase-sql`](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md) 的模板生成，自己的成员表按同一份模板生成即可，作用域键前缀随模板的 `scope` 参数（下文演示按 `tenant:<租户>` 生成）。同一个包还交付提交图的远端交换（US-321）：提交与引用存在服务端、按团队 × 应用隔离，经命令入口上传、经只读函数按页下载，与 working-tree 的导出 / 导入直接对接；以及仅经 PR 写入（US-322）：分区登记工作台之后，清单里的实体只经数据 PR 改变共享数据，服务端生成不可变的合并候选（三方字段级合并、按 schema 清单检查），聚合审核、经同一个命令入口原子合并，合并规则的审批阶段带标识与前置（`after`，没有前置的阶段同时审，所需人数至多 100，指定审核人设规则时必须持有 review；不带标识与前置的旧规则按先后推出，带标识的阶段之间允许同名，US-337；PR 标题、审核理由与阶段名都至多 10000 个字符），工作台可以设为压缩合并（主干只写单父版本、带候选引用，主干按主干序号分页下载，`TeamCommitSync` 拉取时落地被合并的本机分支，来源分支合并后是终态；默认仍是双父合并，US-336），一步送审、一键合并（只在直接合并档）、批准并合并、自动合并（最后一个批准在同一个审核事务里以开启者的身份合并）与一步转到目标状态（重开、改标题与描述、转草稿或待审核、生成候选，或关闭，按需依次执行）各是一条服务端命令，在一个事务里全有或全无（US-338）；数据 PR 的预览生命周期也在平台的事务里成立（US-339）：主干前进之后只有 review 的审核者也能刷新过期的候选（候选仍是当前的时拒绝刷新，两人同时刷新时后到的得到 `conflict`），命令入口的 `regenerateOnPush` 让上传在同一个事务里重算正在审核的 PR 的候选、旧批准随之过期、自动合并关闭（上传照旧不锁团队行，与合并按 PR 行与引用排队），关闭而未合并的 PR 上仍能撤销要求修改，审核者失去审核权之后他的要求修改默认照样阻塞、等人撤销，命令入口的 `onlyActiveReviewersBlock` 让它在这期间不阻塞，PR 可带描述、建为草稿（草稿不能审核与合并），建 PR 与一步送审可带客户端选定的 PR 标识（用过的标识以 `state` 拒绝），可以改指接替分支（PR 标识与审核历史保留），候选改动超过 10000 条记录时以 `limit` 拒绝、没有改动的合并以 `empty` 拒绝；schema 可以只由部署登记（US-340）：部署脚本在服务端连接上调用 `deployTeamSchema()`，操作者记为部署身份 `deploy:<发布号>`、同编号同内容重跑无变化，`previewTeamSchema()` 不写库地预演，命令入口的 `deployOnlySchema` 让成员会话（含管理员）一律不能登记；清单字段另有类型、格式、范围与步长规则，声明了类型的唯一值按规范化之后比较（布尔的 `1` 与 `true`、同一时刻的不同日期写法算重复）；命令入口还有事务内扩展点（US-334）：在平台之上做产品的应用把分支归属、额外的合并阻塞与回避名单、通知与审计这类规则挂成钩子，与平台在同一个事务、同一把锁之下裁决，应用的表经 `pgTeamDatabase()` 与平台共用一条连接，应用自己持有事务时平台的命令经 `pgTeamBoundDatabase()` 在这个事务里一步步执行（每一步一个保存点，失败的一步什么都不留，外层事务照常可用），合并提交的说明也可以由扩展的 `mergeMessage` 给（见包 README「服务端扩展点」）；团队频道还补齐了实时（US-343）：上传成功之后广播 `refs`（带引用名、不带团队修订号，上传照旧不锁团队行），在线信息可以带应用在插件选项 `presenceFields` 里登记的字段（如在看的 PR 与所在分支，未登记的字段与超长的值整条丢弃），命令入口的角色 `rx_team_commands` 也能经 `teamEventStatement` 发应用自己的类别，撤权事件写明被撤者是否仍持有 read（`keepsRead`）——客户端只在自己失去 read 时置 `revoked`、只被降级时只重读授权快照，失去 read 的成员立即离开别人的在线列表，三端 `useTeamChannel` 同名同义（见包 README「频道上的事件与在线信息」）；命令入口还有几种只读查询（US-342），都经 `GET` 接口、不锁团队行、不写任何东西，参考 SQL 只加了列表与审计的索引、没有新函数与授权：按操作 ID 查调用者自己的回执（`team.commits.receipt()` / `team.pulls.receipt()`，交回原回执或 `null`，别人的与过了 30 天保留期的都是 `null`，确认待确认请求不必重发），分页筛选的 PR 列表（`team.pulls.listPage()`，按状态、作者与来源引用筛，按更新时间翻页，每条带与读 PR 同一推导的入口），审核收件箱（`team.pulls.inbox()`：能批准、尚未批准的打开着的 PR 一次交回，三端 `useTeamReviewInbox` 同名同义），按标识读候选与它的结果增量（`team.pulls.candidate()`：每条改到的记录的位置与字段新旧值，旧候选在主干前进、PR 合并之后照样读得到、内容与生成时相同），以及只给 `manage` 成员的平台审计页（`team.pulls.audit()`，按类别、PR 与时间范围筛；见包 README「只读查询」）。下文演示（`catalog-demo.sql`）为了一键模拟成员变动允许自助加入任意租户，不是生产写法。

团队 SQL 与应用自己的授权口径同在一个库时（例如一个工作区既按团队、又按团队 × 应用授权），授权函数归应用（US-335）：`@aiao/rx-plugin-team` 的 `sql/08-default-grants.sql` 是平台默认的 `rx_caller_grants()`（作用域键 `team:<团队>` 与 `user:<uid>`），可以不装。按 `01`～`07` → 应用自己的 `rx_caller_grants()` 的顺序装，应用的函数读 `rx_team.members`，签名与返回列不变，并且**必须**对团队的可读成员给出 `team:<团队>`：团队的读取函数（`rx_team_refs`、`rx_team_commit_page()`、`rx_team_members()`）与团队私有频道的策略都按它判读权。另给的作用域键（如 `team:<团队>:app:<应用>`）照样出现在 `rx_caller_scopes()` 里，应用自己的 RLS 按它写。`02-members-scopes.sql` 建 `rx_caller_scopes()` 时不要求授权函数已经存在，重跑 `01`～`07` 也不创建、不替换授权函数，升级时应用的版本一直生效；只是不要把 `08` 放进应用的安装集。写法见包 README 的[应用独占授权函数](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md#应用独占授权函数)。

几条要点：

- **防自我提权**：客户端不能写成员表，成员表不授给客户端任何权限。加人、改权限与退出都只经 `SECURITY DEFINER` 的 RPC：改权限校验调用者在该作用域有 `manage`、授予不超出他自己的权限，并拒绝撤掉最后一个有 `manage` 的成员；退出守同一个不变量（唯一的管理员直接删掉自己的成员行，作用域就没人能再管成员了）。这组规则就是 `@aiao/supabase-sql` 成员命令模板（`membersSql`）生成的函数，先锁分区行，两个管理员同时互相降权也不会一个都不剩。演示（`apps/dev-rx-supabase/supabase/catalog-demo.sql`）按 `tenant:` 生成它们，演示专用的自助加入（`demo_join_tenant`，只拿到 `read`）与改权限、退出的入口（`demo_set_member_permissions`、`demo_leave_tenant`）是外面的一层薄包装。
- **权限放在成员表，不放 JWT**：权限按作用域算，塞进令牌的 `app_metadata` 不自然；令牌里的角色要等刷新才生效，成员表改了下一次请求就生效。
- **员工的列可见范围**：列权限按数据库角色授予，员工与管理员都是 `authenticated`，分不出人。员工读得到本租户行的全部列（演示里的成本价也一样）；按人隐藏列要改走视图或 RPC。
- **降权后推送被拒**：降权之前在本机改下、还没推送的修改，推送时 UPDATE 改到零行而行还在，报 `42501`，回执为被拒，本机按远端对齐，见[被拒的推送](../plugins/rx-plugin-sync/README.md#被拒的推送)。客户端在连接时、每次拉取或推送开始时读一次 `rpc('rx_caller_grants')`，应用改了成员关系之后要自己调用 `rx.grants.refresh()`；两次读之间界面上可能还是旧权限，以推送时服务端的裁决为准。撤销、重做不按权限禁用：员工本来写不出修改，撤掉降权之前的修改正好让本机回到远端的样子。
- **升级之后重新加载覆盖**：重新执行 `04-rx-utils-functions.sql` 会把 `rx_caller_grants()` 与 `rx_caller_can_edit` 都恢复成平台默认。覆盖装回之前，按 `rx_caller_scopes('edit')` 写的策略只认调用者自己的 user 区，租户里的写入全部被拒（不会放宽）。把覆盖放进[升级命令](../migration/supabase-server-change-log.md#升级命令)，紧接在 02、04 后面。

#### 本机按成员权限判定

实体声明了作用域与所需权限（[按作用域的成员权限](/model-definition/permissions.md#scoped-member-permissions)）之后，适配器就是授权快照的来源：它读的正是上面的 `rx_caller_grants()`，本机按同一份授权当场拒绝越权的写，不留一条注定被 RLS 拒绝的待推修改。

```ts
@Entity({
  name: 'Document',
  tableName: 'documents',
  properties: [
    // 远端列名也是 "tenantId"；作用域属性不能可空，这样声明时远端列要加 NOT NULL
    { name: 'tenantId', type: PropertyType.uuid },
    { name: 'visibility', type: PropertyType.string },
    { name: 'title', type: PropertyType.string }
  ],
  // 与写策略里的 'tenant:' || "tenantId" 拼出同一个键；requires 与策略判的权限相同
  access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
  permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } }
})
class Document extends EntityBase {}
```

- **什么时候读**：远端连接时、同步每一轮进门时（`pull` / `push` / `sync` 与按仓库的入口、`bulkSync`、`syncBranches`）、应用调 `rx.grants.refresh()` 时，各读一次；读之前先核对会话身份。应用不能再自己 `rx.grants.set()`。
- **没有实体声明作用域时一次都不读**：没装成员权限的部署照常可用，客户端升级不要求服务端同时升级。
- **服务端没装 `rx_caller_grants()`**：声明了作用域的客户端连接时报 `SupabaseConfigError`，点名缺的函数与部署文档；不会静默放行，也不当成空授权。先按[装上成员权限](#装上成员权限)部署。
- **离线**：连接时连不上远端，沿用本地库里上一次的快照；降权在下一轮同步之后才在本机生效，那之前写下的修改推送时被拒、按回执对齐（见上一条「降权后推送被拒」）。

`dev-rx-supabase` 的商品（`CatalogItem`）就是这样声明的：商品页的新建、编辑、删除按声明与授权快照逐行派生（`@aiao/rx-model` 的 `deriveRowCapabilities()` / `deriveCreateCapability()`），演示里没有自己的判定；员工在本机写当场 `PermissionDeniedError`，断网重开沿用上次的快照。

#### 只接身份与授权

库里的数据不走日志同步、只要平台的身份核对与授权快照时（例如共享数据只经服务端命令或审核合并改变），实体全部声明只存本地，实例照样配 Supabase 远端作授权快照的来源：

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

const rx = new AiaoRx({
  dbName,
  identity: { scope: new URL(supabaseUrl).origin, subject: userId },
  access: { scope: `team:${teamId}` },
  entities: [TeamNote],
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});
```

- **身份的 `scope` 写项目 URL 的 origin**：它要与适配器报告的值逐字相同，带尾斜杠或路径段会被判成另一个身份，连接被拒。
- **整库一个作用域**：上例的实体取库级作用域，写判定按实例的 `access.scope` 查快照、不读前像，三端 `EntityList` 同样按它显隐入口，见[整库一个作用域](/model-definition/permissions.md#database-scope)。服务端的 `rx_caller_grants()` 对团队成员返回 `team:<teamId>` 那一行即可。
- **连接只调授权函数**：实例里没有实体经 Supabase 同步时，`connect()` 只调 `rx_caller_grants()`，不做 [RLS 自检](#rls-自检)、不订阅变更频道、不调 `rx_caller_buckets()`；之后的登录事件与令牌换人也不补订阅。身份核对、离线沿用快照与上一节一致。
- **什么算经 Supabase 同步**：生效配置带远端，同步类型会从远端拉取（`Full`、`Filter`、`QueryCache` 或只读远程）。实例里有一个这样的实体，就按完整的日志同步连接。只存本地、两端都写却是 `SyncType.None` 的实体不算。实体上写的远端名不作数：日志同步一律经实例的远端（`sync.remote`）走。
- **实体要显式写只存本地**：继承库级的 `SyncType.None` + 两端会被判成全量同步（让实体自己决定的默认），在实体上或 `syncOverrides` 里写 `{ type: SyncType.None, local }`。
- **误调同步报配置错误**：`syncManager.pull()` / `push()` 等同步入口，以及适配器的日志方法（`backendId()`、`syncIdentity()`、日志的拉取与推送、分区的读取、分支的推送与拉取），都报 `SupabaseConfigError`，说明实例没有实体经 Supabase 同步，请求不打到服务端。
- **本地分支照常建**：这样的实例从不把分支登记到远端，`branchExists()` 不发请求、答 `false`，history 插件在本地建分支之前的远端预检照常放行（装了 working-tree 的库照样切分支、建分支）。
- **服务端只装授权函数**：`docker/sql/production/rx-identity-grants-only.sql`，再按自己的成员表覆盖 `rx_caller_grants()`，见[只接身份与授权：最小安装](../migration/supabase-member-permissions.md#只接身份与授权最小安装)。

### 规则之外的公开数据：在线浏览

同步规则只把选中的公开行落到本机。没登录的访客还要能看到其余的公开数据时，另声明一个**只读浏览实体**：它映射服务端的公开视图，走 `SyncType.QueryCache`，以调用者身份在线查询，anon 不需要登录，也不需要匿名账号。

|            | 同步子集（分区同步的实体）                                                                                 | 浏览实体（QueryCache）               |
| :--------- | :--------------------------------------------------------------------------------------------------------- | :----------------------------------- |
| 适用的数据 | 要离线可用的：关注的分类、近期的、收藏的；所在租户的数据                                                   | 规则之外、只在线查看的公开数据       |
| 本机       | 规则选中的完整子集，离线可读                                                                               | 只缓存查过的条件，每次查询向远端对账 |
| 写入       | 本机增删改，推送之前可以撤销、重做；推送由服务端按写后的行算区、按 RLS 裁决（US-034）                      | 只读：三项写权限都声明为只许系统写   |
| 相互关系   | 两个实体、两张本地表：同步的清理删不到浏览缓存，浏览也不改变同步子集；同一行可能两边各有一份，各自保持新鲜 |                                      |

公开视图只选公开行、只给可以公开的列（这里不含成本价 `cost`），并带上 QueryCache 需要的 `id`、`createdAt`、`updatedAt`：

```sql
CREATE VIEW public.catalog_items_public WITH (security_invoker = true) AS
  SELECT id, name, category, price, "tenantId", "createdAt", "updatedAt", "createdBy", "updatedBy"
  FROM public.catalog_items
  WHERE visibility = 'public';

GRANT SELECT ON public.catalog_items_public TO anon, authenticated;
```

视图有两种写法：

- **`security_invoker = true`（推荐）**：以查询者身份执行，业务表的 RLS 与列权限照常生效。anon 要对业务表有视图用到的那些列的 SELECT 权限，业务表的策略也要放行公开行（按区策略天然放行 `public` 区）；要藏起来的列用列权限收回，例如 `REVOKE ALL ON public.catalog_items FROM anon` 之后按列 `GRANT SELECT (...)`。
- **定义者权限（不写 `security_invoker`）**：以视图属主身份执行，绕过业务表的 RLS 与列权限，业务表可以完全不授权给 anon，视图就是唯一入口。代价是视图里的 `WHERE` 成了唯一的防线，Supabase Advisor 会把它报成 `security_definer_view`（ERROR）。

浏览实体与同步实体分开声明，同步类型用 `syncOverrides` 给出：

```ts
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';

@Entity({
  name: 'PublicCatalogItem',
  tableName: 'catalog_items_public',
  permissions: { create: 'system', update: 'system', delete: 'system' },
  properties: [
    { name: 'name', type: PropertyType.string },
    { name: 'category', type: PropertyType.string },
    { name: 'price', type: PropertyType.number }
  ]
})
export class PublicCatalogItem extends EntityBase {}

const rx = new AiaoRx({
  // ...
  entities: [CatalogItem, PublicCatalogItem],
  syncOverrides: [
    {
      entity: CatalogItem,
      sync: {
        type: SyncType.Filter,
        local: { adapter: 'wa-sqlite' },
        remote: { adapter: 'supabase', filter: () => followedCategoriesRule() }
      }
    },
    {
      entity: PublicCatalogItem,
      sync: { type: SyncType.QueryCache, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
    }
  ]
});
// 传工厂函数本身，不要调用它。注册顺序随意，宿主按 `inject` 保证 history 先于 sync
rx.use(aiaoRxPluginHistory);
rx.use(aiaoRxPluginSync);
rx.use(aiaoRxPluginQueryCache);
```

浏览要按有界条件查，例如按分类、按名称关键字再分页。QueryCache 的同步粒度是整个 `where`：每次查询都要取该条件命中的全部 `{ id, updatedAt }` 来对账，`limit` 收窄不了这一步，无条件列出全部公开行就是每次拉回全部元数据。查过的行变成私有或被删除，下一次查同一个条件时从浏览缓存里消失。

想把浏览到的内容变成离线可用，就把它加进同步规则（例如关注这个分类）：规则放宽后，下一次同步按新的条件指纹给每个授权区补快照，之后这些行在同步实体里离线可读。浏览实体本身不落进同步子集。

浏览实体映射到视图时，连接期的 [RLS 自检](#rls-自检) 认得视图，不会把它报成缺表或未开 RLS。

### 为每个身份创建本地库

用 `scopedDatabaseName()` 给每个 Supabase 项目和身份生成稳定、互不相同的数据库名。结果包含不透明的身份摘要，不包含用户 ID 原文。未登录时使用 `RX_ANONYMOUS_SUBJECT`，匿名登录用户仍使用 Supabase JWT 的 `sub`，因此不会与未登录访客共用本地库。

```ts
import { RX_ANONYMOUS_SUBJECT, AiaoRx, SyncType, type AiaoRxIdentity } from '@aiao/rx';
import { scopedDatabaseName } from '@aiao/rx-plugin-sync';

const supabaseUrl = 'https://your-project.supabase.co';
const identity: AiaoRxIdentity = {
  // 与适配器 callerIdentity() 报告的同口径：项目 URL 的 origin，不带尾斜杠和路径
  scope: new URL(supabaseUrl).origin,
  subject: session?.user.id ?? RX_ANONYMOUS_SUBJECT
};

const rx = new AiaoRx({
  dbName: scopedDatabaseName('notes', identity),
  identity,
  entities: [Document],
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'wa-sqlite' },
    remote: { adapter: 'supabase' }
  }
});
```

用[会话层](#会话层)时，库名与 `identity` 由 `session.databaseName()` 与 `session.snapshot.identity` 给出，不必自己拼。

同步第一次访问远端时还会在本地绑定身份。已绑定 A 的数据库被 B 或 anon 继续使用，会抛身份不匹配，不会发起远端请求，也不会修改本地行。应用应关闭当前实例，按当前 Supabase 会话重新计算数据库名，再打开对应身份的库。A 刷新 token 只要 `sub` 不变，就继续使用 A 的库。

声明了 `identity` 时，会话先与声明的身份核对，对不上抛核心的 `AiaoRxIdentityMismatchError`，本地绑定不会被写错；没有声明时按第一次同步的会话绑定，之后对不上抛同步插件的 `IdentityMismatchError`。这份绑定同时记进库的身份绑定：应用之后改为声明 `identity` 打开同一个库，打开时按第一次同步的那个会话核对，声明成别的身份会被拒绝连接。`IdentityMismatchError` 是 `AiaoRxIdentityMismatchError` 的子类，按后者 catch 能接住两种情况：

```ts
import { AiaoRxIdentityMismatchError } from '@aiao/rx';

try {
  await rx.syncManager.sync();
} catch (error) {
  if (!(error instanceof AiaoRxIdentityMismatchError)) throw error;
  await rx.disconnectAll();
  // 重新用当前 session 的 identity 创建 scopedDatabaseName() 对应的实例
}
```

身份绑定同样适用于使用 `accessToken` 回调创建的 Supabase 客户端：绑定与核对都按随请求发出的那个令牌，不会调用该客户端不支持的 `auth.getSession()`。一个令牌只有一个身份，`service_role` 令牌的身份是 `service_role`，不会被当成 anon。

## 基础使用

### 方式一：传入 URL + Key

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo, User, Order],
  sync: {
    remote: { adapter: 'supabase' },
    type: SyncType.Full
  }
});

rx.adapter('supabase', db => {
  return new AiaoRxAdapterSupabase(db, {
    supabaseUrl: 'https://your-project.supabase.co',
    supabaseKey: 'your-anon-key'
  });
});
```

### 方式二：传入已有客户端

```typescript
import { createClient } from '@supabase/supabase-js';

const supabase = createClient('https://your-project.supabase.co', 'your-anon-key');

rx.adapter('supabase', db => {
  return new AiaoRxAdapterSupabase(db, { client: supabase });
});
```

:::tip 客户端优先
传入 `client` 时以它为准，`supabaseKey` 不再使用。`supabaseUrl` 可以不给；给了就要与客户端指向同一个项目（按 URL 的 origin 比较），否则构造适配器时抛 `SupabaseConfigError`：调用者身份的 `scope` 取客户端的项目 URL，两边对不上时适配器不猜是哪个项目。推荐在已有 Supabase 客户端的项目中使用此方式，避免创建多个实例。
:::

:::caution 日志同步按身份与分区授权
按[生产权限脚本](#日志同步只对已登录身份开放)部署后，`anon` 可以读取分区日志中的 `public` 区，`authenticated` 可以读取 `rx_caller_buckets()` 返回的分区；通用日志拉取、推送、分支登记与实时通知仍只对 `authenticated` 开放。只拿 anon key 的客户端不能调用通用日志协议，也不会订阅实时通知。

按授权分区同步需要把应用里已经登录的 Supabase 客户端交给适配器。方式一创建的客户端没有应用会话，只适合公开区的只读 RPC 或 QueryCache。使用静态 `accessToken` 配置时，适配器会从 JWT 的 `sub` 绑定本地身份。
:::

### 方式三：用会话层（推荐）

`SupabaseSession` 持有页面上唯一的 supabase-js 客户端，并按当前身份给出库名与 `identity`，见下面的[会话层](#会话层)：

```typescript
import { SupabaseSession } from '@aiao/rx-adapter-supabase/session';

const session = new SupabaseSession({ url: 'https://your-project.supabase.co', key: 'your-anon-key', visitor: true });
await session.start();

rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: session.client }));
```

## 会话层

`@aiao/rx-adapter-supabase/session` 的 `SupabaseSession` 是应用连 Supabase 的标准逻辑：一页一个 supabase-js 客户端，负责登录确认、会话恢复、离线身份、跨标签页的退出与换号、退出拦截，并按当前身份给出本地库名。适配器与应用自己的 REST / RPC 调用用同一个客户端；身份的 `scope` 与适配器 `callerIdentity()` 用同一个函数从项目 URL 算出，逐字相同，按它命名的库通过[身份绑定](#为每个身份创建本地库)的核对。

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';
import { SupabaseSession } from '@aiao/rx-adapter-supabase/session';
import { AiaoRxAdapterWaSqlite, WA_SQLITE_MAX_DATABASE_NAME_BYTES } from '@aiao/rx-adapter-wa-sqlite';

// visitor：没有会话时以 anon 身份访问公开数据；不启用时没有会话就是未登录，没有身份
const session = new SupabaseSession({ url: 'https://your-project.supabase.co', key: 'your-anon-key', visitor: true });
const { identity } = await session.start();
if (!identity) throw new Error('visitor 模式下启动之后总有身份');

const rx = new AiaoRx({
  dbName: session.databaseName('notes', { maxBytes: WA_SQLITE_MAX_DATABASE_NAME_BYTES }),
  identity,
  entities: [Note],
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});
rx.adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db));
rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: session.client }));

// 换号：身份一变就整页重新载入，按新身份打开它自己的库
session.identityChange$.subscribe(() => location.reload());
```

### 登录

登录方式由应用选：`signIn()` 拿会话层的 `auth` 调 supabase-js 的登录方法，原样交回结果，再等 Auth 确认身份。只发验证码这类不建会话的调用直接用 `session.client.auth`：

```typescript
await session.client.auth.signInWithOtp({ email });
await session.signIn(auth => auth.verifyOtp({ email, token, type: 'email' }));
await session.signIn(auth => auth.signInWithPassword({ email, password }));
await session.signIn(auth => auth.signInAnonymously());
```

`requireConfirmedEmail: true` 时邮箱验证过才算登录：没验证的账号（以及匿名用户）报 `email_not_confirmed`，会话层顺带清掉本机会话，不留半登录状态。登录方法交回的错误原样抛出，会话层自己的错误是 `SupabaseSessionError`，按 `code` 分支：

| code                  | 含义                                               |
| --------------------- | -------------------------------------------------- |
| `not_started`         | `start()` 之前就要客户端、登录或退出               |
| `no_identity`         | 未登录且没启用访客时要库名                         |
| `no_session`          | 登录方法没交回会话（例如项目要求先确认邮箱的注册） |
| `email_not_confirmed` | 要求邮箱已验证，而这个账号没验证                   |
| `rejected`            | Auth 拒绝了这份会话（令牌无效、用户不在了）        |
| `unreachable`         | 登录交回了会话，但确认身份时连不上 Auth            |
| `superseded`          | 确认途中身份又变了（别的登录或退出抢先完成）       |

### 状态与离线身份

`session.snapshot`（以及 `snapshot$`，订阅时先收到一次）给出：

- `status`：`starting`（`start()` 还没完成）、`signed-in`、`visitor`、`signed-out`；
- `identity`：本机库的身份，登录用户的 `subject` 是用户 id，访客是 `RX_ANONYMOUS_SUBJECT`，未登录为 `null`；
- `user`：登录用户的 id、邮箱与是否匿名；
- `online`：当前身份由一次成功的 Auth 往来确认，离线或沿用本机记录时为 `false`；
- `expiresAt`：登录身份的会话到期时刻（毫秒），在线时取会话的、离线时取本机记录的，令牌刷新后随之更新；没有登录用户时为 `null`。应用据此判定离线时还能解锁多久的本机数据；
- `generation`：身份代次，`identity` 每变一次加一。

在线时以 Auth `getUser` 确认过的用户为准，并在本机记下用户 id、邮箱、是否匿名与会话到期时刻，不存令牌。离线冷启动只沿用未过期的那份，不发任何网络请求；到期或缺失就是未登录（启用访客时是访客）。`start()` 之前快照就给出本机记下的最近一次身份（`status` 为 `starting`），应用可以在首屏之前同步建库，启动确认出别的人时随之发出身份变化。

连不上 Auth（请求被中断、断网、网关 5xx）不算会话失效：按离线处理、沿用本机记录，也不清它；只有 Auth 明确拒绝才退出。网络恢复后调 `session.reconnect()` 刷新会话并重新确认。会话层只报告身份与在线状态，解锁哪些本机数据由应用按自己的规则决定。

### 换号与跨标签页

身份每变一次（登录、换号、退出，或启动确认出与本机记录不同的人），`generation` 加一、`identityChange$` 发出一次；上下线与重复确认不算。换号后整页重新载入，按新身份打开它自己的库；会话层不替应用换掉已经注入的 Aiao 实例。异步回调回来时用 `session.isCurrent(generation)` 比一下，旧身份的结果就丢掉；在途的同步响应不会落进别的身份的库，由身份绑定保证。

同一个浏览器里，一个标签页主动退出，其他标签页经跨标签页通道随之退出，离线也一样；一个标签页登录或换号，supabase-js 把它广播给其他标签页，各自经 Auth 确认之后发出同一个身份变化。各标签页开着的库原样保留，本机数据不归会话层管。

### 退出拦截

拦截抛错就不退出，身份与本机会话都不变；撤销之后照常退出：

```typescript
const release = session.guardSignOut(() => {
  if (form.dirty) throw new Error('还有没保存的输入');
});
await session.signOut(); // 只清本机会话（scope: 'local'），不吊销账号在别的设备上的登录
release();
```

应用自己的后端拒绝了当前会话（例如命令入口对这个令牌报 401）时调 `session.invalidate()`：不跑拦截，清掉本机身份与本机会话，并通知其他标签页。

### 库名上限

`databaseName(baseName, { maxBytes })` 在算名字时就按本地后端的上限校验，超出时报错写明上限、实际长度与基础名最多多长，不用等到打开库那一刻报不透明的失败。名字比基础名多 17 个字节，后端看到的库名（`rx.config.dbName`）再多 `@0_1` 4 个字节：

| 本地后端                         | 库名上限（含 `@0_1`） | 基础名最多 | 常量                                      |
| -------------------------------- | --------------------- | ---------- | ----------------------------------------- |
| wa-sqlite 内置 VFS               | 49 字节               | 28 字节    | `WA_SQLITE_MAX_DATABASE_NAME_BYTES`       |
| sqlite-wasm idb / idb-memory VFS | 46 字节               | 25 字节    | `SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES` |

两个适配器连接时也按同一个上限校验。

### 在三个框架里订阅

会话层是框架无关的 RxJS 接口，没有框架绑定，三端用各自现有的方式订阅同一组状态与事件：

```typescript
// Angular
const snapshot = toSignal(session.snapshot$, { initialValue: session.snapshot });

// React
const snapshot = useSyncExternalStore(
  onChange => {
    const subscription = session.snapshot$.subscribe(onChange);
    return () => subscription.unsubscribe();
  },
  () => session.snapshot
);

// Vue
const snapshot = shallowRef(session.snapshot);
const subscription = session.snapshot$.subscribe(value => (snapshot.value = value));
onScopeDispose(() => subscription.unsubscribe());
```

## 配置选项

```typescript
interface SupabaseAdapterOptions extends IAiaoRxAdapterOptions {
  /** Supabase 项目 URL */
  supabaseUrl?: string;

  /** Supabase API Key（通常使用 anon key） */
  supabaseKey?: string;

  /** 已有的 Supabase 客户端实例（优先级高于 URL + Key；同时给了 supabaseUrl 时须指向同一个项目） */
  client?: SupabaseClient;

  /** 整库的可拉取实体都登记在同一类单分区时启用主干批读（`rx_sync_exchange`） */
  bucketExchange?: 'public' | 'user';

  /** 公开分区的版本清单与共享快照：只在 `bucketExchange: 'public'` 且调用者匿名时使用，见下文 */
  publicSnapshot?: SupabasePublicSnapshotSource;

  /**
   * 连接时执行 RLS 自检。
   * 默认会调用 `rx_check_rls` RPC 并在发现表未启用 RLS 时输出告警。
   */
  rlsCheck?:
    | boolean
    | {
        rpcName?: string;
        failureMode?: 'warn' | 'throw';
        tables?: Array<{ schema?: string; table: string }>;
      };
}
```

### RLS 自检

`connect()` 默认会尝试调用 `rx_check_rls` RPC，检查当前 Aiao 业务表是否启用了 Row Level Security。

默认检查日志表 `rx_change`、分支表 `rx_branch`，以及经远端同步的业务实体映射的表或视图。同步插件等贡献的系统表（`rx_migration`、`rx_sync`、`rx_sync_bucket_progress` 等）只存本地，只存本地的业务实体（含两端都写却是 `SyncType.None` 的）也没有远端表，都不检查。实例里没有实体经远端同步时（[只接身份与授权](#只接身份与授权)）一张都不查、不调这个 RPC。`rlsCheck.tables` 给出的表原样检查。

视图没有自己的 RLS。普通视图以属主权限执行，有它 `SELECT` 权的人都能绕过底层表的 RLS，所以与未开 RLS 的表一样报出；只有 `security_invoker` 视图沿用调用者的权限与 RLS，不报（例如[公开数据的浏览实体](#规则之外的公开数据在线浏览)映射的 `catalog_items_public`）。`rx_check_rls` 为此多返回一个 `securityInvoker`；没有升级参考 SQL 的服务端不返回它，映射到视图的实体一律被报出。普通视图改成 `CREATE OR REPLACE VIEW … WITH (security_invoker = true)` 重建。

- 如果 RPC 已安装且发现某张表未启用 RLS，会输出告警。
- 如果你希望在开发或 CI 中直接阻断错误配置，可以设置 `rlsCheck: { failureMode: 'throw' }`。
- 如果你的环境自行保证了 RLS，也可以设置 `rlsCheck: false` 关闭这一步。

仓库内置的 SQL 安装脚本已经包含 `rx_check_rls(jsonb)`，同步数据库初始化脚本后即可生效。

### 公开分区的版本清单与共享快照

访客库只读公开分区时（`bucketExchange: 'public'`），可以给适配器一个 `publicSnapshot`：版本清单与按版本取的快照，通常是同源服务上能被 CDN 缓存的两个地址（US-248）。

```typescript
interface SupabasePublicSnapshotSource {
  /** { backendId, versions: { 'namespace:entity': 版本 } } */
  manifest(): Promise<SupabasePublicSnapshotManifest>;
  /** request 是 { namespace, entity, version, backendId, limit }；答 { backendId, version, page }，page 是批读的 snapshot 页 */
  snapshot(request: SupabasePublicSnapshotRequest): Promise<SupabasePublicSnapshot>;
}
```

版本是实体在公开分区的日志水位（`rx_bucket_snapshot_point`，主干）。批读之前先取清单：

- 本机游标不小于清单的版本：交回空的 `changes` 页，不发请求；
- 本机还没有快照：取清单版本的快照（请求里带着远端身份与这次批读的每页行数，地址按它们区分缓存，远端重建之后同一个版本号不会取到旧远端的快照），按批读的规则校验之后交回，不发批读；快照的远端身份不符或形状不对时报 `SupabaseDataError`；
- 本机游标落后于清单、清单没有这个实体，或清单的远端身份不是本机绑定的那一个：照常批读；
- 清单的形状不对（没有远端身份或版本表、版本不是非负整数）：报 `SupabaseDataError`，不当成「没有变化」；
- 清单或快照取不到：错误原样抛出，这一轮按暂时连不上处理，不换成别的读法。

共享快照是匿名调用者看到的那一份，登录的调用者照常按自己的身份批读。两个地址要以公开密钥经 PostgREST 读（与访客自己读到的行与列相同），不要用服务端密钥生成。快照超过一页时，续页照常经 `rx_pull_bucket_snapshot` 拉取。Admin 模板的协作服务提供了这两个地址（`GET /catalog/manifest`、`GET /catalog/snapshot?backend=&version=&limit=`）。

## 实时同步

适配器订阅 Supabase Realtime 的私有频道。未分区旧日志使用 `rx:changes`，按 bucket 分区的日志使用 `rx:changes:bucket:<bucket>`。适配器根据当前身份从 `rx_caller_buckets()` 获取可订阅的分区频道。收到「哪些实体在哪个分支变了」的通知后，由同步插件累计可拉取条数，数据本身以订阅者自己的身份拉取：

- 通知由参考 SQL 的语句级触发器 `rx_change_broadcast` 在日志落库后经 `realtime.send` 发出，同一 bucket 每 200 条变更聚合成一条。载荷只有元数据（`namespace`、`entity`、`entityId`、`type`、`branchId`、`clientId`、`createdAt`、`bucket`），**不带** `patch`、`inversePatch`、`beforeData`、`afterData`。
- 频道是私有的：Realtime 加入时按 `realtime.messages` 的 RLS 策略以当前登录身份放行。旧日志频道只对 `authenticated` 开放，分区频道还要匹配 `rx_caller_buckets()`，任何频道都不开放客户端发送。适配器订阅前先调用 `client.realtime.setAuth()`，否则 Realtime 客户端带着 apikey（anon 的令牌）加入，会被拒绝。
- 没登录时不订阅：令牌是 anon key、不是 JWT（如 `sb_publishable_` 开头的新式 key）或干脆没有时，`connect()` 只打一条 `console.info` 提示（访客是正式支持的身份，不算配置错误）、不发起订阅，也就不会反复重试；supabase-js 订阅后补报的 `INITIAL_SESSION` 不算身份变化，不会再建一遍。拉取与推送按每次请求的令牌鉴权，登录后立即可用；实时通知要在登录后再调一次 `rx.connect('supabase')` 开启。
- 实例里没有实体经 Supabase 同步时不订阅（[只接身份与授权](#只接身份与授权)）：连接、登录事件与令牌换人都不建频道，也不调 `rx_caller_buckets()`。
- 认不出调用者时也不订阅：令牌声称是已登录角色（如 `authenticated`）却没有 `sub`，多见于自行签发的令牌。适配器不知道该按谁的分区订阅，打一条警告后跳过；`callerIdentity()` 对这样的令牌同样拒绝回答，声明了 `identity` 的实例因此不会与远端交换数据。
- 换了账号按新身份重建频道：用会话登录的客户端听 auth 事件；用 `accessToken` 回调的客户端没有 auth 事件，适配器在下一次同步问调用者身份、或再调 `rx.connect('supabase')` 时发现令牌换了主人，随即重建。
- 同一个身份的分区变了（被加进或移出租户）也重建频道：同步每次按区拉取与统计待拉数都会读 `rx_caller_buckets()`，读到的分区与订阅时不同，就按新分区重新订阅，新分区的通知不必等断线重连，被撤销分区的频道随之退订。订阅时分区没读出来、只订了旧日志频道的，下一次读成功时同样补上。
- 库里没有 `realtime.send`（没有 Realtime 服务的部署）时通知触发器什么都不发，推送与业务写照常提交。
- 派发的 Remote 事件 `data` 只有 `id`，不是整行。同步插件只用它累计可拉取条数（按当前分支过滤），活查询不监听远端事件。
- 当订阅状态变成 `CHANNEL_ERROR`、`TIMED_OUT` 或 `CLOSED` 时，适配器会自动以指数退避重连。成功重新订阅后，退避计数清零，并按各仓库的水位线重算一次可拉取条数。
- 一次建出的一批频道（统一频道加每个分区一个）都有了订阅结局才请求一次重算，不是每个频道各请求一次：数的时候这一批都已订阅上，断线期间攒下的变更一次数进来。这一批之后某个频道自己重新加入时，再为它单独重算一次。重算一轮只核一次远端身份、调一次 `rx_entity_sync_infos` 与 `rx_pending_change_counts`，见[同步状态统计 RPC](#同步状态统计-rpc)。
- 启用主干批读（`bucketExchange`）时，批读等 `connect()`（或换身份）订阅的那一批有了结局再发（`realtimeSettled()`，最多等 2 秒；没在订阅时立即发出，断线重连建出的那一批不等）。订阅之后发出的整库批读完整结束，读到的就覆盖了订阅之前的变更，之后的由通知计数，同步插件不再为这一批重算；批读发在订阅之前、拉取有失败或还有下一页，或订阅之后 2 秒内没有整库拉取时照常重算（US-246）。连上之后紧接着拉一轮的应用因此省掉这 4 次请求。

```text
客户端 A 推送（rx_mutations RPC）或直接写业务表
    │
    ▼
写入实体表 + rx_change 表
    │
    ▼
rx_change_broadcast 触发器经 realtime.send 发通知（只有元数据）
    │
    ▼
已登录的客户端 B 收到通知（anon 订阅被拒）
    │
    ├── clientId === 自身？→ 忽略（避免回声）
    │
    └── 其余 → 派发 Remote 事件（data 只有 id），同步插件累计可拉取条数
         ├── INSERT → EntityRemoteCreatedEvent
         ├── UPDATE → EntityRemoteUpdatedEvent
         └── DELETE → EntityRemoteRemovedEvent
```

### 连接与断开

```typescript
// 启动实时订阅
await rx.connect('supabase');

// 断开订阅
await rx.disconnect('supabase');
```

## RPC 函数

适配器依赖以下 PostgreSQL 函数（需在 Supabase 数据库中预先创建）：

### rx_mutations

事务性批量操作：写入实体表，再照真正落库的行写变更记录：

```typescript
// 内部调用示意
const { data } = await client.rpc('rx_mutations', {
  p_upserts: [{ table: 'todos', schema: 'public', data: [...] }],
  p_updates: [{ table: 'todos', schema: 'public', data: [{ id, completed: true }] }],
  p_deletes: [{ table: 'todos', schema: 'public', ids: [...] }],
  p_changes: [...],        // 源变更：本机编号、编辑时间、事务号与想改的列
  p_skip_sync: true         // 推送：业务写全部做完之后，照落库的行统一写日志
});
```

| 参数                 | 类型      | 说明                                                                                                |
| -------------------- | --------- | --------------------------------------------------------------------------------------------------- |
| `p_upserts`          | `json[]`  | 按表分组的新增实体（全部列），`INSERT … ON CONFLICT DO UPDATE`                                      |
| `p_updates`          | `json[]`  | 按表分组的修改实体（`id` + 修改的列），普通 `UPDATE`                                                |
| `p_deletes`          | `json[]`  | 按表分组的删除 ID                                                                                   |
| `p_changes`          | `json[]`  | 源变更，一条对应本机的一次修改。服务端取它的编号、编辑时间、事务号与想改的列，日志内容取自落库的行  |
| `p_skip_sync`        | `boolean` | `true` 是推送：业务写做完之后统一写日志。`false` 是直写：触发器当场写日志，不能带 `p_changes`       |
| `p_deferred_columns` | `json[]`  | 可选。外键成环时先写空、再补写的外键列 `{schema, table, column}`，见[外键成环](#外键成环的三遍执行) |
| `p_backend_id`       | `uuid`    | 可选。调用方认定的远端身份，见[写入核对远端身份](#写入在同一个事务里核对远端身份)                   |

实体表按 `p_upserts` → `p_updates` → `p_deletes` 的顺序执行。返回对象的 `upserted` 数组包含新增行，直写事务（`p_skip_sync = false`）另包含修改的服务器行；推送不返回修改行。`updated` / `deleted` 为计数；推送还返回变更 ID 映射，启用推送回执时另含逐实体结果。

一批里唯一值换了手也写得进去（服务端脚本 0.0.32 起）：改名后或删掉后用旧名新建、几条接力改名。撞上唯一约束的那几条往后放，等同批别的写完再试，引用着它们的行一起等；没有换手的推送不多跑一遍。区间排他（`EXCLUDE`）也一样：挪开一个会议、再占它的时段。旧名让出来之后，接手的那一行引用的父行不在远端时，只有它（和引用它的行）以 `dependency` 被拒，其余照常写入。日志里，让出唯一值的排在占用它的前面。

同步插件会把经过临时值的互换、改挂到接手旧名的新父行拆成几次请求推上去，前提是让出与用上，以及夹在它们中间的改挂不全在同一个本地事务里（见[推送顺序](../collaboration/sync.md#推送顺序)）。一次请求里始终排不开的整批报 `23505`，一行不写，修改留在本地等着推送：

- 几条互换唯一值。
- 子行要改挂到接手旧名的新父行，旧父行又在同一批删除，外键是 `ON DELETE CASCADE`：先删旧父行会把子行一起带走。`@aiao/rx-plugin-sync` 会把这几步分成几次请求推送，只有连同改挂全写在同一个本地事务里的才会撞上，见[推送顺序](../collaboration/sync.md#推送顺序)。
- 外键成环时，补写的列指着还在等旧名的行。同一批里有行接手旧名、另一处补写的列又指向别人已经删掉的行时也一样，不会只拒那一条。
- 真有重复。

前三种，先把接手唯一值的几条（互换的几条、新父行、还在等旧名的行）都改成临时值，推送一次，再改成最终的值推送一次。推送只看每条记录最后的样子，还没推送就改回最终的值，等于没改。真有重复的，改掉重复的值再推送。

这些不算逐实体的「被拒」：被拒的修改会在本地对齐成远端的样子、不再推送。

#### 修改的语义

本地修改推送为普通 `UPDATE`：只改载荷里出现的列，未出现的列保持远端原值；只受目标表的 UPDATE 与 SELECT 策略约束，不受 INSERT 策略约束。因此 owner 型策略下推送不必携带 `owner` 列，开放共享编辑的表上可以修改他人创建的行。

`mutations()` 同样把修改发到 `p_updates`。该批量直写路径使用序列化整实体，没有逐列脏追踪：`id` 用于定位，`createdBy` 不下发，其余出现的列参与 UPDATE，`updatedBy` 注入当前用户。服务器通过 `UPDATE … RETURNING` 返回实际写入的行，调用方可从 `mutations()` 返回值读取 `updatedAt` 等服务器字段；新增仍走 `p_upserts`。

普通单实体修改的 `save()` 经 `EntityManager.update` → `SupabaseRepository.update`，原本就执行 PostgREST 普通 UPDATE；只有需要批量图变更时才走 `mutations()`。现有 `EntityManager.save` 丢弃批量 RPC 的返回值并返回原实体，本次不改变这一行为，不承诺 `save()` 自动合并服务器字段。

`rx_batch_update_rows` 以 `SECURITY INVOKER` 执行 UPDATE 并返回行；直写角色需要返回列的 SELECT 权限，修改后的行也要满足 SELECT 策略。推送与原 `rx_batch_update` 计数入口继续使用不带 RETURNING 的 UPDATE，保留原有列权限与 RLS 可见性语义，不因本次返回值需求新增全列 SELECT 或修改后行可见性要求。

某条修改更新到 0 行时抛错，不会静默跳过，也不会插入残缺行：

| SQLSTATE | `details.reason` | 含义                                   |
| -------- | ---------------- | -------------------------------------- |
| `42501`  | `denied`         | 行仍存在，但调用方的行级权限不允许修改 |
| `RX001`  | `gone`           | 行已不存在（被删除）                   |

两种错误的 `details` 都是 JSON 文本，键为 `op` / `schema` / `table` / `entityId` / `reason`；`message` 以 `rx:` 开头。直写的 `mutations()` 抛 `SupabaseDataError` 并整批回滚。推送是否整批失败或返回逐实体拒绝，取决于是否启用[推送回执](../migration/supabase-push-receipts.md)。

数据库没报错、却没留下来的写入，推送回执里也是 `denied`，`message` 是 `rx: the database did not keep this write`：触发器丢掉了新建，或者把修改改回了原样。只有创建、更新的时间和人变了的，等于没改到。触发器整行丢掉了修改、拦下了删除的，一行都没改到，`reason` 同样是 `denied`，`message` 跟权限不够的一样，是 `rx: UPDATE denied by row-level security: …`、`rx: DELETE denied by row-level security: …`。

区分「被拒」与「已不存在」依赖存在性探针 `rx_existing_ids`（`SECURITY DEFINER`，只接受挂了 Aiao 同步触发器的表），它绕过行级权限回答「这些 id 是否存在」，不返回任何列值。从旧版本升级见 [Supabase 修改推送语义迁移](../migration/supabase-update-push.md)。

#### 重推不会写第二遍

设备没等到答复就会重推。收下的每条源变更在 `rx_push_receipt` 留一行回执，按推送的账号分开记，重推时靠它认出来。`p_changes` 每条都要带 `clientId`、`localId` 与 `createdAt`：

- 服务端认的是哪个账号、本机编号多少、哪条记录、哪个分支、什么时候改的。换了 `clientId` 也认得出。
- 收过的不再写，答复里仍是第一次的日志编号。
- 一条记录只收过一部分的，只写没收过的那几列，不会盖掉别人在这中间的修改。
- 没带 `createdAt` 的，`clientId`、类型和内容都一样才算同一条。连 `clientId` 也没有的每次照写，不留回执。

回执不过期，一行约 200 字节，清空日志表（`TRUNCATE rx_change`）时一起清掉。

#### 日志照落库的行写

推送（`p_skip_sync = true`）时，同步触发器把每一行从什么变成什么先收着。业务写全部做完之后，服务端把它们合并、排好先后，统一写进 `rx_change` 与 `rx_change_history`，和业务写同一个事务：

- **内容取自落库的行。** 触发器改过的列、列的默认值、取整过的小数，日志里都是数据库里的样子。没有改到行，就没有日志。
- **时间写成客户端的样子。** `timestamptz`、`timestamp` 列（含它们的数组）在日志、历史、按区拉取的行里都是 UTC、毫秒、带 `Z`（`2026-01-01T10:00:00.000Z`），多出来的微秒截掉。直接改表写的也一样。`date`、`time` 列照数据库的写法（`2026-01-01`、`10:00:00`），`json`、`jsonb` 列的内容不动。实体上 `PropertyType.date` 的属性要用前两种列。
- **一次推送里，同一条记录改几次，合成一条。** `columnTimes` 记每一列最后改的时间。
- **排好先后。** 新增和修改，父在前、子在后；删除，子在前、父在后；让出唯一值、让出时段（区间排他）的，排在占用它的前面。几条互相等着、排不出先后的（互相引用的一起删掉；改挂到接手旧名的新父记录），先把引用空出来，不能空着的换成别的记录，随后补一条写回真的。补的只进日志，不进历史。
- **先后照数据库里的约束排。** 只在实体上声明、数据库里没有建的，服务端不知道：唯一约束、区间排他、检查约束、必填的引用。设备拉取时一页正好断在换手的中间，可能存不下。数据库里也建上同样的约束。
- **数据库另外改过的值，推送的设备也收得到。** 落库的不是它推的样子时，再补一条不带 `clientId` 的日志，只写它不知道的那几列。它还没拉到别人的修改，就改了或者删了同一条记录，也补一条，不然拉到别人那条旧的会盖回去。只有创建时间、更新时间不同的不补。分区表不用补：按区拉取不跳过自己推的，取的又是当前行。
- **登录用户没有读取权限的列不进日志**，只留在[远端变更历史](#远端变更历史)里。整张表一列都没让他读的除外，那种表只靠日志下发。

直写业务表（`mutations()`、SQL、服务端函数）时，触发器当场写日志，改一次一条，内容同样取自落库的行。

#### 级联删除的日志

删父行时由外键带走的子行没有显式下发，也各有一条 DELETE；外键被置空的子行各有一条 UPDATE。这些日志的 `clientId` 与 `localId` 是空的，推送父删除的那台设备自己也拉得到。未分区表的 DELETE 日志里，`beforeData` 是删除前的整行，`afterData = null`、`snapshotComplete = true`。置空的那条沿用这条记录上一次的编辑时间，别人攒着没推的修改不会被它盖掉。

显式删除的子行只记一条，带着自己的编号。它先被行级策略拒绝、随后又被允许的父删除带走的，以真正发生的为准，回执记为 `applied`。同批先新增或修改子行、再删父行的，合并之后只剩真正的变化：本来就有的子行记一条 DELETE；同批新建的子行又随父行没了，没有日志，回执报被拒。

外键动作会动到调用方按业务表 RLS 看不到的子行，日志里有登录用户有列权限的全部列，与直接改表时相同。业务表 RLS 不会自动给日志提供逐行授权隔离，日志的读取策略必须按应用的数据边界单独设计。

#### 写入在同一个事务里核对远端身份

给了 `p_backend_id` 时，`rx_mutations` 先在入口与 `rx_backend_id()` 比一次，远端已换身份时一行不写就拒绝；写完日志之后再比一次。这时本事务持有 `rx_change` 上的锁，换身份的唯一途径 `TRUNCATE rx_change` 要等它结束。对不上抛 `RX005`，`DETAIL` 是远端当前的身份，整个事务回滚：业务行、日志、变更历史与实时通知一条不留。对上了，响应多一个 `backend_id`。不给时与从前逐字相同。

服务端在 `rx_server_protocol()` 里声明 `pushBackendCheck: 1`。适配器连接时探到它，`supportsExpectedBackendId` 为 `true`；同步插件给每一批推送带上本地同步记录绑定的身份，回执落库之前不再单独问；有行被拒时例外，要先读这些行的远端当前值，读完再核对一次身份。适配器把 `RX005` 交回成 `{ results: [], backendId }`，同步插件据此报 `RemoteBackendMismatchError`。

#### 写入并读取：rx_mutations_reconcile

`rx_mutations_reconcile(p_backend_id, p_requests, p_limit, p_conditional, p_upserts, p_deletes, p_changes, p_updates, p_deferred_columns)` 把一次写入与推后对账的读取放进同一个事务（US-044），可选做条件写入（US-247）：

1. 先比远端身份，对不上只回 `{ backendId }`，一行不写。
2. 拿锁与写入之前先核对请求：最多 4 个范围，`p_limit` 在 1～100，游标是非负整数（快照没拉完的客户端先拉取，不走这里），每个范围的分区按服务端登记推出来（与 `rx_sync_exchange` 同一个规则：登记的 `bucketScope` 是 `public` 时为 `public`，是 `user` 时为调用者自己的 `user:<自己>`），对不上报 `22023`。
3. `p_conditional` 为真时，按推出来的分区取事务级咨询锁（按分区名排序，逐个 `pg_advisory_xact_lock(hashtext('rx_bucket'), hashtext(<分区名>))`），再看每个范围在游标之后有没有别的客户端写的日志（按 `clientId` 认，本客户端早先推上去的不算；`p_changes` 第一条必须带 `clientId`）。有就一行不写，回 `{ conflict: true, exchange }`。判定要求读已提交隔离级别。
4. 写入照常走 `rx_mutations`（逐项回执，写入事务里核对 `p_backend_id`），写完按 `p_requests` 读一页，读法与 `rx_sync_exchange` 相同，回 `{ mutations, exchange }`。

读取在写入之后的同一个事务里：写日志的事务持有日志追加锁直到提交，本事务日志之前的 id 都已提交、读得到，所以从推前的游标读起不会越过别处的改动。读取发生在锁持有期间，所以范围与每页行数都有服务端上限；同步插件每页读 100 行，超出时 `hasMore` 续页。函数只授给 `authenticated`，读取以调用者身份受 RLS 与列权限约束。服务端在 `rx_server_protocol()` 里声明 `mutationsReconcile: 1`，适配器连接时探到它，`supportsMergeReconcile` 为 `true`。

清空同一个分区的服务端命令要参与条件写入，就先取同一把分区锁，再写业务行与日志。Admin 模板的结算 `storefront_place_order` 是这样做的：条件写入核对到写完之间，结算清空购物车插不进来。

#### 外键成环的三遍执行

两张表互相持有外键时（例如 shop 的 `"user"."idCardId"` ↔ `id_card."ownerId"`，都不是 `DEFERRABLE`），同批新建的一对无论先写哪一行都会撞外键。客户端在环上的可空外键处断环（见[外键成环](../collaboration/sync.md#外键成环)），把要先写空的列放进 `p_deferred_columns`，`rx_mutations` 在同一个事务里分三遍执行（US-038）：

1. 写 INSERT / UPDATE，延迟列先从载荷里拿掉：新建的行这一列为空，修改不动这一列；
2. 在执行 DELETE 之前补写延迟列；
3. 执行 DELETE。

补写以调用者身份执行普通 UPDATE，所以环上的表要给行的创建者开 UPDATE 策略。启用推送回执时，补写失败（`23503` / `42501` / `RX001`）的实体按补写的错误记为被拒，整轮回滚之后不带它重来，其余实体照常写入；被拒的实体被别的实体依赖时，那些实体随之以 `dependency` 被拒。配对校验与重推的认法都不变；先写空、再补写，日志里只有一条，是补写之后的样子。不带 `p_deferred_columns` 时只走一遍，与从前逐字相同。

延迟列在写任何东西之前校验，不合格就以 `RX003` 拒绝整次调用：

| 不合格的延迟列                                  | `RX003` 的 `message`                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| 参数不是 JSON 数组                              | `rx: p_deferred_columns must be a JSON array`                                         |
| 元素缺键、或标识符不合法                        | `rx: invalid deferred column …`                                                       |
| 表或列不存在                                    | `rx: deferred column table … does not exist` / `rx: deferred column … does not exist` |
| 列是 `id`                                       | `rx: the id of … cannot be deferred`                                                  |
| 列非空                                          | `rx: deferred column … is NOT NULL`                                                   |
| 列不属于任何外键                                | `rx: deferred column … is not part of a foreign key`                                  |
| 列所在的复合外键是 `MATCH FULL`（一列空就违约） | `rx: deferred column … belongs to a MATCH FULL foreign key`                           |

延迟列只对 main 分支生效：非 main 分支只写日志、不写业务表，客户端不发这个参数。服务端还没有这个参数时，PostgREST 找不到七个参数的签名（`PGRST202`），客户端报 `SupabaseConfigError`，指向[迁移说明](../migration/supabase-fk-cycle-push.md)；没有环的模型不发这个参数，照常推送。

### 同步状态统计 RPC

同步插件的状态统计（`syncManager.getAllRepositorySyncStatus()`，以及实时订阅恢复之后的待拉数重算）一轮只问一次远端，不随仓库数增加；`pull()` 也只在开头问一次登记信息（US-236）：

| 函数                       | 参数                                  | 用途                                                                                                                                |
| -------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `rx_entity_sync_infos`     | `p_entities jsonb`                    | 一次问齐多个实体的登记信息，按传入顺序返回，每一项就是 `rx_entity_sync_info` 的答案                                                 |
| `rx_pending_change_counts` | `p_probes jsonb, p_branch_ids text[]` | 一次数清多个仓库（分区实体细到一个区）在游标之后、给定分支上、不是本机推上去（`excludeIds`）的日志条数，以调用者身份按日志表 RLS 数 |

两个函数都是 `SECURITY INVOKER`，授给 `anon` 与 `authenticated`：anon 只数得到可读的分区，数不到未分区日志；分区此刻已被撤销时数出 0。自定义远端适配器可以不实现对应的 `getEntitySyncInfos` / `countPendingChanges`，同步插件会逐个问，结果相同。

### 树查询 RPC

| 函数                   | 参数                 | 用途                   |
| ---------------------- | -------------------- | ---------------------- |
| `get_descendants`      | `root_id, max_level` | 递归 CTE 查询子孙节点  |
| `get_root_descendants` | `max_level`          | 查询所有根节点及其子孙 |
| `get_ancestors`        | `node_id, max_level` | 递归 CTE 查询祖先节点  |

## Pull/Push 同步

### 拉取变更

```typescript
// 基于游标拉取远程变更
const changes = await adapter.pullChanges(sinceId, limit);
```

- 使用 `AiaoRxChange.id`（自增）作为游标
- 支持 `repositoryFilter` 按实体过滤
- 支持 `filter`（RuleGroup）行级过滤
- 返回 `RemoteChange[]`，按 `id ASC` 排序

### 合并变更

```typescript
// 事务性双写：实体表 + AiaoRxChange 表
const maxChangeId = await adapter.mergeChanges(actions);
```

解析 `entityKey` 格式 `namespace:entity:entityId`，通过 `rx_mutations` RPC 实现原子性操作。

## 关系查询

适配器支持通过 PostgREST 的嵌套查询语法 实现关系数据的自动 JOIN：

| 关系类型     | 支持 | 示例                      |
| ------------ | ---- | ------------------------- |
| 多对一 (m:1) | ✅   | `order.customer`          |
| 一对一 (1:1) | ✅   | `user.profile`            |
| 一对多 (1:m) | ✅   | `customer.orders`         |
| 多对多 (m:n) | ✅   | `post.tags`（通过中间表） |

### 嵌套 WHERE 查询

支持通过点号路径查询关联实体的属性：

```typescript
// 查询有订单金额 > 100 的客户
const customers = await Customer.find({
  where: {
    'orders.amount': { $gt: 100 }
  }
});
```

## 查询操作符映射

| Aiao 操作符             | PostgREST 映射                   |
| ----------------------- | -------------------------------- |
| `=` / `!=`              | `eq` / `neq`                     |
| `<` / `<=` / `>` / `>=` | `lt` / `lte` / `gt` / `gte`      |
| `in` / `notIn`          | `.in()` / `.not('in')`           |
| `contains`              | `ilike.*value*`                  |
| `startsWith`            | `ilike.value*`                   |
| `endsWith`              | `ilike.*value`                   |
| `between`               | `.gte().lte()`                   |
| `null` / `notNull`      | `.is(null)` / `.not('is', null)` |
| `exists` / `notExists`  | 关联表 `!inner` JOIN             |

## 错误处理

```typescript
import {
  SupabaseSyncError,
  SupabaseConfigError,
  SupabaseNetworkError,
  SupabaseDataError
} from '@aiao/rx-adapter-supabase';

try {
  await rx.connect('supabase');
} catch (error) {
  if (error instanceof SupabaseConfigError) {
    // 配置错误：URL 或 Key 无效
  } else if (error instanceof SupabaseNetworkError) {
    // 网络错误：无法连接 Supabase
  } else if (error instanceof SupabaseDataError) {
    // 数据错误：类型转换失败等
  }
}
```

| 错误类型               | code                          | 场景                                            |
| ---------------------- | ----------------------------- | ----------------------------------------------- |
| `SupabaseConfigError`  | `CONFIG_ERROR`                | URL/Key 配置无效                                |
| `SupabaseNetworkError` | `NETWORK_ERROR`               | 网络连接失败                                    |
| `SupabaseDataError`    | 数据库错误码，或 `DATA_ERROR` | 远端拒绝（RLS、约束、行已不存在等）、响应不合规 |

远端返回了数据库错误时，`SupabaseDataError.code` 是那个错误码（SQLSTATE，如 `42501`、`RX001`；或 PostgREST 的 `PGRST*`），
`details` 是数据库的 `DETAIL`，`HINT` 会拼进 `message`；没有错误码的数据错误（响应形状不对、类型转换失败）`code` 为 `DATA_ERROR`。

## 数据类型转换

从 Supabase 返回的数据会自动转换：

| 属性类型                               | 转换规则         |
| -------------------------------------- | ---------------- |
| `date`                                 | `string → Date`  |
| `boolean`                              | `Boolean(value)` |
| `keyValue`                             | 递归转换嵌套属性 |
| `json` / `stringArray` / `numberArray` | 原样保留         |

`bigint` 与 `binary` 不在远程转换表中。需要保留原始类型与精确值时，请将对应实体配置为
local-only 并使用 SQLite family 或 PGlite；不要用 string/base64 fallback 绕过校验。

## 性能优化

1. **使用 QueryCache 模式**：`fetchMetadata` 只传输 `{id, updatedAt}`，大幅减少网络流量
2. **批量操作**：使用 `saveMany()` / `removeMany()` 代替逐条操作，减少 HTTP 请求数
3. **事务性双写**：`mutations()` 通过单次 RPC 调用完成所有操作，保证原子性
4. **游标同步**：基于自增 ID 而非时间戳，避免重复拉取

## 多对多中间表

多对多的连接实体推上远端、拉回本地，远端的中间表要按实体的形状建（US-228）：

```sql
CREATE TABLE shop."Category_OrderItem" (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  "categoriesId" uuid NOT NULL REFERENCES shop.category (id) ON DELETE CASCADE,
  "orderItemsId" uuid NOT NULL REFERENCES shop.order_item (id) ON DELETE CASCADE,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" varchar,
  "updatedBy" varchar,
  PRIMARY KEY ("categoriesId", "orderItemsId"),
  CONSTRAINT "Category_OrderItem_id_key" UNIQUE (id)
);

SELECT public.rx_enable_sync_for_table('Category_OrderItem', 'shop', 'Category_OrderItem');
```

- 表名、实体名都是连接实体名（两端实体名按字母序拼接），外键列是两条关系名加 `Id`。
- `id` 唯一：推送按它定位行（载荷里的 `id`、`rx_batch_upsert` 的 `ON CONFLICT (id)`），同步触发器按它记日志。
- 主键是两端外键：PostgREST 只把外键在主键里的表认作多对多中间表，主键换成 `id` 之后跨中间表的嵌入查询（`select=*,category(*)`）就找不到关系。两端成对唯一也由它保证。
- 两端外键 `ON DELETE CASCADE`：删掉任一端时关联行一起删掉。经推送删除时客户端已经按子在前推了关联行的删除；直接写业务表删掉一端时，触发器同样给级联删掉的关联行记日志，其他客户端拉取之后关联消失。
- 登记同步时顺带装上 `updatedAt` 触发器。

客户端关联行的 id 由两端 id 派生（[关联行的 id](../model-definition/relations.md#关联行的-id)），两个客户端并发关联同一对推上来的是同一个 id：后到的那次按 `id` upsert，远端只有一行，推送不失败。服务端自己写关联行时用同一个公式，不然之后客户端关联同一对会撞主键（`23505`）：

```sql
INSERT INTO shop."Category_OrderItem" (id, "categoriesId", "orderItemsId")
VALUES (
  extensions.uuid_generate_v5(
    '9fb02b21-84d4-40f2-8847-bb5c3878b0e0',
    'rxdb-junction:v1:shop.Category_OrderItem|categoriesId=' || $1::uuid || '|orderItemsId=' || $2::uuid
  ),
  $1,
  $2
);
```

外键按属性名排序拼接，uuid 写成小写（`uuid::text` 本就是小写）；`uuid_generate_v5` 来自 Supabase 默认装在 `extensions` schema 的 `uuid-ossp`。两端是文本主键时，每个值先转义 `%` 与 `|`，与客户端同一规则：`replace(replace("categoriesId", '%', '%25'), '|', '%7C')`；uuid 与数字不含这两个字符，上面的写法照用。不带 `id` 直写时取 `gen_random_uuid()`，只适合客户端不会再关联的那些对。已有的随机 id 关联行怎么处理见[迁移说明](../migration/many-to-many-junction-id.md)。

## 远端变更历史

同步日志 `rx_change` 只是同步通道：分区日志不带正文，未分区日志对全部已登录身份可读，两者都不记操作者。要看一行被谁、从哪条路径、怎么改过，读远端变更历史（US-229）。

登记了同步的业务表每次生效的写入都在 `rx_change_history` 记一条，分区表与未分区表一样。历史与业务写入在同一事务里，被拒、回滚的写入不记；非 main 分支的推送只写日志、不写业务表，也不记。

| 字段                       | 含义                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `beforeData` / `afterData` | 写入前、写入后的整行；新增没有前像，删除没有后像                                                                               |
| `patch` / `inversePatch`   | 这次改了什么、撤回这次写入要改回什么                                                                                           |
| `actor` / `role`           | 操作者 `auth.uid()` 与 JWT 里的角色；`service_role` 或没有会话的写入，`actor` 为 `null`                                        |
| `source`                   | `trigger`：直接写业务表；`push`：经 `rx_mutations` 推送；`cascade`：推送里数据库顺带改的行，例如删父行时由外键带走或置空的子行 |
| `clientId` / `localId`     | 推送这条变更的客户端与它的本地变更编号，几次修改合成一条的取最早那个；直写与顺带改的行为 `null`                                |
| `bucket`                   | 写入时这一行所在的区，换区的修改记新区；未分区实体为 `null`                                                                    |
| `changeId`                 | 同一次写入在 `rx_change` 里的 id                                                                                               |

一次推送里，同一条记录的几次修改合成一条，记改之前和改之后；0.1.0 之前的服务端脚本是一次一条。撤销掉的那一对在本机就摘掉了，不会推上去。快照取自落库的行，与业务表一致；登录用户没有读取权限的列也记，读取时再按列权限脱敏。

### 读取历史

历史表开着 RLS 并 `FORCE`、不建策略，客户端角色直接 `SELECT` 一律被拒。读取只经 `rx_entity_history`（`SECURITY DEFINER`，只授给 `authenticated`，anon 没有执行权）：

- 只返回调用者**当前**能编辑的行的历史，由 `rx_caller_can_edit` 判定；判否的条目不返回，也不报错。
- 判定用每条历史记录时的行（`afterData`，删除取 `beforeData`）。一行从租户 1 改到租户 2 之后，改动前的历史只对租户 1 的成员可见，改动后的只对租户 2 的成员可见；行删掉之后，它的历史照样按删除前的行开放。
- 一条修改的前像另判一次：换租户的那一条记在租户 2，它的 `beforeData` 与 `inversePatch` 是租户 1 的旧行。调用者不能编辑改动前的行时，这两个字段为 `null`，只交回改动后的一侧（`afterData` 与 `patch`）；两个租户都能编辑的成员两侧都看得到。
- 四个正文字段逐列按调用者角色的列 `SELECT` 权限脱敏：没有列权限的列在哪个正文字段里都不出现。
- 按 `id` 升序（即写入顺序）分页，一页 1～1000 条，默认 100 条。

适配器的 `getEntityHistory` 包了这个 RPC，`createdAt` 转成 `Date`，其余字段与上表一致：

```ts
import type { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';

const adapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
const page = await adapter.getEntityHistory(CatalogItem, item.id, { limit: 50 });
const last = page.at(-1);
const nextPage = last ? await adapter.getEntityHistory(CatalogItem, item.id, { afterId: last.id, limit: 50 }) : [];
```

anon 调用、远端没有这个 RPC 或返回的不是历史数组时抛 `SupabaseDataError`；连不上远端时与其他远端调用一样抛 `NetworkOfflineError`。本机还没推送的修改不在远端历史里，它们在本机的撤销历史里（`rx.versionManager.history(Entity)`）。

### 按自己的权限模型判定

平台默认的 `rx_caller_can_edit_default`：未分区实体看调用者角色对业务表有没有 `UPDATE` 权限；分区实体只认调用者自己的 `user:<auth.uid()>` 区，公开区与其他区默认谁都看不到。权限模型不同的部署方用 `CREATE OR REPLACE` 覆盖 `rx_caller_can_edit`（签名不变），与[配置 caller buckets](#配置-caller-buckets) 同一模式；只改自己关心的实体，其余交回默认。dev-rx-supabase 的商品只对所属租户里有 `edit` 的成员开放（员工看不到），与 `catalog_items_member_*` 写策略同口径，都经 `rx_caller_scopes` 读成员权限（见[配置成员权限](#配置成员权限)）：

```sql
CREATE OR REPLACE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN p_namespace = 'public' AND p_entity = 'CatalogItem' THEN
            ('tenant:' || (p_row->>'tenantId')) = ANY(public.rx_caller_scopes('edit'))
        ELSE public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
    END
$$;

REVOKE ALL ON FUNCTION public.rx_caller_can_edit(text, text, jsonb) FROM PUBLIC, anon, authenticated;
```

未分区实体的默认只看表级权限。业务表用 RLS 按行限制编辑（例如只能改自己创建的行）时，默认判定比 RLS 宽：有表级 `UPDATE` 权限的已登录身份读得到这张表全部行的历史。正文本来就在对已登录身份可读的未分区日志里，多出来的是操作者与来源；这样的表也要覆盖判定，与 UPDATE 策略同口径。

`p_row` 是记录时的整行，判定只能用它和调用者的身份，不能假设这一行现在还在业务表里。判定函数只在读取 RPC 里以属主身份调用，覆盖之后同样收回客户端角色的执行权，免得它成了探测别人权限的通道。重新执行 `04-rx-utils-functions.sql` 会把它恢复成平台默认，所以要把自己的覆盖放进[升级命令](../migration/supabase-server-change-log.md#升级命令)。`02-rx-sync-functions.sql` 对 `rx_caller_buckets()` 同理，见[配置 caller buckets](#配置-caller-buckets)。

### 保留期限

历史默认永久保留。每次生效的业务写入一条，条数与 `rx_change` 同阶；每条带两份整行快照与两份补丁，体积约为带正文的未分区日志的 1.5 倍（demo 的商品一条约 1 KB）。历史不参与同步，清理旧历史不影响任何客户端的拉取与推送；归档策略尚未提供，需要时以 `service_role` 或数据库属主身份按 `createdAt` 自行清理。

## 生产部署

### 升级服务端脚本

已经在用的库，不管停在哪个版本，都用同一条命令升级。它在一个事务里做完，任何一步失败就整批退回。命令、先后次序、要停多久、怎么退回，见[升级 Supabase 服务端到 0.1.0](../migration/supabase-server-change-log.md)。**先升级服务端，再上线新版客户端。**

下面各节说明服务端脚本里有哪些东西、要留意什么。升级命令一次装齐，不用按节分别执行。

各节说到「新客户端连旧服务端」时，指的是 0.0.33 及更早的客户端。0.1.0 的客户端（计划中）连到没升级到 0.1.0 的服务端，会拒绝同步。

### 从改名前的服务端升级（0.0.30）

0.0.30 把参考 SQL 的表、函数、触发器、策略与 Realtime 频道从 `rxdb_*` 改成了 `rx_*`，服务端不留旧名别名。已部署 0.0.29 及更早或改名之前参考 SQL 的库，在升级命令最前面加上 `docker/sql/production/rx-rename-upgrade.sql`，见[从 0.0.29 及更早的版本升级](../migration/supabase-server-change-log.md#从-0029-及更早的版本升级)；自己的覆盖先改成新名。改名脚本原地改名，数据、序列、远端身份、权限与 RLS 都不变，拉取游标照常有效；提交前核对整批完整，不完整整批回滚。已有的分区列 `rxdb_bucket` 不改名，新版 02 两个列名都认。连接时适配器先问 `rx_server_protocol()`，服务端还停在旧名时报带升级指引的 `SupabaseConfigError`。改了哪些名字，见[迁移说明](../migration/persisted-identifiers.md)。

### 让日志 id 顺序等于提交顺序

`rx_change` 上的触发器 `rx_change_serialize_append`（在 02 里）让日志 id 的顺序等于提交的顺序，拉取游标不会漏行。装上它之前已经漏掉的变更怎么补，见[迁移说明](../migration/supabase-change-log-order.md#升级前已经漏掉的变更)。

### 装上远端身份

远端身份存在单行表 `rx_backend`，经 `rx_backend_id()` 读。新客户端连到没有它的库时，同步入口报 `Could not find the function public.rx_backend_id`，要先升级服务端。见[迁移说明](../migration/supabase-remote-backend.md)。

有意重置远端时，推倒重建或 `TRUNCATE public.rx_change` 都会自动换身份，已有客户端停下来等应用改绑。
只 `DELETE` 日志、不重置序列时游标仍然有效，身份不变；手工 `ALTER SEQUENCE ... RESTART` 认不出来，要同时换一个身份。

### 更新 UPDATE 与级联删除函数

修改推送走普通 `UPDATE`、直写返回落库的行、删除的日志照实际发生的写，都靠 02 与 04 配套，不能分别提交。升级命令在一个事务里换掉两份。只换了其中一份的，推送会停下并报 `RX006`，点名哪一份过旧。以前是什么行为，见[迁移说明](../migration/supabase-update-push.md)。

### 装上远端变更历史

历史存在 `rx_change_history`，经 `rx_entity_history` 读。覆盖过 `rx_caller_can_edit` 的，把覆盖放进升级命令。客户端不升级也能继续同步，读历史要升级到带 `getEntityHistory` 的适配器。升级之前的写入没有历史。见[迁移说明](../migration/supabase-change-history.md)。

### 装上外键成环的推送

`rx_mutations` 的参数 `p_deferred_columns`。旧客户端不传它，照常推送。环上的表要给行的创建者开 UPDATE 策略。见[迁移说明](../migration/supabase-fk-cycle-push.md)。

### 装上写入核对远端身份

`rx_mutations` 的参数 `p_backend_id`，`rx_server_protocol()` 声明 `pushBackendCheck`。旧客户端不传它，照常推送，响应形状不变；新客户端连旧服务端时照旧单独核对。见[迁移说明](../migration/supabase-remote-backend.md#批读与写入在请求里核对)。

### 装上写入并读取与条件写入

函数 `rx_mutations_reconcile`，只授给 `authenticated`，`rx_server_protocol()` 声明 `mutationsReconcile`。不带读取的推送与旧客户端不受影响；新客户端连旧服务端时协商不出能力，条件推送照原来的先拉后推。见[迁移说明](../migration/supabase-remote-backend.md#写入带回读取与条件写入)。

### 装上成员权限

`rx_caller_grants()` 与 `rx_caller_scopes()`。只装平台默认、不覆盖时，每个登录用户只在自己的 user 区上有 `read + edit`，现有的写策略与同步都不受影响。要按成员权限分管理员与员工，先覆盖 `rx_caller_grants()`，再把写策略与历史判定改判 `edit`（[配置成员权限](#配置成员权限)），三者都写进自己的覆盖脚本，随升级命令一起装。客户端无需升级；给实体声明作用域、让本机也按成员权限判定的客户端（[本机按成员权限判定](#本机按成员权限判定)），要等服务端装好之后再上线，否则连接报错。见[迁移说明](../migration/supabase-member-permissions.md)。

### 只接身份与授权的部署

实例里没有实体经 Supabase 同步、只为身份核对与授权快照连上的项目（[只接身份与授权](#只接身份与授权)），服务端只执行 `docker/sql/production/rx-identity-grants-only.sql` 与自己对 `rx_caller_grants()` 的覆盖，不需要 01～04 与生产权限脚本，也不用跑升级命令；对象清单与成员表写法见[迁移说明](../migration/supabase-member-permissions.md#只接身份与授权最小安装)。

### 装上批量状态统计

`rx_entity_sync_infos` 与 `rx_pending_change_counts`（[同步状态统计 RPC](#同步状态统计-rpc)）。旧客户端不调这两个函数，照常同步；新客户端连到没有它们的服务端时，状态统计与拉取报 `Could not find the function public.rx_entity_sync_infos`。见[迁移说明](../migration/supabase-sync-status-batch.md)。

### 更新日志的读取策略

0.0.31 及更早的生产权限脚本里，`rx_change` 与 `realtime.messages` 的读取策略直接写 `ANY(public.rx_caller_buckets())`，PostgreSQL 对读到的每一行日志都再调一次这个函数：覆盖过它、要查成员表的部署，拉 1000 行就查 1000 遍。新版脚本把判定放进子查询，每条语句只判一次，可见的行不变。它就是升级命令的最后一步，不用另外执行。

### 日志同步只对已登录身份开放

基础 SQL 里的 `docker/sql/01-rx-system-tables.sql` 与 `03-business-tables.sql` 以 `GRANT ALL ON ALL TABLES IN SCHEMA public` 给 `anon` / `authenticated` 授权；Supabase 的默认权限还会在建表、建函数时把执行权授给 `anon`。新装的库执行完基础 SQL 之后，再执行一次生产权限脚本（已经在用的库，它是[升级命令](../migration/supabase-server-change-log.md#升级命令)的最后一步）：

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/production/rx-change-grants.sql
```

脚本收口这几类入口：

| 对象                                                                              | `anon`                              | `authenticated`                                                   |
| --------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------- |
| 变更日志 `rx_change` 与序列                                                       | 只读 `public` 区；其他行由 RLS 隐藏 | 只读；按 caller buckets 过滤，`INSERT` / `UPDATE` / `DELETE` 收回 |
| 分支 `rx_branch`                                                                  | 无权限                              | 只读；写入只经 `rx_enable_sync_for_branch`                        |
| 分支所有者 `rx_branch_owner`                                                      | 无权限                              | 无权限（只经内部函数认领）                                        |
| 通用拉取、推送（`rx_mutations`）、分支登记、`rx_existing_ids`                     | 不能调用；可调用按区只读 RPC        | 可以调用                                                          |
| 写日志与历史的内部函数                                                            | 不能调用                            | 不能单独调用，只在 `rx_mutations` 里生效                          |
| 推送回执 `rx_push_receipt`、客户端编号 `rx_push_client`                           | 无权限                              | 无权限（只由服务端函数读写）                                      |
| 推送里收集行变化的 `rx_change_pending`、升级时换下来的 `rx_change_before_rebuild` | 无权限                              | 无权限                                                            |
| `rx_server_version`、`rx_server_protocol`、`rx_backend_id`、`rx_check_rls`        | 可以调用（连接时用）                | 可以调用                                                          |
| 实时通知频道 `rx:changes` / `rx:changes:bucket:<bucket>`                          | 订阅被拒                            | 旧日志只能接收，分区频道按 caller buckets 接收，不能发送          |
| 远端身份 `rx_backend`                                                             | 只读                                | 只读                                                              |
| 远端变更历史 `rx_change_history` 与序列                                           | 无权限                              | 无权限（只经 `rx_entity_history` 读取）                           |
| `rx_entity_history`                                                               | 不能调用                            | 可以调用；只返回当前能编辑的行的历史，按列权限脱敏                |
| 成员权限 `rx_caller_grants`、`rx_caller_scopes`                                   | 可以调用，结果为空                  | 可以调用；只返回调用者自己的授权                                  |

`anon` 仍可按业务表自己的 GRANT 与 RLS 直接读取公开业务行，也可以调用按区快照与按区变更 RPC。写入、通用日志拉取、分支登记和存在性探针仍然收回。推送之所以连同存在性探针一起收回：推送对「被 RLS 拒绝」与「已不存在」分别报 `42501` / `RX001`，本身就能判断某个 id 是否存在。

远端身份只读的原因：客户端能改这一行，就能让所有客户端误判远端已重置而停止同步；读取经 `rx_backend_id()`，轮换只经 `TRUNCATE rx_change` 的触发器，两者都是 `SECURITY DEFINER`。

分支表、远端身份表与日志表一样开着 RLS、只建读取策略。Supabase 上整库 `GRANT` 很常见，只收回写权限并不牢靠；没有写策略，客户端即便重新拿到写权限也改不了一行。这三张表因此不会被 Supabase Advisor 报成 `RLS Disabled in Public`，[RLS 自检](#rls-自检)默认检查的 `rx_branch` 也能通过。已有部署重新执行一次生产权限脚本即可生效。

脚本可以重复执行。任何含 `GRANT ALL ON ALL TABLES IN SCHEMA public` 的脚本（如 `docker/sql/01-rx-system-tables.sql`）重跑后会把权限放宽回去，01～04 里先 DROP 再重建的函数也会重新带上默认权限，之后都要再执行一次本脚本，所以它总是最后执行。本脚本只收回 Aiao 自己的对象：01 的整库授权会把执行那一刻 public 下的业务表一并放宽，这部分它收不回来。所以从旧版本升级时不重跑 01，走增量脚本，见[从旧版本升级](#从旧版本升级)；在已有业务表的库上首次执行 01 之后，要核对并恢复业务表自己的权限。仓库的开发初始化脚本（`docker/init-db.sh`）与 CI 的 Supabase 环境都在 01～04 之后加载它，开发库与生产同口径；仓库的 Supabase 测试以 `authenticated` 测试用户身份运行，对 `rx_change` 的预置与清理经 `service_role` 身份。

#### 适用边界

未分区旧日志仍对 `authenticated` 可读，而且带完整正文：没有启用 `rx_bucket` 的实体之后的新写入同样记成这种日志，不只是升级前的历史。`SyncType.Filter` 的过滤条件由客户端传入，不构成授权。启用 `rx_bucket` 的实体走按身份分区日志：anon 默认只读 `public`，authenticated 只能读 `rx_caller_buckets()` 返回的分区。过滤条件仍然只能在已授权分区内缩小范围，不能替代业务表 RLS。需要租户隔离的实体应完成生成列、caller buckets、业务表 RLS 和生产权限脚本的部署，再使用按区日志同步。

升级到 0.1.0 时，未分区的表会把现有的每一行写进这种日志。限制了谁能读的表，升级会先停下来列出，由你核对，见[限制了谁能读的表](../migration/supabase-server-change-log.md#限制了谁能读的表)。

#### 非 main 分支按所有者写入

推送非 main 分支时，`rx_mutations` 只写日志、不写实体，业务表的 RLS 管不到它。参考 SQL 因此为每个非 main 分支记录所有者（`rx_branch_owner`，值为 `auth.uid()`）：

- 第一个登记（`rx_enable_sync_for_branch`）或推送该分支的已登录用户认领它。一次推送会顺带上行从未单独登记的祖先分支，它们同样由推送者认领。
- 之后只有所有者能登记、改写它，或往它推送日志；其他用户得到 `42501`（`rx: branch <id> belongs to another user`），整批回滚。
- 分支 ID 在一个后端里全局唯一、先到先得。两个用户各自建了同名分支（例如都叫 `feature-1`），后推送的一方会被拒；常见的名字也可能被别人先登记。给分支起名时带上用户前缀或随机后缀。名字已被占用时，只能由管理员改 `rx_branch_owner`。
- 已有日志或登记、却没有所有者的旧分支一律拒绝写入（`rx: branch <id> has no owner`）。从旧版本升级后，先以管理员身份为仍在使用的分支按分支 ID 补登所有者。只随推送上行的祖先分支不在 `rx_branch` 里，只出现在日志中，列出全部待补登分支的查询见[迁移说明](../migration/supabase-sync-access.md#3-为旧分支补登所有者)：

```sql
INSERT INTO public.rx_branch_owner ("branchId", "ownerId")
VALUES ('feature-checkout', '00000000-0000-0000-0000-000000000000')  -- 换成该分支用户的 auth.users.id
ON CONFLICT ("branchId") DO NOTHING;
```

分区实体的非 main 推送还要过两道检查，都在写日志之前、整批回滚：

- 变更的 `entityId` 要能转成业务表 `id` 列的类型（例如 `uuid` 表收到 `not-a-uuid`），否则得到 `22P02`。
- 变更要能定出分区：分区取 `rx_mutations` 记下的写后、写前快照里的 `rx_bucket`（快照由调用者读得到的当前行或客户端补的 `inversePatch`，加上本次的修改得出），定不出得到 `23502`；定出的分区不在 `rx_caller_buckets()` 里得到 `42501`。非 main 推送不以管理员权限去读业务表的行，免得这一步成了探测别人的行是否存在的通道。

main 推送的分区取自落库的行。这次写让行换了区时，旧区先记一条不带内容的移除，新区再记一条写入，与直接写业务表时相同。删除取删除前那一行的分区；服务端已经没有的那条不用定分区，也没有日志，所以两台设备先后删掉同一条，后推的那台照样成功。

分支列表仍对全部登录者可读，分区日志按 caller buckets 过滤（见上面的适用边界）；多人共享同一分支的写入授权尚未提供。

#### 从旧版本升级

用[升级命令](../migration/supabase-server-change-log.md#升级命令)，然后升级客户端。先只升到 0.0.32 或 0.0.33 的，照 [v0 → 1.0 升级](../migration/v1.md#版本专属破坏性变更)里那一版的步骤。不要为此重跑整份 01：它的整库授权会放宽业务表的权限。任一步失败整批回滚，库停在升级前的状态。库里还是 `rxdb_*` 旧名（0.0.29 及更早）的，命令最前面多一份改名脚本，见[从改名前的服务端升级](#从改名前的服务端升级0030)。02 会把 `rx_caller_buckets()`、04 会把 `rx_caller_grants()` 与 `rx_caller_can_edit()` 恢复成平台默认，覆盖过它们的，都放进命令里 `your-overrides.sql` 那一行。

从分支归用户所有之前的版本（US-225 之前）升级，还要留意：

- 旧客户端订阅的是日志表的 `postgres_changes`，升级之后收不到实时通知；把实体改成分区实体之前，拉取与推送不受影响（之后旧客户端会拉到不带正文的分区日志，先升级全部客户端）。
- 依赖 anon key 同步的应用要先接入登录（或匿名登录）再升级。
- 按区实体还要部署生成列、caller buckets 和对应 RLS。
- 旧分支要补登所有者，见[迁移说明](../migration/supabase-sync-access.md#3-为旧分支补登所有者)。

日志只有两条写入路径：

| 写入路径                                             | 怎么写日志                                                                                                                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 推送 `rx_mutations`                                  | 触发器先把行的变化收着，业务写做完之后由内部函数 `rx_finish_push`（`SECURITY DEFINER`）合并、排好先后，统一写入；main 分支的源变更必须与同批实体写入配对，否则 `RX002` |
| 直接写业务表（`mutations()`，`p_skip_sync = false`） | 同步触发器函数 `rx_log_change_trigger`（`SECURITY DEFINER`）当场写入                                                                                                   |

客户端经 PostgREST 直接写 `rx_change`，得到 `42501 permission denied for table rx_change`。直接调用 `rx_finish_push` 也得到 `42501`（`rx: rx_finish_push may only be called by rx_mutations`）。

### 业务表 RLS 推荐策略

`rx_mutations` 是 `SECURITY INVOKER`，推送以调用方身份落库，业务表的行级安全策略直接决定哪些变更能写进去。建议对每个操作单独写一条策略，不要用一条 `FOR ALL` 覆盖全部操作：

```sql
ALTER TABLE public.todos ENABLE ROW LEVEL SECURITY;

CREATE POLICY todos_select ON public.todos
  FOR SELECT USING (true);

CREATE POLICY todos_insert ON public.todos
  FOR INSERT WITH CHECK ("createdBy" = auth.uid()::text);

CREATE POLICY todos_update ON public.todos
  FOR UPDATE USING ("createdBy" = auth.uid()::text);

CREATE POLICY todos_delete ON public.todos
  FOR DELETE USING ("createdBy" = auth.uid()::text);
```

分开写的原因：

- 修改推送是普通 `UPDATE`，只受 UPDATE 与 SELECT 策略约束（见[修改的语义](#修改的语义)）。`FOR ALL` 的 `WITH CHECK` 同时约束新建行和修改后的行，没法单独放宽修改。
- 「只读不改」「能改不能删」这类组合只有分开写才表达得出来。

`connect()` 默认会检查业务表是否启用了 RLS，见 [RLS 自检](#rls-自检)。

推送被策略拒绝时的表现取决于数据库与客户端的版本：

| 版本                                    | 表现                                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 客户端不传 `p_receipts`（推送回执之前） | 整批回滚：抛 `SupabaseDataError`，`code` 为 `42501`（被拒）或 `RX001`（行已不存在），水位线不推进，整批变更仍待推送                                                                                     |
| 客户端与数据库都支持推送回执            | 逐实体处理：被拒的实体写上 `rejectedAt` 与 `rejection`，不再重推；同一批里其它实体照常落库；被拒列表经 `syncState.lastRejections` 暴露，见 [被拒的推送](../plugins/rx-plugin-sync/README.md#被拒的推送) |

两种版本的组合与升级顺序见 [Supabase 推送回执迁移](../migration/supabase-push-receipts.md)。

### 生产部署的已知限制

- **日志的读取范围**：带 `rx_bucket` 的日志按 `rx_caller_buckets()` 做 RLS，anon 默认只能读取 `public` 区，authenticated 只能读取已授权区。未分区旧日志仍按旧权限对 authenticated 可读。级联删除的日志带着删除前的那一行，登录用户没有读取权限的列除外，业务表的 RLS 不会自动套到日志上。
- **存在性信号**：已登录用户仍能经推送报错或 `rx_existing_ids` 判断某个 id 是否存在，见下文[已知限制](#已知限制)。id 不应承载敏感信息。
- **多人共享分支**：非 main 分支只允许所有者写入，见[非 main 分支按所有者写入](#非-main-分支按所有者写入)。

## 故障排查

### RPC 函数不存在

```text
ERROR: function rx_mutations does not exist
```

确保已在 Supabase 数据库中创建所需的 RPC 函数（`rx_mutations`、`get_descendants` 等）。

新装的库照 01、02、04、生产权限脚本的次序执行一遍。已经在用的库，下面几种报错都是服务端脚本比客户端旧：跑一次[升级命令](../migration/supabase-server-change-log.md#升级命令)，再重试。本地的行与待推变更都原样保留。

| 报错                                                                                                           | 服务端缺什么                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SupabaseConfigError: The Supabase server still runs the reference SQL of 0.0.29 or earlier …`                 | 还是改名前的 `rxdb_*` 对象（有 `rxdb_server_version()`、没有 `rx_server_protocol()`），升级命令最前面要[加上改名脚本](../migration/supabase-server-change-log.md#从-0029-及更早的版本升级) |
| `Could not find the function public.rx_mutations(p_changes, p_deletes, p_skip_sync, p_updates, p_upserts)`     | [修改推送](../migration/supabase-update-push.md)的 `p_updates`                                                                                                                             |
| `SupabaseConfigError: The server rx_mutations does not accept p_deferred_columns`                              | [外键成环的推送](../migration/supabase-fk-cycle-push.md)                                                                                                                                   |
| `Could not find the function public.rx_backend_id`                                                             | [远端身份](../migration/supabase-remote-backend.md)                                                                                                                                        |
| `Could not find the function public.rx_entity_sync_info`（或 `rx_caller_buckets`、`rx_bucket_snapshot_point`） | [按区同步](../migration/supabase-sync-access.md)的函数                                                                                                                                     |
| `Could not find the function public.rx_entity_sync_infos`（或 `rx_pending_change_counts`，错误码 `PGRST202`）  | [批量状态统计](../migration/supabase-sync-status-batch.md)的两个函数                                                                                                                       |

已经升级过仍报 `Could not find the function …` 时，执行一次 `NOTIFY pgrst, 'reload schema';` 刷新 PostgREST 的 schema cache。

### 推送报 RX002

推送的内容跟服务端的表对不上，整批不写。`message` 是 `rx: push integrity violation (<reason>): <schema>.<table>[.<column>] id=<id>`，`details` 是 JSON，`reason` 说明是哪一种；前四种还带 `HINT`，写着怎么处理。修改留在本机，处理好之后自动接着推。

| `reason`                                                              | 原因                                                            | 怎么办                                                                                                                   |
| --------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `unregistered_table`                                                  | 表没有登记同步                                                  | 跑一次带[补齐脚本](../migration/supabase-server-change-log.md#生成补齐脚本)的升级命令，或执行 `rx_enable_sync_for_table` |
| `unknown_column`                                                      | 给了表里没有的列。值是空的不算                                  | 补齐脚本会加上这一列；不该同步的列就不要发                                                                               |
| `entity_mismatch`                                                     | 这张表登记的是另一个实体                                        | 核对 `rx_enable_sync_for_table` 的登记                                                                                   |
| `uppercase_id`                                                        | 新建的编号是大写的 uuid                                         | 在设备上删掉这条重建。对已有记录的修改和删除不受影响                                                                     |
| `unknown_type`                                                        | 源变更的类型不是新增、修改、删除                                | 只会出现在自己调用 `rx_mutations` 时，改正 `type`                                                                        |
| `explicit_log_in_trigger_mode`                                        | 直写（`p_skip_sync = false`）带了 `p_changes`，往哪个分支都一样 | 直写不传 `p_changes`                                                                                                     |
| `duplicate_write`、`unpaired_change`、`unpaired_write`、`op_mismatch` | 源变更与实体写入没有一一对上                                    | 只会出现在自己调用 `rx_mutations` 时，每条实体写入配上它的源变更                                                         |

### 推送报 RX006

02 与 04 不是同一版，报错点名哪一份过旧。把整条[升级命令](../migration/supabase-server-change-log.md#升级命令)重跑一遍就恢复，不要只补跑一份。升级的那一刻正在跑的推送，可能报 `rx: the server was upgraded while this push was waiting, push again`（`40P01`），客户端会自动再推一遍，不用处理。

### 同步报 RemoteBackendMismatchError

本地游标属于另一个远端：远端被推倒重建、`rx_change` 被 `TRUNCATE`，或者 `supabaseUrl` 被改到了另一个项目。同步停在原地，本地数据没有被改动。
确认新远端就是要同步的那一个之后，调 `rx.syncManager.rebindRemoteBackend()` 再 `pull({ fetchAll: true })`；地址配错时改回原地址即可，不要改绑。

### 报 AiaoRxIdentityMismatchError

声明了 `AiaoRxOptions.identity` 的实例，库或远端会话属于另一个身份：

- `connect()` 时报：本地库绑定的是别的身份（例如换了账号却还开着上一个账号的库）。本地数据没有被改动，换到当前身份自己的库即可，库名用 `getAiaoRxIdentityDatabaseName` 算；
- 同步或 QueryCache 读写时报：库声明的身份是 A，而适配器的会话令牌已经是 B。一个请求都没发出，待推变更留在原处；会话回到 A 之后照常同步。

两种情况都不要改绑，见[每个身份一个本地库](../collaboration/sync.md#每个身份一个本地库)。

### Realtime 未收到变更

1. 确认 Supabase 项目已启用 Realtime，库里有 `realtime.send`（Realtime 服务启动时建）。
2. 确认已执行生产权限脚本：`realtime.messages` 上要有策略 `rx_changes_receive`，否则 `rx:changes` 或对应的 `rx:changes:bucket:<bucket>` 私有频道无法加入。
3. 确认客户端已登录：anon 订阅会被拒，订阅状态是 `CHANNEL_ERROR`，Realtime 日志里的 topic 会是 `rx:changes` 或对应的 bucket 频道。日志里的令牌若是 anon key 本身（`iss=supabase-demo` 之类），说明订阅前没有调 `realtime.setAuth()`。
4. 通知不经 `postgres_changes`：`rx_change` 不在 Realtime Publication 里是预期的，不要再把它加回去，否则订阅者会收到带 `patch` 的完整行。

如果启动日志提示 `RLS self-check skipped because RPC "rx_check_rls" is not installed`，说明服务端脚本还是旧的，跑一次[升级命令](../migration/supabase-server-change-log.md#升级命令)。

### clientId 冲突

如果多个标签页使用相同的 `clientId`，会导致变更被错误过滤。确保每个客户端实例具有唯一的 `clientId`。

不指定 `clientId` 时由 `AiaoRx` 生成，每次重新连接本地库都换新，要用时现读 `rx.context.clientId`，不要存下来。应用自己指定的不会被改动：删掉本地库、或从备份恢复之后，要在重新连接之前把 `rx.context.clientId` 改成一个没用过的值，否则以前推送过的拉不回来。服务端脚本早于 0.1.0 的，本机变更编号重新数，新写入还会被当成已经推送过。

重新连接或刷新页面之后，已经推上去但没收到回执的那一批会带着新的 `clientId` 再推一次。0.1.0 起的服务端脚本[认得出来](#重推不会写第二遍)，不会写第二遍；更早的认不出，可能盖掉别人在这期间的修改。重新连接后用 `sync()` 先拉后推，不要直接 `push()`。

## 已知限制

- **存在性信号**：`rx_existing_ids` 绕过行级权限，回答同步表里某些 id 是否存在；推送对「被 RLS 拒绝」与「已不存在」分别报 `42501` / `RX001`，同样能判断。参考部署只对 `anon` 收回了这两条通道（anon 不能调用推送与探针）；已登录用户本来就能读全部日志，探测泄露的严格少于此。若你自行收紧了 `rx_change` 的读权限，这两条就是剩余的存在性通道。id 不应承载敏感信息：UUID 主键不可枚举，自增或业务主键可被逐个探测。非同步表（如 `auth.users`）一律拒绝探测。
