import type { LifecycleScope } from '@aiao/utils';
import { AiaoRx } from './AiaoRx.js';
import type { AiaoRxSystemContribution } from './rx-plugin-system.js';
import type { WorktreeTableSet } from './system/worktree-table-set.js';
import type { TransactionExecutor } from './transaction/transaction-executor.interface.js';

/**
 * 插件对可写检出位那套表的贡献（US-314 B2.5）。
 *
 * @remarks
 * 插件在业务表上建了附属对象（全文索引这类）时，每套可写检出位的影子表也要有一份，否则挂上检出位就查不到。
 * 由建表集的一方经 {@link AiaoRx.notifyWorktreeTableSetCreated} 在同一笔事务里调。
 */
export interface WorktreeTableSetHooks {
  /**
   * 一套可写检出位的表刚建好、播完种，还在建它的那笔事务里。
   *
   * @param executor - 建表的那笔事务；在它上面建附属对象，抛错整笔回滚
   * @param tableSet - 刚建好的那套表。执行器的 `tableSet` 是发起事务的实例挂的那套（通常是主表集），不是它
   */
  created(executor: TransactionExecutor, tableSet: WorktreeTableSet): Promise<void>;

  /**
   * 本插件在这套表上建的附属对象长什么样（US-314 B2.6），并进检出位的指纹。
   *
   * @param tableSet - 那套表；只看它的成员，不看后缀
   * @returns 任意字符串：附属对象的形状变了它就得变（全文索引的分词版本、建了索引的实体与字段这类）
   *
   * @remarks
   * 检出位挂上时指纹不符就整套重建，{@link WorktreeTableSetHooks.created} 随之重跑。只依赖配置，不依赖库里的状态。
   */
  fingerprint(tableSet: WorktreeTableSet): string;
}

/**
 * 插件可声明的依赖，**封闭取值**。
 *
 * @remarks
 * 取值只有三类：本地适配器、远端适配器、以及按名字引用的另一个插件。之所以不开放成任意字符串
 * （US-015 INV-1）：依赖键同时是编译期契约与运行期查表键，放开之后拼错的键在两侧都只表现为
 * 「依赖永远不满足」——插件静默不装，而调用方拿不到任何编译期提示。
 *
 * `plugin:` 前缀是必需的，裸名 `'search'` 与大写开头的 `'plugin:Search'` 都编译不过：
 * 前者与未来可能新增的内置资源键撞名，后者与 {@link IAiaoRxPlugin.name} 的 `Uncapitalize<string>`
 * 不一致，查表必然落空。
 *
 * 就绪判据分两种，语义都是「可用」而不是「存在」：
 * - `adapter:*` —— 该适配器的引导链（迁移、建表、索引 reconcile）已经跑完
 * - `plugin:*` —— 该插件已进入 `active`
 */
export type AiaoRxPluginDependency = 'adapter:local' | 'adapter:remote' | `plugin:${Uncapitalize<string>}`;

/**
 * AiaoRx 插件接口
 *
 * @remarks
 * 插件在 `install()` 里拿到一个**本次连接纪元专属**的 {@link LifecycleScope}：
 * 每登记一处宿主改动，就在作用域上 `acquire()` 一条撤销条目；断开连接时宿主按
 * 逆序串行释放它们。插件因此不需要自己维护「装了什么、该拆什么」的清单，
 * 也不需要终态标记——作用域自己有 `active / disposing / disposed` 三态。
 *
 * 作用域**不跨纪元复用**：`disconnectAll()` 之后重新 `connect()`，`install()`
 * 会被传入一个全新的作用域实例。把它存到实例字段上跨纪元读，读到的是已释放的旧对象。
 *
 * @example
 * ```ts
 * class MyPlugin extends AiaoRxPluginBase implements IAiaoRxPlugin {
 *   readonly lifecycle = 'scoped' as const;
 *   readonly name = 'my' as const;
 *
 *   install(scope: LifecycleScope) {
 *     const channel = scope.acquire(() => {
 *       const bc = new BroadcastChannel('my');
 *       return () => bc.close();
 *     }, 'my:channel');
 *   }
 * }
 * ```
 */
export interface IAiaoRxPlugin {
  /**
   * 声明本插件已迁移到作用域拆卸。
   *
   * @remarks
   * 取值为 `'scoped'` 时宿主释放完插件作用域就收手，**不再**调用 {@link IAiaoRxPlugin.destroy}。
   * 双版本插件（既要能装进旧宿主又要能装进新宿主）两样都写：旧宿主不认识本字段、只会走
   * `destroy()`；新宿主认识，于是只走作用域，两边都不会清理两次。
   *
   * 之所以要显式标记而不是去看 `install.length` 有没有形参：转译产物、`Function.prototype.bind`
   * 与压缩器都会改写形参个数，把它当契约会误判。
   */
  readonly lifecycle?: 'scoped';

