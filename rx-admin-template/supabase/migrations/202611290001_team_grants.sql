-- ============================================
-- 团队的作用域与成员表的镜像（ADMIN-US-290 阶段 A，D-42 第 3 项）
-- ============================================
-- 安装清单在平台的日志同步 SQL 之后、产品迁移之前装平台的团队 SQL 01～07（协作包 src/server/install.ts），不装平台默认的
-- 授权函数 08：rx_caller_grants() 由 Admin 独占，在 rx_team.members 上同时给出两种作用域键——
--   - team:<团队>：平台的读取函数（rx_team_refs、rx_team_commit_page()、rx_team_members()、rx_team_invitations()）与团队私有频道认它；
--   - team:<团队>:app:<应用>：订单、购物车与日志同步分区认它（D-25 第 1 项保留工作区维度）。
--
-- 阶段 A 行为不变：成员与邀请只由 Admin 的命令入口写 admin_private.memberships / invitations（阶段 M 才改走平台的成员命令）。
--
-- 一、平台的成员与邀请命令在阶段 A 关着。团队 SQL 01～07 里授给客户端（PUBLIC、anon、authenticated）的定义者函数逐个定了去留：
--   - 收回（写成员表或邀请表）：03 的 rx_team_invite、rx_team_invitation_revoke、rx_team_invitation_accept、
--     rx_team_invitation_decline，04 的 rx_team_set_permissions、rx_team_leave。它们直接写 rx_team.members / invitations，而授权函数的
--     team:<团队> 读 rx_team.members：开着时管理员能绕过 Admin 的预设角色发平台邀请、受邀人接受之后拿到团队的作用域，Admin 的成员表、
--     审计与通知都没有记录，镜像也不会把他移出。阶段 M 改走平台的成员命令时，这六个命令再授给 authenticated；
--   - 照旧开放（只读）：02 的 rx_caller_scopes()，03 的 rx_team_invitation_preview()，04 的 rx_team_members()、rx_team_invitations()，
--     06 的 rx_team_commit_page() 与只读投影 rx_team_refs。阶段 A 的 AC#2 靠成员列表与引用投影；邀请表在阶段 A 是空的，邀请预览与
--     邀请列表什么都读不到；
--   - 本来就不给客户端，不动：04 的 rx_team.ensure_team()、rx_team.set_member_rules()，06、07 的 rx_team.commit_records()、trunk_page()
--     （下载的内部函数）只给迁移所有者；06、07 的 rx_team.commit_writer()、commit_event()、pull_lock()、pull_members()、pull_event()
--     与 05 的 rx_team_broadcast()（另授 service_role）给 rx_team_commands，专用角色经下面的继承同样持有（见文件末尾的角色一段）。
--   团队 SQL 03、04 每次执行都会把收回的六个命令授回 authenticated：安装步骤在这两个文件自己的事务里、提交之前就收回（协作包
--   install.ts 的 closeTeamWritersSql），安装期间它们一直关着；本文件每次全量重跑照旧再收回一次。平台 SQL 绕过安装步骤重跑时它们
--   重新开放，安装集核对（supabase/install-baseline.json 里它们谁都不能执行）逐个报出，重走安装步骤恢复。
--
-- 二、Admin 的工作区与成员行镜像到 rx_team.teams / rx_team.members，授权函数的 team:<团队> 读镜像：
--   - 团队行：一个团队的第一个工作区建出时建（名称取那个工作区的），最后一个工作区删掉时删；镜像之外的成员行与平台邀请（只可能是
--     上面六个命令被重新开放的那段时间里写进来的）随团队行一起删，邀请对团队行有外键，不删它团队行删不掉；
--   - 成员行：一个团队里一名用户一行，按他在这个团队各工作区的成员行算出——有能读的行（启用且带 read，与 authorize() 放行 read
--     同口径）时，权限取能读的行的并集、启用；没有能读的行、但有启用的行（只能直接改表得到）时取启用行的并集、启用，can_read 为假；
--     全部停用时照抄停用行的权限、停用。邮箱取按应用标识排第一的那一行，代次取最大的。部署里固定一个工作区（D-25 第 1 项），镜像
--     就是那一行的原样；同一个团队几个工作区（只在用例里）时取并集。can_read 由 rx_team.members 的生成列推导，与 Admin 的口径相同。
--   团队 × 应用的作用域与读取判定 can_read() / can_manage() / can_read_topic() 仍按工作区读 admin_private.memberships：rx_team.members
--   没有应用维度，换过去会让同一团队不同工作区的权限串在一起（阶段 M 成员表变成兼容视图时再改）。
--   镜像先锁团队行（FOR NO KEY UPDATE）再写成员行，与平台成员命令的锁顺序一致；内容没变时不写，成员表上的广播触发器不会空转。
--   只改配额用量（branch_versions、branch_bytes）的成员行写入不触发镜像。团队标识要符合平台的写法（字母、数字、下划线与连字符，
--   至多 64 个字符，rx_team.teams 的约束），否则建工作区失败。
--
-- 协作专用角色 admin_collaboration 是 NOINHERIT（202611180001）：加入平台命令入口的角色 rx_team_commands（团队 SQL 06 建）时要
-- 显式 WITH INHERIT TRUE（PostgreSQL 16 起按成员资格记继承），阶段 C 起命令入口以它写 rx_team 的表。继承连带 rx_team_commands 的全部
-- 执行权，含团队 SQL 06 授予的事件函数 rx_team_broadcast() 与 rx_team.commit_event()，阶段 A 接受、不收回：继承来的权限不能逐个
-- 函数收回，要收回只能改平台角色的授权（每次重跑 06 又授回去）；阶段 C 起平台的上传在自己的事务里调 commit_event()；专用角色本来
-- 就经 admin_private.broadcast() 与 rx_team.pull_event() 发同一类通知（ADMIN-US-290 技术笔记「平台第二批的授权」）。
--
-- 本文件紧随生成的 202611290001_rx_caller_grants.sql（只给团队 × 应用的作用域）：每次发布全量重跑时，授权函数在那个文件提交之后、
-- 本文件提交之前少了 team:<团队>（团队 × 应用的作用域始终都在，订单与购物车的读写没有拒绝窗口），空窗只在相邻两个文件之间。
-- 可重复执行。
BEGIN;

