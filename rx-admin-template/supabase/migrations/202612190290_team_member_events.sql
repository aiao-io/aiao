-- ============================================
-- 平台成员与邀请命令上的 Admin 规则与事件（ADMIN-US-290 阶段 M，AC#3、AC#4；构建计划 M3、M7、M12、M13）
-- ============================================
-- 阶段 M 起成员与邀请只经平台的 rx_team_* RPC 写（团队 SQL 03、04，客户端直接调用）。Admin 在平台的 rx_team.members 与
-- rx_team.invitations 上挂触发器，在 RPC 自己的事务里补上平台没有的三条规则，并写下 Admin 的审计、通知、修订号与团队频道上的广播：
-- 同一个事务，与成员和邀请的改动一起成立或一起回滚，客户端绕不过。
--
-- 一、BEFORE 规则（名字以 admin_ 开头，排在平台的 invitations_permission_sets 之前触发）：
--   - admin_invitations_order：邀请的权限按词表顺序去重（rx_team_invite 原样存入，平台的预设检查按 jsonb 包含比较，
--     ['read','read','edit','comment'] 也能通过），存下的就是预设本身；有词表之外的权限时 invalid；
--   - admin_invitations_decline_usable：拒绝邀请时邀请人必须仍是有效的成员管理者、仍持有邀请里的每一项权限，否则 voided（与接受
--     同一个错误码与说明；平台的拒绝不看邀请人）；
--   - admin_members_leave_verified：成员把自己停用（退出，或对自己调权限为空）时邮箱必须已验证，否则 forbidden（平台的退出不看邮箱，
--     Admin 的 authorize() 要求邮箱已验证）。
-- 二、AFTER 事件（操作者 auth.uid() 为空时什么都不写：迁移所有者的初始化 rx_team.ensure_team()、夹具与部署方的直接改表）：
--   - admin_invitations_events：创建与重发（invite）、撤销（revoke_invite）、接受（accept_invite）、拒绝（decline_invite，另给此刻
--     全部有效的成员管理者各写一条「邀请被拒绝」）；
--   - admin_members_events：权限代次变了才算一次成员事件（每次 rx_team_set_permissions 都加代次、让批准失效，内容相同的再提交一次也要
--     审计与广播）。成员把自己停用一律记成退出（leave）：触发器分不清「对自己调权限为空」与 rx_team_leave，两者是同一件事。接受邀请让
--     停用的成员重新启用（操作者就是他自己）不记：邀请的触发器记接受。其余记成调成员（member）：调整前后都有效、不是调整自己、权限
--     集合确实变了时给他写一条「角色变更」；失去 read 时，名下还有进行中的分支或变更请求就给此刻全部有效的成员管理者各写一条「成员离开
--     后的遗留」（被移出时另带执行移出的人）。撤权事件 revoked 由平台成员表上的触发器发（带 keepsRead，ADMIN-US-290 阶段 E1）。
--   审计详情与引擎的白名单（协作包 audit-details.ts 的 memberAuditFields）、快照（脱敏邮箱与角色）逐项相同；每个团队的每个工作区
--   （部署里只有一个）各写一份：审计、通知、版本行修订号与审计条数各加一，再以新修订号在团队频道 rx:team:<团队> 上广播 changed。
--   一个事务一个操作 ID（admin.team_operation，事务内有效）。团队没有任何工作区时报错（失败关闭）：没有地方审计，就不让成员改动提交。
--   两个事件触发器先问宿主应用是否放行操作者（admin_private.admitted_by_host()，202611160001），不放行时 forbidden：六个命令每个都改邀请
--   或成员的代次，都会走到其中一个。
--   部署方把已有账号直接加为成员（admin_private.add_member()）同样在这里记审计与广播，执行者是部署身份。
--   宿主自己的团队（ADMIN-US-291）：装进已有业务的库时，rx_team 里可能有宿主自己的团队，它们没有工作区。宿主模式下，一与二的五个触发器都放过
--   没有工作区的团队（admin_private.host_owned_team()），平台的命令怎么做就怎么做：不改写权限、不加规则、不问准入、不写审计。有工作区的团队
--   两种安装方式都一条规则不少；一个库只装 Admin 时，没有工作区照旧报错。客户端走不到放行的那一边：工作区行只由初始化写、只由部署方删，安装
--   方式记在模式的注释里，客户端都改不了；初始化先锁团队行再写工作区行，正在进行的成员命令不会一半按这边、一半按那边。删掉最后一个工作区时
--   team_cleanup() 连团队一起删，不会留下从有规则变成没有规则的团队。
-- 三、阶段 M 的引擎经 lock_members() 共享锁团队的全部成员行；ADMIN-US-290 阶段 C 起 Admin 专属命令按平台的锁顺序只锁用到的成员行
--   （团队行 FOR NO KEY UPDATE → 平台的 rx_team.pull_members()，构建计划 C10、§6），lock_members() 随之删掉。降级与批准照旧不能交错：
--   两边都先锁团队行，平台在团队行之下以 FOR SHARE 读审核人的成员行。
--
-- 锁顺序：成员与邀请命令先锁团队行（FOR NO KEY UPDATE）再锁邀请或成员行，触发器写审计时对工作区行取 KEY SHARE（外键），最后改版本行；
-- 变更请求命令与 Admin 专属命令同样先锁团队行（上传只锁调用者的成员行），版本行同样最后。两边都只在最后一步碰版本行，没有环。例外：
-- 删工作区时 team_cleanup()（202611290001_team_grants.sql，AFTER DELETE，已持着工作区行）再锁团队行，与成员命令「团队行 → 工作区行的
-- KEY SHARE」交错可能成环，PostgreSQL 中止其中一个事务；只有夹具、用例与演练删工作区（D-25：部署只有一个工作台、不删），部署里不发生。
--
-- 函数都是定义者权限、search_path 为空，只给迁移所有者（触发器以所有者身份调用它们）。可重复执行：函数 CREATE OR REPLACE，触发器
-- DROP IF EXISTS 之后再建，都在同一个事务里，别的连接看不到触发器不在的时刻。
BEGIN;

