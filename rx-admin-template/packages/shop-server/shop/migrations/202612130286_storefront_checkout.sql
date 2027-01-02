-- ============================================
-- 用户端下单与我的订单（ADMIN-US-286，D-37）：结算与取消是服务端命令，订单进工作台由成员处理，结果经订单副本回到用户端
-- ============================================
-- - 下单 public.storefront_place_order(jsonb)：定义者权限，只授给登录角色，经 PostgREST。校验：登录且邮箱已验证、发起人就是调用者、
--   每件商品当前在公开投影里、提交的单价等于当前的公开售价、数量与明细行数、这个账号待处理的订单数与最近 24 小时的下单次数都在上限
--   之内。全部通过才生成：工作台的订单与订单项（部署的那一个工作台的分区，来源 customer，下单人与脱敏邮箱，明细是当时的品名与单价）、
--   用户个人分区里的订单副本，并清掉购物车里对应的行，同一个事务。不公开的商品与不存在的标识得到同一种拒绝。
-- - 校验要看到与日志顺序一致的商品：先写订单（拿到平台的日志锁），再在锁内复核公开投影；一次挂在提交之前的合并会先让下单等到它
--   提交，再按新的售价与可见范围裁决。不对公开投影的行加共享锁（合并持着日志锁去改同一行时两边会互相等待）。拿锁之前先在锁外按
--   同样的规则核对一遍：不公开、不存在与价格已变的结算不拿平台的日志锁、不占订单号（被拒的结算不计入上限，不能让一个账号无限次
--   占住全库共用的那把锁）。
-- - 取消 public.storefront_cancel_order(jsonb)：只能取消自己待处理的订单；与成员的处理改同一行，先提交的一方生效。
-- - 订单标识由用户端生成，重复提交只生成一张（第一次还没提交时重发的那次等它提交）；下过、之后被删除的订单不再以同一个标识生成；
--   取消带幂等键，重发返回原回执。按规则拒绝以 SQLSTATE ZA286 报出（DETAIL 是原因），事务整体回滚。
-- - 订单副本 public.storefront_my_orders：用户个人分区里的只读副本，逐行等于下单人是本人的用户订单的对外字段（订单号、明细、合计、
--   状态、处理备注、下单时间）。开着行级安全且只有读策略；由下单、取消与成员的订单命令经 admin_private.order_changed() 在同一个
--   事务里维护；产品迁移每次执行都按工作台订单修复副本，本来一致时不写任何东西。
-- 重跑不拿业务表的锁（ADMIN-US-284 迁移的 ensure_* 辅助步骤）：部署在线全量重跑迁移时，在途的结算与订单命令照常完成。
-- 可重复执行。
BEGIN;

CREATE TABLE IF NOT EXISTS public.storefront_my_orders (
  id uuid PRIMARY KEY,
  "userId" uuid NOT NULL,
  number varchar NOT NULL,
  amount numeric(12, 2) NOT NULL,
  status varchar NOT NULL,
  note text,
  items jsonb NOT NULL DEFAULT '[]',
  "placedAt" timestamptz(3) NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" varchar,
  "updatedBy" varchar,
  rx_bucket text GENERATED ALWAYS AS ('user:' || "userId"::text) STORED
);
SELECT admin_private.ensure_index(
  'public.storefront_my_orders_bucket', 'CREATE INDEX storefront_my_orders_bucket ON public.storefront_my_orders (rx_bucket)'
);
SELECT admin_private.ensure_read_policy(
  'public.storefront_my_orders', 'storefront_my_orders_read',
  'rx_bucket = ANY ((SELECT public.rx_caller_scopes(''read''))::text[])',
  '(rx_bucket = ANY (( SELECT public.rx_caller_scopes(''read''::text) AS rx_caller_scopes)::text[]))'
);
REVOKE ALL ON public.storefront_my_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.storefront_my_orders TO authenticated;
SELECT admin_private.ensure_sync_registration('storefront_my_orders', 'MyOrder');
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.storefront_my_orders'::regclass AND conname = 'storefront_my_orders_sync_scope') THEN
    ALTER TABLE public.storefront_my_orders ADD CONSTRAINT storefront_my_orders_sync_scope
      CHECK (rx_bucket IS NOT NULL AND rx_bucket = ('user:' || "userId"::text));
  END IF;
END $$;
UPDATE public.rx_sync_entity SET "bucketScope" = 'user'
WHERE namespace = 'public' AND entity = 'MyOrder' AND "bucketScope" IS DISTINCT FROM 'user';

