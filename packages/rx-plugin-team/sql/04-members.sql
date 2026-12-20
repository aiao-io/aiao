-- ============================================
-- @aiao/rx-plugin-team 参考 SQL 4/5：成员命令（US-239）
-- ============================================
-- 成员表与 rx_caller_scopes() 由 02 建、平台默认的 rx_caller_grants() 由 08 建或由应用自己定义（@aiao/supabase-sql 授权快照模板生成，
-- US-335），这里是读成员与改成员的定义者函数，规则取 Admin 现行版本：
--   - 只有邮箱已验证、有效的 manage 成员能改权限；授予不能超出授予者自己的权限，也不能调整权限比自己多的成员；
--   - 有效成员必须有 read（read 是其余权限的前提）；权限清空即移出（停用，成员行保留，代次加一）；
--   - 团队里至少留一名「最后一名管理员」：有效且持有团队配置的权限集合（01 的 last_admin_permissions，默认 {manage}）的成员。
--     改权限、移出与退出让这样的成员从至少一名变成零名就拒绝（US-341）；这一条排在「不能调整权限比自己多的成员」之前，
--     细节写明配置的集合；
--   - 每次改权限，成员的权限代次加一（依赖代次的批准等随之失效）；带预期的代次，过期即拒。
-- 同一团队的成员、邀请与 PR 命令先锁团队行再读写，按同一把锁串行。团队行锁 FOR NO KEY UPDATE（不是 FOR UPDATE）：命令之间照样互斥，
-- 又不挡外键——06 的上传写提交时外键对团队行取 KEY SHARE，FOR UPDATE 与它冲突；上传持着成员行（FOR SHARE）去写提交、改权限持着团队行
-- 去锁那一行成员，两边就互相等待成死锁。失败以异常报出，消息是固定的错误码（forbidden、invalid、conflict、state、not_found），
-- 细节在 DETAIL 里。成员变动的广播由 05 的触发器发出，命令本身不发。
-- 另有两条成员规则的配套（US-341）：部署方设置团队成员规则的 rx_team.set_member_rules()；邀请的权限组合检查（邀请表上的触发器，
-- 邀请命令由 03 的模板生成，组合检查不进公共模板）与给 manage 成员的邀请列表 rx_team_invitations()。
-- 全部语句幂等，可重复执行。
BEGIN;

-- 部署方建团队：建团队行并登记第一名管理员（六项权限俱全）；已有的团队与成员原样保留。只给迁移所有者。
CREATE OR REPLACE FUNCTION rx_team.ensure_team(p_team_id text, p_name text, p_admin_user_id text, p_admin_email text)
RETURNS void
LANGUAGE sql VOLATILE SET search_path = '' AS $$
  INSERT INTO rx_team.teams (team_id, name) VALUES (p_team_id, p_name) ON CONFLICT (team_id) DO NOTHING;
  INSERT INTO rx_team.members (team_id, user_id, email, permissions, generation, active)
  VALUES (p_team_id, p_admin_user_id, lower(btrim(p_admin_email)),
    ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[], 1, true)
  ON CONFLICT (team_id, user_id) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION rx_team.ensure_team(text, text, text, text) FROM PUBLIC, anon, authenticated;

-- 部署方设置团队的成员规则（US-341）：「最后一名管理员」须持有的权限集合（必含 manage），与邀请可授予的权限组合（每项须含 read；
-- 给 NULL 即不限）。两者都规整成按词表顺序、去重（组合保留第一次出现的次序）之后再存，同一份配置换个写法也是同一份；
-- 与库里一样时不写团队行，返回 false（部署脚本重跑无变化），改了返回 true。设置时团队里必须已有一名有效成员持有整个集合，
-- 否则规则从一开始就不成立（state）。只给迁移所有者，客户端没有任何入口。
CREATE OR REPLACE FUNCTION rx_team.set_member_rules(
  p_team_id text, p_last_admin_permissions text[], p_invitation_permission_sets jsonb)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_kept text[];
  v_sets jsonb;
