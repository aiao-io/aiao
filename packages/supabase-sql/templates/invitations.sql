{{header}}
-- ============================================
-- 邀请（@aiao/supabase-sql invitations 模板）
-- ============================================
-- 邀请只存令牌摘要（{{token_note}}），受邀邮箱存小写。身份核对一律是同一组判断：已登录、auth.users 里的邮箱已验证、与邀请邮箱相同、
-- 令牌摘要相同；不满足时不区分原因（工作区不存在、邀请不存在、令牌不对、邮箱不匹配、邮箱未验证），也不消耗邀请。
-- 邀请此刻能否使用：待接受、未过期，且邀请人当下仍是有效的成员管理者、仍持有邀请里的每一项权限；判断顺序先看状态，再看有效期，
-- 最后看邀请人。已撤销、邀请人失权、已被使用三者共用 voided，邀请人被降权或移出这类治理事实不透露给非成员。
-- 函数体里不把入参拼进语句，数据库日志里不会出现令牌与邮箱。auth.users.email_confirmed_at 由 GoTrue 维护：函数用 plpgsql，
-- 函数体在调用时才解析，没有 GoTrue 的库上也能执行本文件。全部语句幂等，可重复执行。
-- {{#transaction}}
BEGIN;
-- {{/transaction}}
-- {{#table}}

-- 邀请表：令牌只存摘要，受邀邮箱小写；version 每次重发加一（重发即换令牌，旧链接随之失效）。客户端没有任何权限。
CREATE TABLE IF NOT EXISTS {{invitations}} (
{{partition_columns_ddl}}
  id text NOT NULL,
  email text NOT NULL,
  permissions text[] NOT NULL,
  inviter_id text NOT NULL,
  token_hash text NOT NULL,
  version integer NOT NULL,
  expires_at bigint NOT NULL,
  state text NOT NULL,
  accepted_by text,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY ({{partition_list}}, id),
  FOREIGN KEY ({{partition_list}}) REFERENCES {{partition_table}}({{partition_list}}),
  CONSTRAINT {{invitations_name}}_state_check CHECK (state IN ('pending', 'revoked', 'accepted', 'declined'))
);
ALTER TABLE {{invitations}} ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON {{invitations}} FROM PUBLIC, anon, authenticated;
-- {{/table}}
-- {{#states}}

-- 邀请状态：待接受、已撤销、已接受、已拒绝（只在约束还不含已拒绝时替换，重跑不改任何东西）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = '{{invitations}}'::regclass AND conname = '{{invitations_name}}_state_check'
        AND pg_get_constraintdef(oid) LIKE '%declined%') THEN
    ALTER TABLE {{invitations}} DROP CONSTRAINT IF EXISTS {{invitations_name}}_state_check;
    ALTER TABLE {{invitations}}
      ADD CONSTRAINT {{invitations_name}}_state_check CHECK (state IN ('pending', 'revoked', 'accepted', 'declined'));
  END IF;
END $$;
-- {{/states}}
-- {{#preview}}

-- 邀请预览：先核身份（不满足返回空）。身份满足之后只在两种情形返回内容：调用者当前是有效成员（status = member，带名称、他当前的
-- 权限与邀请的权限）；邀请可以使用（status = joinable，带名称、邀请人邮箱、权限集合与有效期）。其余只返回状态码：expired、
-- declined、voided。函数体里没有任何 RAISE。
CREATE OR REPLACE FUNCTION {{preview_function}}(
  {{partition_params}}, p_invitation_id text, {{token_param}})
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invitation {{invitations}}%ROWTYPE;
  v_member {{members}}%ROWTYPE;
  v_inviter {{members}}%ROWTYPE;
  {{title_variable}} text;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  IF auth.uid() IS NULL{{preview_gate}} THEN
    RETURN NULL;
  END IF;
  -- 身份：令牌摘要相同，且调用者的邮箱已验证、与邀请邮箱相同（邀请里的邮箱存的是小写）
  SELECT i.* INTO v_invitation
  FROM {{invitations}} i
  WHERE {{match_i_params}} AND i.id = p_invitation_id AND {{token_match}}
    AND EXISTS (SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = i.email);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT w.{{title_column}} INTO {{title_variable}}
  FROM {{partition_table}} w WHERE {{match_w_params}};
  -- 调用者当前是有效成员：名称与他当前的权限本来就读得到
  SELECT m.* INTO v_member
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = auth.uid()::text AND m.can_read;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'member', {{title_key}}, {{title_variable}},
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
  -- 邀请人当下仍是有效的成员管理者，且持有邀请里的每一项权限
  SELECT m.* INTO v_inviter
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = v_invitation.inviter_id
    AND m.can_read AND 'manage' = ANY (m.permissions) AND v_invitation.permissions <@ m.permissions;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  RETURN jsonb_build_object('status', 'joinable', {{title_key}}, {{title_variable}}, 'inviter', v_inviter.email,
    'permissions', to_jsonb(v_invitation.permissions), 'expiresAt', v_invitation.expires_at);
END
$$;
REVOKE ALL ON FUNCTION {{preview_function}}({{partition_types}}, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION {{preview_function}}({{partition_types}}, text, text) TO {{executors}};
-- {{/preview}}
-- {{#commands}}

-- 邀请命令（创建与重发、撤销、接受、拒绝）：都是定义者函数，同一分区的成员与邀请命令先锁分区行再读写，按同一把锁串行。
-- 分区行锁 FOR NO KEY UPDATE（不是 FOR UPDATE）：命令之间照样互斥，又不挡别的表（邀请表就是一张）引用分区行的外键——外键检查对
-- 分区行取 KEY SHARE，FOR UPDATE 与它冲突，持着别的锁去写引用表的事务就会与命令互相等待成死锁。
-- 失败以异常报出：消息是固定的错误码（forbidden、invalid、exists、conflict、state、not_found、declined、voided、expired），
-- 细节在 DETAIL 里；异常回滚整个调用，邀请不被消耗。版本过期（conflict）不用 40001：那是序列化失败，连接池与 PostgREST 会自动重试。

-- 创建或重发：只有邮箱已验证、有效的成员管理者能发；邀请的权限必须含 read，且不超出邀请人自己的权限；有效期不超过上限；
-- 对方已是有效成员时拒绝（改权限走成员命令）。同一邀请标识再发一次即重发：带预期的版本号，换新令牌、版本加一，旧链接随之失效。
-- 预期的版本号不传按 0（新邀请）；显式传 NULL 以 invalid 拒绝，不让比较交换被悄悄跳过。
-- 令牌由数据库生成，只在返回值里出现这一次，表里只存它的摘要。
CREATE OR REPLACE FUNCTION {{invite_function}}(
  {{partition_params}}, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint,
  p_expected_version integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor {{members}}%ROWTYPE;
  v_previous {{invitations}}%ROWTYPE;
  v_email text := lower(btrim(p_email));
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_version integer;
BEGIN
  IF p_expected_version IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'p_expected_version must not be null';
  END IF;
  PERFORM 1 FROM {{partition_table}} w WHERE {{match_w_params}} FOR NO KEY UPDATE;
  SELECT m.* INTO v_actor
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a verified member with manage can invite';
  END IF;
  IF p_permissions IS NULL OR NOT ('read' = ANY (p_permissions)) OR NOT (p_permissions <@ v_actor.permissions) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'the invitation grants more than the inviter holds';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= v_now OR p_expires_at > v_now + {{max_lifetime_ms}} THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'the invitation must expire within the allowed lifetime';
  END IF;
  IF v_email IS NULL OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'the email address is malformed';
  END IF;
  IF EXISTS (SELECT 1 FROM {{members}} m WHERE {{match_m_params}} AND m.active AND lower(btrim(m.email)) = v_email) THEN
    RAISE EXCEPTION 'exists' USING ERRCODE = '23505', DETAIL = 'the invitee is already a member';
  END IF;
  SELECT i.* INTO v_previous
  FROM {{invitations}} i
  WHERE {{match_i_params}} AND i.id = p_invitation_id
  FOR UPDATE;
  IF coalesce(v_previous.version, 0) IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'P0001', DETAIL = 'the invitation changed since it was read';
  END IF;
  IF v_previous.state = 'accepted' THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'an accepted invitation cannot be resent';
  END IF;
  v_version := coalesce(v_previous.version, 0) + 1;
  INSERT INTO {{invitations}} AS i ({{partition_list}}, id, email, permissions, inviter_id, token_hash, version,
    expires_at, state, accepted_by)
  VALUES ({{partition_args}}, p_invitation_id, v_email, p_permissions, auth.uid()::text,
    encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_version, p_expires_at, 'pending', NULL)
  ON CONFLICT ({{partition_list}}, id) DO UPDATE SET email = EXCLUDED.email, permissions = EXCLUDED.permissions,
    inviter_id = EXCLUDED.inviter_id, token_hash = EXCLUDED.token_hash, version = EXCLUDED.version,
    expires_at = EXCLUDED.expires_at, state = 'pending', accepted_by = NULL;
  RETURN jsonb_build_object('invitationId', p_invitation_id, 'version', v_version, 'token', v_token);
END
$$;

-- 撤销：只有有效的成员管理者，带预期的版本号（NULL 以 invalid 拒绝）；已接受的邀请不能撤销（撤成员关系走成员命令）。
CREATE OR REPLACE FUNCTION {{revoke_function}}(
  {{partition_params}}, p_invitation_id text, p_expected_version integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invitation {{invitations}}%ROWTYPE;
BEGIN
  IF p_expected_version IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'p_expected_version must not be null';
  END IF;
  PERFORM 1 FROM {{partition_table}} w WHERE {{match_w_params}} FOR NO KEY UPDATE;
  PERFORM 1
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a verified member with manage can revoke';
  END IF;
  SELECT i.* INTO v_invitation
  FROM {{invitations}} i
  WHERE {{match_i_params}} AND i.id = p_invitation_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such invitation';
  END IF;
  IF v_invitation.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'P0001', DETAIL = 'the invitation changed since it was read';
  END IF;
  IF v_invitation.state = 'accepted' THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'remove the member instead of revoking an accepted invitation';
  END IF;
  UPDATE {{invitations}} i SET state = 'revoked', version = i.version + 1
  WHERE {{match_i_params}} AND i.id = p_invitation_id;
  RETURN jsonb_build_object('invitationId', p_invitation_id, 'version', v_invitation.version + 1);
END
$$;

-- 接受：身份核对同预览；邀请此刻能用才入会，邀请与成员行在同一个事务里改，原子消费。同一人重复接受已成功的邀请返回原结果，
-- 别人再用同一个链接一律 voided。入会的成员带邀请里的权限，权限代次加一。
CREATE OR REPLACE FUNCTION {{accept_function}}(
  {{partition_params}}, p_invitation_id text, {{token_param}})
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invitation {{invitations}}%ROWTYPE;
  v_member {{members}}%ROWTYPE;
  v_email text;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
  v_result jsonb := jsonb_build_object({{partition_result}}, 'userId', auth.uid()::text);
BEGIN
  SELECT lower(btrim(u.email)) INTO v_email
  FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL;
  PERFORM 1 FROM {{partition_table}} w WHERE {{match_w_params}} FOR NO KEY UPDATE;
  SELECT i.* INTO v_invitation
  FROM {{invitations}} i
  WHERE {{match_i_params}} AND i.id = p_invitation_id AND {{token_match}} AND i.email = v_email
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501',
      DETAIL = 'the invitation is invalid or the signed-in email does not match';
  END IF;
  SELECT m.* INTO v_member
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = auth.uid()::text
  FOR UPDATE;
  IF v_invitation.state = 'accepted' AND v_invitation.accepted_by = auth.uid()::text AND v_member.active THEN
    RETURN v_result;
  END IF;
  IF v_invitation.state = 'declined' THEN
    RAISE EXCEPTION 'declined' USING ERRCODE = 'P0001', DETAIL = 'the invitation was declined';
  END IF;
  IF v_invitation.state <> 'pending' THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  IF v_invitation.expires_at <= v_now THEN
    RAISE EXCEPTION 'expired' USING ERRCODE = 'P0001', DETAIL = 'the invitation has expired';
  END IF;
  PERFORM 1
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = v_invitation.inviter_id
    AND m.can_read AND 'manage' = ANY (m.permissions) AND v_invitation.permissions <@ m.permissions;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  IF v_member.active IS NOT TRUE THEN
    INSERT INTO {{members}} AS m ({{partition_list}}, user_id, email, permissions, generation, active)
    VALUES ({{partition_args}}, auth.uid()::text, v_email, v_invitation.permissions, 1, true)
    ON CONFLICT ({{partition_list}}, user_id) DO UPDATE SET email = EXCLUDED.email,
      permissions = EXCLUDED.permissions, generation = m.generation + 1, active = true;
  END IF;
  UPDATE {{invitations}} i SET state = 'accepted', accepted_by = auth.uid()::text
  WHERE {{match_i_params}} AND i.id = p_invitation_id;
  RETURN v_result;
END
$$;

-- 拒绝：身份核对同预览；只对此刻能用的邀请生效，邀请作废为已拒绝（管理员可以重发）。同一人再拒绝一次返回原结果。
CREATE OR REPLACE FUNCTION {{decline_function}}(
  {{partition_params}}, p_invitation_id text, {{token_param}})
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invitation {{invitations}}%ROWTYPE;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  PERFORM 1 FROM {{partition_table}} w WHERE {{match_w_params}} FOR NO KEY UPDATE;
  SELECT i.* INTO v_invitation
  FROM {{invitations}} i
  WHERE {{match_i_params}} AND i.id = p_invitation_id AND {{token_match}}
    AND EXISTS (SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = i.email)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501',
      DETAIL = 'the invitation is invalid or the signed-in email does not match';
  END IF;
  IF v_invitation.state = 'declined' THEN
    RETURN jsonb_build_object('invitationId', p_invitation_id);
  END IF;
  IF v_invitation.state <> 'pending' THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  IF v_invitation.expires_at <= v_now THEN
    RAISE EXCEPTION 'expired' USING ERRCODE = 'P0001', DETAIL = 'the invitation has expired';
  END IF;
  UPDATE {{invitations}} i SET state = 'declined'
  WHERE {{match_i_params}} AND i.id = p_invitation_id;
  RETURN jsonb_build_object('invitationId', p_invitation_id);
END
$$;
REVOKE ALL ON FUNCTION {{invite_function}}({{partition_types}}, text, text, text[], bigint, integer),
  {{revoke_function}}({{partition_types}}, text, integer),
  {{accept_function}}({{partition_types}}, text, text),
  {{decline_function}}({{partition_types}}, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION {{invite_function}}({{partition_types}}, text, text, text[], bigint, integer),
  {{revoke_function}}({{partition_types}}, text, integer),
  {{accept_function}}({{partition_types}}, text, text),
  {{decline_function}}({{partition_types}}, text, text) TO {{executors}};
-- {{/commands}}

-- PostgREST 重新加载结构缓存，新函数立即可用
NOTIFY pgrst, 'reload schema';
-- {{#transaction}}
COMMIT;
-- {{/transaction}}