-- 上限（夹具可以调低）与下单记录（最近 24 小时的下单次数按它数，删除了的订单也算）
CREATE TABLE IF NOT EXISTS admin_private.checkout_limits (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  max_pending integer NOT NULL DEFAULT 5 CHECK (max_pending > 0),
  max_daily integer NOT NULL DEFAULT 20 CHECK (max_daily > 0)
);
-- 已有那一行就不写（插入即使冲突也要等改着上限的事务）
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_private.checkout_limits) THEN
    INSERT INTO admin_private.checkout_limits (singleton) VALUES (true);
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS admin_private.checkout_placements (
  order_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
SELECT admin_private.ensure_index(
  'admin_private.checkout_placements_user',
  'CREATE INDEX checkout_placements_user ON admin_private.checkout_placements (user_id, at)'
);
CREATE SEQUENCE IF NOT EXISTS admin_private.customer_order_number;
SELECT admin_private.ensure_row_security('admin_private.checkout_limits');
SELECT admin_private.ensure_row_security('admin_private.checkout_placements');
REVOKE ALL ON admin_private.checkout_limits, admin_private.checkout_placements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE admin_private.customer_order_number FROM PUBLIC, anon, authenticated;

-- 订单副本的期望内容（用户订单的对外字段）
CREATE OR REPLACE FUNCTION admin_private.my_order_items(p_order_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('name', i.name, 'unitPrice', i."unitPrice", 'quantity', i.quantity)
    ORDER BY i.name COLLATE "C", i.id), '[]'::jsonb)
  FROM public.admin_order_items i WHERE i."orderId" = p_order_id
$$;
REVOKE ALL ON FUNCTION admin_private.my_order_items(uuid) FROM PUBLIC, anon, authenticated;