  /**
   * 跟随实例的资源，只在 `AiaoRx.destroy()` 时收尾，普通断连不调用。
   *
   * `stop` 同步拒绝新任务；`dispose` 在全部适配器断连、在飞事务退出之后释放资源。
   * 两步均需幂等；一处失败不阻止其余插件收尾。
   */
  readonly instanceLifecycle?: {
    /** 停止接收任务，不等待在飞事务。 */
    stop(): void;
    /** 适配器停止后释放实例资源。 */
    dispose(): void | Promise<void>;
  };

  /** 插件名，用于日志与宿主侧的错误归因 */
  name: Uncapitalize<string>;

  /**
   * 本插件对系统层的贡献：系统实体、初始行、系统迁移与能力认领。
   *
   * @remarks
   * 宿主在 `use()` 里**同步读**这个字段，早于一切适配器动作——它不能走 {@link IAiaoRxPlugin.install}，
   * 理由见 {@link AiaoRxSystemContribution} 的 `@fileoverview`（声明了 `inject` 的插件必然跑在
   * 建表之后，而系统表要跟建表同批出来）。
   *
   * 带本字段的插件必须在 `connect()` 之前 `use()`：晚了宿主会**抛错**而不是静默跳过。
   * 静默跳过的后果是一个「装了插件、表却没建」的库，而那不产生任何编译错误。
   */
  readonly system?: AiaoRxSystemContribution;

  /**
   * 本插件对可写检出位那套表的贡献（US-314 B2.5），见 {@link WorktreeTableSetHooks}。
   *
   * @remarks
   * 只在业务表上建了附属对象（全文索引这类）的插件才需要声明。
   */
  readonly worktreeTableSet?: WorktreeTableSetHooks;

  /**
   * 声明本插件需要哪些依赖就绪之后才能安装。
   *
   * @remarks
   * 不声明（或声明空数组）= 无依赖，`init()` 时立即安装，行为与本字段引入之前完全一致。
   *
   * 声明之后由宿主负责时序，插件**不要**在 `install()` 里再自己等一遍：宿主的
   * `connect()` 本身就在等插件安装，插件反过来等 `connect()` 会自等死锁。这正是本字段
   * 存在的理由——在它之前，搜索插件只能靠「`adapterConnected$` 在插件安装之前置位」
   * 这条脆弱的时序约定绕开死锁。
   *
   * 依赖不满足时：该插件**不安装**、不产生作用域、不进入宿主的安装等待集合，因此
   * `connect()` 照常 resolve 而不是挂起；宿主另有一次 `console.warn` 列出缺失项，不静默。
   *
   * 依赖按**实例引用**记账而不是按名字或布尔位。同名适配器换了新实例（中途从未变为空）
   * 同样算一次纪元变化：旧作用域被释放，插件以新实例重装并拿到全新的子作用域。
   * 反过来，同一纪元内安装失败**不会**自动重试——重试只发生在纪元真的变了的时候。
   *
   * 阶段 A 只解析 `adapter:*`。此时声明 `plugin:*` 语法合法，但解析结果恒为「未就绪」，
   * 插件会停在等待态并触发上述 warn，不会静默消失。
   *
   * @example
   * ```ts
   * readonly inject = ['adapter:local'] as const;
   *
   * async install(scope: LifecycleScope) {
   *   // 到这里 adapter:local 一定已就绪，直接取用即可
   *   const adapter = this.rx.localAdapterSync;
   * }
   * ```
   */
  readonly inject?: readonly AiaoRxPluginDependency[];

  /**
   * 安装插件。
   *
   * @param scope - 本次连接纪元的插件激活作用域；一次 `acquire()` 只包一步可能抛错的获取
   *
   * @remarks
   * 抛错（含 `Promise` reject）视为安装失败：宿主会先把**已经登记进 `scope` 的部分**
   * 逆序释放掉，再把原错误传播给 `connect()`。回滚期间的清理错误只记日志，不会盖掉安装错误。
   *
   * 实现方不写形参不破坏契约——`install()` 与 `install(scope)` 同样满足本接口。
   */
  install(scope: LifecycleScope): void | Promise<void>;

  /**
   * 拆卸插件。
   *
   * @deprecated 改用 `install(scope)` 里的 `scope.acquire()` 登记撤销条目，并声明
   * {@link IAiaoRxPlugin.lifecycle} 为 `'scoped'`。本方法仅为尚未迁移的插件保留：
   * 未声明 `lifecycle` 时，宿主会在释放完插件作用域**之后**再调用它一次。
   *
   * 按仓库废弃周期，本成员至少保留一个次版本（1.0 后为一个主版本周期），移除放在破坏性
   * 版本里进行，并在迁移文档记录。在此之前调用契约不变——已迁移的插件删掉它即可，
   * 双版本插件保留它也不会被清理两次。
   */
  destroy?(): void | Promise<void>;
}

/**
 * AiaoRx 插件基类
 */
export abstract class AiaoRxPluginBase {
  constructor(protected readonly rx: AiaoRx) {}
}

/**
 * AiaoRx 插件
 */
export type Plugin<Options = never> = (aiaoRx: AiaoRx, options?: Options) => IAiaoRxPlugin;
