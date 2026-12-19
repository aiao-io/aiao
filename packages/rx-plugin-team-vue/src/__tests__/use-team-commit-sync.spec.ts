/**
 * `useTeamCommitSync` 的 Vue 绑定契约。三端同名同结构、逐条对齐：
 * - `packages/rx-plugin-team-angular/src/__tests__/use-team-commit-sync.spec.ts`
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-commit-sync.spec.ts`
 */
import type { TeamCommitSyncState } from '@aiao/rx-plugin-team';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { effectScope } from 'vue';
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
  const scope = effectScope();
  const resource = scope.run(() => useTeamCommitSync(sync));
  if (!resource) throw new Error('effect scope did not run');
  return { scope, resource };
}

describe('useTeamCommitSync（Vue）', () => {
  it('挂载当场就是当前快照', () => {
    const { resource } = mount(source({ ...idle, status: 'pushing' }));
    expect(resource.status.value).toBe('pushing');
    expect(resource.lastPush.value).toBeNull();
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
    expect(resource.status.value).toBe('idle');
    expect(resource.lastPush.value).toEqual({ ok: false, reason: 'diverged', head: 'b1', uploaded: 0 });
    expect(resource.lastPull.value).toEqual({ ok: true, head: 'c2', imported: 3 });
    expect(resource.error.value).toBe(error);
  });

  it('卸载后退订状态流', () => {
    const sync = source();
    const { scope } = mount(sync);
    expect(sync.state$.observed).toBe(true);
    scope.stop();
    expect(sync.state$.observed).toBe(false);
  });
});
