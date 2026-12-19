-- ============================================
-- 团队的作用域与成员表的镜像（ADMIN-US-290 阶段 A，D-42 第 3 项）
-- ============================================
-- 安装清单在平台的日志同步 SQL 之后、产品迁移之前装平台的团队 SQL 01～07（协作包 src/server/install.ts），不装平台默认的
-- 授权函数 08：rx_caller_grants() 由 Admin 独占，在 rx_team.members 上同时给出两种作用域键——
--   - team:<团队>：平台的读取函数（rx_team_refs、rx_team_commit_page()、rx_team_members()、rx_team_invitations()）与团队私有频道认它；
--   - team:<团队>:app:<应用>：订单、购物车与日志同步分区认它（D-25 第 1 项保留工作区维度）。
--
-- 阶段 A 行为不变：成员仍由 Admin 的命令入口写 admin_private.memberships（阶段 M 才改走平台的成员命令）。所以本迁移把 Admin 的
-- 工作区与成员行镜像到 rx_team.teams / rx_team.members，授权函数的 team:<团队> 读镜像：
--   - 团队行：一个团队的第一个工作区建出时建（名称取那个工作区的），最后一个工作区删掉时删；
--   - 成员行：一个团队里一名用户一行，按他在这个团队各工作区的成员行算出——有有效的行时，权限取有效行的并集、启用；全部停用时照抄
--     停用行的权限、停用；邮箱取按应用标识排第一的那一行，代次取最大的。部署里固定一个工作区（D-25 第 1 项），镜像就是那一行的原样；
--     同一个团队几个工作区（只在用例里）时取并集。can_read 由 rx_team.members 的生成列推导，与 Admin 的口径相同（启用且带 read）。
--   团队 × 应用的作用域与读取判定 can_read() / can_manage() / can_read_topic() 仍按工作区读 admin_private.memberships：rx_team.members
--   没有应用维度，换过去会让同一团队不同工作区的权限串在一起（阶段 M 成员表变成兼容视图时再改）。
--   镜像先锁团队行（FOR NO KEY UPDATE）再写成员行，与平台成员命令的锁顺序一致；内容没变时不写，成员表上的广播触发器不会空转。
--   只改配额用量（branch_versions、branch_bytes）的成员行写入不触发镜像。团队标识要符合平台的写法（字母、数字、下划线与连字符，
--   至多 64 个字符，rx_team.teams 的约束），否则建工作区失败。
--
-- 协作专用角色 admin_collaboration 是 NOINHERIT（202611180001）：加入平台命令入口的角色 rx_team_commands（团队 SQL 06 建）时要
-- 显式 WITH INHERIT TRUE（PostgreSQL 16 起按成员资格记继承），阶段 C 起命令入口以它写 rx_team 的表。
--
-- 本文件紧随生成的 202611290001_rx_caller_grants.sql（只给团队 × 应用的作用域）：每次发布全量重跑时，授权函数在那个文件提交之后、
-- 本文件提交之前少了 team:<团队>（团队 × 应用的作用域始终都在，订单与购物车的读写没有拒绝窗口），空窗只在相邻两个文件之间。
-- 可重复执行。
BEGIN;

GRANT rx_team_commands TO admin_collaboration WITH INHERIT TRUE;

-- 团队行的镜像：第一个工作区建出时建团队行，最后一个工作区删掉时删。
CREATE OR REPLACE FUNCTION admin_private.mirror_team()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO rx_team.teams (team_id, name) VALUES (NEW.team_id, NEW.name) ON CONFLICT (team_id) DO NOTHING;
    RETURN NULL;
  END IF;
  DELETE FROM rx_team.teams t
  WHERE t.team_id = OLD.team_id AND NOT EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = OLD.team_id);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION admin_private.mirror_team() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS workspaces_team_mirror ON admin_private.workspaces;
CREATE TRIGGER workspaces_team_mirror
  AFTER INSERT OR DELETE ON admin_private.workspaces
  FOR EACH ROW EXECUTE FUNCTION admin_private.mirror_team();

