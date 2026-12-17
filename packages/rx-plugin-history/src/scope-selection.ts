/**
 * 作用域历史选择（纯函数）
 *
 * @packageDocumentation
 *
 * `history(scope).undo()` 的选择口径与展示口径**不是同一件事**：
 *
 * - 展示（`filterHistoriesByScope`）可以把一个事务裁成「与你有关的那几条」，
 *   用户在 User 的历史面板上看到的就该是 User 的部分；
 * - 执行**不能**这么裁。事务是原子的，只回滚它的一半会留下一个从未存在过的中间态
 *   （订单被撤销、订单行还在）。
 *
 * 因此这里把「选哪几条」和「能不能整条应用」分开：`selectScopedHistories` 只返回
 * **完整未裁剪**的历史项，凡是触及作用域但同时改了作用域外数据的事务，一律进
 * `crossScope` 由调用方拒绝（{@link AiaoRxCrossScopeTransactionError}）。
 *
 * 为什么是「拒绝」而不是「连带撤销作用域外的部分」：作用域的契约是**只影响这个作用域**。
 * 悄悄扩大影响面，调用方无从知道自己刚刚还回滚了别的仓库；而静默跳过则是点了撤销
 * 什么都没发生。报错是唯一一个既不越权、又不骗人的选项，且可恢复——调用方改用
 * `history()`（database 作用域）就能完整撤销这个事务。
 */

import { AiaoRxChange, AiaoRxError, HistoryItem, HistoryScope, RepositoryIdentifier } from '@aiao/rx';
/** 判定作用域归属只需要这三个字段 */
type ScopedChange = Pick<AiaoRxChange, 'entity' | 'entityId' | 'namespace'>;

/** 同一个仓库：namespace 与 entity 都相同 */
const isSameRepository = (a: RepositoryIdentifier, b: RepositoryIdentifier): boolean =>
  a.namespace === b.namespace && a.entity === b.entity;

/**
 * 单条变更是否落在作用域内
 *
 * @remarks
 * entity 作用域用 `===` 比较 id，`0` / `''` 这类假值同样是合法 id——
 * 判空必须用 `undefined` 而不是真值判断，否则 `entityId = 0` 会退化成 repository 作用域。
 */
export function isChangeInScope(change: ScopedChange, scope: HistoryScope): boolean {
  if (scope.type === 'database') return true;
  if (scope.type === 'repositories') return scope.repositories.some(repository => isSameRepository(change, repository));
  if (!isSameRepository(change, scope)) return false;
  return scope.type === 'repository' || change.entityId === scope.entityId;
}

/** 一张多对多中间表与它的两端（{@link repositoriesScopeOf} 的输入） */
export interface JunctionEndpoints {
  /** 中间表 */
  readonly junction: RepositoryIdentifier;
  /** 它的两端 */
  readonly endpoints: readonly RepositoryIdentifier[];
}

/**
 * 几个仓库合起来的作用域（US-316）
 *
 * @param listed - 调用方列出的仓库，顺序保留
 * @param junctions - 实例里的多对多中间表与它们的两端
 * @returns `repositories` 作用域：列出的仓库在前，两端都在其中的中间表随后
 * @throws {@link AiaoRxError} `listed` 为空时：空列表不是整库作用域，要整库请用不带参数的 `history()`
 *
 * @remarks
 * 中间表跟随两端（与 US-228「中间表的同步配置跟随两端」同口径）：给订单项挂分类只写中间表一行，
 * 不把它算进来，这一步在「订单项 + 分类」的作用域里既看不见也撤不到。
 */
export function repositoriesScopeOf(
  listed: readonly RepositoryIdentifier[],
  junctions: readonly JunctionEndpoints[]
): HistoryScope {
  if (listed.length === 0) {
    throw new AiaoRxError(
      'history([]) needs at least one entity; call history() without arguments for the database scope'
    );
  }
  const covered = (repository: RepositoryIdentifier) => listed.some(item => isSameRepository(item, repository));
  const followers = junctions
    .filter(({ junction, endpoints }) => !covered(junction) && endpoints.every(covered))
    .map(({ junction }) => junction);
  return { type: 'repositories', repositories: [...listed, ...followers] };
}

