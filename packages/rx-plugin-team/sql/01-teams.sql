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

COMMIT;
