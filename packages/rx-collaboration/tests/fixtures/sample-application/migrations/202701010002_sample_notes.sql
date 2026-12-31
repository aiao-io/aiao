-- ============================================
-- 示例应用：一张可以推送的分区表，与主干记录上的一个触发器
-- ============================================
BEGIN;

-- scope 是分区：user:<账号> 是本人的，team:<团队>:app:<应用> 是一个工作台的
CREATE TABLE IF NOT EXISTS public.sample_notes (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  scope text NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" varchar,
  "updatedBy" varchar,
  rx_bucket text GENERATED ALWAYS AS (scope) STORED
);
CREATE INDEX IF NOT EXISTS sample_notes_bucket ON public.sample_notes (rx_bucket);

ALTER TABLE public.sample_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sample_notes_read ON public.sample_notes;
CREATE POLICY sample_notes_read ON public.sample_notes FOR SELECT TO authenticated
  USING (rx_bucket = ANY ((SELECT public.rx_caller_scopes('read'))::text[]));
DROP POLICY IF EXISTS sample_notes_insert ON public.sample_notes;
CREATE POLICY sample_notes_insert ON public.sample_notes FOR INSERT TO authenticated
  WITH CHECK (rx_bucket = ANY ((SELECT public.rx_caller_scopes('edit'))::text[]));
DROP POLICY IF EXISTS sample_notes_update ON public.sample_notes;
CREATE POLICY sample_notes_update ON public.sample_notes FOR UPDATE TO authenticated
  USING (rx_bucket = ANY ((SELECT public.rx_caller_scopes('edit'))::text[]))
  WITH CHECK (rx_bucket = ANY ((SELECT public.rx_caller_scopes('edit'))::text[]));
DROP POLICY IF EXISTS sample_notes_delete ON public.sample_notes;
CREATE POLICY sample_notes_delete ON public.sample_notes FOR DELETE TO authenticated
  USING (rx_bucket = ANY ((SELECT public.rx_caller_scopes('edit'))::text[]));
REVOKE ALL ON public.sample_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sample_notes TO authenticated;
SELECT admin_private.ensure_sync_registration('sample_notes', 'SampleNote');

-- 合并进主干的记录要有标题。ZA001 是协作包留给应用的拒绝：这里写的原因与消息原样交给用户
CREATE OR REPLACE FUNCTION admin_private.check_sample_note()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.entity = 'SampleNote' AND COALESCE(NEW.fields ->> 'title', '') = '' THEN
    RAISE EXCEPTION '标题不能为空' USING ERRCODE = 'ZA001', DETAIL = 'title-required';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.check_sample_note() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER check_sample_note BEFORE INSERT OR UPDATE ON rx_team.records
  FOR EACH ROW EXECUTE FUNCTION admin_private.check_sample_note();

NOTIFY pgrst, 'reload schema';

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
