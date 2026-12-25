/**
 * 副本由更新的应用打开过之后，旧应用里不经团队库写入口的那几处也要停手（ADMIN-US-292 AC#8）：三端实体列表直接用平台的实体管理器删除、
 * 直接向历史插件要撤销栈。其余的写（导入、切分支、放弃、恢复）由 `rxTeamDatabase()` 自己拦。
 */
import { AiaoRxReadOnlyError, type AiaoRx, type AiaoRxMutationsMap, type HistoryScopeAPI } from '@aiao/rx';
import type { VersionManager } from '@aiao/rx-plugin-history';
import { distinctUntilChanged, map, of, startWith, switchMap, type Observable } from 'rxjs';

/** 更新的应用可写地打开过这份副本没有。 */
export interface NewerApp {
  /** 此刻的答案 */
  readonly superseded: () => boolean;
  /** 答案可能变了的时候发一次 */
  readonly changes: Observable<unknown>;
}

/**
 * 换掉一个打开着的副本上的删除与撤销入口。
 *
 * @param rx - 已连上的工作台副本
 * @param versions - 它的历史插件
 * @param newer - 更新的应用打开过没有
 * @param assertCurrent - 打开过时抛出「应用有更新，刷新页面后可用」
 */
export function guardCopy(rx: AiaoRx, versions: VersionManager, newer: NewerApp, assertCurrent: () => void): void {
  guardRemovals(rx.entityManager, assertCurrent);
  guardHistory(rx, versions, newer, assertCurrent);
}

type AnyMethod = (...args: unknown[]) => Promise<unknown>;

/**
 * 删除写下的前值里没有旧应用不认识的字段，推送整批被拒，所以在副本重开为只读之前就拒绝。新增与按字段修改不碰那些字段，照常：表单里
 * 没保存的输入还存得下。
 */
function guardRemovals(manager: AiaoRx['entityManager'], assertCurrent: () => void): void {
  const remove = manager.remove.bind(manager) as AnyMethod;
  const mutations = manager.mutations.bind(manager) as AnyMethod;
  Reflect.set(manager, 'remove', async (...args: unknown[]) => {
    assertCurrent();
    return remove(...args);
  });
  Reflect.set(manager, 'mutations', async (...args: unknown[]) => {
    const { remove: removed } = args[0] as AiaoRxMutationsMap;
    if ([...removed.values()].some(entities => entities.size)) assertCurrent();
    return mutations(...args);
  });
}

/**
 * 撤销与重做按副本能不能写来放行。
 *
 * @remarks
 * 撤销栈按库里的变更算，别的标签页写的也在里面：旧应用撤销新应用的修改，会丢掉或留错它不认识的字段。平台的历史插件不看
 * `rx.readOnly`，只读副本上照样能撤销，所以在这里换掉 `history()`：只读、或已由更新的应用打开过时没有可撤销与可重做的（列表的按钮与
 * 快捷键随之停用），直接调用也拒绝。
 */
function guardHistory(rx: AiaoRx, versions: VersionManager, newer: NewerApp, assertCurrent: () => void): void {
  const history = versions.history.bind(versions) as (options?: unknown) => HistoryScopeAPI;
  const closed$ =
    rx.readOnly ? of(true) : newer.changes.pipe(startWith(undefined), map(newer.superseded), distinctUntilChanged());
  const unlessClosed = <T>(source: Observable<T>, nothing: T): Observable<T> =>
    closed$.pipe(switchMap(closed => (closed ? of(nothing) : source)));
  const guarded = (operation: 'undo' | 'redo', run: (step?: number) => Promise<void>) => async (step?: number) => {
    assertCurrent();
    if (rx.readOnly) throw new AiaoRxReadOnlyError(operation);
    await run(step);
  };
  versions.history = options => {
    const api = history(options);
    return {
      ...api,
      undoHistories$: unlessClosed(api.undoHistories$, []),
      redoHistories$: unlessClosed(api.redoHistories$, []),
      undoCount$: unlessClosed(api.undoCount$, 0),
      redoCount$: unlessClosed(api.redoCount$, 0),
      undoBarrier$: unlessClosed(api.undoBarrier$, null),
      redoBarrier$: unlessClosed(api.redoBarrier$, null),
      undo: guarded('undo', api.undo),
      redo: guarded('redo', api.redo)
    };
  };
}
