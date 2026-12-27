import {
  BehaviorSubject,
  catchError,
  defer,
  distinctUntilChanged,
  EMPTY,
  Observable,
  Observer,
  ReplaySubject,
  Subscription,
  switchMap,
  take,
  takeUntil,
  tap
} from 'rxjs';
import { AiaoRx } from '../AiaoRx.js';
import { AiaoRxError } from '../AiaoRxError.js';
import { silentChangeSeq } from '../entity/entity-status.js';
import type { EntityStaticType, EntityType } from '../entity/entity.interface.js';
import query_entity_type_dependencies from '../query/entity_type_dependencies.js';
import { isRule, isRuleGroup } from '../query/query-matching.utils.js';
import type { AiaoRxEntityLocalEventData } from '../rx-events.js';
import { getEntityStatus } from '../rx-utils.js';
import { Fingerprint } from './fingerprint.utils.js';
import type { RuleGroup } from './query.interface.js';
import { QueryOptions } from './QueryManager.interface.js';

/**
 * 深校验版的 RuleGroup 判断：在 {@link isRuleGroup} 的浅层形状之上，
 * 逐条递归校验 `rules` 的每个元素要么是 rule、要么是合法的嵌套组。
 *
 * @remarks
 * `run()` 拿到的 `where` 是从 `options` 上原样取下来的任意值，没有别处替它把过关，
 * 而 `query_entity_type_dependencies()` 会一路下钻到每条 rule 的 `field`——
 * 只验本层放不住。浅层那份公开导出、用在两个分支判别的场景（输入已知是二者之一），
 * 递归校验在那里是每层一次的 O(n²)，所以两份职责分开，共用同一套形状判据。
 */
const isDeepRuleGroup = <T extends object>(value: unknown): value is RuleGroup<T> =>
  isRuleGroup(value) && value.rules.every(rule => isRule(rule) || isDeepRuleGroup<T>(rule));

/**
 * 要取的那一行不在：查询本身成功，答案是「没有」（`get` / `findOneOrFail`）。
 *
 * @remarks
 * 对外仍是 {@link AiaoRxError}，`name` 不变；单独一个类只为让 {@link QueryTask.reread} 把它与「没读成」分开。
 */
export class QueriedRowMissingError extends AiaoRxError {
  constructor(message: string) {
    super(message);
    Object.setPrototypeOf(this, QueriedRowMissingError.prototype);
  }
}

/**
 * 查询任务选项接口
 */
export interface QueryTaskOptions<T extends EntityType, RT> {
  /**
   * 缓存键
   */
  cacheKey: string;
  /**
   * 查询选项
   */
  options: QueryOptions<T>;

  /**
   * 查询执行函数
   *
   * @remarks
   * `localOnly` 为 `true` 是别的标签页离开引起的重读（{@link QueryTask.reread}）：漏掉的行已经在本机，
   * 能从本机答出来的就不要去远端。
   */
  runner: (localOnly?: boolean) => Observable<RT>;

  /**
   * 实体类型
   */
  entityType: T;

  /**
   * AiaoRx 实例
   */
  rx: AiaoRx;

  /**
   * 依赖的实体类型映射
   */
  depEntityTypeMap: Map<EntityType, number>;

  /**
   * 查询额外依赖的实体类型
   */
  relationEntityTypes?: Iterable<EntityType>;

  /**
   * 是否把查询结果按实体数组自动缓存
   */
  autoCache?: boolean;

  /**
   * 序列化函数
   */
  serialize: (data: AiaoRxEntityLocalEventData<T>) => InstanceType<T>;

  /**
   * 清理函数
   *
   * @remarks
   * 第二参是被清理的任务本身：同一 `cacheKey` 下可能已经有了接替它的新任务（见 `onError`），
   * 按键删除之前先比对身份，旧任务的清理不能摘掉新任务。
   */
  onClean: (cacheKey: string, task: QueryTask<T, RT>) => void;

  /**
   * 一轮查询失败、错误送达观察者**之前**调用。
   *
   * @remarks
   * 错误会终结这一代的全部观察者；分发途中同步重订阅的（如 `retry()`）属于下一代，
   * 宿主据此让它们解析到一个会重新执行查询的新任务，而不是挂回这个正在分发失败的旧任务。
   */
  onError?: (cacheKey: string, task: QueryTask<T, RT>) => void;

