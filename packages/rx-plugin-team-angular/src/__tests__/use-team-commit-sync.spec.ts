/**
 * `useTeamCommitSync` 的 Angular 绑定契约。三端同名同结构、逐条对齐：
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-commit-sync.spec.ts`
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-commit-sync.spec.ts`
 */
import type { TeamCommitSyncState } from '@aiao/rx-plugin-team';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { useTeamCommitSync } from '../index';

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

function mount(sync: ReturnType<typeof source>) {
  const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  const resource = runInInjectionContext(injector, () => useTeamCommitSync(sync));
  return { injector, resource };
}

describe('useTeamCommitSync（Angular）', () => {
  it('挂载当场就是当前快照', () => {
    const { resource } = mount(source({ ...idle, status: 'pushing' }));
    expect(resource.status()).toBe('pushing');
    expect(resource.lastPush()).toBeNull();
  });

  it('推送与拉取的结果、错误随状态流更新', () => {
    const sync = source();
    const { resource } = mount(sync);
    const error = new Error('offline');
    sync.state$.next({
      status: 'idle',
      lastPush: { ok: false, reason: 'diverged', head: 'b1', uploaded: 0 },
      lastPull: { ok: true, head: 'c2', imported: 3 },
      error
    });
    expect(resource.status()).toBe('idle');
    expect(resource.lastPush()).toEqual({ ok: false, reason: 'diverged', head: 'b1', uploaded: 0 });
    expect(resource.lastPull()).toEqual({ ok: true, head: 'c2', imported: 3 });
    expect(resource.error()).toBe(error);
  });

  it('卸载后退订状态流', () => {
    const sync = source();
    const { injector } = mount(sync);
    expect(sync.state$.observed).toBe(true);
    injector.destroy();
    expect(sync.state$.observed).toBe(false);
  });
});
