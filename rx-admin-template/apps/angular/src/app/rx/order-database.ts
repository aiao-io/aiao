import { AiaoRx, type AiaoRxIdentity } from '@aiao/rx';
import type { SqliteOptions } from '@aiao/rx-adapter-sqlite-wasm';
import { orderDatabaseOptions } from '@aiao/rx-admin-template-orders';
import type { TeamScope } from '@aiao/rx-collaboration';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { appConfig } from '../app-config';

/**
 * 订单库工厂（ADMIN-US-284）：按「用户 × 团队 × 应用」创建一个尚未初始化的订单库，交给协作包打开（订单页的 `mountOrderPage()`）。
 *
 * @remarks
 * 配置由协作包的 `orderDatabaseOptions()` 生成，约定见协作包的 `OrderDatabaseFactory`（三端这个文件的约定逐条相同）：
 * - 库名以本应用的库名为前缀、与工作台副本分开（`<前缀>-o-<散列>`），订单不进工作台副本，切换分支不影响它；
 * - 库按交给它的身份绑定，换了账号就打不开别人的订单库；库级作用域是这个工作台；
 * - 订单与订单项是只拉取的只读副本（全量同步、只许系统写），订单操作只存本地、记下要 `edit`；
 * - 装 history 与 sync 插件（拉取与待拉取数），本地适配器与工作台副本相同（sqlite-wasm，主线程 + IndexedDB）。
 *   远端由协作包以全局会话的同一个 Supabase 客户端登记，这里不登记，也不调用 `init()` / `connect()`。
 *
 * @param scope - 用户 × 团队 × 应用。
 * @param identity - 本机库的身份：后端标识取自全局会话，主体是 `scope.userId`。
 * @returns 尚未初始化的订单库。
 */
export function createOrderDatabase(scope: TeamScope, identity: AiaoRxIdentity): AiaoRx {
  const database = new AiaoRx(orderDatabaseOptions(appConfig.dbName, scope, identity, 'sqlite-wasm'));
  database.use(aiaoRxPluginHistory);
  database.use(aiaoRxPluginSync);
  return database.adapter('sqlite-wasm', async db => {
    const { AiaoRxAdapterSqlite } = await import('@aiao/rx-adapter-sqlite-wasm');
    const options: SqliteOptions = {
      // 主线程 + IndexedDB，与工作台副本相同
      vfs: 'idb',
      // Angular 构建方式的必要差异（同 `team-database.ts`）：wasm 由构建拷到站点根的 sqlite-wasm/，显式指向该地址
      wasmUrl: new URL('sqlite-wasm/wa-sqlite-async.wasm', document.baseURI).href
    };
    return new AiaoRxAdapterSqlite(db, options);
  });
}
