-- ============================================
-- 唯一键按归一后的取值重建
-- ============================================
-- 协作包的 uniqueValue()（packages/collaboration/src/schema.ts）起，唯一性比较、键索引与合并预读按同一取值记键：
-- 唯一的布尔字段把 0 / 1 记为 false / true；唯一的日期字段把有确定时刻的 ISO 文本（只有日期，按 UTC 零点；或带 Z / ±HH:mm
-- 时区的日期时间）记为同一时刻的 toISOString() 形态（YYYY-MM-DDTHH:mm:ss.sssZ）。不带时区的日期时间与其他写法时刻不确定，原样。
-- 旧版按落库原始形态记键：不改写的话，新写入的 1 记成 true，与旧记录的 1 对不上，重复取值反而漏检。
--
-- 字段类型按工作区当前清单（workspaces.schema_version 指向的 schemas.manifest）取，键索引只收当前清单的键。
-- 改写后两条记录的键相同，说明它们本来就是重复取值：这里不删也不报，之后改动其中任一条的合并会报「取值必须唯一」。
-- 归一规则只在本迁移里用一次：辅助函数在同一事务里建、用完即删，规则以 uniqueValue() 为准，两处必须一起改。
-- 可重复执行：已归一的取值再算一遍不变。
BEGIN;

CREATE OR REPLACE FUNCTION admin_private.normalized_unique_value(p_value_type text, p_value text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_text text;
  v_instant timestamptz;
BEGIN
  IF p_value_type = 'boolean' THEN
    RETURN CASE p_value WHEN '0' THEN 'false' WHEN '1' THEN 'true' ELSE p_value END;
  END IF;
  -- 日期的键是 JSON 文本：只处理字符串
  IF p_value_type <> 'date' OR left(p_value, 1) <> '"' THEN
    RETURN p_value;
  END IF;
  v_text := p_value::jsonb #>> '{}';
  IF v_text !~ '^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{3})?)?(Z|[+-]\d{2}:\d{2}))?$' THEN
    RETURN p_value;
  END IF;
  v_instant := (CASE WHEN length(v_text) = 10 THEN v_text || 'T00:00:00Z' ELSE v_text END)::timestamptz;
  RETURN to_jsonb(to_char(v_instant AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
  -- uniqueValue() 对解析不了的文本原样记键；键索引里的取值都通过过日期校验，正常走不到这里
  RETURN p_value;
END
$$;

UPDATE admin_private.record_keys k
SET value = admin_private.normalized_unique_value(f.value_type, k.value)
FROM (
  SELECT w.team_id, w.app_id, e ->> 'entity' AS entity, d ->> 'field' AS field, d ->> 'valueType' AS value_type
  FROM admin_private.workspaces w
  JOIN admin_private.schemas s ON s.team_id = w.team_id AND s.app_id = w.app_id AND s.version = w.schema_version
  CROSS JOIN LATERAL jsonb_array_elements(s.manifest -> 'entities') e
  CROSS JOIN LATERAL jsonb_array_elements(e -> 'fields') d
  WHERE d ->> 'source' = 'property' AND d ->> 'valueType' IN ('boolean', 'date') AND d ->> 'unique' = 'true'
) f
WHERE k.kind = 'unique'
  AND k.team_id = f.team_id
  AND k.app_id = f.app_id
  AND k.entity = f.entity
  AND k.field = f.field
  AND k.value IS DISTINCT FROM admin_private.normalized_unique_value(f.value_type, k.value);

DROP FUNCTION admin_private.normalized_unique_value(text, text);

COMMIT;
