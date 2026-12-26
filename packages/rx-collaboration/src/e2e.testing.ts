/**
 * 全栈用例的支持层，子入口 `@aiao/rx-collaboration/testing/e2e`：在 Playwright 里跑，不进任何生产入口。
 *
 * - 绕过界面以命令的形状调用协作命令入口、平台的团队路由与成员 RPC，拦截与注入失败（`e2e/`）；
 * - 夹具服务（`scripts/e2e-fixtures.mjs`）的客户端：角色账号、工作台、验证码；
 * - 用例断言要对照的常量与纯函数：角色与权限、功能权限表、路由、审计分类、停用说法、英文目录。
 *
 * 不经带着 `ADMIN_E2E_FIXTURES` 的 Playwright 配置引入时直接报错（夹具服务的地址在引入时读）。
 */
export { diffRecords } from './changes.js';
export { auditActionsOf, auditCategories } from './client/audit-text.js';
export { shortId } from './client/format.js';
export { localCopyItem } from './client/local-copy-item.js';
export { recordListSearch } from './client/record-filter.js';
export { deliveredSpaceRoutes, encodeSpaceId, workbenchHome, workbenchPath } from './client/space-directory.js';
export { testPointsKey, type TestWriteExpectation, type TestWriteResult } from './client/test-points.js';
export * from './e2e/api.testing.js';
export * from './e2e/commands.testing.js';
export * from './e2e/fixtures.testing.js';
export * from './e2e/members.testing.js';
export * from './e2e/team-commands.testing.js';
export * from './e2e/types.testing.js';
export { retiredTermsEn, retiredTermsZh, type RetiredTermHit } from './glossary.js';
export { conditionRefusals, type ConditionKey } from './merge-conditions.js';
export { collaborationEnglish } from './messages.js';
export {
  CollaborationError,
  errorStatus,
  memberActions,
  permissions,
  teamAccessScope,
  type Audit,
  type ChangeSet,
  type Command,
  type Commit,
  type DataRow,
  type Identity,
  type MemberAction,
  type Permission,
  type Records,
  type Resolution,
  type Stage,
  type Value
} from './model.js';
export { roleDescription, roleIds, roleLabel, rolePresets, type RoleId } from './roles.js';
export {
  satisfiesSpaceRequirement,
  spaceFeatureState,
  spaceFeatures,
  type SpaceFeature,
  type SpaceFeatureKey
} from './space-features.js';
