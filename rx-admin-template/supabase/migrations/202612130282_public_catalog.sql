-- ============================================
-- 商品仅经变更请求进主干，公开商品随合并发布到只读的公开投影（ADMIN-US-282）
-- ============================================
-- 商品（CatalogItem）是工作台实体：成员在分支上改、经变更请求合并进主干。合并事务经 PgCommitStore.apply() 逐行写
-- public.shared_records；本迁移在这张表上挂一个行级 AFTER 触发器，以定义者权限把「部署的那一个工作台」主干上可见范围为公开的
-- 商品写进公开投影 public.published_catalog_items。触发器在合并事务之内执行，合并回滚时发布一起回滚；协作引擎不改，
-- 专用角色 admin_collaboration 也不需要任何新权限。
--
-- 不变量：公开投影逐行等于部署的工作台（按团队标识与应用标识排序的第一个工作区，与客户端进入的是同一个，契约 C12）主干上
-- 可见范围为公开的商品的（记录标识、名称、分类、售价）；除发布触发器与本迁移的按差集修复外没有任何写入者。
-- - 公开投影只有这四列（另有平台同步要求的时间戳与写入人列），分区恒为 public，登记同步（经 ADMIN-US-281 的辅助步骤）；
--   内部商品、成本价与工作台标识不进任何对外的表、日志与通知。
-- - 只收规范的小写 UUID 作商品的记录标识：主干的主键是文本、投影的主键是 uuid，只有一种相等规则，增删都按 uuid 比较。
-- - 商品的记录标识跨工作台唯一，由主干记录表上的部分唯一索引保证（内部商品同样占用标识），触发器里的查询只为给出可读的原因。
-- - 只有名称、分类、售价或可见范围变了才写投影：只改成本价的合并不写公开日志、不广播，也不与订单命令排队。
-- - 可见范围缺失或不是 public 时不公开；从公开改为内部与删除，在对外一侧是同一种移除（public 分区日志只留记录标识）。
-- - 投影的售价是 numeric(12, 2)：公开商品的售价按两位小数取整之后放不进去（绝对值到 100 亿）时拒绝合并，原因 price-range
--   （数据模式只限非负，不限上界；内部商品不进投影，照常合并）。
-- 拒绝以 SQLSTATE ZA282 报出（仓储把它转成可读的合并失败，不当成并发冲突重试）。可重复执行。
BEGIN;

-- 规范的小写 UUID：转成 uuid 再转回文本与原文逐字相同
CREATE OR REPLACE FUNCTION admin_private.canonical_uuid(p_value text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;
REVOKE ALL ON FUNCTION admin_private.canonical_uuid(text) FROM PUBLIC, anon, authenticated;

-- 部署的工作台：按团队标识与应用标识排序的第一个工作区（排序按码点，与客户端的排序一致）
CREATE OR REPLACE FUNCTION admin_private.deployed_workspace(OUT team_id text, OUT app_id text)
RETURNS record LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT w.team_id, w.app_id FROM admin_private.workspaces w
  ORDER BY w.team_id COLLATE "C", w.app_id COLLATE "C" LIMIT 1
$$;
REVOKE ALL ON FUNCTION admin_private.deployed_workspace() FROM PUBLIC, anon, authenticated;

-- 存量核对（AC#16）：建唯一约束之前，主干上有跨工作台同标识的商品、或记录标识不是规范写法的商品时失败并报告，不改写、不删除任何记录
DO $$
DECLARE
  v_report text;
BEGIN
  SELECT pg_catalog.string_agg(pg_catalog.format('%s（%s）', d.record_id, d.places), '; ')
  FROM (
    SELECT s.record_id, pg_catalog.string_agg(s.team_id || '/' || s.app_id, ', ' ORDER BY s.team_id, s.app_id) AS places
    FROM public.shared_records s WHERE s.entity = 'CatalogItem'
    GROUP BY s.record_id HAVING pg_catalog.count(*) > 1
  ) d INTO v_report;
  IF v_report IS NOT NULL THEN
    RAISE EXCEPTION 'catalog items share a record id across workspaces: %', v_report
      USING ERRCODE = 'ZA282', HINT = '由部署方清理冲突的记录之后再执行迁移；迁移不改写、不删除任何记录';
  END IF;
  SELECT pg_catalog.string_agg(pg_catalog.format('%s（%s/%s）', s.record_id, s.team_id, s.app_id), '; ')
  FROM public.shared_records s
  WHERE s.entity = 'CatalogItem' AND NOT admin_private.canonical_uuid(s.record_id) INTO v_report;
  IF v_report IS NOT NULL THEN
    RAISE EXCEPTION 'catalog item record ids are not canonical lowercase UUIDs: %', v_report
      USING ERRCODE = 'ZA282', HINT = '由部署方清理这些记录之后再执行迁移；迁移不改写、不删除任何记录';
  END IF;
END $$;

-- 商品的记录标识跨工作台唯一（AC#7、AC#15）：两个并发的合并互相看不到对方未提交的行，先查后写挡不住，靠约束
CREATE UNIQUE INDEX IF NOT EXISTS shared_records_catalog_item_id ON public.shared_records (record_id) WHERE entity = 'CatalogItem';

-- 公开投影
CREATE TABLE IF NOT EXISTS public.published_catalog_items (
  id uuid PRIMARY KEY,
  name varchar NOT NULL,
  category varchar NOT NULL,
  price numeric(12, 2) NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" varchar,
  "updatedBy" varchar,
  rx_bucket text GENERATED ALWAYS AS ('public') STORED
);
-- 写不进（AC#11）：开着行级安全且只有读策略，表权限即使被整库授权放开，更新与删除也命中 0 行，插入被拒
ALTER TABLE public.published_catalog_items ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'published_catalog_items' AND policyname = 'published_catalog_items_read'
  ) THEN
    ALTER POLICY published_catalog_items_read ON public.published_catalog_items TO anon, authenticated USING (true);
  ELSE
    CREATE POLICY published_catalog_items_read ON public.published_catalog_items FOR SELECT TO anon, authenticated USING (true);
  END IF;
