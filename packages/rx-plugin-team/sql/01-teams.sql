-- ============================================
-- @aiao/rx-plugin-team 参考 SQL 1/5：团队（US-239）
-- ============================================
-- 团队是成员、邀请与私有频道的分区。团队由部署方建立（自助建团队不在范围内）：rx_team.ensure_team() 只给迁移所有者，
-- 建团队并登记第一名管理员（六项权限俱全）。团队标识只用字母、数字、下划线与连字符：私有频道名 rx:team:<团队> 与作用域键
-- team:<团队> 都由它拼出，冒号会让两个团队撞名。revision 是团队的修订号：成员变动时加一，广播的载荷带上它。
-- 客户端不直接读写本 schema 的任何表，只经 public 下的定义者函数。全部语句幂等，可重复执行。
BEGIN;

CREATE SCHEMA IF NOT EXISTS rx_team;
REVOKE ALL ON SCHEMA rx_team FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS rx_team.teams (
  team_id text NOT NULL PRIMARY KEY,
  name text NOT NULL,
  revision bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teams_topic_safe CHECK (team_id ~ '^[A-Za-z0-9_-]{1,64}$')
);
ALTER TABLE rx_team.teams ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rx_team.teams FROM PUBLIC, anon, authenticated;

-- 团队的成员规则（US-341），只由部署方经 04 的 rx_team.set_member_rules() 设置，客户端没有写它的入口：
--   - last_admin_permissions：「最后一名管理员」须持有的权限集合。改权限、移出与退出时，这次改动让「有效且持有整个集合的成员」
--     从至少一名变成零名就拒绝。默认 {manage}，即团队里至少留一名有效的 manage 成员；集合按词表顺序存，必含 manage。
--   - invitation_permission_sets：邀请可授予的权限组合（jsonb 数组，每项是一组按词表顺序的权限）；NULL 不限，即邀请人权限之内、
--     含 read 的任意组合。
-- 已装过旧版本的库上补列（ADD COLUMN IF NOT EXISTS，重跑不改任何东西）。
ALTER TABLE rx_team.teams ADD COLUMN IF NOT EXISTS last_admin_permissions text[] NOT NULL DEFAULT ARRAY['manage']::text[]
  CONSTRAINT teams_last_admin_permissions CHECK ('manage' = ANY (last_admin_permissions)
    AND last_admin_permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[]);
ALTER TABLE rx_team.teams ADD COLUMN IF NOT EXISTS invitation_permission_sets jsonb
  CONSTRAINT teams_invitation_permission_sets CHECK (jsonb_typeof(invitation_permission_sets) = 'array');

COMMIT;