-- 脱敏邮箱：与 audit-details.ts 的 maskEmail() 同一口径——保留本地部分的第一个字符，其余换成 ***，域名保留，一律小写；
-- 不是邮箱（没有 @、本地部分或域名为空）时报错，调用方只传校验过的邮箱
CREATE OR REPLACE FUNCTION admin_private.mask_email(p_email text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_at integer := pg_catalog.length(p_email) - pg_catalog.strpos(pg_catalog.reverse(p_email), '@') + 1;
BEGIN
  IF p_email IS NULL OR pg_catalog.strpos(p_email, '@') = 0 OR v_at < 2 OR v_at = pg_catalog.length(p_email) THEN
    RAISE EXCEPTION 'mask_email expects a validated email address' USING ERRCODE = '22023';
  END IF;
  RETURN pg_catalog.lower(pg_catalog.left(p_email, 1) || '***@' || pg_catalog.substr(p_email, v_at + 1));
END
$$;
REVOKE ALL ON FUNCTION admin_private.mask_email(text) FROM PUBLIC, anon, authenticated;

-- 名下进行中的工作（C09 的口径，与 pg-workspace.ts 的 ownedWork() 和浏览器的 CollaborationReader.ownedWork() 同一份）：分支按状态行里的
-- 当前所有者计，排除已归档、已删除、已合并与已被接替的；变更请求按来源分支的当前所有者与状态（草稿、审核中，即平台上打开着的 PR）计。
-- ADMIN-US-290 阶段 C 起变更请求在平台的 rx_team.pulls（来源引用 tasks/<分支>，状态 open / closed / merged 加草稿标记）。
CREATE OR REPLACE FUNCTION admin_private.owned_work(p_team_id text, p_app_id text, p_user_id text)
RETURNS TABLE (branches bigint, requests bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT
    (SELECT pg_catalog.count(*) FROM admin_private.task_states s
     WHERE s.team_id = p_team_id AND s.app_id = p_app_id AND s.owner_id = p_user_id
       AND s.archived_at IS NULL AND s.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM rx_team.pulls p
         WHERE p.team_id = s.team_id AND p.app_id = s.app_id AND p.source_ref = 'tasks/' || s.task_id
           AND p.state = 'merged')
       AND NOT EXISTS (SELECT 1 FROM admin_private.tasks n
         WHERE n.team_id = s.team_id AND n.app_id = s.app_id AND n.succeeded_from = s.task_id)),
    (SELECT pg_catalog.count(*) FROM rx_team.pulls p
     JOIN admin_private.task_states s ON s.team_id = p.team_id AND s.app_id = p.app_id AND 'tasks/' || s.task_id = p.source_ref
     WHERE p.team_id = p_team_id AND p.app_id = p_app_id AND s.owner_id = p_user_id AND p.state = 'open')
$$;
REVOKE ALL ON FUNCTION admin_private.owned_work(text, text, text) FROM PUBLIC, anon, authenticated;

-- 这个事务的操作 ID：第一次取时生成并记在事务内有效的设置里，之后同一个事务取到的都是它
CREATE OR REPLACE FUNCTION admin_private.team_operation()
RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  v_operation text := pg_catalog.current_setting('admin.team_operation', true);
BEGIN
  IF v_operation IS NULL OR v_operation = '' THEN
    v_operation := pg_catalog.set_config('admin.team_operation', pg_catalog.gen_random_uuid()::text, true);
  END IF;
  RETURN v_operation;
END
$$;
REVOKE ALL ON FUNCTION admin_private.team_operation() FROM PUBLIC, anon, authenticated;

-- 此刻全部有效的成员管理者（启用、带 read 与 manage），按加入顺序
CREATE OR REPLACE FUNCTION admin_private.team_managers(p_team_id text)
RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pg_catalog.array_agg(m.user_id ORDER BY m.seq)
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.can_read AND 'manage' = ANY (m.permissions)
$$;
REVOKE ALL ON FUNCTION admin_private.team_managers(text) FROM PUBLIC, anon, authenticated;

-- 操作者在团队里存下的邮箱（接受邀请时向认证服务确认过的，不取会话令牌里的）；不是团队成员说明状态已损坏，报错
CREATE OR REPLACE FUNCTION admin_private.member_email(p_team_id text, p_user_id text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_email text;
BEGIN
  SELECT m.email INTO v_email FROM rx_team.members m WHERE m.team_id = p_team_id AND m.user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the actor % has no member row in team %', p_user_id, p_team_id USING ERRCODE = 'P0001';
  END IF;
  RETURN v_email;
END
$$;
REVOKE ALL ON FUNCTION admin_private.member_email(text, text) FROM PUBLIC, anon, authenticated;

-- 在一个工作区里写下一次成员或邀请事件：审计（详情外面包上事件的标识、操作者、动作、操作 ID 与时刻）、通知（p_notices：每项
-- {userId, kind, details}）、版本行的修订号与审计条数各加一，再以新修订号广播 changed（类别按 signalKinds 的顺序：members、notices、
-- audit，收件人按标识排序；经 admin_private.broadcast() 发在团队频道上）
DROP FUNCTION IF EXISTS admin_private.publish_team_event(text, text, text, text, jsonb, jsonb, text);
CREATE OR REPLACE FUNCTION admin_private.publish_team_event(
  p_team_id text, p_app_id text, p_actor text, p_action text, p_details jsonb, p_notices jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_at bigint := (extract(epoch FROM pg_catalog.now()) * 1000)::bigint;
  v_id text := pg_catalog.gen_random_uuid()::text;
  v_operation text := admin_private.team_operation();
  v_revision bigint;
  v_recipients jsonb;
BEGIN
  INSERT INTO public.admin_audit (team_id, app_id, id, actor_id, action, details, created_at, pr_id, thread_id)
  VALUES (p_team_id, p_app_id, v_id, p_actor, p_action,
    pg_catalog.jsonb_build_object('id', v_id, 'actorId', p_actor, 'action', p_action, 'operationId', v_operation, 'at', v_at,
      'details', p_details || pg_catalog.jsonb_build_object('type', p_action, 'operationId', v_operation)),
    pg_catalog.to_timestamp(v_at / 1000.0), NULL, NULL);
  INSERT INTO admin_private.notifications (team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at, kind, details)
  SELECT p_team_id, p_app_id, pg_catalog.gen_random_uuid()::text, n.value ->> 'userId', NULL, NULL, NULL, false, v_at,
    n.value ->> 'kind', n.value -> 'details'
  FROM pg_catalog.jsonb_array_elements(p_notices) WITH ORDINALITY AS n(value, position)
  ORDER BY n.position;
  UPDATE public.admin_workspace_versions v SET revision = v.revision + 1, audit_count = v.audit_count + 1
  WHERE v.team_id = p_team_id AND v.app_id = p_app_id
  RETURNING v.revision INTO v_revision;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the workspace version of %/% is missing', p_team_id, p_app_id USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(pg_catalog.jsonb_agg(DISTINCT r.id ORDER BY r.id), '[]'::jsonb) INTO v_recipients
  FROM (SELECT n.value ->> 'userId' COLLATE "C" AS id FROM pg_catalog.jsonb_array_elements(p_notices) AS n(value)) AS r;
  PERFORM admin_private.broadcast(p_team_id, p_app_id, pg_catalog.jsonb_build_object('revision', v_revision,
    'kinds', CASE WHEN pg_catalog.jsonb_array_length(p_notices) > 0 THEN '["members", "notices", "audit"]'::jsonb
      ELSE '["members", "audit"]'::jsonb END,
    'prIds', '[]'::jsonb, 'noticeUserIds', v_recipients));
END
$$;
REVOKE ALL ON FUNCTION admin_private.publish_team_event(text, text, text, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;

-- 团队的工作区（按应用标识）；一个都没有时报错（失败关闭，见文件开头第二节）
CREATE OR REPLACE FUNCTION admin_private.team_workspaces(p_team_id text)
RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY SELECT w.app_id FROM admin_private.workspaces w WHERE w.team_id = p_team_id ORDER BY w.app_id COLLATE "C";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'team % has no Admin workspace to record the member change in', p_team_id USING ERRCODE = 'P0001';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION admin_private.team_workspaces(text) FROM PUBLIC, anon, authenticated;

-- 宿主自己的团队：宿主模式装的库里，没有工作区的团队（见文件开头第二节）。下面五个触发器函数开头先问它，是就放过
CREATE OR REPLACE FUNCTION admin_private.host_owned_team(p_team_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT admin_private.installed_in_host_mode()
    AND NOT EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = p_team_id)
$$;
REVOKE ALL ON FUNCTION admin_private.host_owned_team(text) FROM PUBLIC, anon, authenticated;

-- 一、邀请的权限按词表顺序去重
CREATE OR REPLACE FUNCTION admin_private.invitation_order()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
BEGIN
  IF admin_private.host_owned_team(NEW.team_id) THEN
    RETURN NEW;
  END IF;
  IF NOT (NEW.permissions <@ v_vocabulary) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'unknown permission';
  END IF;
  NEW.permissions := ARRAY(SELECT v.p FROM pg_catalog.unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (NEW.permissions) ORDER BY v.i);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.invitation_order() FROM PUBLIC, anon, authenticated;

-- 一、拒绝邀请时邀请人仍要有效（与平台接受邀请的 voided 同一个错误码与说明）
CREATE OR REPLACE FUNCTION admin_private.invitation_decline_usable()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF admin_private.host_owned_team(NEW.team_id) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = NEW.team_id AND m.user_id = NEW.inviter_id
        AND m.can_read AND 'manage' = ANY (m.permissions) AND NEW.permissions <@ m.permissions) THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.invitation_decline_usable() FROM PUBLIC, anon, authenticated;

-- 一、成员把自己停用时邮箱要已验证
CREATE OR REPLACE FUNCTION admin_private.member_leave_verified()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF admin_private.host_owned_team(NEW.team_id) THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = auth.uid()::text
    AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a member with a verified email can leave';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.member_leave_verified() FROM PUBLIC, anon, authenticated;

-- 二、宿主应用不放行的账号不能动成员与邀请
CREATE OR REPLACE FUNCTION admin_private.require_admitted()
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT admin_private.admitted_by_host() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'the host application does not admit this account';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION admin_private.require_admitted() FROM PUBLIC, anon, authenticated;

-- 二、邀请的事件：创建与重发、撤销、接受、拒绝
CREATE OR REPLACE FUNCTION admin_private.invitation_events()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor text := auth.uid()::text;
  v_action text;
  v_details jsonb;
  v_notices jsonb := '[]'::jsonb;
  v_actor_email text;
  v_app text;
BEGIN
  IF v_actor IS NULL OR admin_private.host_owned_team(NEW.team_id) THEN
    RETURN NULL;
  END IF;
  PERFORM admin_private.require_admitted();
  -- 创建（INSERT，预期的版本号为 0）与重发（仍待接受、版本号变了）；OLD 只在 UPDATE 的分支里读
  IF TG_OP = 'INSERT' THEN
    v_action := 'invite';
    v_details := pg_catalog.jsonb_build_object('expectedVersion', 0);
  ELSIF NEW.state = 'pending' AND NEW.version <> OLD.version THEN
    v_action := 'invite';
    v_details := pg_catalog.jsonb_build_object('expectedVersion', OLD.version);
  -- 撤销：由待接受或已拒绝改成已撤销；已撤销的再撤销一次平台照样放行（版本加一），与阶段 M 之前的引擎一样记一条撤销邀请
  ELSIF NEW.state = 'revoked' AND (OLD.state <> 'revoked' OR NEW.version <> OLD.version) THEN
    v_action := 'revoke_invite';
    v_details := pg_catalog.jsonb_build_object('id', NEW.id, 'expectedVersion', OLD.version,
      'result', pg_catalog.jsonb_build_object('invitationId', NEW.id));
  ELSIF NEW.state = 'accepted' AND OLD.state <> 'accepted' THEN
    v_action := 'accept_invite';
    v_details := pg_catalog.jsonb_build_object('id', NEW.id,
      'result', pg_catalog.jsonb_build_object('userId', v_actor, 'teamId', NEW.team_id));
  ELSIF NEW.state = 'declined' AND OLD.state <> 'declined' THEN
    v_action := 'decline_invite';
    v_details := pg_catalog.jsonb_build_object('id', NEW.id,
      'result', pg_catalog.jsonb_build_object('invitationId', NEW.id));
    SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', manager, 'kind', 'invite-declined',
        'details', pg_catalog.jsonb_build_object('invitationId', NEW.id)) ORDER BY position), '[]'::jsonb)
      INTO v_notices
    FROM pg_catalog.unnest(admin_private.team_managers(NEW.team_id)) WITH ORDINALITY AS m(manager, position);
  ELSE
    RAISE EXCEPTION 'unrecognized change of invitation % in team %', NEW.id, NEW.team_id USING ERRCODE = 'P0001';
  END IF;
  IF v_action = 'invite' THEN
    v_details := v_details || pg_catalog.jsonb_build_object('id', NEW.id, 'permissions', pg_catalog.to_jsonb(NEW.permissions),
      'expiresAt', NEW.expires_at, 'result', pg_catalog.jsonb_build_object('invitationId', NEW.id, 'version', NEW.version));
  END IF;
  -- 拒绝邀请的人还不是成员：快照里的操作者取邀请的邮箱（拒绝之前已核对与登录邮箱相同）
  v_actor_email := CASE WHEN v_action = 'decline_invite' THEN NEW.email ELSE admin_private.member_email(NEW.team_id, v_actor) END;
  v_details := v_details || pg_catalog.jsonb_build_object('snapshot', pg_catalog.jsonb_build_object(
    'actor', admin_private.mask_email(v_actor_email), 'invitee', admin_private.mask_email(NEW.email),
    'role', admin_private.role_of(NEW.permissions)));
  FOR v_app IN SELECT admin_private.team_workspaces(NEW.team_id) LOOP
    PERFORM admin_private.publish_team_event(NEW.team_id, v_app, v_actor, v_action, v_details, v_notices);
  END LOOP;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION admin_private.invitation_events() FROM PUBLIC, anon, authenticated;