-- 成员行的镜像：按这名用户在这个团队各工作区的成员行重算一行（规则见文件开头）；成员行改了键时旧键与新键各算一次。
CREATE OR REPLACE FUNCTION admin_private.mirror_team_member()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_keys text[];
  v_key text[];
  v_active boolean;
  v_generation integer;
  v_email text;
  v_permissions text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_keys := ARRAY[[NEW.team_id, NEW.user_id]];
  ELSIF TG_OP = 'DELETE' THEN
    v_keys := ARRAY[[OLD.team_id, OLD.user_id]];
  ELSIF (NEW.team_id, NEW.user_id) IS DISTINCT FROM (OLD.team_id, OLD.user_id) THEN
    v_keys := ARRAY[[OLD.team_id, OLD.user_id], [NEW.team_id, NEW.user_id]];
  ELSE
    v_keys := ARRAY[[NEW.team_id, NEW.user_id]];
  END IF;
  FOREACH v_key SLICE 1 IN ARRAY v_keys LOOP
    PERFORM 1 FROM rx_team.teams t WHERE t.team_id = v_key[1] FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'team mirror: rx_team.teams has no row for team %', v_key[1] USING ERRCODE = '23503';
    END IF;
    SELECT bool_or(m.active), max(m.generation), (pg_catalog.array_agg(m.email ORDER BY m.app_id COLLATE "C"))[1]
      INTO v_active, v_generation, v_email
      FROM admin_private.memberships m WHERE m.team_id = v_key[1] AND m.user_id = v_key[2];
    IF v_active IS NULL THEN
      DELETE FROM rx_team.members t WHERE t.team_id = v_key[1] AND t.user_id = v_key[2];
      CONTINUE;
    END IF;
    v_permissions := ARRAY(
      SELECT v.permission FROM pg_catalog.unnest(v_vocabulary) WITH ORDINALITY AS v(permission, position)
      WHERE EXISTS (SELECT 1 FROM admin_private.memberships m
        WHERE m.team_id = v_key[1] AND m.user_id = v_key[2] AND m.active = v_active AND v.permission = ANY (m.permissions))
      ORDER BY v.position);
    INSERT INTO rx_team.members AS t (team_id, user_id, email, permissions, generation, active)
    VALUES (v_key[1], v_key[2], v_email, v_permissions, v_generation, v_active)
    ON CONFLICT (team_id, user_id) DO UPDATE
      SET email = EXCLUDED.email, permissions = EXCLUDED.permissions, generation = EXCLUDED.generation, active = EXCLUDED.active
      WHERE (t.email, t.permissions, t.generation, t.active)
        IS DISTINCT FROM (EXCLUDED.email, EXCLUDED.permissions, EXCLUDED.generation, EXCLUDED.active);
  END LOOP;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION admin_private.mirror_team_member() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS memberships_team_mirror ON admin_private.memberships;
CREATE TRIGGER memberships_team_mirror
  AFTER INSERT OR DELETE OR UPDATE OF team_id, user_id, email, permissions, generation, active ON admin_private.memberships
  FOR EACH ROW EXECUTE FUNCTION admin_private.mirror_team_member();

-- 补齐镜像（阶段 A 之前已有的工作区与成员）：缺团队行的补团队行；还没有镜像行的成员行原样写回一次，交给上面的触发器算。
-- 镜像齐全的库上什么都不写（重跑没有变化）。
INSERT INTO rx_team.teams (team_id, name)
SELECT DISTINCT ON (w.team_id) w.team_id, w.name FROM admin_private.workspaces w
ORDER BY w.team_id, w.app_id COLLATE "C"
ON CONFLICT (team_id) DO NOTHING;
UPDATE admin_private.memberships m SET active = m.active
WHERE NOT EXISTS (SELECT 1 FROM rx_team.members t WHERE t.team_id = m.team_id AND t.user_id = m.user_id);

-- Admin 独占的授权快照：团队的作用域读镜像，团队 × 应用的作用域与个人分区同 202611290001（邮箱已验证才交出任何一行）。
CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  -- 邮箱未验证的账号什么都不交出（未登录时 auth.uid() 为空，同样什么都不交出）
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT 'team:' || t.team_id AS scope, t.permissions
      FROM rx_team.members t
      WHERE t.user_id = auth.uid()::text AND t.can_read
      UNION ALL
      SELECT 'team:' || m.team_id || ':app:' || m.app_id, m.permissions
      FROM admin_private.memberships m
      WHERE m.user_id = auth.uid()::text AND m.can_read
      UNION ALL
      -- 调用者自己的个人分区
      SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
    ) s
    ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO authenticated;

COMMIT;
