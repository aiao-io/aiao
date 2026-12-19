import type {
  TeamCommitError,
  TeamMergeBlocker,
  TeamMergeReceipt,
  TeamPullEntries,
  TeamPullSession,
  TeamPullSessionStatus,
  TeamPullView
} from '@aiao/rx-plugin-team';
import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

/**
 * {@link useTeamPull} 的返回值。
 *
 * @remarks
 * 字段与 `TeamPullSessionState` 一一对应，只是每一项各自装进 `ComputedRef`：成员可以安全解构，模板只读了 `can` 时
 * `view` 里别的变化不会让它重新求值。
 *
 * 三端等价实现：Angular `useTeamPull`（`Signal`）、React `useTeamPull`（渲染快照），字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export interface TeamPullResource {
  /** 进行中的操作：`idle`、`loading` 或 `working`。 */
  readonly status: ComputedRef<TeamPullSessionStatus>;
  /** 读到的 PR：当前候选、审核历史、阶段进度、阻塞原因与调用者的入口；还没读到为 `null`。 */
  readonly view: ComputedRef<TeamPullView | null>;
  /** 调用者的入口：服务端按同一份规则判定；还没读到时全部为 `false`。 */
  readonly can: ComputedRef<TeamPullEntries>;
  /** 合并的阻塞原因。 */
  readonly blockers: ComputedRef<readonly TeamMergeBlocker[]>;
  /** 上一次合并的回执。 */
  readonly lastMerge: ComputedRef<TeamMergeReceipt | null>;
  /** 上一次操作的错误（错误码与命令入口一致）；下一次开始时清空。 */
  readonly error: ComputedRef<TeamCommitError | null>;
}

/** 绑定只读会话的状态流与当前快照：传 `TeamPullSession` 本身即可。 */
export type TeamPullSource = Pick<TeamPullSession, 'state$' | 'snapshot'>;

/**
 * 订阅一个数据 PR 的会话（US-322）：读到的 PR、调用者的入口、阻塞原因、上一次合并的回执与错误。命令（生成候选、批准、
 * 要求修改、撤销、合并、关闭、重开，US-338 的一步送审、一键合并、批准并合并与开关自动合并，以及 US-339 的刷新过期的候选、
 * 改标题与描述、转草稿或待审核与改指来源）由应用直接调会话的方法；对应的入口在 `can` 里（`refreshCandidate`、`edit`、
 * `convertToDraft`、`markReady`、`retarget`）。
 *
 * @param session - 数据 PR 的会话（`team.pull({ teamId, appId }, pullId)`）
 * @returns 见 {@link TeamPullResource}
 *
 * @example
 * ```vue
 * <script lang="ts" setup>
 * const { can, error } = useTeamPull(session);
 * </script>
 *
 * <template>
 *   <button v-if="can.approve" @click="session.approve()">批准</button>
 *   <button v-if="can.merge" @click="session.merge()">合并</button>
 *   <p v-if="error">{{ error.code }}</p>
 * </template>
 * ```
 *
 * @remarks
 * 必须在 setup（或别的 effect 作用域）里调用：订阅随当前作用域销毁自动退订。状态流由 BehaviorSubject 支撑，订阅当场就覆盖初值。
 *
 * @public
 */
export function useTeamPull(session: TeamPullSource): TeamPullResource {
  const state = shallowRef(session.snapshot);
  const subscription = session.state$.subscribe(next => {
    state.value = next;
  });
  onScopeDispose(() => subscription.unsubscribe());
  return {
    status: computed(() => state.value.status),
    view: computed(() => state.value.view),
    can: computed(() => state.value.can),
    blockers: computed(() => state.value.blockers),
    lastMerge: computed(() => state.value.lastMerge),
    error: computed(() => state.value.error)
  };
}
