import { deepFreeze, isPromise, type LifecycleScope } from '@aiao/utils';
import { topologicalPluginOrder, type PluginNameIndex } from './plugin/dependency-graph.js';
import type { PluginDependencyScheduler } from './plugin/dependency-scheduler.js';
import type { IAiaoRxPlugin, Plugin } from './rx-plugin.js';
import type { AiaoRxConfig, IRepositoryConfig } from './rx.types.js';
import { LIVE_BEHAVIOUR_CONFIG_KEYS } from './rx.types.js';

/**
 * 插件生命周期宿主：在 AiaoRx 类体内构造，把 `#` 字段以普通属性交给本模块。
 *
 * `connection` 是类持有的可变盒子，本模块对 `scope` / `release` 的赋值会写回类字段。
 */
export interface PluginLifecycleHost {
  readonly rxInitialized: boolean;
  readonly shuttingDown: boolean;
  readonly pluginMap: Map<Plugin, IAiaoRxPlugin>;
  readonly pluginByName: PluginNameIndex;
  readonly scheduler: PluginDependencyScheduler;
  readonly bootstrappingConnects: number;
  readonly connectedAdapters: Set<string>;
  readonly pluginScopes: Map<IAiaoRxPlugin, LifecycleScope>;
  readonly connection: { scope?: LifecycleScope; release?: Promise<void> };
  readonly config: AiaoRxConfig;
  readonly repositoryConfigMap: Map<string, IRepositoryConfig>;
  ensureConnectionScope(): LifecycleScope;
}

/**
 * 登记全部插件后只对齐一趟。
 *
 * 首行守卫与 {@link installOnePlugin} 是同一条判据的两份拷贝：批量入口有意不走单个入口。
 */
export function installPlugin(host: PluginLifecycleHost): void {
  if (!host.rxInitialized || host.shuttingDown) return;
  for (const plugin of host.pluginMap.values()) host.scheduler.register(plugin);
  host.scheduler.reconcile();
  reportUnsatisfiedPlugins(host);
}

/**
 * 依赖来源尘埃落定之后，把始终没装上的插件点名一次。
 *
 * 两个条件缺一不可：`bootstrappingConnects === 0` 且已有适配器连上。
 *
 * @remarks
 * **已知噪声**：顺序 `await connect('local'); await connect('remote')` 会在第一条落地时
 * 结算一次，此刻只有 `local` 的插件在场，依赖 `remote` 侧插件的那些会被点名一次
 * （warn-once，第二条落地后不再重复）。`#bootstrapping_connects` 只挡得住**并行**
 * connect（`Promise.all([connect('local'), connect('remote')])`）。
 *
 * 这是刻意留着的：US-015 AC#11 的契约就是「每次 connect 落地就结算一次未满足依赖」，
 * 对应不变量 INV-5「未满足不静默」。评审提过一条改法——闸门换成「全部已注册适配器
 * 都连上才结算」——实测**不可行**：`connectedAdapters.size === 已注册数` 这条判据下，
 * 只要有一个适配器注册了却永不连接（完全合法的用法），闸门就再也不会开，
 * 于是**所有**未满足依赖永久静默，INV-5 直接失效；连与适配器无关的 AC#15
 * （依赖的插件名根本不存在）也会一并被静音。同理，任何「等等看」的延迟结算都分不出
 * 「顺序 connect 的下一条还没发出」与「再也不会有下一条」——这两种状态在同步点上同形。
 *
 * 于是取舍是：宁可让顺序 connect 多一条 warn，也不让真正的未满足依赖变哑。
 * 调用方要消掉这条噪声，就把多个 connect 并到一起发（`Promise.all`），
 * `#bootstrapping_connects` 会把结算压到最后一条落地之后。
 */
export function reportUnsatisfiedPlugins(host: PluginLifecycleHost): void {
  if (host.bootstrappingConnects > 0 || host.connectedAdapters.size === 0) return;
  host.scheduler.reportUnsatisfied();
}

/**
 * 把单个插件交给调度器，并立刻对齐一次当前依赖状态。
 *
 * 守卫与 {@link installPlugin} 故意重复：漏掉任一入口会把停机窗口内的 connect 重装进新纪元。
 */
export function installOnePlugin(host: PluginLifecycleHost, plugin: IAiaoRxPlugin): void {
  if (!host.rxInitialized || host.shuttingDown) return;
  host.scheduler.register(plugin);
  host.scheduler.reconcile();
  reportUnsatisfiedPlugins(host);
}

/**
 * 执行 `plugin.install(scope)`。失败只记日志并重抛，不自行释放作用域。
 */
export async function trackPluginInstall(
  host: PluginLifecycleHost,
  plugin: IAiaoRxPlugin,
  scope: LifecycleScope
): Promise<void> {
  const pendingRelease = host.connection.release;
  if (pendingRelease !== undefined) await pendingRelease;
  if (host.pluginScopes.get(plugin) !== scope) return;
  try {
    const result = plugin.install(scope);
    if (isPromise(result)) await result;
  } catch (err) {
    console.error(`[AiaoRX] Plugin '${plugin.name}' install failed:`, err);
    throw err;
  }
}

