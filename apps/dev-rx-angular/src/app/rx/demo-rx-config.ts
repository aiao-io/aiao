import { AiaoRx, AiaoRxOptions, EntityType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite, SqliteOptions } from '@aiao/rx-adapter-sqlite-wasm';
import { i18nEntities } from '@aiao/rx-i18n';
import { aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
import { SqliteGraphRepository } from '@aiao/rx-plugin-graph/sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { aiaoRxPluginWorkspace } from '@aiao/rx-plugin-workspace';
import { EncryptedUser } from '@aiao/rx-test/encrypted';
import { ENTITIES } from '@aiao/rx-test/entities';
import { ENTITIES as shop_entities } from '@aiao/rx-test/shop';
import { cloneEntityClasses } from '@aiao/rx/testing';
import { GRAPH_REPOSITORY_NAME, withSqliteWasmRepository } from './sqlite-wasm-repositories';

// dev 应用与失败现场的第二连接、导入入口共用这一份配置：归档的结构指纹由实体列表算出，
// `connect()` 在既有库上还会校验库里记过迁移的系统能力，两边配置一漂，归档就导不回来。

/** demo 的全部实体：通用测试实体 + 商城实体 + 加密实体。 */
export const DEMO_ENTITIES: readonly EntityType[] = [...ENTITIES, ...shop_entities, EncryptedUser, ...i18nEntities()];

/** demo 搜索插件配置。 */
export const SEARCH_PLUGIN_CONFIG = { debounce: 300, pageSize: 20, snippetLength: 64 } as const;

/** demo 的 AiaoRx adapter 名。 */
export const DEMO_ADAPTER_NAME = 'sqlite-wasm' as const;

/**
 * wa-sqlite 的 wasm 地址：OPFS 用同步构建，IDB 用 async 构建。
 *
 * @param baseHref - 应用的 `APP_BASE_HREF`
 * @param vfs - 存储后端
 * @returns wasm 文件 URL
 */
export function getSqliteWasmUrl(baseHref: string, vfs: 'opfs' | 'idb'): string {
  return vfs === 'opfs' ? `${baseHref}sqlite-wasm/wa-sqlite.wasm` : `${baseHref}sqlite-wasm/wa-sqlite-async.wasm`;
}

/**
 * demo 的 AiaoRx 构造参数。
 *
 * @param dbName - 原始库名（AiaoRx 自己追加 `@<后缀>`）
 * @param entities - 实体列表；同一页面里的第二个实例要传克隆的实体类
 * @returns 构造参数
 */
export function demoAiaoRxOptions(dbName: string, entities: readonly EntityType[] = DEMO_ENTITIES): AiaoRxOptions {
  return {
    dbName,
    context: { userId: 'userId' },
    entities: [...entities],
    sync: {
      local: {
        adapter: DEMO_ADAPTER_NAME
      },
      type: SyncType.None
    }
  };
}

/**
 * 给 demo 的 AiaoRx 实例装上插件链与 `sqlite-wasm` adapter。
 *
 * @param rx - 尚未 `init()` 的实例
 * @param createOptions - adapter 首次被取用时调用，返回存储参数（graph 仓库由这里注入）
 * @returns 同一个实例
 */
export function useDemoPlugins(rx: AiaoRx, createOptions: () => Promise<SqliteOptions>): AiaoRx {
  rx.use(aiaoRxPluginGraph)
    .use(aiaoRxPluginHistory)
    .use(aiaoRxPluginStorage)
    .use(aiaoRxPluginTree)
    .use(aiaoRxPluginWorkspace)
    // 只装不手动启用：`workingTree.enable()` 是数据库级的一次性开关（v1 无 `disable()`），
    // 按在这里等于替所有 demo 页做了这个决定。空库由启动时的 `enableIfEmpty()` 自动启用
    // （见 setup 里 `rx.init()` 之后那一行）；有内容的库保持未启用，启用走 /working-tree 面板的显式点击。
    .use(aiaoRxPluginWorkingTree)
    .adapter(
      DEMO_ADAPTER_NAME,
      async db =>
        new AiaoRxAdapterSqlite(
          db,
          withSqliteWasmRepository(await createOptions(), GRAPH_REPOSITORY_NAME, SqliteGraphRepository)
        )
    );
  rx.use(aiaoRxPluginSearch, SEARCH_PLUGIN_CONFIG);
  return rx;
}

/**
 * 主线程 IDB 存储参数：不设 worker，`backup()` / `restore()` 只在这种连接上可用（US-217）。
 *
 * @param baseHref - 应用的 `APP_BASE_HREF`
 * @returns 存储参数
 */
export function mainThreadIdbOptions(baseHref: string): SqliteOptions {
  return { vfs: 'idb', wasmUrl: getSqliteWasmUrl(baseHref, 'idb') };
}

/**
 * 同一页面里与 dev 应用同配置的第二个 AiaoRx 实例，走主线程 IDB 连接。
 *
 * @remarks
 * 实体类是模块单例，一个类只能绑定一个 AiaoRx 实例，所以这里用克隆的实体类；`multiInstance: false`
 * 不与主实例互发跨标签页事件。返回的实例已 `init()`，尚未 `connect()`：失败现场归档在 `connect()` 后
 * 调 `backup()`，导入在 `connect()` 前调 `restore()`。用完由调用方 `destroy()`。
 *
 * @param dbName - 原始库名
 * @param baseHref - 应用的 `APP_BASE_HREF`
 * @returns 已初始化的实例
 */
export function createMainThreadIdbAiaoRx(dbName: string, baseHref: string): AiaoRx {
  const rx = new AiaoRx({
    ...demoAiaoRxOptions(dbName, cloneEntityClasses([...DEMO_ENTITIES])),
    multiInstance: false
  });
  useDemoPlugins(rx, async () => mainThreadIdbOptions(baseHref));
  rx.init();
  return rx;
}
