BEGIN;
-- 压缩合并（ADMIN-US-275；契约 C12「压缩合并」，决策 D-25 第 5 项、D-27 第 2 项）：每次合并在主干上只写一个版本——种类 normal、
-- 唯一的父是事务内读到的主干头、作者是合并人、单元是合并预览结果相对主干头的增量，版本行照旧带合并预览标识（candidate_id）。
-- 「主干上的版本」改判为「种类不是 normal，或带合并预览标识」，与 src/derive.ts 的 onTrunk() 同一判定：
--   1. 提交表的形状约束 commits_exchange_shape 放宽：normal 允许带合并预览标识（压缩合并版本），其余两种不变。
--      升级前写下的双父 merge 版本保持原样，不改写。
--   2. 读取函数 admin_commit_lineage() 的每一行带出 candidate_id，由客户端按同一判定还原路径与血缘（沿第一父链走完全程的整段读取函数
--      admin_commit_path() 当时同样带出这一列，自 202612100254 起退役、定义已移除，浏览器读版本链经按页读的 admin_commit_path_page()）；
--      血缘只穿过分支上的版本（normal 且不带合并预览标识），走到第一个主干版本（含它）为止——压缩合并版本也是 normal，
--      不按合并预览截断的话血缘会穿过整条主干一直走到根，成本随主干历史增长。与 server/pg-store.ts 的两条查询同一写法。
-- 下发接口 admin_commit_exchange() 不改：单父的压缩合并版本没有 parent_ids[2:]，不再带出分支上的版本；旧的双父版本照旧带出侧枝。
-- 全部语句幂等，可整套重跑：约束先删后加（新约束比旧约束宽，已有的行都满足），函数 CREATE OR REPLACE（签名与返回类型不变）。

-- 1. 提交表的形状：任务提交恰好一个父、有作者、不带合并预览；压缩合并版本恰好一个父、有作者、带合并预览；
--    升级前的合并版本恰好两个互不相同的父且带合并预览；根没有父、没有作者
ALTER TABLE admin_private.commits
  DROP CONSTRAINT IF EXISTS commits_exchange_shape,
  ADD CONSTRAINT commits_exchange_shape CHECK (
    (kind = 'normal' AND cardinality(parent_ids) = 1 AND author_id IS NOT NULL)
    OR (kind = 'merge' AND cardinality(parent_ids) = 2 AND parent_ids[1] <> parent_ids[2]
      AND author_id IS NOT NULL AND candidate_id IS NOT NULL)
    OR (kind = 'baseline' AND cardinality(parent_ids) = 0 AND author_id IS NULL AND candidate_id IS NULL)
  );

-- 2. 走图的读取函数（一条语句、一份快照，返回 JSON；不可读的工作区返回 NULL；只读、不加锁）
-- 任务提交的血缘：沿第一父只穿过分支上的版本，走到第一个主干版本（升级前的合并版本、压缩合并版本或根）为止，含它
CREATE OR REPLACE FUNCTION public.admin_commit_lineage(p_team_id text, p_app_id text, p_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
    WITH RECURSIVE chain AS (
      SELECT c.id, c.first_parent AS parent_id, c.kind, c.candidate_id FROM admin_private.commits c
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = p_id
      UNION
      SELECT c.id, c.first_parent, c.kind, c.candidate_id FROM chain
      JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.parent_id
      WHERE chain.kind = 'normal' AND chain.candidate_id IS NULL
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'parent_id', parent_id, 'kind', kind,
        'candidate_id', candidate_id)), '[]'::jsonb)
    FROM chain
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 3. 授权：CREATE OR REPLACE 保留原有授权（202611180002），这里照写一遍，单独执行本文件与整套重跑结果相同
REVOKE ALL ON FUNCTION public.admin_commit_lineage(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_commit_lineage(text, text, text) TO authenticated;

-- PostgREST 重新加载结构缓存，改写后的函数立即可查
NOTIFY pgrst, 'reload schema';
COMMIT;
