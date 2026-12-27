/**
 * 服务端集成用例的支持层，子入口 `@aiao/rx-collaboration/testing/server`：一次性 PostgreSQL 容器（要 Docker）、测试账号、以登录用户身份
 * 加入工作台，以及资产样例的数据模式清单。只在 Node 里用，不进任何生产入口。
 */
export type { Identity } from './model.js';
export { rolePresets } from './roles.js';
export { assetSchema } from './schema.testing.js';
export { joinTeam } from './server/team-members.testing.js';
export { registerUsers, startTestDatabase, type TestDatabase } from './server/test-database.testing.js';
