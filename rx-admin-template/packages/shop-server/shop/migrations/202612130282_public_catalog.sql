-- ============================================
-- 商品仅经变更请求进主干，公开商品随合并发布到只读的公开投影（ADMIN-US-282）
-- ============================================
-- 商品（CatalogItem）是工作台实体：成员在分支上改、经变更请求合并进主干。自 ADMIN-US-290 阶段 C 起主干内容在平台的 rx_team.records
-- （团队 SQL 07，主键是命名空间、实体与记录标识；Admin 的记录标识就是 entity_id），只由平台的合并命令在合并的事务里逐行写；本迁移在这张
-- 表上挂两个行级触发器（构建计划 C15、AC#11），以定义者权限把「部署的那一个工作台」主干上可见范围为公开的商品写进公开投影
-- public.published_catalog_items。触发器在合并事务之内执行，合并回滚时发布一起回滚；平台的引擎不改，专用角色 admin_collaboration
-- 也不需要任何新权限。
--
-- 不变量：公开投影逐行等于部署的工作台（按团队标识与应用标识排序的第一个工作区，与客户端进入的是同一个，契约 C12）主干上
-- 可见范围为公开的商品的（记录标识、名称、分类、售价）；除发布触发器与本迁移的按差集修复外没有任何写入者。
-- - 公开投影只有这四列（另有平台同步要求的时间戳与写入人列），分区恒为 public，登记同步（经 ADMIN-US-281 的辅助步骤）；
--   内部商品、成本价与工作台标识不进任何对外的表、日志与通知。
-- - 只收规范的小写 UUID 作商品的记录标识：主干的主键是文本、投影的主键是 uuid，只有一种相等规则，增删都按 uuid 比较。
-- - 商品的记录标识跨工作台唯一，由 admin_private.catalog_item_ids 的主键保证（内部商品同样占用标识）：
--   校验触发器写主干之前认领标识，删掉主干上的商品时发布触发器释放它。两个并发的合并互相看不到对方未提交的认领，后到的一方在主键上等，
--   对方提交之后认领不到，当场报「已被占用」；对方回滚时照常认领。唯一约束不建在 rx_team.records 上：那里的 23505 平台按可重试处理，
--   标识冲突会变成没完没了的「暂时不可用」。
-- - 只有名称、分类、售价或可见范围变了才写投影：只改成本价的合并不写公开日志、不广播，也不与订单命令排队。
-- - 可见范围缺失或不是 public 时不公开；从公开改为内部与删除，在对外一侧是同一种移除（public 分区日志只留记录标识）。
-- - 投影的售价是 numeric(12, 2)：公开商品的售价按两位小数取整之后放不进去（绝对值到 100 亿）时拒绝合并，原因 price-range
--   （数据模式只限非负，不限上界；内部商品不进投影，照常合并）。
-- 拒绝以 SQLSTATE ZA001 报出：协作包留给应用的那一种，消息原样显示给用户（译文由模板按这几句原文登记），DETAIL 是给程序看的原因，不当成
-- 并发冲突重试。阶段 C 从空库重建（D-31、D-42 第 4 项），不再有阶段 C 之前的存量核对。可重复执行。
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

-- 商品标识的认领。删工作区时一并删掉它认领的（主干记录删掉时发布触发器也会释放，删工作区的顺序里工作区行先删）。只由定义者权限的触发器写，
-- 谁都不授。到 0.0.33 为止协作包在每个库里都建过它，所以写成已经有了就跳过，也不要写删除它的语句：里面是在用的认领
CREATE TABLE IF NOT EXISTS admin_private.catalog_item_ids (
  entity_id text PRIMARY KEY,
  team_id text NOT NULL,
  app_id text NOT NULL,
  FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id) ON DELETE CASCADE
);
REVOKE ALL ON admin_private.catalog_item_ids FROM PUBLIC, anon, authenticated, admin_collaboration;
ALTER TABLE admin_private.catalog_item_ids ENABLE ROW LEVEL SECURITY;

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

