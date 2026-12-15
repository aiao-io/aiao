import { AiaoRx } from '@aiao/rx';
import { inject, isRef, onScopeDispose, provide, shallowRef, type InjectionKey, type Ref } from 'vue';

/**
 * `provideAiaoRx` 接受的数据库形态：实例、Promise，或返回二者之一的工厂。
 *
 * @typeParam T - 数据库类型
 *
 * @remarks
 * 三个框架包（Angular / React / Vue）的 provider 收的是**同一个**联合类型，
 * 名字也相同 —— 这是三框架对称铁律的落点之一：同一段「怎么把库交给框架」的说明
 * 在三端逐字成立，用户换框架时不需要重学。
 *
 * 允许 Promise 是为了「候选走动态 `import()`」这类场景（US-207 E11）：
 * 桌面分支不应被静态 import 打进 web bundle，而 `await import()` 只能给出 Promise。
 *
 * Vue 侧在此之上还接受 `Ref`，见 {@link AiaoRxInput}。
 */
export type AiaoRxSource<T extends AiaoRx = AiaoRx> = T | Promise<T> | (() => T | Promise<T>);

/**
 * `provideAiaoRx` 接受的数据库形态（Vue 超集）。
 *
 * @remarks
 * 在三端共享的 {@link AiaoRxSource} 之外多收两种：
 *
 * - `Ref<T | undefined>` —— 调用方自己持有的响应式引用，由调用方决定何时填上。
 *   这是 Vue 独有的形态，也是它先于另外两端就支持异步就绪的原因。
 * - `undefined` —— 尚未就绪的占位。
 *
 * 这两种都归**调用方**所有，provider 不接管它们的生命周期，见 {@link provideAiaoRx}。
 */
export type AiaoRxInput<T extends AiaoRx> = AiaoRxSource<T> | Ref<T | undefined> | undefined;

/**
 * injector 返回的只读数据库引用；`undefined` 表示数据库尚未就绪。
 */
export type AiaoRxRef<T extends AiaoRx> = Readonly<Ref<T | undefined>>;

/**
 * {@link makeAiaoRxDependencyInjector} 产出的一组互相隔离的 provider / injector。
 */
export interface AiaoRxDependencyInjection<T extends AiaoRx> {
  /** 在当前组件上提供数据库，供其后代注入。 */
  provideAiaoRx: (db: AiaoRxInput<T>) => void;
  /** 注入当前已就绪的数据库实例；无 provider 或未就绪时返回 `undefined`。 */
  injectAiaoRx: () => T | undefined;
  /** 注入数据库的响应式引用；无 provider 时返回 `undefined`，`quiet` 为真时不告警。 */
  injectAiaoRxRef: (quiet?: boolean) => AiaoRxRef<T> | undefined;
}

/**
 * 注入的实际载荷：数据库引用 + 创建异常。
 *
 * @remarks
 * 异常单独占一格，是为了让 {@link useAiaoRx} 能像 Angular 的 `inject(AiaoRx)`、React 的
 * `useAiaoRx()` 那样把**原始创建异常**原样抛出，而不是笼统地报「还没就绪」。
 * 这个形状不出包，`injectAiaoRxRef()` 的返回类型因此保持不变。
 */
interface AiaoRxSlot<T extends AiaoRx> {
  readonly db: AiaoRxRef<T>;
  readonly failure: Ref<unknown>;
}

/** 组件树中没有 provider 时的文案。 */
const RX_NOT_FOUND_MESSAGE = 'AiaoRX instance not found. Make sure to call provideAiaoRx() in your app setup.';

/** 有 provider 但数据库尚未就绪时的文案。 */
const RX_NOT_READY_MESSAGE =
  'AiaoRX is not ready yet: the database passed to provideAiaoRx() has not resolved. ' +
  'Read it with useAiaoRxOptional() or injectAiaoRxRef() and render a loading state.';

/** 结构化的 thenable 判定；`await import()` 的返回值未必是原生 `Promise` 实例。 */
const isThenable = <T>(value: T | PromiseLike<T>): value is PromiseLike<T> =>
  typeof (value as PromiseLike<T> | undefined)?.then === 'function';

/**
 * source 需要异步解析吗？
 *
 * @remarks
 * 这个判定同时定义了所有权：**要解析的才是本 provider 造出来的**，也就只有它该被断开。
 */
const isDeferred = <T extends AiaoRx>(db: AiaoRxInput<T>): db is Promise<T> | (() => T | Promise<T>) =>
  typeof db === 'function' || isThenable(db);