-- 二、成员的事件：调成员与退出
CREATE OR REPLACE FUNCTION admin_private.member_events()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor text := auth.uid()::text;
  v_leave boolean;
  v_app text;
  v_owned record;
  v_details jsonb;
  v_notices jsonb;
  v_leftover jsonb;
  v_snapshot jsonb;
BEGIN
  -- 迁移所有者的改动不记；接受邀请让停用的成员重新启用由邀请的触发器记（准入也由它核对）；宿主自己的团队不归这里管
  IF v_actor IS NULL OR (v_actor = NEW.user_id AND NOT OLD.active AND NEW.active)
    OR admin_private.host_owned_team(NEW.team_id) THEN
    RETURN NULL;
  END IF;
  PERFORM admin_private.require_admitted();
  v_leave := v_actor = NEW.user_id AND OLD.active AND NOT NEW.active;
  v_snapshot := CASE WHEN v_leave THEN pg_catalog.jsonb_build_object('actor', admin_private.mask_email(NEW.email))
    ELSE pg_catalog.jsonb_build_object('actor', admin_private.mask_email(admin_private.member_email(NEW.team_id, v_actor)),
      'member', admin_private.mask_email(NEW.email)) END;
  FOR v_app IN SELECT admin_private.team_workspaces(NEW.team_id) LOOP
    SELECT o.branches, o.requests INTO v_owned FROM admin_private.owned_work(NEW.team_id, v_app, NEW.user_id) AS o;
    v_notices := '[]'::jsonb;
    -- 角色变更：调整前后都有效、不是调整自己、权限集合变了
    IF NOT v_leave AND OLD.active AND NEW.active AND v_actor <> NEW.user_id
      AND NOT (OLD.permissions @> NEW.permissions AND OLD.permissions <@ NEW.permissions) THEN
      v_notices := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('userId', NEW.user_id, 'kind', 'role-changed',
        'details', pg_catalog.jsonb_build_object('actorId', v_actor, 'from', admin_private.role_of(OLD.permissions),
          'to', admin_private.role_of(NEW.permissions), 'permissions', pg_catalog.to_jsonb(NEW.permissions))));
    END IF;
    -- 成员离开后的遗留：失去 read、名下还有进行中的分支或变更请求时给此刻全部有效的成员管理者
    IF OLD.can_read AND NOT NEW.can_read AND v_owned.branches + v_owned.requests > 0 THEN
      v_leftover := pg_catalog.jsonb_build_object('userId', NEW.user_id, 'email', NEW.email,
        'branches', v_owned.branches, 'requests', v_owned.requests)
        || CASE WHEN v_leave THEN '{}'::jsonb ELSE pg_catalog.jsonb_build_object('removedBy', v_actor) END;
      SELECT v_notices || coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', manager,
          'kind', 'member-left', 'details', v_leftover) ORDER BY position), '[]'::jsonb)
        INTO v_notices
      FROM pg_catalog.unnest(admin_private.team_managers(NEW.team_id)) WITH ORDINALITY AS m(manager, position);
    END IF;
    v_details := CASE WHEN v_leave THEN pg_catalog.jsonb_build_object(
        'result', pg_catalog.jsonb_build_object('userId', NEW.user_id, 'generation', NEW.generation,
          'previousPermissions', pg_catalog.to_jsonb(OLD.permissions), 'branches', v_owned.branches,
          'requests', v_owned.requests))
      ELSE pg_catalog.jsonb_build_object('userId', NEW.user_id, 'permissions', pg_catalog.to_jsonb(NEW.permissions),
        'active', NEW.active, 'expectedGeneration', OLD.generation,
        'result', pg_catalog.jsonb_build_object('userId', NEW.user_id, 'generation', NEW.generation,
          'previousPermissions', pg_catalog.to_jsonb(OLD.permissions), 'previousActive', OLD.active)) END;
    PERFORM admin_private.publish_team_event(NEW.team_id, v_app, v_actor, CASE WHEN v_leave THEN 'leave' ELSE 'member' END,
      v_details || pg_catalog.jsonb_build_object('snapshot', v_snapshot), v_notices);
  END LOOP;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION admin_private.member_events() FROM PUBLIC, anon, authenticated;

