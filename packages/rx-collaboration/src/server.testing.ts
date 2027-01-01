/**
 * 服务端集成用例与验收脚本的支持层，子入口 `@aiao/rx-collaboration/testing/server`：一次性 PostgreSQL 容器（要 Docker）、测试账号、以登录用户
 * 身份加入工作台或调成员 RPC、清理测试团队时要删的表，以及资产样例的数据模式清单。带着自己迁移的应用另有几组：安装与升级前后怎么比、在本进程里
 * 执行协作命令、让两条命令在事务中途撞上。只在 Node 里用，不进任何生产入口；不用 vitest 等可选 peer，部署与演练的脚本也载入它。
 *
 * 从 `model`、`server/install`、`server/install-check`、`server/application` 等文件取的几个名字是服务端的内部函数与常量，只给应用核对自己的安装
 * 基线、迁移与命令用：不在 `./server` 里，换版本时可能改。
 */
export { taskCommit } from './commit.testing.js';
export { teamAccessScope, type Command, type DataRow, type Identity, type Records, type Value } from './model.js';
export { rolePresets } from './roles.js';
export { assetSchema } from './schema.testing.js';

// 临时库、账号与成员
export { joinTeam, sqlTeamMembers, type SqlTeamMembers } from './server/team-members.testing.js';
export {
  installOn,
  postgresImage,
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './server/test-database.testing.js';
export { workspaceTables } from './server/workspace-tables.testing.js';

// 应用的安装基线：可以换掉的平台函数、合起来的基线、平台脚本与表的清单、安装途中注入的失败
export { applicationBaselineFile, applicationOverrides, mergeApplicationBaseline } from './server/application.js';
export { installSetBaseline, productOverrides } from './server/install-check.js';
export { InjectedInstallFailure } from './server/install.js';
export { platformScripts, platformTables } from './server/platform-sql.js';

// 安装与升级前后怎么比：库的摘要与内容、按分区拉取、在安装途中停一下
export {
  changedItems,
  contentChange,
  contentOf,
  digestOf,
  overridesOf,
  type ContentChange
} from './server/install-digest.testing.js';
export {
  backToPlatform,
  countOf,
  inLogTimes,
  inOneTransaction,
  installWatchingOverrides,
  openPlatformTables,
  person,
  pull,
  scriptsIn,
  serverLogUpgrade,
  stoppingAfter,
  storedIn,
  type Held,
  type Partition
} from './server/upgrade.testing.js';

// 以登录账号执行一条语句，在本进程里执行协作命令
export { asCaller, type Outcome } from './server/as-caller.testing.js';
export { entryCommands } from './server/entry-commands.testing.js';
export { localCommands, type CommandExecutor, type LocalCommands } from './server/local-commands.js';
export { adminTrunk } from './server/repository.js';
export type { AdminAppStore } from './server/team-app-store.js';
export { TeamBench, type BenchUnit } from './server/team-storage.testing.js';

// 两条命令并发：停在事务中途，看后到的等在哪里
export {
  RaceBench,
  withPause,
  type AdminEntryCommand,
  type PausePoint,
  type PlatformEntryCommand
} from './server/team-race.testing.js';
