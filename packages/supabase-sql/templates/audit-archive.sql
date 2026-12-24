{{header}}
-- ============================================
-- 审计归档（@aiao/supabase-sql audit-archive 模板）
-- ============================================
-- 审计只追加，热表 {{hot}} 随时间增长；满足策略的事件由迁移所有者调用 {{archive_function}}() 分批移入归档表 {{archive}}。
-- 归档只是搬家：每一列（含原 {{seq}} 与 {{created}}）原样保留。归档表开着行级安全且没有任何客户端策略，只经只读投影读。
-- 全部语句幂等，可重复执行。
-- {{#transaction}}
BEGIN;
-- {{/transaction}}
-- {{#hot_table}}

-- 热表：只追加。写入角色只有 INSERT，客户端只读；没有任何角色能改写或删除，行只由归档函数（迁移所有者）移走。
CREATE TABLE IF NOT EXISTS {{hot}} (
{{hot_columns_ddl}}
  PRIMARY KEY ({{key_list}}),
  FOREIGN KEY ({{partition_list}}) REFERENCES {{partition_table}}({{partition_list}})
);
CREATE INDEX IF NOT EXISTS {{hot_name}}_order ON {{hot}} ({{partition_list}}, {{seq}});
ALTER TABLE {{hot}} ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON {{hot}} FROM {{denied_roles}};
-- {{#writer_roles_set}}
REVOKE ALL ON {{hot}} FROM {{writer_roles}};
GRANT INSERT ON {{hot}} TO {{writer_roles}};
-- 行级安全下写入角色只有追加的策略：能插入任何行，读、改、删都没有策略
DROP POLICY IF EXISTS {{hot_name}}_append ON {{hot}};
CREATE POLICY {{hot_name}}_append ON {{hot}} FOR INSERT TO {{writer_roles}} WITH CHECK (true);
-- {{/writer_roles_set}}
-- {{/hot_table}}
-- {{#archive_table}}

-- 归档表：与热表同列，{{seq}} 保留原值（不是自增列），另记归档时间；客户端与写入角色都不能直接访问，开着 RLS 且没有任何策略。
CREATE TABLE IF NOT EXISTS {{archive}} (
{{archive_columns_ddl}}
  archived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ({{key_list}}),
  FOREIGN KEY ({{partition_list}}) REFERENCES {{partition_table}}({{partition_list}})
);
-- 与热表相同的分页索引：按写入顺序{{index_summary}}
CREATE INDEX IF NOT EXISTS {{archive_name}}_order ON {{archive}} ({{partition_list}}, {{seq}});
{{archive_indexes}}
ALTER TABLE {{archive}} ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON {{archive}} FROM {{denied_roles}};

-- 热表按时间选归档对象：时间索引避免按时间范围全表扫描
CREATE INDEX IF NOT EXISTS {{hot_name}}_age ON {{hot}} ({{created}});
-- {{/archive_table}}
-- {{#projection}}

-- 只读投影：热表与归档表先在子查询里合并，再在外层按授权快照判定一次可见范围（调用者在该分区上有 read）。UNION ALL 不能放在视图顶层：
-- PostgreSQL 会展平顶层是 UNION ALL 的视图，把调用方的筛选条件推进两支、先于可见条件求值，security_barrier 不起作用，会报错的筛选条件
-- 就能探出看不到的行。放进子查询之后 security_barrier 才挡得住；键列的等值筛选与序号列的等值、范围筛选用的是 leakproof 运算符，
-- 照样推进两支走索引。
CREATE OR REPLACE VIEW {{projection_view}} WITH (security_barrier = true) AS
  SELECT {{projection_columns_u}} FROM (
    SELECT {{projection_columns_h}} FROM {{hot}} h
    UNION ALL
    SELECT {{projection_columns_r}} FROM {{archive}} r
  ) u
  WHERE {{projection_scope_u}} = ANY ((SELECT {{scopes_function}}('read'))::text[]);
REVOKE ALL ON {{projection_view}} FROM PUBLIC, anon, authenticated;
GRANT SELECT ON {{projection_view}} TO {{reader_roles}};
-- {{/projection}}
-- {{#archive_table}}

-- 归档函数（只给迁移所有者，以所有者身份执行，不是定义者函数）：事件满足任一条件即归档——
--   p_older_than 非空且 {{created}} 早于 now() - p_older_than；
--   p_keep_latest 非空且它不在本分区热表里按 {{seq}} 最新的 p_keep_latest 条之内（0 表示一条不留）。
-- 一次至多移动 p_batch 行，按 {{seq}} 从旧到新；选行时跳过被其他事务锁住的行（FOR UPDATE SKIP LOCKED），下一次再移。
-- 删除与插入在同一条语句里完成，返回移动的行数；调用方重复调用，直到返回值小于 p_batch。参数不合法时报错，什么都不移。
-- 重复或重叠执行不会产生重复事件：被另一次执行锁住的行这次跳过，已移走的行不在热表里，归档表的主键挡住同一事件的第二份。
CREATE OR REPLACE FUNCTION {{archive_function}}(
  p_older_than interval DEFAULT NULL, p_keep_latest integer DEFAULT NULL, p_batch integer DEFAULT {{default_batch}}
) RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  moved integer;
BEGIN
  IF p_older_than IS NULL AND p_keep_latest IS NULL THEN
    RAISE EXCEPTION '{{archive_function}} needs p_older_than, p_keep_latest or both' USING ERRCODE = '22023';
  END IF;
  IF p_older_than <= interval '0' OR p_keep_latest < 0 OR p_batch IS NULL OR p_batch < 1 THEN
    RAISE EXCEPTION '{{archive_function}} needs a positive age, a non-negative count and a positive batch'
      USING ERRCODE = '22023';
  END IF;
  WITH boundaries AS (
    -- 每个分区热表里第 p_keep_latest + 1 新的事件的 {{seq}}：它与更早的事件都不在保留窗口之内（索引逆序扫描，不读整表）
    SELECT {{partition_select_w}},
      (SELECT h.{{seq}} FROM {{hot}} h WHERE {{partition_match_hw}}
        ORDER BY h.{{seq}} DESC OFFSET p_keep_latest LIMIT 1) AS {{seq}}
    FROM {{partition_table}} w
    WHERE p_keep_latest IS NOT NULL
  ), picked AS (
    SELECT {{key_select_a}}
    FROM {{hot}} a
    LEFT JOIN boundaries b ON {{partition_match_ba}}
    WHERE (p_older_than IS NOT NULL AND a.{{created}} < now() - p_older_than)
      OR (b.{{seq}} IS NOT NULL AND a.{{seq}} <= b.{{seq}})
    ORDER BY a.{{seq}}
    LIMIT p_batch
    FOR UPDATE OF a SKIP LOCKED
  ), removed AS (
    DELETE FROM {{hot}} a USING picked p
    WHERE {{key_match_ap}}
    RETURNING {{columns_a}}
  )
  INSERT INTO {{archive}}({{columns_list}})
  SELECT {{columns_r}}
  FROM removed r;
  GET DIAGNOSTICS moved = ROW_COUNT;
  RETURN moved;
END $$;
REVOKE ALL ON FUNCTION {{archive_function}}(interval, integer, integer)
  FROM {{denied_roles}};

-- PostgREST 重新加载结构缓存，新对象立即可查
NOTIFY pgrst, 'reload schema';
-- {{/archive_table}}
-- {{#transaction}}
COMMIT;
-- {{/transaction}}