/** 从连接纪元作用域上派生一个插件激活作用域，并登记。 */
export function createPluginScope(host: PluginLifecycleHost, plugin: IAiaoRxPlugin): LifecycleScope {
  const scope = host.ensureConnectionScope().child(`plugin:${plugin.name}`);
  host.pluginScopes.set(plugin, scope);
  return scope;
}

/**
 * 释放一次插件激活作用域并注销登记。
 *
 * 按 `(plugin, scope)` 身份守卫；清理错误只记日志。
 */
export async function discardPluginScope(
  host: PluginLifecycleHost,
  plugin: IAiaoRxPlugin,
  scope: LifecycleScope
): Promise<void> {
  if (host.pluginScopes.get(plugin) === scope) host.pluginScopes.delete(plugin);
  try {
    await scope.dispose();
  } catch (err) {
    console.error(`[AiaoRX] Plugin '${plugin.name}' scope cleanup failed:`, err);
  }
}

/**
 * 释放并置空连接纪元作用域。
 *
 * 置空是同步的，dispose 是异步的。结算后按身份清掉自己那一份释放 Promise。
 */
export function releaseConnectionScope(host: PluginLifecycleHost): Promise<void> {
  const scope = host.connection.scope;
  host.connection.scope = undefined;
  host.pluginScopes.clear();
  if (scope === undefined) return Promise.resolve();
  const release = scope.dispose().catch((error: unknown) => {
    console.error('[AiaoRX] Connection scope dispose failed:', error);
  });
  host.connection.release = release;
  void release.then(() => {
    if (host.connection.release === release) host.connection.release = undefined;
  });
  return release;
}

/** 纪元结束时复位调度记录。 */
export function resetPluginScheduling(host: PluginLifecycleHost): void {
  host.scheduler.reset();
}

/** 撤销一次 repository 注册，按配置对象身份守卫。 */
export function unregisterRepository(
  host: PluginLifecycleHost,
  repositoryName: string,
  config: IRepositoryConfig
): void {
  if (host.repositoryConfigMap.get(repositoryName) !== config) return;
  host.repositoryConfigMap.delete(repositoryName);
}

/**
 * 表就绪后等待插件安装。
 *
 * 只等已经开工的那些；补装那一步会不会真的装，由 {@link installPlugin} 判。
 */
export async function awaitPluginInstalls(host: PluginLifecycleHost): Promise<void> {
  installPlugin(host);
  const pending = new Set(host.scheduler.startedInstalls());
  await host.scheduler.settle();
  for (const install of host.scheduler.startedInstalls()) pending.add(install);
  const results = await Promise.allSettled(pending);
  const failure = results.find(result => result.status === 'rejected');
  if (failure !== undefined) throw failure.reason;
}

/**
 * 冻结配置：顶层 `Object.freeze`，声明式子树深冻结，
 * {@link LIVE_BEHAVIOUR_CONFIG_KEYS} 列出的字段整棵跳过。
 */
export function freezeConfig(host: PluginLifecycleHost): void {
  const config = host.config as unknown as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(config)) {
    if (LIVE_BEHAVIOUR_CONFIG_KEYS.has(key)) continue;
    const value = config[key];
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) continue;
    deepFreeze(value);
  }
  Object.freeze(host.config);
}

/**
 * 逆拓扑序串行拆卸所有插件：先释放插件作用域，未迁移的再补一次 `destroy()`。
 *
 * 不短路：任一插件抛错只记日志，后面的插件照拆。
 *
 * @remarks
 * 两条排序规则有优先级：**依赖边优先，其余回落到逆插入序**。依赖方的撤销条目多半还在用
 * 提供方 `install()` 建起来的东西，提供方先拆会让它们跑在废墟上（INV-7）。
 * 没有任何 `plugin:*` 声明时 {@link topologicalPluginOrder} 逐项等于插入序，这里就是
 * US-014 的逆插入序，工作区行为一字不变；一旦有依赖边跨链交错，「互不依赖的一律按逆插入序」
 * 会与依赖边成环而不可满足，此时取字典序最小的拓扑序，理由见
 * {@link topologicalPluginOrder} 的 `@remarks`。
 *
 * `destroy()` 只发给**本纪元发起过安装**的 legacy 插件。依赖始终没就绪的插件从未
 * `install()` 过，对它调 `destroy()` 是一次无配对的拆卸 —— legacy 插件的 `destroy()`
 * 普遍直接读 `install()` 里建起来的字段，拿到 `undefined` 就抛 `TypeError`，再被本循环
 * 吞成一行日志。判据取「发起过」而非「装成了」：安装抛在半路的插件也可能留下一半状态
 * （见 {@link PluginDependencyScheduler.everInstalled}）。
 */
export async function destroyPlugin(host: PluginLifecycleHost): Promise<void> {
  for (const plugin of [...topologicalPluginOrder(host.pluginMap.values(), host.pluginByName)].reverse()) {
    const scope = host.pluginScopes.get(plugin);
    host.pluginScopes.delete(plugin);
    try {
      await scope?.dispose();
    } catch (err) {
      console.error(`[AiaoRX] Plugin '${plugin.name}' scope dispose failed:`, err);
    }
    if (plugin.lifecycle === 'scoped' || !host.scheduler.everInstalled(plugin)) continue;
    try {
      await plugin.destroy?.();
    } catch (err) {
      console.error(`[AiaoRX] Plugin '${plugin.name}' destroy failed:`, err);
    }
  }
}
