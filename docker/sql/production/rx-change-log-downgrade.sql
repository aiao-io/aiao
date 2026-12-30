-- ============================================
-- AiaoRX 退回旧版推送：重做过的日志留着，只换回函数（US-250）
-- ============================================
-- 用途: 升级后发现新版推送有问题，先退回旧版顶一阵。日志一条不删：停在哪里的设备都接着拉，升级后推过、直接改过的也都在。
--   1. 旧版靠日志里的客户端编号认出重推，升级时这些编号随旧日志移走了：各补一条空记号，没有内容，设备不会去拉它。
--      旧版用推送人自己的权限去查，所以每条只给推它的那个账号读；里面有客户端编号，别人读不到；
--   2. 存档表改名留底。以后再升级时，重做脚本照那时的日志重新做一遍；
--   3. 升级时加的函数删掉。加的三张表与 rx_change 的 columnTimes 留着：旧版不读不写，再升级时接着用。
-- 执行: 同一个事务里依次执行旧版的 02、04、自己的覆盖、本脚本、旧版的生产权限脚本。
-- 代价: 推送与日志回到旧版的行为，只适合短时间用。
-- ============================================
DO $downgrade$
DECLARE
    v_broadcast "char" := (
        SELECT tgenabled FROM pg_catalog.pg_trigger WHERE tgrelid = 'public.rx_change'::regclass AND tgname = 'rx_change_broadcast'
    );
BEGIN
    IF pg_catalog.to_regclass('public.rx_change_before_rebuild') IS NULL THEN
        RAISE EXCEPTION 'rx: public.rx_change_before_rebuild does not exist, this database has not been upgraded';
    END IF;
    IF pg_catalog.to_regprocedure('public.rx_insert_changes(jsonb)') IS NULL OR pg_catalog.strpos((
        SELECT prosrc FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure('public.rx_log_change_trigger()')
    ), 'rx:change-writer=1') > 0 THEN
        RAISE EXCEPTION 'rx: run the previous versions of 02-rx-sync-functions.sql and 04-rx-utils-functions.sql first';
    END IF;

    DROP POLICY IF EXISTS rx_change_read_own_void ON public.rx_change;
    CREATE POLICY rx_change_read_own_void ON public.rx_change FOR SELECT TO authenticated
        USING (namespace = 'rx:void' AND bucket = 'rx:void:' || (SELECT auth.uid())::text);

    -- 空记号不用通知谁。存档里本来就是空记号的（以前退回过），是谁推的照抄它自己记着的
    ALTER TABLE public.rx_change DISABLE TRIGGER rx_change_broadcast;
    INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket, "branchId", "clientId", "localId", "createdAt")
    SELECT 'rx:void', old.entity, old."entityId", old.type,
           CASE WHEN old.namespace = 'rx:void' THEN old.bucket ELSE 'rx:void:' || COALESCE(receipt."ownerId", '') END, old."branchId",
           old."clientId", old."localId", old."createdAt"
    FROM public.rx_change_before_rebuild AS old
    LEFT JOIN public.rx_push_receipt AS receipt ON receipt."changeId" = old.id AND receipt."localId" = old."localId"
    WHERE old."clientId" IS NOT NULL AND old."localId" IS NOT NULL
    ORDER BY old.id
    ON CONFLICT DO NOTHING;
    -- 新版把一次推送里同一条记录的几步合成一条日志，日志上只有第一步的编号，其余的在回执里。
    -- 又整份重做过一次的，那条日志已经换下来了
    INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket, "branchId", "clientId", "localId", "createdAt")
    SELECT 'rx:void', log.entity, receipt."entityId", receipt.type, 'rx:void:' || receipt."ownerId", log."branchId",
           log."clientId", receipt."localId", receipt."createdAt"
    FROM public.rx_push_receipt AS receipt
    JOIN (
        SELECT * FROM public.rx_change UNION ALL SELECT * FROM public.rx_change_before_rebuild
    ) AS log ON log.id = receipt."changeId"
    WHERE log."clientId" IS NOT NULL AND log."localId" <> receipt."localId"
    ORDER BY receipt."changeId", receipt."localId"
    ON CONFLICT DO NOTHING;
    IF v_broadcast <> 'D' THEN
        EXECUTE pg_catalog.format('ALTER TABLE public.rx_change ENABLE %s TRIGGER rx_change_broadcast', CASE v_broadcast
            WHEN 'R' THEN 'REPLICA' WHEN 'A' THEN 'ALWAYS' ELSE '' END);
    END IF;

    EXECUTE pg_catalog.format(
        'ALTER TABLE public.rx_change_before_rebuild RENAME TO %I',
        'rx_change_before_rebuild_' || pg_catalog.to_char(pg_catalog.clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS')
    );
END
$downgrade$;

DROP FUNCTION IF EXISTS public.rx_finish_push(jsonb, jsonb, jsonb, jsonb, boolean), public.rx_push_requests(jsonb, jsonb),
    public.rx_unsent_groups(jsonb, jsonb, jsonb), public.rx_known_changes(jsonb), public.rx_push_owner(),
    public.rx_change_fingerprint(jsonb), public.rx_change_fingerprint(text, text, text, text, timestamptz),
    public.rx_removed_in_push(regclass, text[]),
    public.rx_insert_branch_changes(jsonb, jsonb), public.rx_branch_snapshots(jsonb),
    public.rx_write_changes(jsonb), public.rx_compare_pushed_rows(jsonb), public.rx_order_pending_changes(),
    public.rx_excluded_rows(), public.rx_unique_values(oid), public.rx_index_columns(oid),
    public.rx_order_by_needs(integer, integer[], integer[], integer[]), public.rx_walk_needs(integer, integer[], integer[], boolean[]),
    public.rx_merge_pending_changes(),
    public.rx_old_values_differ(regclass, jsonb, jsonb), public.rx_known_row(jsonb, jsonb, text, text, text),
    public.rx_is_follow_up_change(integer),
    public.rx_text_numbers(jsonb, jsonb), public.rx_wanted_row(jsonb, jsonb, jsonb), public.rx_edit_time(timestamptz),
    public.rx_mark_utc(jsonb, text[]), public.rx_utc_time(jsonb), public.rx_time_columns(oid), public.rx_synced_entity(oid), public.rx_log_row_change(oid, text, text, jsonb, jsonb),
    public.rx_hidden_columns(oid), public.rx_kept_change_logs();