BEGIN
  IF p_last_admin_permissions IS NULL OR NOT (p_last_admin_permissions <@ v_vocabulary)
    OR NOT ('manage' = ANY (p_last_admin_permissions)) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
      DETAIL = 'the last-admin permission set takes known permissions and must include manage';
  END IF;
  -- 先确认是数组，再看长度与每一项（jsonb_array_length / jsonb_array_elements 遇到非数组会报错，分两步判）
  IF jsonb_typeof(p_invitation_permission_sets) <> 'array' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'the invitation permission sets must be an array';
  END IF;
  IF p_invitation_permission_sets IS NOT NULL AND (jsonb_array_length(p_invitation_permission_sets) = 0
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_invitation_permission_sets) AS s(value)
      WHERE jsonb_typeof(s.value) <> 'array' OR NOT (s.value ? 'read')
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(s.value) AS e(permission)
          WHERE jsonb_typeof(e.permission) <> 'string' OR NOT ((e.permission #>> '{}') = ANY (v_vocabulary))))) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
      DETAIL = 'the invitation permission sets must be non-empty, each a set of known permissions that includes read';
  END IF;
  v_kept := ARRAY(SELECT v.p FROM unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (p_last_admin_permissions) ORDER BY v.i);
  SELECT jsonb_agg(c.permissions ORDER BY c.first) INTO v_sets
  FROM (
    SELECT e.permissions, min(e.n) AS first
    FROM (
      SELECT s.n, to_jsonb(ARRAY(SELECT v.p FROM unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
        WHERE s.value ? v.p ORDER BY v.i)) AS permissions
      FROM jsonb_array_elements(p_invitation_permission_sets) WITH ORDINALITY AS s(value, n)
    ) e
    GROUP BY e.permissions
  ) c;
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such team';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM rx_team.members m WHERE m.team_id = p_team_id AND m.can_read AND v_kept <@ m.permissions) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023',
      DETAIL = 'no active member holds ' || array_to_string(v_kept, ', ');
  END IF;
  UPDATE rx_team.teams t SET last_admin_permissions = v_kept, invitation_permission_sets = v_sets
  WHERE t.team_id = p_team_id
    AND (t.last_admin_permissions IS DISTINCT FROM v_kept OR t.invitation_permission_sets IS DISTINCT FROM v_sets);
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION rx_team.set_member_rules(text, text[], jsonb) FROM PUBLIC, anon, authenticated;

-- 团队的有效成员：只有该团队的可读成员（邮箱已验证）能列，按加入顺序。
CREATE OR REPLACE FUNCTION public.rx_team_members(p_team_id text)
RETURNS TABLE (user_id text, email text, permissions text[], generation integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.user_id, m.email, m.permissions, m.generation
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.active
    AND ('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))
  ORDER BY m.seq
$$;

-- 改一名成员的权限；权限给空数组即移出。带预期的代次（NULL 以 invalid 拒绝，不让比较交换被悄悄跳过）。返回新的代次与改动前的权限。
CREATE OR REPLACE FUNCTION public.rx_team_set_permissions(
  p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_actor rx_team.members%ROWTYPE;
  v_target rx_team.members%ROWTYPE;
  v_permissions text[];
  v_kept text[];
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
  SELECT t.last_admin_permissions INTO v_kept FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_actor
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a verified member with manage can change permissions';
  END IF;
  SELECT m.* INTO v_target
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such member';
  END IF;
  IF v_target.generation IS DISTINCT FROM p_expected_generation THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'P0001', DETAIL = 'the member changed since it was read';
  END IF;
  -- 最后一名管理员：目标此刻持有整个集合、改完不再持有，且没有别的有效成员持有它
  IF v_target.can_read AND v_kept <@ v_target.permissions AND NOT (v_kept <@ v_permissions)
    AND NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = p_team_id AND m.user_id <> p_user_id AND m.can_read AND v_kept <@ m.permissions) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023',
      DETAIL = 'the team needs at least one member holding ' || array_to_string(v_kept, ', ');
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
  UPDATE rx_team.members m
  SET permissions = v_permissions, active = cardinality(v_permissions) > 0, generation = m.generation + 1
  WHERE m.team_id = p_team_id AND m.user_id = p_user_id;
  RETURN jsonb_build_object('teamId', p_team_id, 'userId', p_user_id, 'generation', v_target.generation + 1,
    'previousPermissions', to_jsonb(v_target.permissions));
END
$$;

-- 退出团队：有效成员把自己停用、清空权限、代次加一；最后一名持有「最后一名管理员」集合的有效成员不能退出。
CREATE OR REPLACE FUNCTION public.rx_team_leave(p_team_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member rx_team.members%ROWTYPE;
  v_kept text[];
BEGIN
  SELECT t.last_admin_permissions INTO v_kept FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_member
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'not a member of this team';
  END IF;
  IF v_kept <@ v_member.permissions
    AND NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = p_team_id AND m.user_id <> v_member.user_id AND m.can_read AND v_kept <@ m.permissions) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023',
      DETAIL = 'the last member holding ' || array_to_string(v_kept, ', ') || ' cannot leave';
  END IF;
  UPDATE rx_team.members m SET permissions = '{}', active = false, generation = m.generation + 1
  WHERE m.team_id = p_team_id AND m.user_id = v_member.user_id;
  RETURN jsonb_build_object('teamId', p_team_id, 'userId', v_member.user_id, 'generation', v_member.generation + 1);
END
$$;

-- 邀请的权限组合（US-341）：团队配置了允许的组合时，邀请（创建与重发）的权限必须按集合等于其中一组，否则 invalid，细节列出允许的组合。
-- 邀请命令由 03 的模板生成，检查放在邀请表的触发器上：写邀请的只有那几个定义者函数，它们已先锁了团队行，这里读到的配置与命令同在
-- 一把锁下。只在写入权限时检查（创建、重发），撤销、接受、拒绝不改权限、不受配置变动影响。
CREATE OR REPLACE FUNCTION rx_team.invitation_permissions_allowed()
RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_sets jsonb;
BEGIN
  SELECT t.invitation_permission_sets INTO v_sets FROM rx_team.teams t WHERE t.team_id = NEW.team_id;
  IF v_sets IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_sets) AS s(value)
      WHERE s.value @> to_jsonb(NEW.permissions) AND s.value <@ to_jsonb(NEW.permissions)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
    DETAIL = 'the invitation must grant one of the allowed permission sets: ' || v_sets::text;
END
$$;
REVOKE ALL ON FUNCTION rx_team.invitation_permissions_allowed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS invitations_permission_sets ON rx_team.invitations;
CREATE TRIGGER invitations_permission_sets
  BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations
  FOR EACH ROW EXECUTE FUNCTION rx_team.invitation_permissions_allowed();

-- 团队的邀请列表（US-341）：只有该团队持有 manage 的成员（邮箱已验证，按授权快照）读得到，其余调用者得到空表；按创建顺序。
-- 不交出令牌摘要。状态是待接受、已接受、已拒绝、已撤销，待接受且已过有效期的算作已过期（expired）。
CREATE OR REPLACE FUNCTION public.rx_team_invitations(p_team_id text)
RETURNS TABLE (invitation_id text, email text, permissions text[], state text, inviter_id text, expires_at bigint,
  version integer, accepted_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.id, i.email, i.permissions,
    CASE WHEN i.state = 'pending' AND i.expires_at <= (extract(epoch FROM now()) * 1000)::bigint THEN 'expired'
      ELSE i.state END,
    i.inviter_id, i.expires_at, i.version, i.accepted_by
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id
    AND ('team:' || p_team_id) = ANY (public.rx_caller_scopes('manage'))
  ORDER BY i.seq
$$;

REVOKE ALL ON FUNCTION public.rx_team_members(text), public.rx_team_set_permissions(text, text, text[], integer),
  public.rx_team_leave(text), public.rx_team_invitations(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_team_members(text), public.rx_team_set_permissions(text, text, text[], integer),
  public.rx_team_leave(text), public.rx_team_invitations(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