  /**
   * 结果指纹计算方法
   */
  getFingerprint: (result: RT) => Fingerprint[];
}

/**
 * 查询任务实现
 *
 * 封装查询任务的创建和生命周期管理
 * - 管理任务的刷新和销毁信号
 * - 处理观察者的订阅和取消订阅
 * - 维护实体类型依赖关系
 * - 提供任务的首次运行和清理机制
 */
export class QueryTask<T extends EntityType, RT = unknown> {
  /**
   * 刷新
   * 重新执行 SQL 查询
   */
  readonly #refresh_sub = new BehaviorSubject<number>(0);

  /**
   * 销毁
   */
  readonly #destroy_sub = new ReplaySubject<void>(1);

  /**
   * 是否首次运行
   * 标识查询是否为第一次执行
   */
  #is_first_run?: boolean;

  /**
   * 是否已累加依赖计数
   * 仅当 run() 真正执行过依赖累加后才允许在 clean() 中递减，保证增减对称
   */
  #deps_counted = false;

  #cleaned = false;

  /**
   * 查询结果指纹
   * 初始化为空数组，避免与实际结果误匹配
   */
  #result_fingerprint: Fingerprint[] = [];

  /** 上次推送时的静默改动序号：此后才被悄悄改过的字段，订阅者还没有收到。 */
  #pushed_seq = 0;

  /**
   * 事件描述的改动已经在当前结果的实例上、订阅者却还没收到。
   *
   * @remarks
   * 指纹取自共享实例，这种改动在指纹上看不出来（见 `EntityStatus.hasSilentChange`），下一次结果即使指纹相同也要推送。
   * 记在任务上而不推进实例的修订号：同一个实例可能同时在别的查询里，那些查询推送过新值，不该跟着再推一次。
   */
  #result_outdated = false;

  #local_result_version = 0;

  /** 正常的一轮已经开始、还没有交出第一份结果 */
  #is_loading = false;

  /** 欠着一次重读：正常的一轮还没跑完，或者上一次重读失败了 */
  #reread_due = false;

  /** 正在跑的那次重读 */
  #reread_subscription = Subscription.EMPTY;

  private readonly runner: QueryTaskOptions<T, RT>['runner'];
  private readonly onClean!: (cacheKey: string, task: QueryTask<T, RT>) => void;
  private readonly onError?: (cacheKey: string, task: QueryTask<T, RT>) => void;
  /**
   * 本任务依赖的实体类型引用计数
   *
   * @remarks
   * `private`：它是订阅登记与清理的内部账本，`addDepEntityType` 加、事件路径减、
   * 归零时 `onClean` 撤掉整个任务。包外拿到这张表就能改计数而不动订阅，
   * 于是要么任务永远清不掉（计数虚高），要么还有人订阅时就被撤（计数虚低）。
   * 它此前只是随 `QueryTask` 类一起漏在公开面上——全仓没有任何包外读写点。
   */
  private readonly depEntityTypeMap!: Map<EntityType, number>;
  /**
   * 观察者集合
   * 存储所有订阅此查询结果的观察者
   */
  readonly observers = new Set<Observer<RT>>();

  // 输入。
  /**
   * 把一条本地实体事件的载荷还原成实体实例
   *
   * @remarks
   * 公开是因为自带合并管线的插件要用：`@aiao/rx-plugin-tree` 的 `merge_create` 直接调它
   * 把命中的事件数据转成实体（`query/merge_create.ts`）。各插件自己写一份的代价不是重复，
   * 是**两套还原语义**——本函数走的是 `createEntityRef`，认实体缓存，同一 id 还是同一个对象；
   * 手搓一份 `Object.assign` 出来的实例绕过缓存，于是同一行在不同查询里成了两个对象。
   */
  readonly serialize!: (data: AiaoRxEntityLocalEventData<T>) => InstanceType<T>;
  readonly cacheKey!: string;
  readonly entityType!: T;
  readonly rx!: AiaoRx;
  /**
   * 是否把查询结果按实体或实体数组自动缓存
   */
  readonly autoCache: boolean;

