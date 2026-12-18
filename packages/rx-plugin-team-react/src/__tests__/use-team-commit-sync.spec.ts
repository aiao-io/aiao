/**
 * `useTeamCommitSync` 的 React 绑定契约。三端同名同结构、逐条对齐：
 * - `packages/rx-plugin-team-angular/src/__tests__/use-team-commit-sync.spec.ts`
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-commit-sync.spec.ts`
 */
import type { TeamCommitSyncState } from '@aiao/rx-plugin-team';
import { act, cleanup, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { useTeamCommitSync } from '../index.js';

const idle: TeamCommitSyncState = { status: 'idle', lastPush: null, lastPull: null, error: null };

/** 交换桩：只有状态流与当前快照，与 `TeamCommitSync` 的这两个成员同形。 */
function source(initial: TeamCommitSyncState = idle) {
  const state$ = new BehaviorSubject(initial);
  return {
    state$,
    get snapshot() {
      return state$.value;
    }
  };
}

afterEach(() => cleanup());

describe('useTeamCommitSync（React）', () => {
  it('挂载当场就是当前快照', () => {
    const sync = source({ ...idle, status: 'pushing' });
    const { result } = renderHook(() => useTeamCommitSync(sync));
    expect(result.current.status).toBe('pushing');
    expect(result.current.lastPush).toBeNull();
  });

  it('推送与拉取的结果、错误随状态流更新', () => {
    const sync = source();
    const { result } = renderHook(() => useTeamCommitSync(sync));
    const error = new Error('offline');
    act(() =>
      sync.state$.next({
        status: 'idle',
        lastPush: { ok: false, reason: 'diverged', head: 'b1', uploaded: 0 },
        lastPull: { ok: true, head: 'c2', imported: 3 },
        error
      })
    );
    expect(result.current.status).toBe('idle');
    expect(result.current.lastPush).toEqual({ ok: false, reason: 'diverged', head: 'b1', uploaded: 0 });
    expect(result.current.lastPull).toEqual({ ok: true, head: 'c2', imported: 3 });
    expect(result.current.error).toBe(error);
  });

  it('卸载后退订状态流', () => {
    const sync = source();
    const { unmount } = renderHook(() => useTeamCommitSync(sync));
    expect(sync.state$.observed).toBe(true);
    unmount();
    expect(sync.state$.observed).toBe(false);
  });
});
