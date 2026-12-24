BEGIN;
-- 热表 public.admin_audit 的直读策略与审计页同口径（ADMIN-US-259 交付阶段步骤三第 5 项的存量残留）：订阅与标记通知已读是个人行为、
-- 没有追责价值，自 ADMIN-US-259 步骤一起不再写审计；升级前写下的这两类存量行，审计页的读取函数 admin_audit_page() 与只读投影
-- admin_audit_events 都已排除（202612060259），热表上给 authenticated 的 SELECT 授权与行级策略 admin_audit_read 却只判成员资格，
-- 登录成员经 PostgREST 直接读热表仍读得到这些行，绕开了投影的口径。这里的策略在成员资格之外同样排除这两种动作。
-- 策略原在 202611160001 里先删后建，每次整套重跑都会建回只判成员资格的旧写法；在这里改而不动那里的话，倒序重跑全部迁移时会被改回
-- （202612060259 的说明），按名称顺序重跑期间也有一段又回到旧写法。所以那里的创建语句已移到这里：整套按名称顺序或倒序重跑，结果相同
-- （都是下面这一条）。已部署的库在这里先删后建，原来只判成员资格的策略被替换；干净的库在 202611160001 到这里之间，表开着行级安全而没有策略，
-- 登录成员读不到任何行。
-- 热表上的授权不变；协作专用角色只追加、不读审计，不受策略影响；投影与读取函数以所有者身份读热表，同样不受影响。
-- 语句幂等，可重复执行。

DROP POLICY IF EXISTS admin_audit_read ON public.admin_audit;
CREATE POLICY admin_audit_read ON public.admin_audit FOR SELECT TO authenticated
  USING (CASE WHEN ('team:' || team_id || ':app:' || app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
    THEN (SELECT admin_private.caller_verified()) ELSE false END
    AND action NOT IN ('subscribe', 'read_notice'));
COMMIT;
