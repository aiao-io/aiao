{{header}}
-- ============================================
-- 成员命令（@aiao/supabase-sql members 模板）
-- ============================================
-- 成员表由授权快照模板建（同一份成员表形状），这里是列成员与改成员的定义者函数，规则取 Admin 现行版本：
-- {{#verified_email}}
--   - 只有邮箱已验证、有效的 manage 成员能改权限；授予不能超出授予者自己的权限，也不能调整权限比自己多的成员；
-- {{/verified_email}}
-- {{^verified_email}}
--   - 只有有效的 manage 成员能改权限（不核邮箱）；授予不能超出授予者自己的权限，也不能调整权限比自己多的成员；
-- {{/verified_email}}
--   - 有效成员必须有 read（read 是其余权限的前提）；权限清空即移出（停用，成员行保留，代次加一）；
--   - 分区里至少留一名有效的 manage 成员：撤掉最后一名的 manage、移出他、他自己退出都拒绝；
--   - 每次改权限，成员的权限代次加一（依赖代次的批准等随之失效）；带预期的代次，过期即拒。
-- 同一分区的成员命令先锁分区行（FOR NO KEY UPDATE）再读写，与邀请模板的命令按同一把锁串行；不用 FOR UPDATE：它与别的表引用分区行的
-- 外键检查取的 KEY SHARE 冲突，持着成员行锁再去写引用表的事务会与改权限、退出互相等待成死锁。失败以异常报出，消息是固定的错误码
-- （forbidden、invalid、conflict、state、not_found），细节在 DETAIL 里。列成员按作用域键（{{scope_pattern}}）判调用者能不能读这个分区。
-- 全部语句幂等，可重复执行。
-- {{#transaction}}
BEGIN;
-- {{/transaction}}
-- {{#list}}

-- 分区的有效成员：只有该分区的可读成员（授权快照里有它的 read）能列，按加入顺序；别人得到空结果。
CREATE OR REPLACE FUNCTION {{list_function}}({{partition_params}})
RETURNS TABLE (user_id text, email text, permissions text[], generation integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.user_id, m.email, m.permissions, m.generation
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.active
    AND ({{scope_params_expression}}) = ANY ({{scopes_function}}('read'))
  ORDER BY m.seq
$$;
REVOKE ALL ON FUNCTION {{list_function}}({{partition_types}}) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION {{list_function}}({{partition_types}}) TO {{executors}};
-- {{/list}}
-- {{#permissions}}

-- 改一名成员的权限；权限给空数组即移出。带预期的代次（NULL 以 invalid 拒绝，不让比较交换被悄悄跳过）。返回新的代次与改动前的权限。
CREATE OR REPLACE FUNCTION {{set_permissions_function}}(
  {{partition_params}}, p_user_id text, p_permissions text[], p_expected_generation integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_vocabulary constant text[] := {{vocabulary}};
  v_actor {{members}}%ROWTYPE;
  v_target {{members}}%ROWTYPE;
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
  PERFORM 1 FROM {{partition_table}} w WHERE {{match_w_params}} FOR NO KEY UPDATE;
  SELECT m.* INTO v_actor
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions){{actor_verified}};
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = '{{actor_detail}}';
  END IF;
  SELECT m.* INTO v_target
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = p_user_id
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
    AND NOT EXISTS (SELECT 1 FROM {{members}} m
      WHERE {{match_m_params}} AND m.user_id <> p_user_id AND m.can_read AND 'manage' = ANY (m.permissions)) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'at least one member with manage must remain';
  END IF;
  UPDATE {{members}} m
  SET permissions = v_permissions, active = cardinality(v_permissions) > 0, generation = m.generation + 1
  WHERE {{match_m_params}} AND m.user_id = p_user_id;
  RETURN jsonb_build_object({{partition_result}}, 'userId', p_user_id, 'generation', v_target.generation + 1,
    'previousPermissions', to_jsonb(v_target.permissions));
END
$$;
REVOKE ALL ON FUNCTION {{set_permissions_function}}({{partition_types}}, text, text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION {{set_permissions_function}}({{partition_types}}, text, text[], integer) TO {{executors}};
-- {{/permissions}}
-- {{#leave}}

-- 退出：有效成员把自己停用、清空权限、代次加一；最后一名有效的 manage 成员不能退出。
CREATE OR REPLACE FUNCTION {{leave_function}}({{partition_params}})
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member {{members}}%ROWTYPE;
BEGIN
  PERFORM 1 FROM {{partition_table}} w WHERE {{match_w_params}} FOR NO KEY UPDATE;
  SELECT m.* INTO v_member
  FROM {{members}} m
  WHERE {{match_m_params}} AND m.user_id = auth.uid()::text AND m.can_read
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'not a member here';
  END IF;
  IF 'manage' = ANY (v_member.permissions)
    AND NOT EXISTS (SELECT 1 FROM {{members}} m
      WHERE {{match_m_params}} AND m.user_id <> v_member.user_id AND m.can_read AND 'manage' = ANY (m.permissions)) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'the last member with manage cannot leave';
  END IF;
  UPDATE {{members}} m SET permissions = '{}', active = false, generation = m.generation + 1
  WHERE {{match_m_params}} AND m.user_id = v_member.user_id;
  RETURN jsonb_build_object({{partition_result}}, 'userId', v_member.user_id, 'generation', v_member.generation + 1);
END
$$;
REVOKE ALL ON FUNCTION {{leave_function}}({{partition_types}}) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION {{leave_function}}({{partition_types}}) TO {{executors}};
-- {{/leave}}

-- PostgREST 重新加载结构缓存，新函数立即可用
NOTIFY pgrst, 'reload schema';
-- {{#transaction}}
COMMIT;
-- {{/transaction}}
