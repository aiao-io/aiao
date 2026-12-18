{{header}}
-- ============================================
-- 配额（@aiao/supabase-sql quota 模板）
-- ============================================
-- 限额表 {{limits}} 上每项计量一列可空的限额覆盖值（为空取调用方给的部署级默认值），用量表 {{usage}} 上每项计量一列累计用量。
-- 检查与扣减在同一条条件 UPDATE 里完成：并发的计量在用量行上排队，后到的那一条按前一条提交后的用量重新判定，不可能超额。
-- 全部语句幂等，可重复执行。
-- {{#transaction}}
BEGIN;
-- {{/transaction}}
-- {{#tables}}

-- 限额表与用量表：每个分区一行，客户端没有任何权限。
CREATE TABLE IF NOT EXISTS {{limits}} (
{{partition_columns_ddl}}
  PRIMARY KEY ({{partition_list}})
);
CREATE TABLE IF NOT EXISTS {{usage}} (
{{partition_columns_ddl}}
  PRIMARY KEY ({{partition_list}}),
  FOREIGN KEY ({{partition_list}}) REFERENCES {{limits}}({{partition_list}})
);
ALTER TABLE {{limits}} ENABLE ROW LEVEL SECURITY;
ALTER TABLE {{usage}} ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON {{limits}}, {{usage}} FROM PUBLIC, anon, authenticated;
-- {{/tables}}
-- {{#columns}}

-- 限额覆盖值：可空，为空时取部署级默认值；必须为正
{{limit_columns}}
-- {{#service_roles_set}}
-- 服务角色只读限额列（列级 SELECT），不授 UPDATE：限额只由部署命令以迁移所有者设置
GRANT SELECT ({{limit_list}}) ON {{limits}} TO {{service_roles}};
-- {{/service_roles_set}}
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = '{{limits_name}}_quota_positive' AND conrelid = '{{limits}}'::regclass
  ) THEN
    ALTER TABLE {{limits}} ADD CONSTRAINT {{limits_name}}_quota_positive CHECK (
      {{limit_checks}}
    );
  END IF;
END $$;

-- 用量：从 0 起累计
{{usage_columns}}
-- {{#service_roles_set}}
GRANT UPDATE ({{usage_list}}) ON {{usage}} TO {{service_roles}};
-- {{/service_roles_set}}
-- {{#member_usage}}

-- 成员份额：每名成员名下的用量
{{member_columns}}
-- {{/member_usage}}
-- {{/columns}}
-- {{#meter}}

-- 计量：一次扣减若干项用量。任一项扣减之后超出生效的限额（覆盖值，没有时取部署级默认值；都为空表示不限）就什么都不扣，返回 false；
-- 否则全部扣减，返回 true。负数是归还，不受限额约束。没有用量行的分区返回 false。
CREATE OR REPLACE FUNCTION {{meter_function}}(
  {{partition_params}}, {{meter_params}})
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  WITH charged AS (
    UPDATE {{usage}} u SET {{meter_assignments}}
    FROM {{limits}} l
    WHERE {{match_u_params}} AND {{match_lu}}
      AND {{meter_conditions}}
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM charged)
$$;
REVOKE ALL ON FUNCTION {{meter_function}}({{meter_types}}) FROM PUBLIC, anon, authenticated;
-- {{#meter_roles_set}}
GRANT EXECUTE ON FUNCTION {{meter_function}}({{meter_types}}) TO {{meter_roles}};
-- {{/meter_roles_set}}
-- {{/meter}}
-- {{#notify}}

NOTIFY pgrst, 'reload schema';
-- {{/notify}}
-- {{#transaction}}
COMMIT;
-- {{/transaction}}
