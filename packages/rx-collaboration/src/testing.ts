/**
 * 只给测试用的子入口 `@aiao/rx-collaboration/testing`：三端应用的验证与契约用例从这里取团队库的 Node 夹具
 * 与打开团队库的例程，不进任何生产入口。
 */
export { openTeamDatabase, type TeamDatabase } from './client/team-database.js';
export { grantsSession, pgliteTeamFactory, teamIdentity } from './client/team-fixture.testing.js';
/** Node 里能跑的本地适配器（PGlite）：验证用例给本机库换用，应用不直接依赖它。 */
export { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
/** 三端同名绑定的契约断言（ADMIN-US-227 AC#5）：三端的绑定单测调用它。 */
export {
  assertSpaceAccessBinding,
  assertSyncWorkbenchBinding,
  installSpaceAccessFixture,
  installSpaceAccessSwitch,
  spaceAccessFixtures,
  type BindingUnderTest,
  type SpaceAccessSwitch
} from './client/sync-workbench-contract.testing.js';
export { resetSyncWorkbenches } from './client/sync-workbench.js';
/** 顶栏同步组的 testid 契约用例（ADMIN-US-227 AC#6）：内置同步组与三端替换示例跑同一份。 */
export {
  assertSyncGroupContract,
  installSyncGroupFixture,
  type SyncGroupFixture,
  type SyncGroupFixtureState,
  type SyncGroupUnderTest
} from './client/sync-group.testing.js';
export { installSyncWorkbench, type SyncWorkbenchView } from './client/sync-workbench.js';
/** 三端工作台菜单的契约断言（ADMIN-US-242 AC#7、AC#8）：三端的 workbench-menu 单测调用它。 */
export {
  assertSpaceMenuContract,
  expectedSpaceMenuIds,
  spaceMenuFixtures,
  type SpaceMenuLike
} from './client/space-menu-contract.testing.js';
/** 数据模式清单的生成与门禁（ADMIN-US-246）：三端的一致性用例（`schema-manifest.spec.ts`）按注册清单生成清单并对照指纹表。 */
export { channelManifest } from './channel-entities.js';
export {
  checkSchemaManifest,
  parseSchemaLock,
  schemaFingerprint,
  type SchemaLock,
  type SchemaLockEntry
} from './schema-lock.js';
/** 应用自己的页面的单测：给 `@aiao/rx-collaboration/page` 的控件装一个 happy-dom 窗口，以及切换分支等动作被拦下时把焦点交回表单。 */
export { focusOpenForm } from './client/space-leave.js';
export { disposeUiSdkDom, installUiSdkDom } from './client/ui-sdk-dom.testing.js';
/** 停用说法的核对（ADMIN-US-228）：应用自己的词条与协作包的词条同一套用词。 */
export { retiredTermsEn, retiredTermsZh, wordingHits } from './glossary.js';
