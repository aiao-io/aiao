-- ============================================
-- @aiao/rx-plugin-team 参考 SQL 4/5：成员命令（US-239）
-- ============================================
-- 成员表与授权快照由 02 建（@aiao/supabase-sql 授权快照模板生成），这里是读成员与改成员的定义者函数，规则取 Admin 现行版本：
--   - 只有邮箱已验证、有效的 manage 成员能改权限；授予不能超出授予者自己的权限，也不能调整权限比自己多的成员；
--   - 有效成员必须有 read（read 是其余权限的前提）；权限清空即移出（停用，成员行保留，代次加一）；
--   - 团队里至少留一名有效的 manage 成员：撤掉最后一名的 manage、移出他、他自己退出都拒绝；
--   - 每次改权限，成员的权限代次加一（依赖代次的批准等随之失效）；带预期的代次，过期即拒。
-- 同一团队的成员、邀请与 PR 命令先锁团队行再读写，按同一把锁串行。团队行锁 FOR NO KEY UPDATE（不是 FOR UPDATE）：命令之间照样互斥，
-- 又不挡外键——06 的上传写提交时外键对团队行取 KEY SHARE，FOR UPDATE 与它冲突；上传持着成员行（FOR SHARE）去写提交、改权限持着团队行
-- 去锁那一行成员，两边就互相等待成死锁。失败以异常报出，消息是固定的错误码（forbidden、invalid、conflict、state、not_found），
-- 细节在 DETAIL 里。成员变动的广播由 05 的触发器发出，命令本身不发。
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

-- 改一名成员的权限；权限给空数组即移出。返回新的代次与改动前的权限。
CREATE OR REPLACE FUNCTION public.rx_team_set_permissions(
  p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_actor rx_team.members%ROWTYPE;
  v_target rx_team.members%ROWTYPE;
  v_permissions text[];
BEGIN
  IF p_permissions IS NULL OR NOT (p_permissions <@ v_vocabulary) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'unknown permission';
  END IF;
  -- 按词表顺序去重，存下来的权限与授权快照里的一样有序
  v_permissions := ARRAY(SELECT v.p FROM unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (p_permissions) ORDER BY v.i);
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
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
  IF v_target.generation <> p_expected_generation THEN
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
    AND NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = p_team_id AND m.user_id <> p_user_id AND m.can_read AND 'manage' = ANY (m.permissions)) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'the team needs at least one member with manage';
  END IF;
  UPDATE rx_team.members m
  SET permissions = v_permissions, active = cardinality(v_permissions) > 0, generation = m.generation + 1
  WHERE m.team_id = p_team_id AND m.user_id = p_user_id;
  RETURN jsonb_build_object('teamId', p_team_id, 'userId', p_user_id, 'generation', v_target.generation + 1,
    'previousPermissions', to_jsonb(v_target.permissions));
END
$$;

-- 退出团队：有效成员把自己停用、清空权限、代次加一；最后一名有效的 manage 成员不能退出。
CREATE OR REPLACE FUNCTION public.rx_team_leave(p_team_id text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member rx_team.members%ROWTYPE;
BEGIN
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_member
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'not a member of this team';
  END IF;
  IF 'manage' = ANY (v_member.permissions)
    AND NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = p_team_id AND m.user_id <> v_member.user_id AND m.can_read AND 'manage' = ANY (m.permissions)) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'the last member with manage cannot leave';
  END IF;
  UPDATE rx_team.members m SET permissions = '{}', active = false, generation = m.generation + 1
  WHERE m.team_id = p_team_id AND m.user_id = v_member.user_id;
  RETURN jsonb_build_object('teamId', p_team_id, 'userId', v_member.user_id, 'generation', v_member.generation + 1);
END
$$;

REVOKE ALL ON FUNCTION public.rx_team_members(text), public.rx_team_set_permissions(text, text, text[], integer),
  public.rx_team_leave(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_team_members(text), public.rx_team_set_permissions(text, text, text[], integer),
  public.rx_team_leave(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
