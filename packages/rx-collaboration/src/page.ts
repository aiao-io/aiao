/**
 * 写应用页面的入口（`@aiao/rx-collaboration/page`）：应用登记进工作台的自定义页面用与协作界面相同的控件、文案翻译与授权判定，
 * 另开本机库时用与工作台副本相同的作用域、库名与锁。由页面按需加载，不进首屏。
 */
export {
  alert,
  button,
  element,
  showToned,
  toned,
  workbenchToasts,
  type AlertTone,
  type ButtonOptions,
  type ButtonTone
} from './client/elements.js';
export { dateTime } from './client/format.js';
export { icon, type IconName } from './client/icons.js';
export { createPageSlot, pageStatusSlot } from './client/page-slot.js';
export { markUnsavedInput, reportSpaceUnsaved } from './client/space-leave.js';
export { openLockName, spaceKey, type SpaceLocks } from './client/space-lock.js';
export type { LedgerStorage, SpaceScope } from './client/task-ledger.js';
export { teamDatabaseName, type TeamGrantsSession, type TeamScope } from './client/team-database.js';
export { tx, useTranslation, type Translate } from './client/translate.js';
export { CollaborationError, demand, permissions, teamAccessScope, type Permission } from './model.js';
export { appFeatureState, snapshotGrants, type AppFeature, type SpaceFeatureState } from './space-features.js';
