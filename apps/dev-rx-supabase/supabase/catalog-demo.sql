-- ============================================
-- dev-rx-supabase：按身份授权的同步演示（epic-015：US-033 / US-035 / US-036 / US-234；成员与授权改用参考实现：US-239）
-- ============================================
-- 在参考夹具 catalog_items 与公开视图 catalog_items_public（docker/sql/03-business-tables.sql 第 13 节）之上补：
--   1. 租户与成员：demo_tenants；成员表 demo_tenant_members、授权快照与成员命令在下方的生成区里，由 @aiao/supabase-sql 的
--      模板按 tenant:<租户 id> 生成——与平台参考实现 @aiao/rx-plugin-team 同一份成员表形状与规则（参考实现的作用域键是 team:<团队>）
--   2. caller buckets：平台默认的 public 与 user:<uid> 之外，按授权快照补 tenant:<租户 id>
--   3. 成员权限（US-234）：rx_caller_grants() 按成员行交出 tenant:<租户 id>；管理员 = read + edit + manage，员工 = read。
--      商品的写策略、远端变更历史的可见性都经 rx_caller_scopes 读它，三处同口径
--   4. 成员管理：成员表不授给客户端，只经定义者函数。自助加入（demo_join_tenant）只拿到 read，演示账号加入自己的默认租户时
--      由服务端授予管理员；改权限与退出是生成的成员命令外面的一层薄包装，守参考实现的「至少留一个管理员」
--   5. 演示数据：两个租户、四个分类的公开商品与内部商品
-- 由 docker/init-db.sh 与 CI 的 .github/actions/supabase 在 01～04 之后、生产权限脚本之前加载；幂等，
-- 重复执行不覆盖已经改过的演示数据（成员权限也一样；要恢复初始商品见文末的 demo_catalog_reset）。
-- 重新执行 04 会把 rx_caller_grants 与 rx_caller_can_edit 恢复成平台默认：之后要再加载一次本文件与生产权限脚本。
--
-- 演示专用、不是生产写法：用户可以自己加入或退出任意租户，用来一键模拟「管理员调整了成员关系」。
-- 真实应用由管理员或服务端维护成员关系（参考实现见 @aiao/rx-plugin-team 的成员命令与邀请），客户端不能写成员表。
-- ============================================

CREATE TABLE IF NOT EXISTS public.demo_tenants (
  id varchar PRIMARY KEY,
  name varchar NOT NULL
);

ALTER TABLE public.demo_tenants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS demo_tenants_read ON public.demo_tenants;
CREATE POLICY demo_tenants_read ON public.demo_tenants FOR SELECT USING (true);
REVOKE ALL ON public.demo_tenants FROM anon, authenticated;
GRANT SELECT ON public.demo_tenants TO anon, authenticated;

INSERT INTO public.demo_tenants (id, name)
VALUES ('xinghe', '星河零售'), ('jiguang', '极光百货')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;

-- 初始管理员（US-234）：演示账号加入为它登记的租户时，服务端授予管理员。客户端读不到也改不了
CREATE TABLE IF NOT EXISTS public.demo_tenant_initial_admins (
  tenant_id varchar PRIMARY KEY REFERENCES public.demo_tenants (id) ON DELETE CASCADE,
  email text NOT NULL
);

ALTER TABLE public.demo_tenant_initial_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_tenant_initial_admins FROM anon, authenticated;

INSERT INTO public.demo_tenant_initial_admins (tenant_id, email)
VALUES ('xinghe', 'alice@example.com'), ('jiguang', 'bob@example.com')
ON CONFLICT (tenant_id) DO UPDATE SET email = EXCLUDED.email;

-- 成员表改用参考实现的形状（US-239）：US-234 时手写的旧表（user_id uuid、"createdAt"、客户端可读可插）先改名让位，
-- 生成区建好新表之后把成员关系搬过去、删掉旧表。全新的库上什么都不做
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute
    WHERE attrelid = pg_catalog.to_regclass('public.demo_tenant_members') AND attname = 'createdAt' AND NOT attisdropped
  ) THEN
    ALTER TABLE public.demo_tenant_members RENAME TO demo_tenant_members_us234;
    ALTER INDEX public.demo_tenant_members_pkey RENAME TO demo_tenant_members_us234_pkey;
  END IF;
END $$;

