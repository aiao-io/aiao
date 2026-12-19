{{header}}
-- ============================================
-- 授权快照（@aiao/supabase-sql caller-grants 模板）
-- ============================================
-- Supabase 适配器在连接与刷新授权时读 {{grants_function}}()：一个作用域一行，作用域键按成员表的分区列拼出（{{scope_pattern}}），
-- 权限原样交出成员行上的权限。权限只按成员表裁决：成员启用且带 read（即 can_read）才交出这一行；函数是 STABLE、不缓存，
-- 成员行一改，下一条语句里调用就是新的结果（撤权即时生效）。以定义者身份读成员表，只交出调用者自己的成员行；客户端不直接读成员表。
-- 邮箱验证读 auth.users.email_confirmed_at（GoTrue 维护）：函数用 plpgsql，函数体在调用时才解析，没有 GoTrue 的库上也能执行本文件。
-- 全部语句幂等，可重复执行。
-- {{#transaction}}
BEGIN;
-- {{/transaction}}
-- {{#members_table}}

-- 成员表：一个分区里一名用户一行。权限只取 {{vocabulary_list}}，can_read 由启用状态与 read 推导（生成列，不会与权限不一致）；
-- generation 是权限代次，每次改权限加一（批准等按代次失效）。客户端没有任何权限，授权函数与成员命令以定义者身份读写它。
CREATE TABLE IF NOT EXISTS {{members}} (
{{partition_columns_ddl}}
  user_id text NOT NULL,
  email text NOT NULL DEFAULT '',
  permissions text[] NOT NULL DEFAULT '{}',
  generation integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT false,
  can_read boolean GENERATED ALWAYS AS (active AND 'read' = ANY (permissions)) STORED,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY ({{partition_list}}, user_id),
  CONSTRAINT {{members_name}}_permissions_known CHECK (permissions <@ {{vocabulary}})
);
CREATE INDEX IF NOT EXISTS {{members_name}}_user ON {{members}} (user_id);
ALTER TABLE {{members}} ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON {{members}} FROM {{client_roles}};
-- {{/members_table}}
-- {{#grants}}

CREATE OR REPLACE FUNCTION {{grants_function}}()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
-- {{#verified_email}}
  -- 邮箱未验证的账号什么都不交出（未登录时 auth.uid() 为空，同样什么都不交出）
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RETURN;
  END IF;
-- {{/verified_email}}
-- {{^verified_email}}
  -- 未登录什么都不交出
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
-- {{/verified_email}}
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT {{scope_expression}} AS scope, m.permissions
      FROM {{members}} m
      WHERE m.user_id = auth.uid()::text AND m.can_read
-- {{#personal_scope}}
      UNION ALL
      -- 调用者自己的个人分区
      SELECT {{personal_scope_expression}}, {{personal_permissions}}
-- {{/personal_scope}}
    ) s
    ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION {{grants_function}}() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION {{grants_function}}() TO {{executors}};
-- {{/grants}}
-- {{#scopes}}

-- {{#scopes_without_grants}}
-- 授权函数 {{grants_function}}() 不在本文件里（由别的文件或应用自己定义，可以晚于本文件装）：作用域函数的函数体推迟到
-- 第一次调用时再解析，授权函数装上之前调用它报函数不存在。SET LOCAL 只在本事务里生效，不影响本事务之外的语句。
SET LOCAL check_function_bodies = off;
-- {{/scopes_without_grants}}
-- 调用者带有某项权限的全部作用域键，按键排序。RLS 里写成 `= ANY((SELECT {{scopes_function}}('edit'))::text[])`：
-- 外层的 (SELECT …) 让它每条语句只求值一次。它只读授权快照，与快照同口径。
CREATE OR REPLACE FUNCTION {{scopes_function}}(p_permission text)
RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.array_agg(caller.scope ORDER BY caller.scope), ARRAY[]::text[])
  FROM {{grants_function}}() AS caller
  WHERE p_permission = ANY(caller.permissions)
$$;
REVOKE ALL ON FUNCTION {{scopes_function}}(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION {{scopes_function}}(text) TO {{executors}};
-- {{/scopes}}
-- {{#transaction}}
COMMIT;
-- {{/transaction}}
