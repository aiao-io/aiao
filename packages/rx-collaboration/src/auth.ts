/**
 * 全局认证的轻量入口（`@aiao/rx-collaboration/auth`）：全局登录会话、登录页、顶栏账号菜单与回跳地址校验。
 * 三端应用的外壳（路由守卫、顶栏）在首屏就要用到它们，从这里导入不会把团队协作的其余代码带进首屏。
 */
export { followSessionAccount, type AccountFollowHandlers, type FollowedSession } from './client/account-follow.js';
export { mountAccount, type AccountMenuLink, type AccountMenuOptions } from './client/account-menu.js';
export {
  appLocalData,
  registerAppLocalData,
  type AppLocalCopy,
  type AppLocalData,
  type AppLocalDataTexts
} from './client/app-local-data.js';
export { isCurrentAddress, routerPath, setBasePath, siteHref } from './client/base-path.js';
export { carriesInvitation } from './client/invitation-link.js';
export { mountLogin, type LoginPageOptions } from './client/login-page.js';
export { loginUrl } from './client/login-url.js';
export { mountPushableBadge, type PushableBadgeModule, type PushableBadgeOptions } from './client/pushable-badge.js';
export {
  recordFilterParam,
  recordFilterParamLimit,
  recordIdsFilter,
  recordListOf,
  recordListParam,
  recordListSearch,
  showAllSearch,
  type QueryParams,
  type RecordIdsFilter,
  type RecordListState
} from './client/record-filter.js';
export {
  AuthSession,
  authSession,
  registerAuthSession,
  type AuthConfig,
  type AuthSessionOptions,
  type MessageTone
} from './client/session.js';
export {
  ShellLocationSignal,
  locationGrants,
  shellLocation,
  showsSyncGroup,
  type ShellLocation
} from './client/shell-location.js';
export {
  closeRemovedBackupTabs,
  closeSpaceTabs,
  decodeSpaceId,
  deliveredSpaceRoutes,
  encodeSpaceId,
  filterSpaceMenu,
  isWorkbenchPath,
  legacyWorkbenchPath,
  pickWorkbench,
  retiredSpaceRoutes,
  sameSpace,
  spaceEntityMenuPrefix,
  spaceMenuGroupLabels,
  spaceMenuVisible,
  spaceRouteGate,
  spaceRouteOf,
  spaceRoutes,
  spaceTabKey,
  validateWorkbenchPages,
  workbenchHome,
  workbenchPath,
  type RetiredSpaceRoute,
  type SpaceKey,
  type SpaceMenuGroup,
  type SpaceMenuNode,
  type SpaceRoute,
  type SpaceRouteLocation,
  type SpaceSection,
  type SpaceTabs,
  type WorkbenchPageEntry
} from './client/space-directory.js';
export { spaceEmptyState, type SpaceEmptyState } from './client/space-empty-state.js';
// 功能权限表（ADMIN-US-242）：外壳的侧栏、三端的门与实体页的只读说明经它判定；纯数据与纯函数，不带协作的其余代码进首屏
export {
  canLeaveSpace,
  registerSpaceLeaveGuard,
  registerSpaceUnsavedSink,
  reportSpaceUnsaved,
  type SpaceLeaveGuard,
  type SpaceUnsavedSink
} from './client/space-leave.js';
export {
  mountBranchSlot,
  mountNotificationsSlot,
  mountPresenceSlot,
  mountStatusSlot,
  mountSyncSlot,
  type SyncSlotModule,
  type SyncSlotOptions
} from './client/sync-slot.js';
// 应用自己的词条（页面与登记的本机数据用 `tx()` 显示的文案）
export { registerMessages } from './client/translate.js';
export { mountWorkbenchUnreachable, type WorkbenchUnreachableOptions } from './client/workbench-unreachable.js';
// 注册实体进提交通道的启动期校验（ADMIN-US-246）：三端经 validateWorkbenchDeclarations() 调用，错误类型供测试与错误页识别
export { WorkbenchEntityError, type ChannelEntityProblem, type ChannelEntityReason } from './channel-entities.js';
export { invitationsEnabled, setInvitationsEnabled } from './invitations-switch.js';
// 宿主自己的 `loadConfig` 用它报告服务暂不可用（见 AuthSessionOptions.loadConfig）
export { CollaborationError } from './model.js';
export { roleIds, roleLabel, rolePresets, type Role, type RoleId } from './roles.js';
export {
  noSpaceAccess,
  requiredRoles,
  spaceAccessMismatches,
  spaceFeature,
  spaceFeatureState,
  spaceFeatures,
  spaceGate,
  unknownGrants,
  validateSpaceAccess,
  validateWorkbenchDeclarations,
  type SpaceAccessDeclarations,
  type SpaceAccessEntry,
  type SpaceAccessTargets,
  type SpaceFeature,
  type SpaceFeatureKey,
  type SpaceFeatureReason,
  type SpaceFeatureState,
  type SpaceGate,
  type SpaceGateAccess,
  type SpaceGrants
} from './space-features.js';

/**
 * 登录之后回到哪里：只接受本站的绝对路径（以 `/` 开头），其余一律回首页，防止 `redirect` 参数被用来跳到别的站点。
 * 浏览器解析时会删掉制表符和换行，首个斜杠后跳过这些字符再判断是否为 `//` 或 `/\`。
 * @param value 登录页地址里的 `redirect` 参数。
 */
export function redirectTarget(value: string | null | undefined): string {
  if (!value?.startsWith('/') || /^\/[\t\n\r]*[/\\]/.test(value)) return '/';
  return value;
}