-- 生成的成员命令放在私有 schema：客户端没有 USAGE，PostgREST 也不暴露它，只经下文 public 下的演示入口调用
CREATE SCHEMA IF NOT EXISTS demo_private;
REVOKE ALL ON SCHEMA demo_private FROM PUBLIC, anon, authenticated;

-- >>> 生成区开始：@aiao/supabase-sql 的授权快照模板（caller-grants）与成员命令模板（members）按演示参数生成，不要手改；
-- 改 apps/dev-rx-supabase/scripts/generate-sql.mjs 后运行 pnpm nx run dev-rx-supabase:generate-sql。

-- ============================================
-- 授权快照（@aiao/supabase-sql caller-grants 模板）
-- ============================================
-- Supabase 适配器在连接与刷新授权时读 public.rx_caller_grants()：一个作用域一行，作用域键按成员表的分区列拼出（tenant:{tenant_id}），
-- 权限原样交出成员行上的权限。权限只按成员表裁决：成员启用且带 read（即 can_read）才交出这一行；函数是 STABLE、不缓存，
-- 成员行一改，下一条语句里调用就是新的结果（撤权即时生效）。以定义者身份读成员表，只交出调用者自己的成员行；客户端不直接读成员表。
-- 邮箱验证读 auth.users.email_confirmed_at（GoTrue 维护）：函数用 plpgsql，函数体在调用时才解析，没有 GoTrue 的库上也能执行本文件。
-- 全部语句幂等，可重复执行。

-- 成员表：一个分区里一名用户一行。权限只取 read / edit / comment / review / merge / manage，can_read 由启用状态与 read 推导（生成列，不会与权限不一致）；
-- generation 是权限代次，每次改权限加一（批准等按代次失效）。客户端没有任何权限，授权函数与成员命令以定义者身份读写它。
CREATE TABLE IF NOT EXISTS public.demo_tenant_members (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  email text NOT NULL DEFAULT '',
  permissions text[] NOT NULL DEFAULT '{}',
  generation integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT false,
  can_read boolean GENERATED ALWAYS AS (active AND 'read' = ANY (permissions)) STORED,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT demo_tenant_members_permissions_known CHECK (permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[])
);
CREATE INDEX IF NOT EXISTS demo_tenant_members_user ON public.demo_tenant_members (user_id);
ALTER TABLE public.demo_tenant_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_tenant_members FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  -- 未登录什么都不交出
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT 'tenant:' || m.tenant_id AS scope, m.permissions
      FROM public.demo_tenant_members m
      WHERE m.user_id = auth.uid()::text AND m.can_read
      UNION ALL
      -- 调用者自己的个人分区
      SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
    ) s
    ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO anon, authenticated;

-- 调用者带有某项权限的全部作用域键，按键排序。RLS 里写成 `= ANY((SELECT public.rx_caller_scopes('edit'))::text[])`：
-- 外层的 (SELECT …) 让它每条语句只求值一次。它只读授权快照，与快照同口径。
CREATE OR REPLACE FUNCTION public.rx_caller_scopes(p_permission text)
RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.array_agg(caller.scope ORDER BY caller.scope), ARRAY[]::text[])
  FROM public.rx_caller_grants() AS caller
  WHERE p_permission = ANY(caller.permissions)
$$;
REVOKE ALL ON FUNCTION public.rx_caller_scopes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_caller_scopes(text) TO anon, authenticated;


-- ============================================
-- 成员命令（@aiao/supabase-sql members 模板）
-- ============================================
-- 成员表由授权快照模板建（同一份成员表形状），这里是列成员与改成员的定义者函数，规则取 Admin 现行版本：
--   - 只有有效的 manage 成员能改权限（不核邮箱）；授予不能超出授予者自己的权限，也不能调整权限比自己多的成员；
--   - 有效成员必须有 read（read 是其余权限的前提）；权限清空即移出（停用，成员行保留，代次加一）；
--   - 分区里至少留一名有效的 manage 成员：撤掉最后一名的 manage、移出他、他自己退出都拒绝；
--   - 每次改权限，成员的权限代次加一（依赖代次的批准等随之失效）；带预期的代次，过期即拒。
-- 同一分区的成员命令先锁分区行（FOR NO KEY UPDATE）再读写，与邀请模板的命令按同一把锁串行；不用 FOR UPDATE：它与别的表引用分区行的
-- 外键检查取的 KEY SHARE 冲突，持着成员行锁再去写引用表的事务会与改权限、退出互相等待成死锁。失败以异常报出，消息是固定的错误码
-- （forbidden、invalid、conflict、state、not_found），细节在 DETAIL 里。列成员按作用域键（tenant:{tenant_id}）判调用者能不能读这个分区。
-- 全部语句幂等，可重复执行。

