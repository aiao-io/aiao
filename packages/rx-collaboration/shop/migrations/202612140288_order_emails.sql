-- 完整邮箱只供当前工作台有查看与管理权的成员在线查询，不进入订单副本、日志和历史版本。
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_order_emails(p_team text, p_app text, p_orders uuid[])
RETURNS TABLE(order_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.id, u.email::text
    FROM public.admin_orders o
    JOIN auth.users u ON u.id = o."customerId"
   WHERE o."teamId" = p_team AND o."appId" = p_app
     AND o.id = ANY(p_orders) AND o.source = 'customer' AND u.email IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.rx_caller_grants() g
        WHERE g.scope = o.rx_bucket AND 'read' = ANY(g.permissions) AND 'manage' = ANY(g.permissions)
     );
$$;
REVOKE ALL ON FUNCTION public.admin_order_emails(text, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_order_emails(text, text, uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- 提交之前核对：有函数或视图读了成员数据却不看邮箱验证，这个文件就整个回滚
DO $$
DECLARE
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = 'Decide in a function with admin_private.can_read(), in a view or policy with admin_private.caller_can_read() plus admin_private.caller_verified(), or call admin_private.caller_verified() in the condition';
  END IF;
END $$;

COMMIT;
