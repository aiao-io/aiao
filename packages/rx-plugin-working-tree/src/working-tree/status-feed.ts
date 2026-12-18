/**
 * @fileoverview 三端 `useWorkingTreeStatus()` 共用的订阅（US-330）：把 `workingTree.status$` 接成一格查询状态。
 *
 * @remarks
 * 三端只决定这一格装进 `Signal`、渲染值还是 `ShallowRef`，以及什么时候退订；
 * 「先进 loading」「干净工作树算 empty」「流结束算 error」是同一份语义，写在这里。
 */

import type { AiaoRx } from '@aiao/rx';
import { AiaoRxError } from '@aiao/rx';
import type { WorkingTreeQueryState, WorkingTreeStateSink } from './async-state.js';
import type { WorkingTreeLiveStatus } from './live-status.js';
import type { WorkingTreeManager } from './working-tree-facade.js';

/**
 * 订阅当前分支的工作树状态流，每一次相位变化交给 `sink`。
 *
 * @param database - 宿主库；取它的 `workingTree.status$`
 * @param sink - 相位落点
 * @returns 退订函数；三端在组件销毁时调用
 * @throws {@link AiaoRxError} 库上没有 `workingTree` 入口时
 *
 * @remarks
 * 订阅时先落 `loading`；每推一份，未提交条数为 0 落 `empty`，否则落 `success`；流以错误结束（未启用、读失败）落 `error`，
 * 不再推，要重试就重新订阅（重建组件）。
 *
 * @public
 */
export const watchWorkingTreeStatus = (
  database: AiaoRx,
  sink: WorkingTreeStateSink<WorkingTreeQueryState<WorkingTreeLiveStatus>>
): (() => void) => {
  const workingTree: WorkingTreeManager | undefined = database.workingTree;
  if (!workingTree) {
    throw new AiaoRxError('这个数据库上没有 workingTree 入口：它由 use(aiaoRxPluginWorkingTree) 在插件构造时挂上。');
  }
  sink({ phase: 'loading' });
  const subscription = workingTree.status$.subscribe({
    next: value => sink(value.entryCount === 0 ? { phase: 'empty', value } : { phase: 'success', value }),
    error: (cause: unknown) =>
      sink({ phase: 'error', error: cause instanceof Error ? cause : new Error(String(cause)) })
  });
  return () => subscription.unsubscribe();
};
