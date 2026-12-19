import type { TeamCommitError, TeamPullListItem, TeamReviewInbox, TeamReviewInboxStatus } from '@aiao/rx-plugin-team';
import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

/**
 * {@link useTeamReviewInbox} 的返回值。
 *
 * @remarks
 * 字段与 `TeamReviewInboxState` 一一对应，只是每一项各自装进 `ComputedRef`：成员可以安全解构，模板只读了 `items` 时
 * `error` 的变化不会让它重新求值。
 *
 * 三端等价实现：Angular `useTeamReviewInbox`（`Signal`）、React `useTeamReviewInbox`（渲染快照），字段名与语义完全一致，
 * 只是容器形态不同。
 *
 * @public
 */
export interface TeamReviewInboxResource {
  /** 进行中的操作：`idle` 或 `loading`。 */
  readonly status: ComputedRef<TeamReviewInboxStatus>;
  /** 能批准、尚未批准的打开着的 PR，每条带服务端判定的入口；还没读到为 `null`。 */
  readonly items: ComputedRef<readonly TeamPullListItem[] | null>;
  /** 上一次读取的错误（错误码与命令入口一致）；下一次开始时清空。 */
  readonly error: ComputedRef<TeamCommitError | null>;
}

/** 绑定只读收件箱的状态流与当前快照：传 `TeamReviewInbox` 本身即可。 */
export type TeamReviewInboxSource = Pick<TeamReviewInbox, 'state$' | 'snapshot'>;

/**
 * 订阅一个分区里当前用户的审核收件箱（US-342）：能批准、尚未批准的打开着的 PR 与读取的错误。什么时候重读由应用决定
 * （调收件箱的 `refresh()`，比如团队频道的 `changed` 带 `pulls` 时）。
 *
 * @param inbox - 审核收件箱（`team.inbox({ teamId, appId })`）
 * @returns 见 {@link TeamReviewInboxResource}
 *
 * @example
 * ```vue
 * <script lang="ts" setup>
 * const { items, error } = useTeamReviewInbox(inbox);
 * </script>
 *
 * <template>
 *   <li v-for="item in items ?? []" :key="item.pull.pullId">{{ item.pull.title }}</li>
 *   <p v-if="error">{{ error.code }}</p>
 * </template>
 * ```
 *
 * @remarks
 * 必须在 setup（或别的 effect 作用域）里调用：订阅随当前作用域销毁自动退订。状态流由 BehaviorSubject 支撑，订阅当场就覆盖初值。
 *
 * @public
 */
export function useTeamReviewInbox(inbox: TeamReviewInboxSource): TeamReviewInboxResource {
  const state = shallowRef(inbox.snapshot);
  const subscription = inbox.state$.subscribe(next => {
    state.value = next;
  });
  onScopeDispose(() => subscription.unsubscribe());
  return {
    status: computed(() => state.value.status),
    items: computed(() => state.value.items),
    error: computed(() => state.value.error)
  };
}