const shutdown = (database: AiaoRx): void => {
  void database.destroy().catch(error => console.error('AiaoRX shutdown failed', error));
};

/**
 * 建一个数据库引用。
 *
 * @remarks
 * 不走 `shallowRef(initial)` 的带参重载：它的返回类型是条件类型（`Ref extends T ? … : …`），
 * 在泛型 `T` 下无法求值，tsc 只能退回到两个分支的并集，其中一支是按约束实例化的
 * `ShallowRef<AiaoRx>` —— 与 `Ref<T | undefined>` 不兼容。无参重载
 * `shallowRef<T>(): ShallowRef<T | undefined>` 没有条件类型，先建后填即可。
 */
const createDatabaseRef = <T extends AiaoRx>(initial: T | undefined): Ref<T | undefined> => {
  const database = shallowRef<T>();
  database.value = initial;
  return database;
};

/**
 * 把入参解析成注入载荷，并按所有权决定要不要在作用域销毁时断开。
 *
 * @remarks
 * **所有权规则：provider 只销毁自己造的东西。** 传进来的是工厂或 Promise，实例就是本
 * provider 造/等来的，作用域销毁时负责 `destroy()`；传进来的是已就绪实例或调用方
 * 自己的 `Ref`，它归调用方所有，本 provider 不碰 —— 否则一个模块级单例会被某个子组件的
 * 卸载顺手断掉，而没有人会去重连。这条规则三端逐字相同。
 */
const createSlot = <T extends AiaoRx>(db: AiaoRxInput<T>): AiaoRxSlot<T> => {
  const failure = shallowRef<unknown>(undefined);

  if (isRef(db)) return { db, failure };
  if (!isDeferred(db)) return { db: createDatabaseRef<T>(db), failure };

  const databaseRef = createDatabaseRef<T>(undefined);
  let disposed = false;
  let owned: T | undefined;

  // 工厂在 `then` 回调**里**求值，同步抛出因此也变成一次 reject，落进 failure 而不是从 setup
  // 里逃出去掀掉整棵子树 —— `useAiaoRxOptional` 承诺的是 loading/error 态。Angular / React 侧同理。
  void Promise.resolve()
    .then(() => (typeof db === 'function' ? db() : db))
    .then(
      database => {
        owned = database;
        // 作用域已销毁才 resolve：实例仍然是本 provider 造的，仍要负责断开。
        if (disposed) shutdown(database);
        else databaseRef.value = database;
      },
      error => (failure.value = error)
    );

  // provideAiaoRx 在 setup 里调用，作用域必定存在；failSilently 只是为了在无作用域环境
  // （比如直接在测试里调用）复用时不发多余警告。
  onScopeDispose(() => {
    disposed = true;
    if (owned !== undefined) shutdown(owned);
  }, true);

  return { db: databaseRef, failure };
};

/** 内部注入器：比公开的 {@link AiaoRxDependencyInjection} 多两个读 slot 的入口。 */
interface InternalInjection<T extends AiaoRx> extends AiaoRxDependencyInjection<T> {
  /** 读注入载荷；缺 provider 时 Vue 在 dev 下告警。 */
  readonly injectSlot: () => AiaoRxSlot<T> | undefined;
  /** 读注入载荷；缺 provider 时不告警，供 `useAiaoRxOptional` 使用。 */
  readonly injectSlotQuietly: () => AiaoRxSlot<T> | undefined;
}

const createInjection = <T extends AiaoRx>(): InternalInjection<T> => {
  const AiaoRxKey: InjectionKey<AiaoRxSlot<T>> = Symbol('AiaoRxProvider');

  const provideAiaoRx = (db: AiaoRxInput<T>): void => provide(AiaoRxKey, createSlot(db));

  // 不传默认值：缺 provider 时 Vue 会在 dev 下发出 injection 未找到的警告
  const injectSlot = (): AiaoRxSlot<T> | undefined => inject(AiaoRxKey);
  // 传默认值：可选读取本就允许缺 provider，不该顺带告警
  const injectSlotQuietly = (): AiaoRxSlot<T> | undefined => inject(AiaoRxKey, undefined);
  const injectAiaoRxRef = (quiet = false): AiaoRxRef<T> | undefined => (quiet ? injectSlotQuietly() : injectSlot())?.db;
  const injectAiaoRx = (): T | undefined => injectAiaoRxRef()?.value;

  return { provideAiaoRx, injectAiaoRx, injectAiaoRxRef, injectSlot, injectSlotQuietly };
};