-- 部署方把已有账号直接加为成员：不用邀请的部署用它（协作包的 bootstrap --add-member，宿主自己的 SQL 也能直接调用）。只给迁移所有者。
-- 账号要在认证服务里、邮箱已确认；权限必须是五个角色预设之一。停用过的成员重新启用，代次加一；已经是有效成员时，权限相同什么都不做、
-- 返回 false，权限不同则拒绝（state：到成员页改，那里有最后一名管理员的检查）。与成员命令同一把锁：先锁团队行。
CREATE OR REPLACE FUNCTION admin_private.add_member(p_team_id text, p_user_id text, p_permissions text[], p_run_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_permissions text[];
  v_role text := admin_private.role_of(p_permissions);
  v_email text;
  v_member rx_team.members%ROWTYPE;
  v_details jsonb;
  v_app text;
BEGIN
  IF v_role IS NULL OR v_role = 'custom' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'the permissions must be one of the five role presets';
  END IF;
  IF coalesce(p_run_id, '') = '' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'p_run_id must name the deployment that adds the member';
  END IF;
  v_permissions := ARRAY(SELECT v.p FROM pg_catalog.unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (p_permissions) ORDER BY v.i);
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such team';
  END IF;
  SELECT pg_catalog.lower(pg_catalog.btrim(u.email)) INTO v_email
  FROM auth.users u WHERE u.id::text = p_user_id AND u.email_confirmed_at IS NOT NULL;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no account with a confirmed email has this id';
  END IF;
  SELECT m.* INTO v_member FROM rx_team.members m WHERE m.team_id = p_team_id AND m.user_id = p_user_id FOR UPDATE;
  IF v_member.active THEN
    IF v_member.permissions @> v_permissions AND v_member.permissions <@ v_permissions THEN
      RETURN false;
    END IF;
    RAISE EXCEPTION 'state' USING ERRCODE = '22023',
      DETAIL = 'the account is already a member with other permissions: change them on the members page';
  END IF;
  INSERT INTO rx_team.members AS m (team_id, user_id, email, permissions, generation, active)
  VALUES (p_team_id, p_user_id, v_email, v_permissions, 1, true)
  ON CONFLICT (team_id, user_id) DO UPDATE
    SET email = EXCLUDED.email, permissions = EXCLUDED.permissions, active = true, generation = m.generation + 1
  RETURNING m.* INTO v_member;
  v_details := pg_catalog.jsonb_build_object('userId', p_user_id, 'permissions', pg_catalog.to_jsonb(v_permissions),
    'result', pg_catalog.jsonb_build_object('userId', p_user_id, 'generation', v_member.generation),
    'snapshot', pg_catalog.jsonb_build_object('member', admin_private.mask_email(v_email), 'role', v_role));
  FOR v_app IN SELECT admin_private.team_workspaces(p_team_id) LOOP
    PERFORM admin_private.publish_team_event(p_team_id, v_app, 'deploy:' || p_run_id, 'add_member', v_details, '[]'::jsonb);
  END LOOP;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION admin_private.add_member(text, text, text[], text) FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS admin_invitations_order ON rx_team.invitations;
CREATE TRIGGER admin_invitations_order
  BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations
  FOR EACH ROW EXECUTE FUNCTION admin_private.invitation_order();
DROP TRIGGER IF EXISTS admin_invitations_decline_usable ON rx_team.invitations;
CREATE TRIGGER admin_invitations_decline_usable
  BEFORE UPDATE OF state ON rx_team.invitations
  FOR EACH ROW WHEN (OLD.state = 'pending' AND NEW.state = 'declined')
  EXECUTE FUNCTION admin_private.invitation_decline_usable();
DROP TRIGGER IF EXISTS admin_invitations_events ON rx_team.invitations;
CREATE TRIGGER admin_invitations_events
  AFTER INSERT OR UPDATE ON rx_team.invitations
  FOR EACH ROW EXECUTE FUNCTION admin_private.invitation_events();
DROP TRIGGER IF EXISTS admin_members_leave_verified ON rx_team.members;
CREATE TRIGGER admin_members_leave_verified
  BEFORE UPDATE OF active ON rx_team.members
  FOR EACH ROW WHEN (OLD.active AND NOT NEW.active)
  EXECUTE FUNCTION admin_private.member_leave_verified();
DROP TRIGGER IF EXISTS admin_members_events ON rx_team.members;
CREATE TRIGGER admin_members_events
  AFTER UPDATE ON rx_team.members
  FOR EACH ROW WHEN (OLD.generation IS DISTINCT FROM NEW.generation)
  EXECUTE FUNCTION admin_private.member_events();

COMMIT;
