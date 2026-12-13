BEGIN;
-- 整段版本链读取函数的退役（ADMIN-US-254 AC#1 收尾）：public.admin_commit_path(p_team_id, p_app_id, p_from, p_until) 沿第一父链走完全程，
-- 没有深度也没有数量上限（p_until 为 NULL 时一直走到根），任何可读成员经 PostgREST 调一次就让整条主干或分支历史无界递归、聚合出随历史增长的
-- 响应（规模目标是每个工作台数万个版本）。202612090254 新增了按页读的 admin_commit_path_page()（每页 1～100 个版本），查看改动先改走它；
-- 这一版起浏览器读版本链的其余入口（版本内容、合并预览内容、两个版本的对比，src/reader.ts 的 content()）也全部按页读，整段读取函数没有调用方
-- （服务端自己读版本链，走 server/pg-store.ts 的查询，不经这个函数），于是删除。
-- 函数的定义已从 202611180002 与 202612020275 移除：留在那里的话，整套重跑每次都会先建回它再由这里删掉（重跑期间任何成员又调得到），
-- 倒序重跑则停在建回之后。已部署的库在这里删掉原来的函数；干净的库从来没有建过它，这里什么都不做。
-- 全部语句幂等，可重复执行；按名称顺序与倒序重跑全部迁移，结果相同。

DROP FUNCTION IF EXISTS public.admin_commit_path(text, text, text, text);

-- PostgREST 重新加载结构缓存，函数撤下之后立即不可调
NOTIFY pgrst, 'reload schema';
COMMIT;
