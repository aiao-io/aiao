/**
 * `useSyncState` —— React 侧。
 *
 * @remarks
 * 与 `packages/rx-angular/src/__tests__/use-sync-state.spec.ts`、
 * `packages/rx-vue/src/__tests__/use-sync-state.spec.ts` **逐条对齐**：三端共用同一份
 * 语义（同名字段、同初值来源、同退订时机、无 provider 时同样抛错），只是容器形态不同 ——
 * React 是渲染快照，Angular 是 `Signal`，Vue 是 `ComputedRef`。
 *
 * 行为断言全部打在**真的** `SyncStateHub` 上而不是探针：这一层要证明的是「面板显示的
 * 是不是库当前的同步状态」，断言方法被调用过只能证明有人喊了一声。`state$` 外面再包一层
 * 是为了让「退订」这件事可断言 —— hub 自己没有暴露订阅数。
 */
import { AiaoRx, SyncStateHub, type SyncState } from '@aiao/rx';
import { SYNC_REJECTIONS_FIXTURE, SYNC_REJECTIONS_NEXT_ROUND_FIXTURE } from '@aiao/rx-test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { BehaviorSubject, Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxProvider } from '../rx-react.js';
import { useSyncState } from '../use-sync-state.js';

afterEach(cleanup);

const createFixture = () => {
  const hub = new SyncStateHub({ online$: new BehaviorSubject(true) });
  const teardown = vi.fn();
  const state$ = new Observable<SyncState>(subscriber => {
    const inner = hub.state$.subscribe(subscriber);
    return () => {
      teardown();
      inner.unsubscribe();
    };
  });
  const rx = {
    syncState: {
      state$,
      get snapshot(): SyncState {
        return hub.snapshot;
      }
    }
  } as unknown as AiaoRx;

  return { hub, rx, teardown };
};

const renderWithProvider = (rx: AiaoRx) =>
  renderHook(() => useSyncState(), {
    wrapper: ({ children }) => <AiaoRxProvider db={rx}>{children}</AiaoRxProvider>
  });

describe('useSyncState', () => {
  it('初值就是库当前的同步快照', () => {
    const { hub, rx } = createFixture();
    hub.reportOutboxCount(2);
    hub.reportConflict({ namespace: 'public', entity: 'Recipe', entityId: 'r-1', winner: 'remote' });

    const { result } = renderWithProvider(rx);

    expect(result.current.online).toBe(true);
    expect(result.current.pendingCount).toBe(2);
    expect(result.current.syncing).toBe(false);
    expect(result.current.lastError).toBeNull();
    expect(result.current.lastConflict).toMatchObject({ entityId: 'r-1', winner: 'remote' });
  });

  it('离线写入队后待推数跟着涨', () => {
    const { hub, rx } = createFixture();
    const { result } = renderWithProvider(rx);
    expect(result.current.pendingCount).toBe(0);

    act(() => hub.reportOfflineWrite());

    expect(result.current.pendingCount).toBe(1);
  });

  it('一轮回推期间 syncing 为真，收尾后复位', () => {
    const { hub, rx } = createFixture();
    const { result } = renderWithProvider(rx);

    act(() => hub.beginRound());
    expect(result.current.syncing).toBe(true);

    act(() => hub.endRound());
    expect(result.current.syncing).toBe(false);
  });

  it('回推失败落在 lastError，成功一轮后清空', () => {
    const { hub, rx } = createFixture();
    const { result } = renderWithProvider(rx);
    const failure = new Error('remote unreachable');

    act(() => hub.reportError(failure));
    expect(result.current.lastError).toBe(failure);

    act(() => hub.reportSuccess());
    expect(result.current.lastError).toBeNull();
  });

  // 冲突是历史事实，不该被后续的成功抹掉 —— 用户需要知道自己离线时的改动被判负过
  it('冲突判定留在 lastConflict，不被后续成功清空', () => {
    const { hub, rx } = createFixture();
    const { result } = renderWithProvider(rx);

    act(() => hub.reportConflict({ namespace: 'public', entity: 'Recipe', entityId: 'r-2', winner: 'remote' }));
    act(() => hub.reportSuccess());

    expect(result.current.lastConflict).toMatchObject({ namespace: 'public', entity: 'Recipe', entityId: 'r-2' });
  });

  // US-218 AC#16：被拒列表是历史事实，与 lastConflict 同理不被后续成功清空；下一轮有被拒时整体替换
  it('被拒列表读到 hub 上报的同一引用，成功一轮仍保留，再上报整体替换', () => {
    const { hub, rx } = createFixture();
    const { result } = renderWithProvider(rx);
    expect(result.current.lastRejections).toEqual([]);

    act(() => hub.reportRejections(SYNC_REJECTIONS_FIXTURE));
    expect(result.current.lastRejections).toBe(SYNC_REJECTIONS_FIXTURE);

    act(() => hub.reportSuccess());
    expect(result.current.lastRejections).toBe(SYNC_REJECTIONS_FIXTURE);

    act(() => hub.reportRejections(SYNC_REJECTIONS_NEXT_ROUND_FIXTURE));
    expect(result.current.lastRejections).toBe(SYNC_REJECTIONS_NEXT_ROUND_FIXTURE);
  });

  // RV-01a1bb2cb3a0 的三端对照：Provider 换库后跟随新库，旧库订阅当场释放
  it('Provider 换库后跟随新库，旧库后续变化不再影响面板', () => {
    const first = createFixture();
    const second = createFixture();
    first.hub.reportOutboxCount(1);
    second.hub.reportOutboxCount(20);
    let db = first.rx;
    const { result, rerender, unmount } = renderHook(() => useSyncState(), {
      wrapper: ({ children }) => <AiaoRxProvider db={db}>{children}</AiaoRxProvider>
    });
    expect(result.current.pendingCount).toBe(1);

    db = second.rx;
    rerender();

    expect(result.current.pendingCount).toBe(20);
    expect(first.teardown).toHaveBeenCalledTimes(1);
    act(() => {
      first.hub.reportOutboxCount(7);
      second.hub.reportOutboxCount(21);
    });
    expect(result.current.pendingCount).toBe(21);

    unmount();
    expect(second.teardown).toHaveBeenCalledTimes(1);
  });

  it('卸载时退订上游', () => {
    const { rx, teardown } = createFixture();
    const { unmount } = renderWithProvider(rx);
    expect(teardown).not.toHaveBeenCalled();

    unmount();

    expect(teardown).toHaveBeenCalledTimes(1);
  });

  // 状态没变时必须返回**同一个**对象引用：useSyncExternalStore 拿它判要不要重渲染，
  // 每次新建对象会让任何一次父级重渲染都触发一轮无谓的重渲染，
  // 调用方也没法把它安全地放进 useEffect / useMemo 的依赖数组。
  it('状态不变时快照引用稳定', () => {
    const { hub, rx } = createFixture();
    const { result, rerender } = renderWithProvider(rx);
    const first = result.current;

    rerender();
    expect(result.current).toBe(first);

    act(() => hub.reportOfflineWrite());
    expect(result.current).not.toBe(first);
  });

  // 没有库就没有同步状态可言。这里不返回一份「一切正常」的默认值：
  // 那会把「面板没接上」伪装成「没有待推变更」，恰好是最需要出声的时候不出声。
  it('没有 Provider 时抛错，不返回伪造的正常态', () => {
    expect(() => renderHook(() => useSyncState())).toThrow(/No AiaoRX instance found/);
  });
});