GRANT rx_team_commands TO admin_collaboration WITH INHERIT TRUE;

-- 阶段 A 关着的平台成员与邀请命令（见文件开头第一节）
REVOKE EXECUTE ON FUNCTION public.rx_team_invite(text, text, text, text[], bigint, integer),
  public.rx_team_invitation_revoke(text, text, integer),
  public.rx_team_invitation_accept(text, text, text),
  public.rx_team_invitation_decline(text, text, text),
  public.rx_team_set_permissions(text, text, text[], integer),
  public.rx_team_leave(text) FROM PUBLIC, anon, authenticated;

-- 团队行的镜像：第一个工作区建出时建团队行；最后一个工作区删掉时先锁团队行，再删镜像之外的平台邀请与成员行，最后删团队行。
CREATE OR REPLACE FUNCTION admin_private.mirror_team()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO rx_team.teams (team_id, name) VALUES (NEW.team_id, NEW.name) ON CONFLICT (team_id) DO NOTHING;
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = OLD.team_id) THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = OLD.team_id FOR UPDATE;
  DELETE FROM rx_team.invitations i WHERE i.team_id = OLD.team_id;
  DELETE FROM rx_team.members t WHERE t.team_id = OLD.team_id;
  DELETE FROM rx_team.teams t WHERE t.team_id = OLD.team_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION admin_private.mirror_team() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS workspaces_team_mirror ON admin_private.workspaces;
CREATE TRIGGER workspaces_team_mirror
  AFTER INSERT OR DELETE ON admin_private.workspaces
  FOR EACH ROW EXECUTE FUNCTION admin_private.mirror_team();

-- 成员行的镜像：按这名用户在这个团队各工作区的成员行重算一行（规则见文件开头第二节）；成员行改了键时旧键与新键各算一次。
-- 档位：2 = 能读（启用且带 read），1 = 启用而不带 read，0 = 停用；权限取最高档位那些行的并集，档位大于 0 即启用。
CREATE OR REPLACE FUNCTION admin_private.mirror_team_member()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_keys text[];
  v_key text[];
  v_tier integer;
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
    SELECT max(CASE WHEN m.can_read THEN 2 WHEN m.active THEN 1 ELSE 0 END), max(m.generation),
        (pg_catalog.array_agg(m.email ORDER BY m.app_id COLLATE "C"))[1]
      INTO v_tier, v_generation, v_email
      FROM admin_private.memberships m WHERE m.team_id = v_key[1] AND m.user_id = v_key[2];
    IF v_tier IS NULL THEN
      DELETE FROM rx_team.members t WHERE t.team_id = v_key[1] AND t.user_id = v_key[2];
      CONTINUE;
    END IF;
    v_permissions := ARRAY(
      SELECT v.permission FROM pg_catalog.unnest(v_vocabulary) WITH ORDINALITY AS v(permission, position)
      WHERE EXISTS (SELECT 1 FROM admin_private.memberships m
        WHERE m.team_id = v_key[1] AND m.user_id = v_key[2] AND v.permission = ANY (m.permissions)
          AND (CASE WHEN m.can_read THEN 2 WHEN m.active THEN 1 ELSE 0 END) = v_tier)
      ORDER BY v.position);
    INSERT INTO rx_team.members AS t (team_id, user_id, email, permissions, generation, active)
    VALUES (v_key[1], v_key[2], v_email, v_permissions, v_generation, v_tier > 0)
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

-- 补齐并校正镜像（每次安装都跑，镜像一致时 rx_team 一侧什么都不写）。先锁住全部工作区行：Admin 的成员命令先锁工作区行（治理行）
-- 再写成员行、由触发器锁团队行，这里按同一个顺序，与部署期间的成员命令不会互相等待成死锁。缺团队行的补团队行（阶段 A 之前已有的
-- 工作区）。上面六个命令被重新开放的那段时间里（平台 SQL 绕过安装步骤重跑之后、重走安装步骤之前）写进来的
-- 东西撤掉：平台邀请表清空（Admin 的邀请在 admin_private.invitations），没有 Admin 成员行的镜像成员行删掉；每个成员行原样写回一次
-- 交给上面的触发器重算，缺的补上、被改过的改回，内容没变时不写。
DO $$
BEGIN
  PERFORM 1 FROM admin_private.workspaces w ORDER BY w.team_id, w.app_id FOR NO KEY UPDATE;
END
$$;
INSERT INTO rx_team.teams (team_id, name)
SELECT DISTINCT ON (w.team_id) w.team_id, w.name FROM admin_private.workspaces w
ORDER BY w.team_id, w.app_id COLLATE "C"
ON CONFLICT (team_id) DO NOTHING;
DELETE FROM rx_team.invitations;
DELETE FROM rx_team.members t
WHERE NOT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = t.team_id AND m.user_id = t.user_id);
UPDATE admin_private.memberships m SET active = m.active;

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
