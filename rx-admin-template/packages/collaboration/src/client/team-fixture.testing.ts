import { AiaoRx, type AiaoRxIdentity, type EntityType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { join } from 'node:path';
import { teamDatabaseOptions, type TeamScope } from './team-database.js';

/**
 * 团队库的 Node 测试夹具（不含任何业务实体）：PGlite 团队库工厂，连同团队库身份与授权来源的桩会话（`team-session.testing.ts`，浏览器用例
 * 直接从那里取）。协作包自己的单测与三端应用的验证用例（ADMIN-US-226 V1）共用，后者经只给测试用的子入口
 * `@rx-admin-template/collaboration/testing` 取用。
 */
export { grantsSession, teamIdentity } from './team-session.testing.js';

/**
 * Node 里的团队库工厂（PGlite）：与三端应用的工厂同一份约定（{@link teamDatabaseOptions}）——尚未初始化、库名按作用域、
 * 按给定的身份绑定、`context.userId` 是真实用户、库级作用域与授权来源、实体是只存本地的克隆，装 history 插件，
 * working-tree 与授权来源的适配器由协作包装。sqlite-wasm 只在浏览器里跑，落库形态的差异由 e2e 覆盖。
 * @param directory 给出时库落在这个目录下（同一作用域重开读到同一份数据，模拟浏览器刷新），否则是内存库。
 */
export function pgliteTeamFactory(entities: readonly EntityType[], directory?: string) {
  const prefix = `test-${Math.random().toString(36).slice(2)}`;
  return (scope: TeamScope, identity: AiaoRxIdentity): AiaoRx => {
    const database = new AiaoRx(teamDatabaseOptions(prefix, scope, identity, entities, 'pglite'));
    const dbName = database.config.dbName;
    const options =
      directory === undefined ?
        { store: 'memory' as const }
      : { dataDir: join(directory, dbName.replaceAll(':', '_')) };
    return database.use(aiaoRxPluginHistory).adapter('pglite', async db => new AiaoRxAdapterPGlite(db, options));
  };
}
