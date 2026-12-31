/**
 * 服务端集成用例与验收脚本的支持层，子入口 `@aiao/rx-collaboration/testing/server`：一次性 PostgreSQL 容器（要 Docker）、测试账号、以登录用户
 * 身份加入工作台或调成员 RPC、清理测试团队时要删的表，以及资产样例的数据模式清单。只在 Node 里用，不进任何生产入口。
 */
export type { Identity } from './model.js';
export { rolePresets } from './roles.js';
export { assetSchema } from './schema.testing.js';
export { joinTeam, sqlTeamMembers, type SqlTeamMembers } from './server/team-members.testing.js';
export { registerUsers, startTestDatabase, type TestDatabase } from './server/test-database.testing.js';
export { workspaceTables } from './server/workspace-tables.testing.js';
