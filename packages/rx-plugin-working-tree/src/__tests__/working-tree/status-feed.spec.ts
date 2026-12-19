/**
 * @fileoverview US-330：三端共用的状态流订阅把 `status$` 接成一格查询状态。
 */

import type { AiaoRx } from '@aiao/rx';
import { Subject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import type { WorkingTreeQueryState } from '../../working-tree/async-state.js';
import type { WorkingTreeLiveStatus } from '../../working-tree/live-status.js';
import { watchWorkingTreeStatus } from '../../working-tree/status-feed.js';

const liveWith = (entryCount: number): WorkingTreeLiveStatus => ({
  branchId: 'main',
  entryCount,
  clean: entryCount === 0,
  restoring: false,
  conflicted: false,
  byOrigin: { local: entryCount, remote_sync: 0 },
  activationRevision: 1,
  headRevision: 2,
  workingTreeRevision: 3,
  byEntity: entryCount === 0 ? [] : [{ namespace: 'app', entity: 'Note', count: entryCount }]
});

const createFixture = () => {
  const status$ = new Subject<WorkingTreeLiveStatus>();
  const phases: WorkingTreeQueryState<WorkingTreeLiveStatus>[] = [];
  const database = { workingTree: { status$ } } as unknown as AiaoRx;
  const stop = watchWorkingTreeStatus(database, state => phases.push(state));
  return { status$, phases, stop };
};

describe('watchWorkingTreeStatus（US-330）', () => {
  it('订阅即 loading；干净工作树落 empty，有未提交落 success', () => {
    const { status$, phases } = createFixture();

    status$.next(liveWith(0));
    status$.next(liveWith(2));

    expect(phases).toEqual([
      { phase: 'loading' },
      { phase: 'empty', value: liveWith(0) },
      { phase: 'success', value: liveWith(2) }
    ]);
  });

  it('流以错误结束落 error，错误原样', () => {
    const { status$, phases } = createFixture();
    const failure = new Error('未启用');

    status$.error(failure);

    expect(phases.at(-1)).toEqual({ phase: 'error', error: failure });
  });

  it('流以不是 Error 的值结束：包成 Error，消息是它的字符串形态', () => {
    const { status$, phases } = createFixture();

    status$.error('读失败');

    expect(phases.at(-1)).toEqual({ phase: 'error', error: new Error('读失败') });
  });

  it('退订之后不再落状态', () => {
    const { status$, phases, stop } = createFixture();

    stop();
    status$.next(liveWith(1));

    expect(phases).toEqual([{ phase: 'loading' }]);
    expect(status$.observed).toBe(false);
  });

  it('库上没有工作树入口时抛错', () => {
    expect(() => watchWorkingTreeStatus({} as AiaoRx, () => undefined)).toThrow(/aiaoRxPluginWorkingTree/);
  });
});