-- 副本与工作台的用户订单一致吗：用户订单在，就要有一行对外字段与写入人都与它相同、落在下单人分区里的副本；订单不在了或不是
-- 用户订单，就不能有副本。写入人记成下单的用户本人：副本只有对外字段，处理订单的成员是谁不进副本（安全评审）
CREATE OR REPLACE FUNCTION admin_private.my_order_in_sync(p_order_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN o.id IS NULL THEN NOT EXISTS (SELECT 1 FROM public.storefront_my_orders m WHERE m.id = k.id)
    ELSE EXISTS (
      SELECT 1 FROM public.storefront_my_orders m
      WHERE m.id = o.id
        AND (m."userId", m.number, m.amount, m.status, m.note, m.items, m."placedAt", m."createdBy", m."updatedBy")
          IS NOT DISTINCT FROM (o."customerId", o.number, o.amount, o.status, o.note, admin_private.my_order_items(o.id),
            o."placedAt", o."customerId"::text, o."customerId"::text)
    )
  END
  FROM (SELECT p_order_id AS id) k
  LEFT JOIN public.admin_orders o ON o.id = k.id AND o.source = 'customer'
$$;
REVOKE ALL ON FUNCTION admin_private.my_order_in_sync(uuid) FROM PUBLIC, anon, authenticated;

-- 订单变化之后维护副本（覆盖 202612130284 的空版本）：本来一致就不写（不改更新时间、不记日志）；用户订单在就按它写副本，
-- 不在了或不是用户订单就删除副本
CREATE OR REPLACE FUNCTION admin_private.order_changed(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_order public.admin_orders%ROWTYPE;
BEGIN
  IF admin_private.my_order_in_sync(p_order_id) THEN
    RETURN;
  END IF;
  SELECT * INTO v_order FROM public.admin_orders o WHERE o.id = p_order_id AND o.source = 'customer';
  IF NOT FOUND THEN
    DELETE FROM public.storefront_my_orders m WHERE m.id = p_order_id;
    RETURN;
  END IF;
  -- 副本落在别人的个人分区里（下单人一栏被改过）：先删掉，平台在那个分区记一次删除，那个账号拉取之后本机也不再有它；
  -- 再在下单人的分区重新建
  DELETE FROM public.storefront_my_orders m WHERE m.id = v_order.id AND m."userId" <> v_order."customerId";
  INSERT INTO public.storefront_my_orders AS m (id, "userId", number, amount, status, note, items, "placedAt", "createdBy", "updatedBy")
  VALUES (v_order.id, v_order."customerId", v_order.number, v_order.amount, v_order.status, v_order.note,
    admin_private.my_order_items(v_order.id), v_order."placedAt", v_order."customerId"::text, v_order."customerId"::text)
  ON CONFLICT (id) DO UPDATE SET number = EXCLUDED.number, amount = EXCLUDED.amount, status = EXCLUDED.status,
    note = EXCLUDED.note, items = EXCLUDED.items, "placedAt" = EXCLUDED."placedAt", "createdBy" = EXCLUDED."createdBy",
    "updatedBy" = EXCLUDED."updatedBy";
END
$$;
REVOKE ALL ON FUNCTION admin_private.order_changed(uuid) FROM PUBLIC, anon, authenticated;

-- 按规则拒绝：SQLSTATE ZA286，DETAIL 是原因（invalid、unavailable、price_changed、limit-pending、limit-daily、state、not_found、exists），
-- HINT 是给人看的说明
-- 早先的三参版本（上限值写进本函数之前）：留着会让三参调用有两个候选
DROP FUNCTION IF EXISTS admin_private.checkout_reject(text, text, text);
CREATE OR REPLACE FUNCTION admin_private.checkout_reject(
  p_reason text, p_message text, p_product text DEFAULT NULL, p_limit integer DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- 经 PostgREST 交回 message、details 与 hint：details 是原因，message 带上是哪一件商品（到上限时另带上限值
  -- `limit=<n>`），hint 是给人看的说明
  RAISE EXCEPTION '%', pg_catalog.format(
    'storefront operation rejected: %s product=%s%s', p_reason, COALESCE(p_product, ''),
    CASE WHEN p_limit IS NULL THEN '' ELSE ' limit=' || p_limit::text END
  ) USING ERRCODE = 'ZA286', DETAIL = p_reason, HINT = p_message;
END
$$;
REVOKE ALL ON FUNCTION admin_private.checkout_reject(text, text, text, integer) FROM PUBLIC, anon, authenticated;

-- 调用者：登录、邮箱已验证、是发起人
CREATE OR REPLACE FUNCTION admin_private.storefront_caller(p_initiator text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'storefront operations need a signed-in, verified account' USING ERRCODE = '42501', DETAIL = 'unauthenticated';
  END IF;
  IF p_initiator IS DISTINCT FROM auth.uid()::text THEN
    RAISE EXCEPTION 'storefront operation initiator is not the caller' USING ERRCODE = '42501', DETAIL = 'initiator';
  END IF;
  RETURN auth.uid();
END
$$;
REVOKE ALL ON FUNCTION admin_private.storefront_caller(text) FROM PUBLIC, anon, authenticated;

-- 这个订单标识以前下过吗：是调用者自己的订单就返回原回执（响应丢了之后的重试）；是别人的订单被拒，读不到它；下过、之后被删除
-- 的订单（用户取消、成员删除；下单记录在删除之后仍在）不再以同一个标识生成；没用过返回 NULL
CREATE OR REPLACE FUNCTION admin_private.checkout_prior(p_id uuid, p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_existing public.admin_orders%ROWTYPE;
  v_placed_by uuid;
BEGIN
  SELECT * INTO v_existing FROM public.admin_orders o WHERE o.id = p_id;
  IF FOUND AND v_existing.source = 'customer' AND v_existing."customerId" = p_user THEN
    RETURN pg_catalog.jsonb_build_object('status', 'applied', 'orderId', v_existing.id, 'number', v_existing.number,
      'amount', v_existing.amount);
  END IF;
  IF FOUND THEN
    PERFORM admin_private.checkout_reject('invalid', '订单的标识不对');
  END IF;
  SELECT p.user_id INTO v_placed_by FROM admin_private.checkout_placements p WHERE p.order_id = p_id;
  IF FOUND AND v_placed_by = p_user THEN
    PERFORM admin_private.checkout_reject('exists', '这张订单已经下过，之后已被删除');
  END IF;
  IF FOUND THEN
    PERFORM admin_private.checkout_reject('invalid', '订单的标识不对');
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION admin_private.checkout_prior(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 一件商品此刻能不能按提交的单价下单：在公开投影里、售价等于提交的单价才返回它。不公开的商品与不存在的标识同一种拒绝：下单函数
-- 不能成为探内部商品的口子。每条查询取新的快照（不标 STABLE）：锁内复核要看到刚提交的合并
CREATE OR REPLACE FUNCTION admin_private.checkout_product(p_item jsonb)
RETURNS public.published_catalog_items LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_product public.published_catalog_items%ROWTYPE;
BEGIN
  SELECT * INTO v_product FROM public.published_catalog_items p WHERE p.id = (p_item ->> 'productId')::uuid;
  IF NOT FOUND THEN
    PERFORM admin_private.checkout_reject('unavailable', '商品已下架', p_item ->> 'productId');
  END IF;
  IF v_product.price <> (p_item ->> 'unitPrice')::numeric THEN
    PERFORM admin_private.checkout_reject(
      'price_changed', pg_catalog.format('%s 的价格已变', v_product.name), p_item ->> 'productId'
    );
  END IF;
  RETURN v_product;
END
$$;
REVOKE ALL ON FUNCTION admin_private.checkout_product(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.storefront_place_order(p_order jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := admin_private.storefront_caller(p_order ->> 'initiator');
  v_email text;
  v_id uuid;
  v_prior jsonb;
  v_items jsonb := p_order -> 'items';
  v_item jsonb;
  v_index integer := 0;
  v_max_items integer;
  v_max_quantity integer;
  v_limits admin_private.checkout_limits%ROWTYPE;
  v_deployed record;
  v_sequence bigint;
  v_number text;
  v_amount numeric := 0;
  v_product public.published_catalog_items%ROWTYPE;
BEGIN
  IF p_order ->> 'id' IS NULL OR p_order ->> 'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM admin_private.checkout_reject('invalid', '订单的标识不对');
  END IF;
  v_id := (p_order ->> 'id')::uuid;
  -- 同一个订单标识的提交排队：第一次还没提交时重发的那次（客户端等合并时超时重试）等它提交，再按下面的核对返回原回执，
  -- 不撞主键、不算进上限
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-checkout-order:' || v_id::text, 0));
  -- 同一张订单重复提交（响应丢了之后的重试）：只生成一张，返回原回执；别的账号用同一个标识被拒，读不到它
  v_prior := admin_private.checkout_prior(v_id, v_user);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;
  SELECT l.max_items, l.max_quantity INTO v_max_items, v_max_quantity FROM admin_private.order_limits l WHERE l.singleton;
  IF pg_catalog.jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR pg_catalog.jsonb_array_length(v_items) = 0 THEN
    PERFORM admin_private.checkout_reject('invalid', '订单里没有商品');
  END IF;
  IF pg_catalog.jsonb_array_length(v_items) > v_max_items THEN
    PERFORM admin_private.checkout_reject('invalid', pg_catalog.format('一张订单至多 %s 件商品', v_max_items));
  END IF;
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) LOOP
    v_index := v_index + 1;
    IF v_item ->> 'productId' IS NULL OR v_item ->> 'productId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM admin_private.checkout_reject('unavailable', '商品已下架', v_item ->> 'productId');
    END IF;
    IF pg_catalog.jsonb_typeof(v_item -> 'quantity') IS DISTINCT FROM 'number'
      OR (v_item ->> 'quantity')::numeric <> pg_catalog.trunc((v_item ->> 'quantity')::numeric)
      OR (v_item ->> 'quantity')::numeric < 1 OR (v_item ->> 'quantity')::numeric > v_max_quantity THEN
      PERFORM admin_private.checkout_reject('invalid', pg_catalog.format('每件商品的数量要在 1～%s 之间', v_max_quantity), v_item ->> 'productId');
    END IF;
    -- 单价与合计的上限：金额列是 numeric(12, 2)，按两位小数舍入之后不能到 1e10，否则写入时报数据库的溢出错误
    IF pg_catalog.jsonb_typeof(v_item -> 'unitPrice') IS DISTINCT FROM 'number' OR (v_item ->> 'unitPrice')::numeric < 0
      OR pg_catalog.round((v_item ->> 'unitPrice')::numeric, 2) >= 10000000000 THEN
      PERFORM admin_private.checkout_reject('invalid', '单价不对', v_item ->> 'productId');
    END IF;
    -- 合计按提交的单价算：下面在锁内逐件核对单价等于当前的公开售价，不等就整体回滚
    v_amount := v_amount + (v_item ->> 'unitPrice')::numeric * (v_item ->> 'quantity')::integer;
  END LOOP;
  IF (SELECT pg_catalog.count(DISTINCT i ->> 'productId') FROM pg_catalog.jsonb_array_elements(v_items) AS i) <> v_index THEN
    PERFORM admin_private.checkout_reject('invalid', '同一件商品在订单里只能有一行');
  END IF;
  IF pg_catalog.round(v_amount, 2) >= 10000000000 THEN
    PERFORM admin_private.checkout_reject('invalid', '订单合计超出上限');
  END IF;
  -- 先在锁外核对每件商品（不公开、不存在、价格已变）：这样被拒的结算不拿平台的日志锁、不占订单号。锁内照样再核对一遍（AC#16）
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) LOOP
    PERFORM admin_private.checkout_product(v_item);
  END LOOP;
  -- 同一个账号的结算排队：并发的两次结算不能一起越过上限（安全评审）
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-checkout:' || v_user::text, 0));
  -- 本人分区的写锁，与平台的条件写入（rx_mutations_reconcile 的 p_conditional，US-247）同一把：条件写入核对
  -- 「游标之后没有别人的改动」到写完之间，结算清空购物车插不进来，不会把刚清掉的行又写回去。
  -- 锁序与条件写入相同：分区锁在下面写订单拿平台日志锁之前
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx_bucket'), pg_catalog.hashtext('user:' || v_user::text));
  -- 本人购物车的锁，与推送写购物车同一把（202612130285 的 lock_cart_push）：推送先写购物车的行、后拿日志锁，结算先拿日志锁、后清
  -- 购物车的行，次序相反；两边都先拿这一把，同时到的就一先一后，不会互相等死
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-cart:' || v_user::text, 0));
  SELECT * INTO v_limits FROM admin_private.checkout_limits WHERE singleton;
  IF (SELECT pg_catalog.count(*) FROM public.admin_orders o
      WHERE o.source = 'customer' AND o."customerId" = v_user AND o.status = 'pending') >= v_limits.max_pending THEN
    PERFORM admin_private.checkout_reject(
      'limit-pending', pg_catalog.format('待处理的订单至多 %s 张，请等之前的订单处理之后再下单', v_limits.max_pending),
      NULL, v_limits.max_pending
    );
  END IF;
  IF (SELECT pg_catalog.count(*) FROM admin_private.checkout_placements p
      WHERE p.user_id = v_user AND p.at > pg_catalog.now() - interval '24 hours') >= v_limits.max_daily THEN
    PERFORM admin_private.checkout_reject(
      'limit-daily', pg_catalog.format('最近 24 小时至多下单 %s 次', v_limits.max_daily), NULL, v_limits.max_daily
    );
  END IF;
  SELECT * INTO v_deployed FROM admin_private.deployed_workspace();
  IF v_deployed.team_id IS NULL THEN
    PERFORM admin_private.checkout_reject('unavailable', '商品已下架');
  END IF;
  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_user;
  -- 序号不足六位时补零，超过六位时照写（lpad 会把长的截断，不同订单就会同号）
  v_sequence := pg_catalog.nextval('admin_private.customer_order_number');
  v_number := 'S' || pg_catalog.to_char(pg_catalog.now(), 'YYYYMMDD') || '-'
    || pg_catalog.lpad(v_sequence::text, GREATEST(6, pg_catalog.length(v_sequence::text)), '0');
  -- 先写订单：同步触发器写日志、拿到平台的日志锁；之后的校验在锁内看到与日志顺序一致的公开投影
  INSERT INTO public.admin_orders (id, "teamId", "appId", number, amount, source, "customerId", "customerEmail", "createdBy", "updatedBy")
  VALUES (v_id, v_deployed.team_id, v_deployed.app_id, v_number, v_amount, 'customer', v_user, admin_private.mask_email(v_email),
    v_user::text, v_user::text);
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) LOOP
    SELECT * INTO v_product FROM admin_private.checkout_product(v_item);
    INSERT INTO public.admin_order_items (id, "teamId", "appId", "orderId", name, "unitPrice", quantity, "createdBy", "updatedBy")
    VALUES (gen_random_uuid(), v_deployed.team_id, v_deployed.app_id, v_id, v_product.name, v_product.price,
      (v_item ->> 'quantity')::integer, v_user::text, v_user::text);
  END LOOP;
  PERFORM admin_private.order_changed(v_id);
  DELETE FROM public.storefront_cart_items c
  WHERE c."userId" = v_user AND c."productId" IN (
    SELECT (i ->> 'productId')::uuid FROM pg_catalog.jsonb_array_elements(v_items) AS i
  );
  INSERT INTO admin_private.checkout_placements (order_id, user_id) VALUES (v_id, v_user);
  RETURN pg_catalog.jsonb_build_object('status', 'applied', 'orderId', v_id, 'number', v_number, 'amount', v_amount);
END
$$;
REVOKE ALL ON FUNCTION public.storefront_place_order(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storefront_place_order(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.storefront_cancel_order(p_command jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := admin_private.storefront_caller(p_command ->> 'initiator');
  v_key uuid;
  v_prior admin_private.order_receipts%ROWTYPE;
  v_order public.admin_orders%ROWTYPE;
  v_receipt jsonb;
BEGIN
  IF p_command ->> 'key' IS NULL OR p_command ->> 'key' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR p_command ->> 'orderId' IS NULL OR p_command ->> 'orderId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM admin_private.checkout_reject('invalid', '取消的请求不对');
  END IF;
  v_key := (p_command ->> 'key')::uuid;
  -- 同一个键的请求排队：第一次还没提交时重发的那次等它提交，再按回执返回（与成员的订单命令共用回执表与这把锁）
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-order-key:' || v_key::text, 0));
  SELECT * INTO v_prior FROM admin_private.order_receipts r WHERE r.key = v_key;
  IF FOUND THEN
    IF v_prior.user_id <> v_user::text THEN
      RAISE EXCEPTION 'storefront operation initiator is not the caller' USING ERRCODE = '42501', DETAIL = 'initiator';
    END IF;
    RETURN v_prior.receipt;
  END IF;
  SELECT * INTO v_order FROM public.admin_orders o
  WHERE o.id = (p_command ->> 'orderId')::uuid AND o.source = 'customer' AND o."customerId" = v_user
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM admin_private.checkout_reject('not_found', '没有这张订单');
  END IF;
  IF v_order.status <> 'pending' THEN
    PERFORM admin_private.checkout_reject('state', '订单已在处理，不能取消');
  END IF;
  UPDATE public.admin_orders o SET status = 'cancelled', revision = o.revision + 1, "updatedBy" = v_user::text
  WHERE o.id = v_order.id;
  PERFORM admin_private.order_changed(v_order.id);
  v_receipt := pg_catalog.jsonb_build_object('status', 'applied', 'orderId', v_order.id, 'key', v_key);
  INSERT INTO admin_private.order_receipts (key, team_id, app_id, user_id, receipt)
  VALUES (v_key, v_order."teamId", v_order."appId", v_user::text, v_receipt);
  RETURN v_receipt;
END
$$;
REVOKE ALL ON FUNCTION public.storefront_cancel_order(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storefront_cancel_order(jsonb) TO authenticated;

-- 变更历史按「调用者能否编辑这一行」开放（平台 rx_caller_can_edit，部署方覆盖）：订单副本是只读的，平台默认却认为本人分区的行
-- 本人都能编辑，历史里的操作者（处理订单的成员）就会交给下单的用户。覆盖成对订单副本一律不能编辑，其余交回平台默认（安全评审）。
-- 平台 SQL 重跑会换回平台默认，安装步骤在其后全量重跑产品迁移恢复它。
CREATE OR REPLACE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_namespace = 'public' AND p_entity = 'MyOrder' THEN false
    ELSE public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
  END
$$;
REVOKE ALL ON FUNCTION public.rx_caller_can_edit(text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- 安装即修复：副本按工作台的用户订单增删改，本来一致时不写任何东西（也不拿副本的行锁与平台的日志锁）
DO $$
DECLARE
  v_drifted uuid[];
  v_id uuid;
BEGIN
  SELECT pg_catalog.array_agg(d.id ORDER BY d.id) INTO v_drifted
  FROM (
    SELECT m.id FROM public.storefront_my_orders m
    UNION
    SELECT o.id FROM public.admin_orders o WHERE o.source = 'customer'
  ) d
  WHERE NOT admin_private.my_order_in_sync(d.id);
  IF v_drifted IS NULL THEN
    RETURN;
  END IF;
  -- 有偏离才写：先拿平台的日志锁（写副本记日志时本来就要拿），再改副本的行。命令都是先拿日志锁、再改副本，迁移按同一个顺序拿，
  -- 不会与在途的命令互锁；拿到锁时已经写过订单的命令都已提交，下面逐张按此刻的订单重新核对
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx'), pg_catalog.hashtext('rx_change:append'));
  FOREACH v_id IN ARRAY v_drifted LOOP
    PERFORM admin_private.order_changed(v_id);
  END LOOP;
END $$;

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
