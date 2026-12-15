export * from './auth.js';
export type { CollaborationLabels } from './client/labels.js';
export * from './client/mount.js';
// 「我的修改」页（ADMIN-US-231）：协作界面按工作台路由 `/my-changes` 挂载；也可单独挂
export type { SyncActivity } from './client/activity-log.js';
export {
  mountMyChanges,
  myChangesPath,
  myChangesTabOf,
  type MyChangesAddress,
  type MyChangesController,
  type MyChangesOptions,
  type MyChangesTab,
  type MyChangesWorkbench
} from './client/my-changes.js';
// 「分支」页（ADMIN-US-253）：协作界面按工作台路由 `/branches` 挂载；也可单独挂
export { BranchManagement, type BranchesSource } from './client/branch-management.js';
export { mountBranches, type BranchesViewOptions } from './client/branches-view.js';
// 订单库与订单页（ADMIN-US-284、ADMIN-US-287）：三端的订单库工厂用 `orderDatabaseOptions()`，订单页组件挂 `mountOrderPage()`
export {
  OrderBook,
  overlayOrders,
  transitionTarget,
  type OrderBookState,
  type OrderPushSummary,
  type OrderView
} from './client/order-book.js';
export { orderCopies, unpushedOrders, type OrderCopy } from './client/order-copy.js';
export {
  ORDER_REMOTE_ADAPTER,
  orderDatabaseName,
  orderDatabaseOptions,
  type OrderDatabaseFactory
} from './client/order-database.js';
export {
  AdminOrder,
  AdminOrderItem,
  AdminOrderOperation,
  ORDER_ENTITIES,
  ORDER_MODEL
} from './client/order-entities.js';
export { mountOrderPage, type OrderPageOptions, type OrderPageWorkbench } from './client/order-view.js';
export { createPageSlot } from './client/page-slot.js';
// 工作台路由（ADMIN-US-237）：三端工作台布局把地址交给协作界面
export { SpaceRouteBridge } from './client/space-route.js';
export {
  TEAM_GRANTS_ADAPTER,
  teamDatabaseName,
  teamDatabaseOptions,
  type TeamDatabaseFactory,
  type TeamDatabaseOpenOptions,
  type TeamScope,
  type TeamSearchStatus
} from './client/team-database.js';
// 工作台的概览、搜索与命令面板（ADMIN-US-247）：概览与搜索页由协作界面按工作台路由挂载；命令面板的数据记录来源由工作台布局登记
export {
  mountWorkbenchDashboard,
  type WorkbenchDashboardData,
  type WorkbenchDashboardOptions
} from './client/workbench-dashboard.js';
export {
  entityPagePath,
  pendingReviewCount,
  visibleWorkbenchEntities,
  type WorkbenchEntity,
  type WorkbenchEntityVisibility
} from './client/workbench-overview.js';
export type { WorkbenchPageSettings } from './client/workbench-pages.js';
export {
  bindWorkbenchRecordSource,
  workbenchRecordSource,
  workbenchSearchEngine,
  type WorkbenchPaletteItem,
  type WorkbenchRecordSource
} from './client/workbench-palette.js';
export {
  mountWorkbenchSearch,
  type SearchHit,
  type SearchPhase,
  type WorkbenchSearchAvailability,
  type WorkbenchSearchEngine,
  type WorkbenchSearchHandle,
  type WorkbenchSearchOptions
} from './client/workbench-search.js';
export * from './model.js';
// 主干保护的三档（ADMIN-US-243）：档位由阶段配置推导，可信初始化、邀请的默认角色与一步送审都用这两个函数
export { protectionOf, stagesFor, type ProtectionLevel } from './protection.js';
// 同步工作台内核（ADMIN-US-227）：三端绑定与顶栏同步组从这里取状态与命令
export type { AttentionItem } from './client/attention.js';
// 顶栏通知铃铛（ADMIN-US-265）：经通知槽位挂载
export {
  mountNotifications,
  noticeDestination,
  notificationFilters,
  type NoticeDestination,
  type NotificationBellOptions,
  type NotificationFilter
} from './client/notification-bell.js';
// 顶栏分支芯片（ADMIN-US-249）：经同步组槽位挂载
export { describe as describeBranch, mountBranchChip, type BranchChipOptions } from './client/branch-chip.js';
export { mountPresence, type PresenceOptions } from './client/presence-menu.js';
export {
  mountSyncGroup,
  showsSyncRoundResult,
  syncActionName,
  syncActionReason,
  type MobileSignal,
  type SyncGroupOptions,
  type SyncGroupSource
} from './client/sync-group.js';
export { mountSyncStatus, syncStatusText, type SyncStatusOptions } from './client/sync-status.js';
// 路由的门（ADMIN-US-242）：三端的门组件在内容区挂无权访问页与「还没取到授权」的常驻说明
export { mountSpaceGate, type SpaceGateOptions, type SpaceGateView } from './client/space-gate.js';
export {
  syncDisabledReason,
  syncReasonCodes,
  type SyncCommand,
  type SyncDisabledReason,
  type SyncReasonCommand
} from './client/sync-reasons.js';
// 主动作（ADMIN-US-262）：判定表与它的五种动作；入口的说法与执行，三端读 `useSyncWorkbench().mainAction`
export type { BranchUpdateResult, UpdatePlan, UpdateProblem } from './client/branch-update.js';
export { hintIds, type FirstPushNext, type HintId, type SyncHint } from './client/hints.js';
export { mainActionLabels, mountMainAction, runMainAction, type MainActionOptions } from './client/main-action.js';
export type { SubmitOutcome } from './client/submit-command.js';
export {
  SyncWorkbench,
  defaultSyncWorkbench,
  spaceAccessCommandKeys,
  spaceAccessKeys,
  spaceAccessOf,
  syncActionOf,
  syncWorkbench,
  syncWorkbenchCommandKeys,
  syncWorkbenchKeys,
  type PushDialogOpener,
  type SpaceAccessState,
  type SyncAction,
  type SyncBranch,
  type SyncLanding,
  type SyncMainAction,
  type SyncPullDetail,
  type SyncPulledVersion,
  type SyncPushOutcome,
  type SyncPushRequest,
  type SyncRoundResult,
  type SyncSpace,
  type SyncWorkbenchDependencies,
  type SyncWorkbenchState
} from './client/sync-workbench.js';
export { roleIds, roleLabel, roleOf, rolePresets, type Role, type RoleId } from './roles.js';
export { mainActionKinds, mainActionOf, type MainActionKind } from './submission.js';
