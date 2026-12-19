-- ============================================
-- @aiao/rx-plugin-team 参考 SQL 5/5：团队私有频道（US-239）
-- ============================================
-- 每个团队一个 Realtime 私有频道 rx:team:<团队>（private: true）。授权只看授权快照：频道名去掉 rx: 前缀就是作用域键 team:<团队>，
-- 调用者在它上面有 read（成员启用、带 read、邮箱已验证）才能加入，所以授权快照、成员读取与频道授权三处同口径。
--   - 广播：changed（变更通知）与 revoked（撤权）。载荷只含修订号、类别与 ID（revision、kinds、ids、userIds，revoked 另带
--     其中仍持有 read 的成员 keepsRead），不含业务内容；只由服务端写入：成员表上的触发器在同一个事务里发，服务端命令经
--     public.rx_team_broadcast() 发（授给 service_role；命令入口的角色 rx_team_commands 的授权在 06 里，应用自己的服务端角色
--     由应用授予执行权，重跑本文件不收回），上传之后的 refs 通知经 06 的 rx_team.commit_event()（不带修订号、不锁团队行）；
--     客户端没有 broadcast 的写策略，发不了伪造通知；
--   - Presence：频道成员自己上报在线状态（会话、成员与正在看的记录标识），不写库、不授予任何权限。
-- 没有 Realtime 的库（realtime.send 或 realtime.messages 还不存在）上照样能执行：不发广播、不建频道策略，装好 Realtime 之后重跑本文件。
-- 平台日志同步的 rx:changes 频道不受影响（rx_changes_receive 策略只放行 rx:changes 前缀）。全部语句幂等，可重复执行。
BEGIN;

-- 向团队频道发一条广播；没有 realtime.send 时什么都不做。以所有者身份执行（realtime schema 的使用权只属于 Supabase 内置角色）。
CREATE OR REPLACE FUNCTION rx_team.send(p_team_id text, p_event text, p_payload jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF pg_catalog.to_regprocedure('realtime.send(jsonb, text, text, boolean)') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE 'SELECT realtime.send($1, $2, $3, true)' USING p_payload, p_event, 'rx:team:' || p_team_id;
END
$$;
REVOKE ALL ON FUNCTION rx_team.send(text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- 服务端命令的广播入口：只接受 changed / revoked 两类事件，载荷只能有 revision（正整数）与 kinds、ids、userIds（字符串数组），
-- 其余一律报错。与调用方的事务同一个事务，回滚则不发。执行权授给 service_role 与命令入口的角色（US-343，后者在 06 里授予）；
-- 应用自己的服务端角色要发事件时由应用授予执行权（GRANT EXECUTE … TO 应用的角色），客户端角色一律没有。
CREATE OR REPLACE FUNCTION public.rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key text;
BEGIN
  IF p_event IS NULL OR p_event NOT IN ('changed', 'revoked') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload -> 'revision') IS DISTINCT FROM 'number' OR (p_payload ->> 'revision')::numeric < 1
    OR NOT EXISTS (SELECT 1 FROM rx_team.teams t WHERE t.team_id = p_team_id) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'only changed / revoked events with a revision on a known team';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_payload) LOOP
    IF v_key = 'revision' THEN
      CONTINUE;
    END IF;
    IF v_key NOT IN ('kinds', 'ids', 'userIds') OR jsonb_typeof(p_payload -> v_key) <> 'array'
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload -> v_key) e WHERE jsonb_typeof(e) <> 'string') THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'payloads only carry revision, kinds, ids and userIds';
    END IF;
  END LOOP;
  PERFORM rx_team.send(p_team_id, p_event, p_payload);
END
$$;
REVOKE ALL ON FUNCTION public.rx_team_broadcast(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_team_broadcast(text, text, jsonb) TO service_role;

-- 成员变动的广播：任何一条路径（成员命令、接受邀请、部署方直接改表）改了成员行，团队修订号加一并在同一个事务里发 changed；
-- 原来可读的成员少了任何一项权限（含移出与退出）另发 revoked，带上他的标识，并在 keepsRead 里写明他是否仍持有 read（US-343：
-- 只被降级的成员仍在 keepsRead 里，失去 read 的不在）——他的客户端据此重读授权快照，失去 read 时锁定；其他成员的客户端把
-- 失去 read 的成员立即从在线列表去掉。
CREATE OR REPLACE FUNCTION rx_team.members_changed()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row rx_team.members%ROWTYPE;
  v_revoked boolean := false;
  v_revision bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := OLD;
    v_revoked := OLD.can_read;
  ELSIF TG_OP = 'UPDATE' THEN
    v_row := NEW;
    v_revoked := OLD.can_read AND (NOT NEW.can_read OR NOT (OLD.permissions <@ NEW.permissions));
  ELSE
    v_row := NEW;
  END IF;
  UPDATE rx_team.teams t SET revision = t.revision + 1 WHERE t.team_id = v_row.team_id
  RETURNING t.revision INTO v_revision;
  IF v_revoked THEN
    PERFORM rx_team.send(v_row.team_id, 'revoked',
      jsonb_build_object('revision', v_revision, 'userIds', jsonb_build_array(v_row.user_id),
        'keepsRead', CASE WHEN TG_OP = 'UPDATE' AND v_row.can_read THEN jsonb_build_array(v_row.user_id)
          ELSE '[]'::jsonb END));
  END IF;
  PERFORM rx_team.send(v_row.team_id, 'changed',
    jsonb_build_object('revision', v_revision, 'kinds', jsonb_build_array('members'), 'ids', jsonb_build_array(v_row.user_id)));
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION rx_team.members_changed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS members_broadcast ON rx_team.members;
CREATE TRIGGER members_broadcast
  AFTER INSERT OR DELETE OR UPDATE OF permissions, active ON rx_team.members
  FOR EACH ROW EXECUTE FUNCTION rx_team.members_changed();

-- 频道授权（Realtime 在加入私有频道与令牌刷新时以登录用户身份对 realtime.messages 试读、试写）：
-- 团队的可读成员能接收广播与在线状态，也只能上报在线状态。已存在时改用 ALTER POLICY 刷新条件（同平台的生产权限脚本）。
DO $$
DECLARE
  v_member text := $member$
    topic LIKE 'rx:team:%' AND pg_catalog.substr(topic, 4) = ANY ((SELECT public.rx_caller_scopes('read'))::text[])
  $member$;
BEGIN
  IF pg_catalog.to_regclass('realtime.messages') IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'realtime' AND tablename = 'messages' AND policyname = 'rx_team_receive') THEN
    EXECUTE pg_catalog.format('ALTER POLICY rx_team_receive ON realtime.messages TO authenticated USING (%s)',
      'extension IN (''broadcast'', ''presence'') AND ' || v_member);
  ELSE
    EXECUTE pg_catalog.format('CREATE POLICY rx_team_receive ON realtime.messages FOR SELECT TO authenticated USING (%s)',
      'extension IN (''broadcast'', ''presence'') AND ' || v_member);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'realtime' AND tablename = 'messages' AND policyname = 'rx_team_presence') THEN
    EXECUTE pg_catalog.format('ALTER POLICY rx_team_presence ON realtime.messages TO authenticated WITH CHECK (%s)',
      'extension = ''presence'' AND ' || v_member);
  ELSE
    EXECUTE pg_catalog.format(
      'CREATE POLICY rx_team_presence ON realtime.messages FOR INSERT TO authenticated WITH CHECK (%s)',
      'extension = ''presence'' AND ' || v_member);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
