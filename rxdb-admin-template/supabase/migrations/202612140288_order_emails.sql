-- 完整邮箱只供当前工作台有查看与管理权的成员在线查询，不进入订单副本、日志和历史版本。
CREATE OR REPLACE FUNCTION public.admin_order_emails(p_team text, p_app text, p_orders uuid[])
RETURNS TABLE(order_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.id, u.email::text
    FROM public.admin_orders o
    JOIN auth.users u ON u.id = o."customerId"
   WHERE o."teamId" = p_team AND o."appId" = p_app
     AND o.id = ANY(p_orders) AND o.source = 'customer' AND u.email IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.rxdb_caller_grants() g
        WHERE g.scope = o.rxdb_bucket AND 'read' = ANY(g.permissions) AND 'manage' = ANY(g.permissions)
     );
$$;
REVOKE ALL ON FUNCTION public.admin_order_emails(text, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_order_emails(text, text, uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