-- 分区的有效成员：只有该分区的可读成员（授权快照里有它的 read）能列，按加入顺序；别人得到空结果。
CREATE OR REPLACE FUNCTION demo_private.tenant_member_list(p_tenant_id text)
RETURNS TABLE (user_id text, email text, permissions text[], generation integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.user_id, m.email, m.permissions, m.generation
  FROM public.demo_tenant_members m
  WHERE m.tenant_id = p_tenant_id AND m.active
    AND ('tenant:' || p_tenant_id) = ANY (public.rx_caller_scopes('read'))
  ORDER BY m.seq
$$;
REVOKE ALL ON FUNCTION demo_private.tenant_member_list(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION demo_private.tenant_member_list(text) TO authenticated;

-- 改一名成员的权限；权限给空数组即移出。带预期的代次（NULL 以 invalid 拒绝，不让比较交换被悄悄跳过）。返回新的代次与改动前的权限。
CREATE OR REPLACE FUNCTION demo_private.tenant_set_permissions(
  p_tenant_id text, p_user_id text, p_permissions text[], p_expected_generation integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[];
  v_actor public.demo_tenant_members%ROWTYPE;
  v_target public.demo_tenant_members%ROWTYPE;
  v_permissions text[];
BEGIN
  IF p_permissions IS NULL OR NOT (p_permissions <@ v_vocabulary) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'unknown permission';
  END IF;
  IF p_expected_generation IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'p_expected_generation must not be null';
  END IF;
  -- 按词表顺序去重，存下来的权限与授权快照里的一样有序
  v_permissions := ARRAY(SELECT v.p FROM unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (p_permissions) ORDER BY v.i);
  PERFORM 1 FROM public.demo_tenants w WHERE w.id = p_tenant_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_actor
  FROM public.demo_tenant_members m
  WHERE m.tenant_id = p_tenant_id AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a member with manage can change permissions';
  END IF;
  SELECT m.* INTO v_target
  FROM public.demo_tenant_members m
  WHERE m.tenant_id = p_tenant_id AND m.user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such member';
  END IF;
  IF v_target.generation IS DISTINCT FROM p_expected_generation THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'P0001', DETAIL = 'the member changed since it was read';
  END IF;
  IF v_target.active AND NOT (v_target.permissions <@ v_actor.permissions) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'cannot adjust a member who holds more than you';
  END IF;
  IF NOT (v_permissions <@ v_actor.permissions) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'cannot grant a permission you do not hold';
  END IF;
  IF cardinality(v_permissions) > 0 AND NOT ('read' = ANY (v_permissions)) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'an active member needs read';
  END IF;
  IF v_target.can_read AND 'manage' = ANY (v_target.permissions) AND NOT ('manage' = ANY (v_permissions))
    AND NOT EXISTS (SELECT 1 FROM public.demo_tenant_members m
      WHERE m.tenant_id = p_tenant_id AND m.user_id <> p_user_id AND m.can_read AND 'manage' = ANY (m.permissions)) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'at least one member with manage must remain';
  END IF;
  UPDATE public.demo_tenant_members m
  SET permissions = v_permissions, active = cardinality(v_permissions) > 0, generation = m.generation + 1
  WHERE m.tenant_id = p_tenant_id AND m.user_id = p_user_id;
  RETURN jsonb_build_object('tenantId', p_tenant_id, 'userId', p_user_id, 'generation', v_target.generation + 1,
    'previousPermissions', to_jsonb(v_target.permissions));
END
$$;
REVOKE ALL ON FUNCTION demo_private.tenant_set_permissions(text, text, text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION demo_private.tenant_set_permissions(text, text, text[], integer) TO authenticated;

-- 退出：有效成员把自己停用、清空权限、代次加一；最后一名有效的 manage 成员不能退出。
CREATE OR REPLACE FUNCTION demo_private.tenant_leave(p_tenant_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member public.demo_tenant_members%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.demo_tenants w WHERE w.id = p_tenant_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_member
  FROM public.demo_tenant_members m
  WHERE m.tenant_id = p_tenant_id AND m.user_id = auth.uid()::text AND m.can_read
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'not a member here';
  END IF;
  IF 'manage' = ANY (v_member.permissions)
    AND NOT EXISTS (SELECT 1 FROM public.demo_tenant_members m
      WHERE m.tenant_id = p_tenant_id AND m.user_id <> v_member.user_id AND m.can_read AND 'manage' = ANY (m.permissions)) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'the last member with manage cannot leave';
  END IF;
  UPDATE public.demo_tenant_members m SET permissions = '{}', active = false, generation = m.generation + 1
  WHERE m.tenant_id = p_tenant_id AND m.user_id = v_member.user_id;
  RETURN jsonb_build_object('tenantId', p_tenant_id, 'userId', v_member.user_id, 'generation', v_member.generation + 1);
END
$$;
REVOKE ALL ON FUNCTION demo_private.tenant_leave(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION demo_private.tenant_leave(text) TO authenticated;

-- PostgREST 重新加载结构缓存，新函数立即可用
NOTIFY pgrst, 'reload schema';

-- <<< 生成区结束

-- 搬 US-234 时的成员关系：权限按词表排序，邮箱取账号的（匿名用户没有，记空串），代次从 1 起，加入顺序按原来的加入时间。
-- 更早的旧表没有权限列：与当年加列时同一个补法，初始管理员登记的账号是管理员、其余是员工
DO $$
BEGIN
  IF pg_catalog.to_regclass('public.demo_tenant_members_us234') IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.demo_tenant_members_us234'::regclass AND attname = 'permissions' AND NOT attisdropped
  ) THEN
    ALTER TABLE public.demo_tenant_members_us234 ADD COLUMN permissions text[] NOT NULL DEFAULT ARRAY['read']::text[];
    UPDATE public.demo_tenant_members_us234 AS member
    SET permissions = ARRAY['read', 'edit', 'manage']::text[]
    FROM public.demo_tenant_initial_admins AS admin
    JOIN auth.users AS account ON account.email = admin.email
    WHERE admin.tenant_id = member.tenant_id AND account.id = member.user_id;
  END IF;
  INSERT INTO public.demo_tenant_members (tenant_id, user_id, email, permissions, generation, active)
  SELECT legacy.tenant_id, legacy.user_id::text, COALESCE(pg_catalog.lower(pg_catalog.btrim(account.email)), ''),
    ARRAY(
      SELECT vocabulary.permission
      FROM pg_catalog.unnest(ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[])
        WITH ORDINALITY AS vocabulary(permission, position)
      WHERE vocabulary.permission = ANY(legacy.permissions)
      ORDER BY vocabulary.position
    ),
    1, true
  FROM public.demo_tenant_members_us234 AS legacy
  LEFT JOIN auth.users AS account ON account.id = legacy.user_id
  ORDER BY legacy."createdAt", legacy.user_id
  ON CONFLICT (tenant_id, user_id) DO NOTHING;
  DROP TABLE public.demo_tenant_members_us234;
END $$;

-- US-234 时手写的规则不再使用：初始管理员改在自助加入里授予，「至少留一个管理员」交给生成的成员命令
DROP FUNCTION IF EXISTS public.demo_grant_initial_admin();
DROP FUNCTION IF EXISTS public.demo_assert_keeps_manager(varchar, uuid);

-- 成员属于租户：删掉租户连同它的成员关系
ALTER TABLE public.demo_tenant_members DROP CONSTRAINT IF EXISTS demo_tenant_members_tenant_id_fkey;
ALTER TABLE public.demo_tenant_members ADD CONSTRAINT demo_tenant_members_tenant_id_fkey
  FOREIGN KEY (tenant_id) REFERENCES public.demo_tenants (id) ON DELETE CASCADE;

-- 调用者能读的区：public、自己的 user 区，加上授权快照里的租户区（成员表不授给客户端，经定义者函数 rx_caller_grants() 取）。
-- 员工照样读得到本租户的区，没有成员行的身份与平台默认完全一致
CREATE OR REPLACE FUNCTION public.rx_caller_buckets()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN auth.uid() IS NULL THEN ARRAY['public']::text[]
        ELSE ARRAY['public', 'user:' || auth.uid()::text]::text[] || ARRAY(
            SELECT caller.scope
            FROM public.rx_caller_grants() AS caller
            WHERE pg_catalog.starts_with(caller.scope, 'tenant:')
            ORDER BY caller.scope
        )
    END
$$;

-- 商品的写权限：在该租户有 edit 的成员能新增、修改、删除本租户的商品（公开或内部），用来模拟「服务端那边改了数据」。
-- 读权限沿用夹具的按区策略。写入经同步触发器记进对应区的日志，其他身份同步时按各自能读的区收到写入或移除
DROP POLICY IF EXISTS catalog_items_member_insert ON public.catalog_items;
CREATE POLICY catalog_items_member_insert ON public.catalog_items
  FOR INSERT TO authenticated
  WITH CHECK (('tenant:' || "tenantId") = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));
DROP POLICY IF EXISTS catalog_items_member_update ON public.catalog_items;
CREATE POLICY catalog_items_member_update ON public.catalog_items
  FOR UPDATE TO authenticated
  USING (('tenant:' || "tenantId") = ANY((SELECT public.rx_caller_scopes('edit'))::text[]))
  WITH CHECK (('tenant:' || "tenantId") = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));
DROP POLICY IF EXISTS catalog_items_member_delete ON public.catalog_items;
CREATE POLICY catalog_items_member_delete ON public.catalog_items
  FOR DELETE TO authenticated
  USING (('tenant:' || "tenantId") = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));

-- 远端变更历史的可见性（US-229）：商品的历史只对它所属租户里有 edit 的成员开放，与上面三条写策略同一口径
-- （按 tenantId，不看可见范围：公开商品的修改照样只给本租户能编辑的成员看）。员工看不到。其他实体交回平台默认。
-- 历史按每条记录时的行判定，商品换了租户之后，改动前的历史只对旧租户的成员可见；换租户那一条的前像
-- 也按旧租户判（rx_entity_history 分开判两侧），新租户的成员只拿到改动后的一侧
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

-- 生成的成员命令报的错误码换成演示原来的提示（界面原样显示），SQLSTATE 也沿用原来的；别的错误码由调用方原样抛出
CREATE OR REPLACE FUNCTION demo_private.raise_member_error(p_code text, p_tenant_id text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  CASE p_code
    WHEN 'state' THEN
      RAISE EXCEPTION '不能撤掉或退出最后一个管理员：租户 % 至少要留一个管理员', p_tenant_id USING ERRCODE = 'check_violation';
    WHEN 'invalid' THEN
      RAISE EXCEPTION '成员权限只能取 read、edit、comment、review、merge、manage' USING ERRCODE = 'check_violation';
    WHEN 'forbidden' THEN
      RAISE EXCEPTION '不能授予自己没有的权限，也不能调整权限比自己多的成员' USING ERRCODE = 'insufficient_privilege';
    ELSE
      NULL;
  END CASE;
END;
$$;

-- 加入租户（演示专用入口，参考实现由管理员或邀请加人）：调用者自己加入，拿到的只有 read；演示账号加入为它登记的租户时
-- 授予管理员。退出过的再加入是把停用的成员行重新启用（代次加一），与参考实现接受邀请时同一个写法。先锁租户行，
-- 与改权限、退出排队执行。已经在里面时拒绝（与原来插重复成员行同一个 SQLSTATE）
CREATE OR REPLACE FUNCTION public.demo_join_tenant(p_tenant_id varchar)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_permissions text[] := ARRAY['read']::text[];
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '加入租户要先登录' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.demo_tenants AS tenant WHERE tenant.id = p_tenant_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '租户 % 不存在', p_tenant_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.demo_tenant_members AS member
    WHERE member.tenant_id = p_tenant_id AND member.user_id = auth.uid()::text AND member.active
  ) THEN
    RAISE EXCEPTION '已经是租户 % 的成员', p_tenant_id USING ERRCODE = 'unique_violation';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.demo_tenant_initial_admins AS admin
    JOIN auth.users AS account ON account.email = admin.email
    WHERE admin.tenant_id = p_tenant_id AND account.id = auth.uid()
  ) THEN
    v_permissions := ARRAY['read', 'edit', 'manage']::text[];
  END IF;
  INSERT INTO public.demo_tenant_members AS member (tenant_id, user_id, email, permissions, generation, active)
  SELECT p_tenant_id, auth.uid()::text, COALESCE(pg_catalog.lower(pg_catalog.btrim(account.email)), ''), v_permissions, 1, true
  FROM (SELECT 1) AS caller
  LEFT JOIN auth.users AS account ON account.id = auth.uid()
  ON CONFLICT (tenant_id, user_id) DO UPDATE SET email = EXCLUDED.email, permissions = EXCLUDED.permissions,
    generation = member.generation + 1, active = true;
END;
$$;

-- 改一个成员的权限（US-234）：参考实现的改权限命令外面的一层。演示的界面不带代次：锁住租户行之后读目标当前的代次交给它
-- （同一个事务里它再锁同一行，读到的代次不会过期）。不是管理员、目标不在租户里、权限不含 read 时报演示原来的提示——
-- 演示的成员一直有 read，移出只经退出；其余规则（授予不超出自己的权限、至少留一个管理员、代次加一）都由参考实现裁决
CREATE OR REPLACE FUNCTION public.demo_set_member_permissions(p_tenant_id varchar, p_user_id uuid, p_permissions text[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_generation integer;
  v_code text;
BEGIN
  PERFORM 1 FROM public.demo_tenants AS tenant WHERE tenant.id = p_tenant_id FOR NO KEY UPDATE;
  IF NOT (('tenant:' || p_tenant_id) = ANY(public.rx_caller_scopes('manage'))) THEN
    RAISE EXCEPTION '只有租户 % 的管理员才能调整成员权限', p_tenant_id USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT member.generation INTO v_generation
  FROM public.demo_tenant_members AS member
  WHERE member.tenant_id = p_tenant_id AND member.user_id = p_user_id::text AND member.active;
  IF NOT FOUND THEN
    RAISE EXCEPTION '用户 % 不是租户 % 的成员', p_user_id, p_tenant_id USING ERRCODE = 'no_data_found';
  END IF;
  IF p_permissions IS NULL OR NOT ('read' = ANY(p_permissions)) THEN
    RAISE EXCEPTION '成员的权限必须含 read' USING ERRCODE = 'check_violation';
  END IF;
  BEGIN
    PERFORM demo_private.tenant_set_permissions(p_tenant_id, p_user_id::text, p_permissions, v_generation);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = MESSAGE_TEXT;
    PERFORM demo_private.raise_member_error(v_code, p_tenant_id);
    RAISE;
  END;
END;
$$;

-- 退出租户（US-234）：参考实现的退出命令外面的一层。最后一个管理员不能退出（先把别人升为管理员再退）；
-- 不是成员时什么都不做。退出是把成员行停用、清空权限，成员列表与授权快照里随之没有他
CREATE OR REPLACE FUNCTION public.demo_leave_tenant(p_tenant_id varchar)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_code text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '退出租户要先登录' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.demo_tenants AS tenant WHERE tenant.id = p_tenant_id FOR NO KEY UPDATE;
  IF NOT EXISTS (
    SELECT 1
    FROM public.demo_tenant_members AS member
    WHERE member.tenant_id = p_tenant_id AND member.user_id = auth.uid()::text AND member.can_read
  ) THEN
    RETURN;
  END IF;
  BEGIN
    PERFORM demo_private.tenant_leave(p_tenant_id);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = MESSAGE_TEXT;
    PERFORM demo_private.raise_member_error(v_code, p_tenant_id);
    RAISE;
  END;
END;
$$;

-- 列出一个租户的全部成员与权限，只对该租户的管理员开放：参考实现的列成员外面的一层，按加入顺序。
-- 邮箱是加入时账号的邮箱，匿名用户没有（null）。返回列在 US-239 去掉了 "createdAt"（成员表按加入顺序编号，不记加入时间）
DROP FUNCTION IF EXISTS public.demo_tenant_member_list(varchar);
CREATE FUNCTION public.demo_tenant_member_list(p_tenant_id varchar)
RETURNS TABLE (user_id text, email text, permissions text[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT (('tenant:' || p_tenant_id) = ANY(public.rx_caller_scopes('manage'))) THEN
    RAISE EXCEPTION '只有租户 % 的管理员才能查看成员列表', p_tenant_id USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT member.user_id, NULLIF(member.email, ''), member.permissions
  FROM demo_private.tenant_member_list(p_tenant_id) AS member;
END;
$$;

REVOKE ALL ON FUNCTION demo_private.raise_member_error(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.demo_join_tenant(varchar) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.demo_set_member_permissions(varchar, uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.demo_leave_tenant(varchar) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.demo_tenant_member_list(varchar) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.demo_join_tenant(varchar) TO authenticated;
GRANT EXECUTE ON FUNCTION public.demo_set_member_permissions(varchar, uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.demo_leave_tenant(varchar) TO authenticated;
GRANT EXECUTE ON FUNCTION public.demo_tenant_member_list(varchar) TO authenticated;

-- 演示数据：id 固定，重复执行只补缺的行，不覆盖演示过程中的修改
CREATE OR REPLACE FUNCTION public.demo_catalog_seed()
RETURNS TABLE (id uuid, name varchar, category varchar, price numeric, cost numeric, visibility varchar, "tenantId" varchar)
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    VALUES
        ('6f0c3b8e-0000-4000-a000-000000000001'::uuid, '星河 X1 蓝牙耳机'::varchar, '数码'::varchar, 299::numeric, 120::numeric, 'public'::varchar, 'xinghe'::varchar),
        ('6f0c3b8e-0000-4000-a000-000000000002', '星河智能手环', '数码', 199, 80, 'public', 'xinghe'),
        ('6f0c3b8e-0000-4000-a000-000000000003', '星河香薰加湿器', '家居', 159, 60, 'public', 'xinghe'),
        ('6f0c3b8e-0000-4000-a000-000000000004', '《本地优先软件》', '图书', 69, 30, 'public', 'xinghe'),
        ('6f0c3b8e-0000-4000-a000-000000000005', '星河 X2 耳机（工程样机）', '数码', 399, 210, 'tenant', 'xinghe'),
        ('6f0c3b8e-0000-4000-a000-000000000006', '星河加湿器 2027 款（未发布）', '家居', 199, 90, 'tenant', 'xinghe'),
        ('6f0c3b8e-0000-4000-a000-000000000007', '极光坚果礼盒', '食品', 128, 70, 'public', 'jiguang'),
        ('6f0c3b8e-0000-4000-a000-000000000008', '极光冻干咖啡', '食品', 89, 35, 'public', 'jiguang'),
        ('6f0c3b8e-0000-4000-a000-000000000009', '极光记忆棉枕', '家居', 239, 100, 'public', 'jiguang'),
        ('6f0c3b8e-0000-4000-a000-00000000000a', '《RxJS 实战》', '图书', 79, 32, 'public', 'jiguang'),
        ('6f0c3b8e-0000-4000-a000-00000000000b', '极光便携充电宝', '数码', 149, 55, 'public', 'jiguang'),
        ('6f0c3b8e-0000-4000-a000-00000000000c', '极光年货礼盒（内部报价）', '食品', 368, 210, 'tenant', 'jiguang'),
        ('6f0c3b8e-0000-4000-a000-00000000000d', '极光充电宝二代（试产）', '数码', 169, 70, 'tenant', 'jiguang')
$$;

INSERT INTO public.catalog_items (id, name, category, price, cost, visibility, "tenantId")
SELECT seed.id, seed.name, seed.category, seed.price, seed.cost, seed.visibility, seed."tenantId"
FROM public.demo_catalog_seed() AS seed
ON CONFLICT (id) DO NOTHING;

-- 恢复初始演示数据：两个演示租户的商品回到种子状态，演示过程中新增的商品删除；成员关系不动。
-- 只给管理员在库里执行（见 dev-rx-supabase 的 README），不授予任何客户端角色
CREATE OR REPLACE FUNCTION public.demo_catalog_reset()
RETURNS void
LANGUAGE sql
SET search_path = pg_catalog, pg_temp
AS $$
    DELETE FROM public.catalog_items AS item
    WHERE item."tenantId" IN (SELECT tenant.id FROM public.demo_tenants AS tenant)
      AND item.id NOT IN (SELECT seed.id FROM public.demo_catalog_seed() AS seed);
    INSERT INTO public.catalog_items (id, name, category, price, cost, visibility, "tenantId")
    SELECT seed.id, seed.name, seed.category, seed.price, seed.cost, seed.visibility, seed."tenantId"
    FROM public.demo_catalog_seed() AS seed
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        category = EXCLUDED.category,
        price = EXCLUDED.price,
        cost = EXCLUDED.cost,
        visibility = EXCLUDED.visibility,
        "tenantId" = EXCLUDED."tenantId";
$$;

REVOKE ALL ON FUNCTION public.demo_catalog_seed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.demo_catalog_reset() FROM PUBLIC, anon, authenticated;