-- 商品记录的校验（BEFORE）：规范的小写 UUID、跨工作台唯一。先认领（已被认领的不再写，不管是谁的），再查认领到的是不是本工作台。先后不能
-- 反过来：先查后写挡不住两个并发的合并。认领在 catalog_item_ids 的主键上等对方结束，之后那条查询用的是新的快照，看得到对方刚提交的认领
CREATE OR REPLACE FUNCTION admin_private.check_catalog_item()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.entity = 'CatalogItem' THEN
    IF NOT admin_private.canonical_uuid(NEW.entity_id) THEN
      RAISE EXCEPTION '商品的记录标识必须是规范的小写 UUID' USING ERRCODE = 'ZA001', DETAIL = 'invalid-id';
    END IF;
    INSERT INTO admin_private.catalog_item_ids (entity_id, team_id, app_id)
    VALUES (NEW.entity_id, NEW.team_id, NEW.app_id)
    ON CONFLICT (entity_id) DO NOTHING;
    IF NOT EXISTS (
      SELECT 1 FROM admin_private.catalog_item_ids c
      WHERE c.entity_id = NEW.entity_id AND c.team_id = NEW.team_id AND c.app_id = NEW.app_id
    ) THEN
      RAISE EXCEPTION '商品的记录标识已被别的工作台占用' USING ERRCODE = 'ZA001', DETAIL = 'id-taken';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.check_catalog_item() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER check_catalog_item BEFORE INSERT OR UPDATE ON rx_team.records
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
  -- 主干上删掉的商品释放它的标识（内部商品同样占用标识）
  IF TG_OP = 'DELETE' AND OLD.entity = 'CatalogItem' THEN
    DELETE FROM admin_private.catalog_item_ids c
    WHERE c.entity_id = OLD.entity_id AND c.team_id = OLD.team_id AND c.app_id = OLD.app_id;
  END IF;
  -- 旧行是部署的工作台的商品：新行不再公开（删除、改为内部）时从投影移除
  IF TG_OP <> 'INSERT' AND OLD.entity = 'CatalogItem' AND admin_private.canonical_uuid(OLD.entity_id) THEN
    v_old_in_scope := OLD.team_id = v_deployed.team_id AND OLD.app_id = v_deployed.app_id;
  END IF;
  IF v_new_public AND pg_catalog.abs(pg_catalog.round((NEW.fields ->> 'price')::numeric, 2)) >= 10000000000 THEN
    RAISE EXCEPTION '公开商品的售价超出范围：最多 10 位整数、2 位小数' USING ERRCODE = 'ZA001', DETAIL = 'price-range';
  END IF;
  IF v_new_public THEN
    -- 只在公开字段变化时写：名称、分类、售价都没变就不动投影，不写公开日志、不广播
    INSERT INTO public.published_catalog_items AS p (id, name, category, price)
    VALUES (NEW.entity_id::uuid, NEW.fields ->> 'name', NEW.fields ->> 'category', (NEW.fields ->> 'price')::numeric(12, 2))
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, price = EXCLUDED.price
      WHERE (p.name, p.category, p.price) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.price);
  ELSIF v_old_in_scope THEN
    DELETE FROM public.published_catalog_items WHERE id = OLD.entity_id::uuid;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.publish_catalog_item() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER publish_catalog_item AFTER INSERT OR UPDATE OR DELETE ON rx_team.records
  FOR EACH ROW EXECUTE FUNCTION admin_private.publish_catalog_item();

-- 安装即修复（AC#10、AC#17）：按差集让投影回到与主干一致，本来一致时不写任何东西（不改时间戳、不写日志、不广播）
DELETE FROM public.published_catalog_items p
WHERE NOT EXISTS (
  SELECT 1 FROM rx_team.records s, admin_private.deployed_workspace() d
  WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
    AND admin_private.canonical_uuid(s.entity_id) AND s.entity_id::uuid = p.id
    AND COALESCE(s.fields ->> 'visibility', '') = 'public'
);
INSERT INTO public.published_catalog_items AS p (id, name, category, price)
SELECT s.entity_id::uuid, s.fields ->> 'name', s.fields ->> 'category', (s.fields ->> 'price')::numeric(12, 2)
FROM rx_team.records s, admin_private.deployed_workspace() d
WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
  AND admin_private.canonical_uuid(s.entity_id) AND COALESCE(s.fields ->> 'visibility', '') = 'public'
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, price = EXCLUDED.price
  WHERE (p.name, p.category, p.price) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.price);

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
