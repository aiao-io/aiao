-- ============================================
-- 邀请预览与拒绝邀请（ADMIN-US-245）
-- ============================================
-- 受邀人在加入之前看得到工作台名、邀请人与角色，也可以拒绝：
--   1. 邀请状态加「已拒绝」（declined）：管理员的邀请记录显示它，并可重发；
--   2. 通知表放开变更请求列的非空、加类别列 kind 与详情列 details（ADMIN-US-233 的通知扩展里本故事要用的那一部分）：
--      邀请被拒绝的通知没有变更请求，只在详情里带邀请标识。已有的通知行取默认类别 change-request 与空详情；
--      变更请求类的通知仍必须带变更请求，由条件检查约束保证；
--   3. 邀请预览读取函数 public.admin_invitation_preview()：它是第一个对非成员开放的读面（只授给 authenticated）。
--
-- 邀请预览的口径（与 server/membership.ts 的 accept() 同一组判断）：
--   - 先核身份：令牌摘要与邀请的 token_hash 相同，且调用者在 auth.users 里的邮箱已验证并与邀请邮箱相同。不满足一律返回空，
--     不区分工作区不存在、邀请不存在、令牌不对、邮箱不匹配、邮箱未验证；读 auth.users 的做法同 public.rxdb_caller_grants()。
--   - 身份满足之后只在两种情形返回内容：调用者当前是有效成员（status = member，带工作台名与他当前的权限、邀请的权限，
--     这些他本来就读得到）；邀请待接受、未过期、且邀请人当下仍是有效的成员管理者并持有邀请里的每一项权限
--     （status = joinable，带工作台名、邀请人邮箱、权限集合与有效期）。
--   - 其余只返回一个状态码，不带工作台名、邀请人与角色：expired（待接受但已过期）、declined（已拒绝）、voided（已撤销、
--     邀请人已失权、或已接受而调用者已不是成员，三者不区分）。「邀请人是否仍有权」只在函数内部判断，不作为返回字段，
--     邀请人被降权或移出这类治理事实因此不会透露给非成员。判断顺序与 accept() 相同：先看状态，再看有效期，最后看邀请人。
--   - 函数体里没有任何 RAISE，也不把入参拼进语句，数据库的函数日志里不会出现令牌摘要与邮箱。
--
-- auth.users.email_confirmed_at 由 GoTrue 维护，裸的 Postgres 镜像里没有：函数用 plpgsql，函数体在调用时才解析，没有 GoTrue 的库上
-- 也能执行本迁移。全部语句幂等，可重复执行。
BEGIN;

-- 1. 邀请状态：待接受、已撤销、已接受、已拒绝（只在约束还不含已拒绝时替换，重跑不改任何东西）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.invitations'::regclass AND conname = 'invitations_state_check'
        AND pg_get_constraintdef(oid) LIKE '%declined%') THEN
    ALTER TABLE admin_private.invitations DROP CONSTRAINT IF EXISTS invitations_state_check;
    ALTER TABLE admin_private.invitations
      ADD CONSTRAINT invitations_state_check CHECK (state IN ('pending', 'revoked', 'accepted', 'declined'));
  END IF;
END $$;

-- 2. 通知：变更请求列可空，类别与详情两列；类别不加枚举约束，由产生它的故事登记（协作包 model.ts 的 noticeKinds）
ALTER TABLE admin_private.notifications ALTER COLUMN pr_id DROP NOT NULL;
ALTER TABLE admin_private.notifications ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'change-request';
ALTER TABLE admin_private.notifications ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;
-- 变更请求类的通知必须带变更请求（原来由非空约束保证，放开之后由这条条件检查接替；其余类别不受影响）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.notifications'::regclass AND conname = 'notifications_change_request_check') THEN
    ALTER TABLE admin_private.notifications
      ADD CONSTRAINT notifications_change_request_check CHECK (kind <> 'change-request' OR pr_id IS NOT NULL);
  END IF;
END $$;
-- 投影带出新列（只追加在末尾，已有列的名字、类型与顺序不变）
CREATE OR REPLACE VIEW public.admin_notifications WITH (security_barrier = true) AS
  SELECT n.team_id, n.app_id, n.id, n.user_id, n.pr_id, n.thread_id, n.candidate_id, n.read, n.at, n.seq,
    n.kind, n.details
  FROM admin_private.notifications n
  WHERE n.user_id = auth.uid()::text AND admin_private.can_read(n.team_id, n.app_id);

-- 3. 邀请预览
CREATE OR REPLACE FUNCTION public.admin_invitation_preview(
  p_team_id text, p_app_id text, p_invitation_id text, p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invitation admin_private.invitations%ROWTYPE;
  v_member admin_private.memberships%ROWTYPE;
  v_inviter admin_private.memberships%ROWTYPE;
  v_workbench text;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;
  -- 身份：令牌摘要相同，且调用者的邮箱已验证、与邀请邮箱相同（邀请里的邮箱存的是小写）
  SELECT i.* INTO v_invitation
  FROM admin_private.invitations i
  WHERE i.team_id = p_team_id AND i.app_id = p_app_id AND i.id = p_invitation_id AND i.token_hash = p_token_hash
    AND EXISTS (SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = i.email);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT w.name INTO v_workbench
  FROM admin_private.workspaces w WHERE w.team_id = p_team_id AND w.app_id = p_app_id;
  -- 调用者当前是有效成员：工作台名与他当前的权限本来就读得到
  SELECT m.* INTO v_member
  FROM admin_private.memberships m
  WHERE m.team_id = p_team_id AND m.app_id = p_app_id AND m.user_id = auth.uid()::text AND m.can_read;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'member', 'workbench', v_workbench,
      'currentPermissions', to_jsonb(v_member.permissions), 'permissions', to_jsonb(v_invitation.permissions));
  END IF;
  -- 以下调用者都还不是成员：只有可加入的邀请带内容，其余只有状态码
  IF v_invitation.state = 'declined' THEN
    RETURN jsonb_build_object('status', 'declined');
  END IF;
  IF v_invitation.state <> 'pending' THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  IF v_invitation.expires_at <= v_now THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  -- 邀请人当下仍是有效的成员管理者，且持有邀请里的每一项权限（与 accept() 的同一组判断）
  SELECT m.* INTO v_inviter
  FROM admin_private.memberships m
  WHERE m.team_id = p_team_id AND m.app_id = p_app_id AND m.user_id = v_invitation.inviter_id
    AND m.can_read AND 'manage' = ANY (m.permissions) AND v_invitation.permissions <@ m.permissions;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  RETURN jsonb_build_object('status', 'joinable', 'workbench', v_workbench, 'inviter', v_inviter.email,
    'permissions', to_jsonb(v_invitation.permissions), 'expiresAt', v_invitation.expires_at);
END
$$;
REVOKE ALL ON FUNCTION public.admin_invitation_preview(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_invitation_preview(text, text, text, text) TO authenticated;

-- PostgREST 重新加载结构缓存，新函数与通知投影的新列立即可用
NOTIFY pgrst, 'reload schema';
COMMIT;