/**
 * 创建一组类型安全的 AiaoRx Vue 依赖注入函数。
 *
 * @returns AiaoRx provider 与同步、响应式 injector。
 *
 * @remarks
 * 每次调用生成独立的注入 key，因此多次调用得到的是**互相隔离**的 provider/injector
 * （与 React 的 `makeAiaoRxProvider` 每次新建 context 对齐）。key 若提到模块顶层，
 * 两套注入器会读写同一个 Symbol，后 provide 的数据库覆盖前者，而泛型 `T` 只是虚假的
 * 编译期断言 —— 拿到的可能是另一套注入的数据库。
 */
function makeAiaoRxDependencyInjector<T extends AiaoRx>(): AiaoRxDependencyInjection<T> {
  const { provideAiaoRx, injectAiaoRx, injectAiaoRxRef } = createInjection<T>();
  return { provideAiaoRx, injectAiaoRx, injectAiaoRxRef };
}

/**
 * 包级默认注入器。
 *
 * @remarks
 * 绝大多数应用只有一个数据库，直接用这几个导出即可 ——
 * 它们共享同一个模块级注入 key，`provideAiaoRx` 与 `injectAiaoRx*` 天然配对。
 *
 * - `provideAiaoRx(db)`：在当前组件的 setup 中提供数据库，作用域是该组件的整棵子树。
 * - `injectAiaoRx()`：取当前已就绪的实例，无 provider 或数据库未就绪时返回 `undefined`。
 * - `injectAiaoRxRef()`：取响应式引用，用于等待异步就绪；无 provider 时返回 `undefined`
 *   （dev 下 Vue 会额外发出 injection 未找到的警告；传入 `true` 可静默读取）。
 *
 * 需要在同一棵组件树里隔离多个数据库时，改用 {@link makeAiaoRxDependencyInjector}。
 * 需要「没有就抛错」而非返回 `undefined` 的语义时，用 {@link useAiaoRx} / {@link useAiaoRxRef}。
 */
const { injectAiaoRx, injectAiaoRxRef, injectSlot, injectSlotQuietly, provideAiaoRx } = createInjection<AiaoRx>();

/**
 * 获取已提供的 AiaoRx 响应式引用。
 *
 * @returns 当前 provider 中的只读引用，允许数据库异步就绪。
 * @throws 未找到 AiaoRx provider 时抛出错误。
 */
const useAiaoRxRef = (): AiaoRxRef<AiaoRx> => {
  const databaseRef = injectAiaoRxRef();
  if (!databaseRef) {
    throw new Error(RX_NOT_FOUND_MESSAGE);
  }
  return databaseRef;
};

/**
 * 获取当前已就绪的 AiaoRx 实例。
 *
 * @returns 当前 AiaoRx 实例。
 * @throws 没有 provider、数据库尚未就绪时各抛一条不同的文案；异步 source 创建失败时
 *   原样抛出创建异常（与 Angular / React 同语义）。
 */
const useAiaoRx = (): AiaoRx => {
  const slot = injectSlot();
  if (!slot) {
    throw new Error(RX_NOT_FOUND_MESSAGE);
  }
  if (slot.failure.value !== undefined) {
    throw slot.failure.value;
  }
  if (!slot.db.value) {
    throw new Error(RX_NOT_READY_MESSAGE);
  }
  return slot.db.value;
};

/**
 * 获取当前已就绪的 AiaoRx 实例，取不到时返回 `undefined`。
 *
 * @returns 已就绪的实例；没有 provider 或数据库尚未就绪时为 `undefined`
 *
 * @remarks
 * 与 {@link useAiaoRx} 的区别只有「没有时怎么办」：这个不抛错，用于异步 source 下渲染 loading 态。
 * 语义与 {@link injectAiaoRx} 相同，区别只有缺 provider 时**不发** Vue 的 injection 告警 ——
 * 可选读取本就允许没有 provider。名字与 Angular / React 的 `useAiaoRxOptional` 对齐。
 */
const useAiaoRxOptional = (): AiaoRx | undefined => injectSlotQuietly()?.db.value;

export {
  injectAiaoRx,
  injectAiaoRxRef,
  makeAiaoRxDependencyInjector,
  provideAiaoRx,
  useAiaoRx,
  useAiaoRxOptional,
  useAiaoRxRef
};