END $$;
REVOKE ALL ON public.published_catalog_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.published_catalog_items TO anon, authenticated;
SELECT admin_private.ensure_sync_registration('published_catalog_items', 'PublishedCatalogItem');
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.published_catalog_items'::regclass AND conname = 'published_catalog_items_sync_scope') THEN
    ALTER TABLE public.published_catalog_items ADD CONSTRAINT published_catalog_items_sync_scope
      CHECK (rx_bucket IS NOT NULL AND rx_bucket = ('public'));
  END IF;
END $$;
UPDATE public.rx_sync_entity SET "bucketScope" = 'public'
WHERE namespace = 'public' AND entity = 'PublishedCatalogItem' AND "bucketScope" IS DISTINCT FROM 'public';

-- 商品记录的校验（BEFORE，先于唯一索引）：规范的小写 UUID、跨工作台唯一。先查后写挡不住两个并发的合并，靠上面的唯一索引；
-- 这里给出可读的原因：并发时后到的一方先撞上唯一索引（23505），仓储整体重试，重试时对方已提交，这里随之报「已被占用」
CREATE OR REPLACE FUNCTION admin_private.check_catalog_item()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.entity = 'CatalogItem' THEN
    IF NOT admin_private.canonical_uuid(NEW.record_id) THEN
      RAISE EXCEPTION 'catalog item record id is not a canonical lowercase UUID: %', NEW.record_id
        USING ERRCODE = 'ZA282', DETAIL = 'invalid-id';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.shared_records s
      WHERE s.entity = 'CatalogItem' AND s.record_id = NEW.record_id
        AND (s.team_id <> NEW.team_id OR s.app_id <> NEW.app_id)
    ) THEN
      RAISE EXCEPTION 'catalog item record id is already used by another workspace: %', NEW.record_id
        USING ERRCODE = 'ZA282', DETAIL = 'id-taken';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.check_catalog_item() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER check_catalog_item BEFORE INSERT OR UPDATE ON public.shared_records
  FOR EACH ROW EXECUTE FUNCTION admin_private.check_catalog_item();

-- 发布触发器（AFTER，与合并同一个事务）
CREATE OR REPLACE FUNCTION admin_private.publish_catalog_item()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_deployed record;
  v_old_in_scope boolean := false;
  v_new_public boolean := false;
BEGIN
  SELECT * INTO v_deployed FROM admin_private.deployed_workspace();
  IF TG_OP <> 'DELETE' AND NEW.entity = 'CatalogItem' THEN
    v_new_public := NEW.team_id = v_deployed.team_id AND NEW.app_id = v_deployed.app_id
      AND COALESCE(NEW.fields ->> 'visibility', '') = 'public';
  END IF;
  -- 旧行是部署的工作台的商品：新行不再公开（删除、改为内部、换成别的实体）时从投影移除
  IF TG_OP <> 'INSERT' AND OLD.entity = 'CatalogItem' AND admin_private.canonical_uuid(OLD.record_id) THEN
    v_old_in_scope := OLD.team_id = v_deployed.team_id AND OLD.app_id = v_deployed.app_id;
  END IF;
  IF v_new_public AND pg_catalog.abs(pg_catalog.round((NEW.fields ->> 'price')::numeric, 2)) >= 10000000000 THEN
    RAISE EXCEPTION 'catalog item price does not fit the public catalog: %', NEW.record_id
      USING ERRCODE = 'ZA282', DETAIL = 'price-range';
  END IF;
  IF v_new_public THEN
    -- 只在公开字段变化时写：名称、分类、售价都没变就不动投影，不写公开日志、不广播
    INSERT INTO public.published_catalog_items AS p (id, name, category, price)
    VALUES (NEW.record_id::uuid, NEW.fields ->> 'name', NEW.fields ->> 'category', (NEW.fields ->> 'price')::numeric(12, 2))
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, price = EXCLUDED.price
      WHERE (p.name, p.category, p.price) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.price);
  ELSIF v_old_in_scope THEN
    DELETE FROM public.published_catalog_items WHERE id = OLD.record_id::uuid;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.publish_catalog_item() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER publish_catalog_item AFTER INSERT OR UPDATE OR DELETE ON public.shared_records
  FOR EACH ROW EXECUTE FUNCTION admin_private.publish_catalog_item();

-- 安装即修复（AC#10、AC#17）：按差集让投影回到与主干一致，本来一致时不写任何东西（不改时间戳、不写日志、不广播）
DELETE FROM public.published_catalog_items p
WHERE NOT EXISTS (
  SELECT 1 FROM public.shared_records s, admin_private.deployed_workspace() d
  WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
    AND admin_private.canonical_uuid(s.record_id) AND s.record_id::uuid = p.id
    AND COALESCE(s.fields ->> 'visibility', '') = 'public'
);
INSERT INTO public.published_catalog_items AS p (id, name, category, price)
SELECT s.record_id::uuid, s.fields ->> 'name', s.fields ->> 'category', (s.fields ->> 'price')::numeric(12, 2)
FROM public.shared_records s, admin_private.deployed_workspace() d
WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
  AND admin_private.canonical_uuid(s.record_id) AND COALESCE(s.fields ->> 'visibility', '') = 'public'
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, price = EXCLUDED.price
  WHERE (p.name, p.category, p.price) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.price);

NOTIFY pgrst, 'reload schema';
COMMIT;