/** 历史项是否**至少有一条**变更落在作用域内（决定它是否出现在该作用域的历史里） */
export function historyTouchesScope(history: HistoryItem, scope: HistoryScope): boolean {
  return history.changes.some(change => isChangeInScope(change, scope));
}

/** 历史项是否**全部**变更都落在作用域内（决定它能否被该作用域整条应用） */
export function isHistoryWithinScope(history: HistoryItem, scope: HistoryScope): boolean {
  return history.changes.every(change => isChangeInScope(change, scope));
}

/** {@link selectScopedHistories} 的结果 */
export interface ScopedHistorySelection {
  /** 触及作用域、但同时改了作用域外数据的事务：不可部分应用 */
  crossScope: HistoryItem[];
  /** 完全落在作用域内、可以整条应用的历史项（未被裁剪） */
  selected: HistoryItem[];
}

/**
 * 在作用域内挑出接下来 `step` 条要 undo / redo 的历史项
 *
 * @param histories - 候选历史（已按可撤销 / 可重做过滤，最新在前）
 * @param scope - 作用域
 * @param step - 取几条；非正数取 0 条
 *
 * @remarks
 * `step` 数的是「触及作用域的历史项」，越界事务同样占一个名额而不是被跳过——
 * undo 必须后进先出，跳过它去撤更早的那条会把顺序弄乱。
 */
export function selectScopedHistories(
  histories: HistoryItem[],
  scope: HistoryScope,
  step: number
): ScopedHistorySelection {
  const window = histories.filter(history => historyTouchesScope(history, scope)).slice(0, Math.max(0, step));
  const crossScope: HistoryItem[] = [];
  const selected: HistoryItem[] = [];

  for (const history of window) {
    if (isHistoryWithinScope(history, scope)) {
      selected.push(history);
    } else {
      crossScope.push(history);
    }
  }

  return { crossScope, selected };
}

const describeScope = (scope: HistoryScope): string => {
  if (scope.type === 'database') return 'database';
  if (scope.type === 'repositories') {
    return scope.repositories.map(repository => `${repository.namespace}:${repository.entity}`).join(' + ');
  }
  if (scope.type === 'repository') return `${scope.namespace}:${scope.entity}`;
  return `${scope.namespace}:${scope.entity}#${String(scope.entityId)}`;
};

const describeOutsiders = (histories: readonly HistoryItem[], scope: HistoryScope): string => {
  const outsiders = new Set<string>();
  for (const history of histories) {
    for (const change of history.changes) {
      if (isChangeInScope(change, scope)) continue;
      outsiders.add(
        scope.type === 'entity' ?
          `${change.namespace}:${change.entity}#${String(change.entityId)}`
        : `${change.namespace}:${change.entity}`
      );
    }
  }
  return [...outsiders].join(', ');
};

/**
 * 作用域 undo / redo 撞上跨作用域事务
 *
 * @remarks
 * 拿到本错误说明选中的历史项里有事务同时改了作用域内外的数据。作用域**不会**替你决定
 * 是牺牲原子性还是越权撤销：要完整撤销这个事务，改用不带参数的
 * `rx.versionManager.history()`（database 作用域）重新取一次历史再 undo。
 * `VersionManager.historyManager` 是实现细节，不是绕开本错误的出口。
 */
export class AiaoRxCrossScopeTransactionError extends AiaoRxError {
  constructor(
    /** 发起 undo / redo 的作用域 */
    readonly scope: HistoryScope,
    /** 越界的历史项（完整未裁剪） */
    readonly histories: readonly HistoryItem[]
  ) {
    super(
      `Scoped history operation would split a transaction: scope ${describeScope(scope)} also changes ` +
        `${describeOutsiders(histories, scope)}. Use the database scope to apply the whole transaction.`
    );
    this.name = 'AiaoRxCrossScopeTransactionError';
    Object.setPrototypeOf(this, AiaoRxCrossScopeTransactionError.prototype);
  }
}