  /**
   * 刷新触发流
   * 每次刷新时发送刷新次数，用于触发查询重新执行
   */
  readonly refresh$ = this.#refresh_sub.asObservable();

  /**
   * 查询销毁流
   * 当查询任务被销毁时触发
   */
  readonly destroy$ = this.#destroy_sub.asObservable();

  /**
   * 关联实体类型集合
   * 存储查询中涉及到的所有关联实体类型
   */
  readonly relationEntityTypes = new Set<EntityType>();

  /**
   * 查询的实体 ID 集合
   */
  readonly resultEntityIds = new Set<EntityStaticType<T, 'idType'>>();

  /**
   * 查询的实体集合
   * 存储查询结果中包含的所有实体实例
   */
  readonly resultEntitySet = new Set<InstanceType<T>>();

  /**
   * 查询类型
   *
   * @remarks
   * 从 {@link QueryOptions} 取，而不是另抄一份字面量联合。原先那份字面量里躺着
   * `findDescendants` / `findNeighbors` 这类插件任务类型——核心因此「认识」自己
   * 并不实现的查询，插件新增一种任务还得回来改核心。改成索引取值后，
   * 插件经 `RepositoryQueryExtensions` 的模块扩展并支，这里自动跟着变宽。
   */
  readonly type: QueryOptions<T>['type'];

  /**
   * 查询选项
   */
  readonly options: QueryOptions<T>['options'];

  /**
   * 观察者数量
   * 记录当前有多少个订阅者正在监听此查询结果
   */
  observerCount = 0;
  /**
   * 刷新次数
   * 记录查询被刷新执行的总次数
   */
  refreshCount = 0;
  /**
   * 查询结果
   * 缓存的最新查询结果数据
   */
  result?: RT;

  /**
   * 结果指纹计算方法
   */
  getFingerprint: (result: RT) => Fingerprint[];

  /**
   * 查询结果流
   * 通过 Observable 发送查询结果的响应式流
   */
  result$!: Observable<RT>;

  constructor(opt: QueryTaskOptions<T, RT>) {
    this.type = opt.options.type;
    this.options = opt.options.options;
    this.runner = opt.runner;
    this.cacheKey = opt.cacheKey;
    this.entityType = opt.entityType;
    this.rx = opt.rx;
    this.depEntityTypeMap = opt.depEntityTypeMap;
    this.serialize = data => {
      const entity = opt.serialize(data);
      this.#note_silent_change(entity, data);
      return entity;
    };
    this.onClean = opt.onClean;
    this.onError = opt.onError;
    this.getFingerprint = opt.getFingerprint;
    this.autoCache = opt.autoCache ?? true;
    this.relationEntityTypes.add(opt.entityType);
    for (const EntityType of opt.relationEntityTypes ?? []) {
      this.relationEntityTypes.add(EntityType);
    }
  }

