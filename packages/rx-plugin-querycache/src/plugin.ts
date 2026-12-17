/**
 * @fileoverview AiaoRx QueryCache 插件
 * `SyncType.QueryCache` 的读引擎入口：把引擎工厂注册进核心开的运行期槽。
 *
 * @module rx-plugin-querycache
 */

import { AiaoRx, AiaoRxPluginBase, IAiaoRxPlugin, Plugin } from '@aiao/rx';
import type { LifecycleScope } from '@aiao/utils';
import { AiaoRxQueryCacheEngineFactory } from './query-cache-engine.factory.js';

/** 本插件当前不接受任何选项 */
export type AiaoRxPluginQueryCacheOptions = object;

/**
 * QueryCache 读引擎插件。
 *
 * @remarks
 * **不声明 `inject`**：注册工厂是纯动作，不需要任何适配器就绪。声明了依赖反而会让安装
 * 排到 `connect()` 的启动护栏之后 —— 那道护栏专门检查「声明了 QueryCache 却没装引擎」，
 * 装得太晚就变成误报。
 */
export class AiaoRxPluginQueryCache extends AiaoRxPluginBase implements IAiaoRxPlugin {
  readonly lifecycle = 'scoped' as const;
  name: Uncapitalize<string> = 'queryCache';

  install(scope: LifecycleScope) {
    // 传 scope：断开连接时这条注册跟着一起撤销，不留一个指向已拆纪元的引擎。
    this.rx.queryCacheEngine(new AiaoRxQueryCacheEngineFactory(), scope);
  }
}

// 这里**不做** `declare module '@aiao/rx'` 增强。history / sync 增强 `AiaoRx` 是因为它们真的
// `Object.defineProperty` 挂了实例槽位；本插件只往引擎槽里塞一个工厂，`rx` 上不多一个属性。
// 声明一个没人赋值的 `queryCache`，换来的是 `rx.queryCache.name` 编译通过、运行时炸在
// `undefined` —— 类型说了一句实现不打算兑现的话。要拿实例走 `getPlugins('queryCache')`。

/**
 * QueryCache 读引擎插件工厂。
 *
 * @param db - 宿主实例
 *
 * @example
 * ```ts
 * import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';
 *
 * rx.use(aiaoRxPluginQueryCache);
 * ```
 */
export const aiaoRxPluginQueryCache: Plugin<AiaoRxPluginQueryCacheOptions> = (db: AiaoRx) =>
  new AiaoRxPluginQueryCache(db);
