import {
  watchWorkingTreeStatus,
  type WorkingTreeLiveStatus,
  type WorkingTreeQueryState
} from '@aiao/rx-plugin-working-tree';
import { useAiaoRx } from '@aiao/rx-vue';
import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

/**
 * 订阅当前分支的工作树状态流（US-330）。
 *
 * @returns 一格查询状态：订阅即 `loading`；之后每次本地写入（含同一个库其他标签页的写入）与命令之后推一份，
 *   干净工作树是 `empty`，有未提交是 `success`；流以错误结束（如未启用提交能力）是 `error`
 * @throws 没有 provider、数据库尚未就绪时（与 `useAiaoRx` 同语义）；库上没装工作树插件时
 *
 * @remarks
 * **必须在 setup 中调用**：所在的作用域销毁时退订。三端等价实现：Angular `useWorkingTreeStatus()` 返回 `Signal`、
 * React `useWorkingTreeStatus()` 返回渲染值，相位与取值一致。
 *
 * @example
 * ```vue
 * <script lang="ts" setup>
 * const status = useWorkingTreeStatus();
 * </script>
 * <template>
 *   <span v-if="status.phase === 'success'">{{ status.value.entryCount }} 条未推送</span>
 * </template>
 * ```
 *
 * @public
 */
export const useWorkingTreeStatus = (): ComputedRef<WorkingTreeQueryState<WorkingTreeLiveStatus>> => {
  const database = useAiaoRx();
  const state = shallowRef<WorkingTreeQueryState<WorkingTreeLiveStatus>>({ phase: 'idle' });
  onScopeDispose(watchWorkingTreeStatus(database, next => (state.value = next)));
  return computed(() => state.value);
};