  /**
   * 清理任务资源
   *
   * @remarks
   * 先完成观察者再拆管道：正常退订路径走到这里时 `observers` 已经空了，但
   * `QueryManager.destroy()` 会在仍有订阅者时清理任务 —— 不 `complete()` 的话
   * 这些订阅者既收不到新数据也永远不会结束，`toArray()` / `lastValueFrom()` 之类
   * 等终止信号的算子会永久挂起。
   */
  clean = (): void => {
    if (this.#cleaned) return;
    this.#cleaned = true;
    this.observers.forEach(observer => observer.complete());
    this.observers.clear();
    this.#destroy_sub.next();
    this.#destroy_sub.complete();
    // 清理实体依赖计数（仅当 run() 中累加过才递减，避免无 where 查询导致计数为负）
    if (this.#deps_counted) {
      this.#deps_counted = false;
      this.relationEntityTypes.forEach(EntityType => {
        const count = this.depEntityTypeMap.get(EntityType);
        if (count !== undefined) {
          const nextCount = count - 1;
          // 计数归零时删除 key：QueryManager 的事件过滤只用 has() 判断，
          // 保留 0 会让已释放的依赖继续通过第一层过滤
          if (nextCount > 0) {
            this.depEntityTypeMap.set(EntityType, nextCount);
          } else {
            this.depEntityTypeMap.delete(EntityType);
          }
        }
      });
    }
    this.onClean(this.cacheKey, this);
  };

  /**
   * 首次运行查询任务
   */
  run = (): void => {
    if (this.#is_first_run === true) return;
    this.#is_first_run = true;

    const where =
      this.options && typeof this.options === 'object' && 'where' in this.options ? this.options.where : undefined;

    // 分析查询依赖的实体类型
    if (isDeepRuleGroup<InstanceType<T>>(where)) {
      query_entity_type_dependencies(this.rx, where, this.entityType, this.relationEntityTypes);
    }
    // 插件可在首次订阅前追加不来自 where 的物理依赖（例如图边表）。无 where 时也必须计数。
    this.relationEntityTypes.forEach(EntityType => {
      const count = this.depEntityTypeMap.get(EntityType) || 0;
      this.depEntityTypeMap.set(EntityType, count + 1);
    });
    this.#deps_counted = true;
    // 建立响应式查询流
    this.refresh$
      .pipe(
        distinctUntilChanged(),
        tap(() => this.refreshCount++),
        switchMap(() => {
          const startedAtVersion = this.#local_result_version;
          // 这一轮从头读起，欠着的和正在跑的重读都由它补上
          this.#reread_subscription.unsubscribe();
          this.#reread_due = false;
          this.#is_loading = true;
          return this.runner().pipe(
            tap(data => {
              this.#is_loading = false;
              this.#next_from_runner(data, startedAtVersion);
              this.#settle_reread();
            }),
            // 一轮查询失败只终结这一轮。错误照常送达观察者（RxJS 契约要求，
            // 观察者由此关闭并触发退订清理），但**不能**顺着 switchMap 冒到外层：
            // 冒上去整条 `refresh$` 管道就被终结，此后 `refresh()` 静默空转 ——
            // 实体变更事件、手动刷新一律无效，而任务仍留在 QueryManager 的缓存表里，
            // 后来的订阅者热启动拿到冻结的陈旧结果、且永远等不到下一次更新。
            // 适配器抖动、远端超时这类瞬时失败不该让一个活查询永久死掉。
            catchError(error => {
              this.error(error);
              return EMPTY;
            })
          );
        }),
        // takeUntil 必须放在 switchMap 之后：放在前面时 destroy 信号只会让
        // switchMap 把外层标记为完成，却不会退订仍在运行的内层 runner（同步发射下
        // 内层 teardown 尚未注册就已被外层退订打断），导致 runner 的 release 永不触发。
        takeUntil(this.destroy$)
      )
      .subscribe({
        // catchError 之后这里只剩上游操作符自身的异常。留着是因为没有 error 处理器时
        // RxJS 会把它抛成全局未处理错误，而不是因为它还兜着运行器的失败。
        error: error => {
          this.error(error);
        }
      });
  };

  /**
   * 发送结果给所有观察者
   * @param result 查询结果
   * @param autoCache 是否自动缓存结果实体
   */
  next = (result: RT, autoCache = true): void => {
    this.#local_result_version++;
    this.#next(result, autoCache);
    this.#settle_reread();
  };

  /**
   * 发送错误给所有观察者
   *
   * @remarks
   * 先经 `onError` 让宿主停止复用本任务，再按快照分发：错误回调里同步重订阅的观察者
   * 属于下一代，不收这一轮的错误。
   */
  error = (err: unknown): void => {
    this.onError?.(this.cacheKey, this);
    this.#broadcast(observer => observer.error(err));
  };

  /**
   * 手动刷新查询
   */
  refresh = (): void => {
    this.#refresh_sub.next(this.refreshCount + 1);
  };

  /**
   * 别的标签页离开之后重读一次：它最后几笔写入可能已经在库里，通知却没来。
   *
   * @remarks
   * 与 {@link QueryTask.refresh} 的差别在失败时：谁也没有要这次重读，当前结果又还是好的，所以失败不送给观察者、
   * 订阅照旧，欠着等下一次正常的更新再补。加密库锁着、远端连不上时都会走到这里。
   *
   * 正常的一轮还没交出结果时排在它后面：两边一起跑的话，先开始的那一轮可能后到，拿旧结果盖掉重读的。
   */
  reread = (): void => {
    if (this.#is_first_run !== true || this.#cleaned) return;
    this.#reread_due = true;
    this.#settle_reread();
  };

  /** 补上欠着的那次重读；正常的一轮还没交出结果时先等着。 */
  #settle_reread(): void {
    if (!this.#reread_due || this.#is_loading) return;
    this.#reread_due = false;
    this.#reread_subscription.unsubscribe();
    const startedAtVersion = this.#local_result_version;
    this.#reread_subscription = defer(() => this.runner(true))
      .pipe(take(1), takeUntil(this.destroy$))
      .subscribe({
        next: data => {
          // 途中有事件并进了结果，读到的已经旧了
          if (startedAtVersion !== this.#local_result_version) this.reread();
          else this.#next(data, this.autoCache);
        },
        error: error => {
          // 读到了，只是那一行没了：对方离开之前删的。与收到删除通知时一样重跑，由正常的一轮答复
          if (error instanceof QueriedRowMissingError) this.refresh();
          else this.#reread_due = true;
        }
      });
  }

  #next_from_runner = (result: RT, startedAtVersion: number): void => {
    if (startedAtVersion !== this.#local_result_version) {
      // 增量合并不能替代被丢弃的整查：只有 SQL 能补回的行仍可能缺失。
      this.refresh();
      return;
    }
    this.#next(result, this.autoCache);
  };

  #next = (result: RT, autoCache: boolean): void => {
    // 计算结果指纹，判断结果是否变化
    const fingerprint = this.getFingerprint(result);

    // 特殊处理：首次结果必须通知（即使是空数组）
    const isFirstResult = this.result === undefined;

    if (
      !isFirstResult &&
      !this.#result_outdated &&
      this.#result_fingerprint.length === fingerprint.length &&
      this.#result_fingerprint.every((v, i) => v === fingerprint[i])
    ) {
      // 结果未变化，跳过通知
      return;
    }
    this.#result_fingerprint = fingerprint;
    this.#result_outdated = false;
    this.#pushed_seq = silentChangeSeq();
    this.result = result;
    if (autoCache) {
      this.resultEntitySet.clear();
      this.resultEntityIds.clear();
      if (Array.isArray(result)) {
        result.forEach(entity => {
          const e = entity as InstanceType<T>;
          this.resultEntitySet.add(e);
          this.resultEntityIds.add(e.id);
        });
      } else if (result && typeof result === 'object' && 'id' in result) {
        const e = result as InstanceType<T>;
        this.resultEntitySet.add(e);
        this.resultEntityIds.add(e.id);
      }
    }
    // 通知所有观察者
    this.#broadcast(observer => observer.next(result));
  };

  /**
   * 事件到达时，认出「当前结果里的实例早已是新值、上次推送的还是旧值」。
   *
   * @param entity - 事件还原出的实体
   * @param data - 事件载荷
   */
  #note_silent_change(entity: InstanceType<T>, data: AiaoRxEntityLocalEventData<T>): void {
    // 不在当前结果里的实体，进出结果本身就会改变指纹
    if (!this.resultEntitySet.has(entity)) return;
    // 按负载形态取值，与 `QueryManager` 还原实体时同一口径
    const payload = { ...(data.patch ?? data.inversePatch) };
    if (getEntityStatus(entity).hasSilentChange(payload, this.#pushed_seq)) this.#result_outdated = true;
  }

  /**
   * 按分发开始那一刻的观察者快照逐个通知。
   *
   * @param notify - 对单个观察者的通知
   *
   * @remarks
   * 回调里同步订阅的观察者由热启动拿到当前结果，再被本轮广播追加一次就是重复；
   * 回调里退订的观察者已不在集合里，跳过它。直接遍历活的 `Set` 两件事都会做错
   * （`Set.forEach` 会访问遍历期间新增的条目）。
   */
  #broadcast(notify: (observer: Observer<RT>) => void): void {
    for (const observer of Array.from(this.observers)) {
      if (this.observers.has(observer)) notify(observer);
    }
  }
}
