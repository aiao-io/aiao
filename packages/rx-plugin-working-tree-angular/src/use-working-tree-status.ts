import { useAiaoRx } from '@aiao/rx-angular';
import {
  watchWorkingTreeStatus,
  type WorkingTreeLiveStatus,
  type WorkingTreeQueryState
} from '@aiao/rx-plugin-working-tree';
import { DestroyRef, inject, signal, type Signal } from '@angular/core';

/**
 * 订阅当前分支的工作树状态流（US-330）。
 *
 * @returns 一格查询状态：订阅即 `loading`；之后每次本地写入（含同一个库其他标签页的写入）与命令之后推一份，
 *   干净工作树是 `empty`，有未提交是 `success`；流以错误结束（如未启用提交能力）是 `error`
 * @throws 没有 provider、数据库尚未就绪时（与 `useAiaoRx` 同语义）；库上没装工作树插件时
 *
 * @remarks
 * **必须在 Angular 注入上下文中调用**：随所在的注入上下文销毁时退订。三端等价实现：React `useWorkingTreeStatus()`
 * 返回渲染值、Vue `useWorkingTreeStatus()` 返回 `ComputedRef`，相位与取值一致。
 *
 * @example
 * ```ts
 * readonly status = useWorkingTreeStatus();
 * readonly unpushed = computed(() => (this.status().phase === 'success' ? this.status().value.entryCount : 0));
 * ```
 *
 * @public
 */
export const useWorkingTreeStatus = (): Signal<WorkingTreeQueryState<WorkingTreeLiveStatus>> => {
  const database = useAiaoRx();
  const state = signal<WorkingTreeQueryState<WorkingTreeLiveStatus>>({ phase: 'idle' });
  const stop = watchWorkingTreeStatus(database, next => state.set(next));
  inject(DestroyRef).onDestroy(stop);
  return state.asReadonly();
};
