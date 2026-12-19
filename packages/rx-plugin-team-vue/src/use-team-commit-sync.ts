import {
  teamCommitLandingOf,
  type TeamCommitLanding,
  type TeamCommitPullResult,
  type TeamCommitPushResult,
  type TeamCommitSync,
  type TeamCommitSyncStatus
} from '@aiao/rx-plugin-team';
import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

/**
 * {@link useTeamCommitSync} 的返回值。
 *
 * @remarks
 * 字段与 `TeamCommitSyncState` 一一对应，只是每一项各自装进 `ComputedRef`：成员可以安全解构，模板只读了 `status` 时
 * `lastPull` 的变化不会让它重新求值。另有 `landing`（US-336）：由 `lastPull` 按 `teamCommitLandingOf` 推出的落地结果。
 *
 * 三端等价实现：Angular `useTeamCommitSync`（`Signal`）、React `useTeamCommitSync`（渲染快照），字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export interface TeamCommitSyncResource {
  /** 进行中的操作：`idle`、`pushing` 或 `pulling`。 */
  readonly status: ComputedRef<TeamCommitSyncStatus>;
  /** 上一次推送的结果。 */
  readonly lastPush: ComputedRef<TeamCommitPushResult | null>;
  /** 上一次拉取的结果。 */
  readonly lastPull: ComputedRef<TeamCommitPullResult | null>;
  /** 上一次操作抛出的错误；下一次开始时清空。 */
  readonly error: ComputedRef<Error | null>;
  /** 上一次拉取的落地结果（US-336）：回到主干、哪条本机分支已合并、有没有未推送修改；不带 `landing` 的拉取为 `null`。 */
  readonly landing: ComputedRef<TeamCommitLanding | null>;
}

/** 绑定只读交换的状态流与当前快照：传 `TeamCommitSync` 本身即可。 */
export type TeamCommitSyncSource = Pick<TeamCommitSync, 'state$' | 'snapshot'>;

/**
 * 订阅提交交换的状态：进行中的推送或拉取、上一次的结果与错误。
 *
 * @param sync - 提交交换（`team.commitSync({ teamId, appId })`，推送与拉取由应用调用）
 * @returns 见 {@link TeamCommitSyncResource}
 *
 * @example
 * ```vue
 * <script lang="ts" setup>
 * const { status, lastPush } = useTeamCommitSync(sync);
 * </script>
 *
 * <template>
 *   <button :disabled="status !== 'idle'" @click="sync.push({ ref, expectedHead })">上传</button>
 *   <p v-if="lastPush?.ok === false">别人先推进了这条分支，请另存为新分支</p>
 * </template>
 * ```
 *
 * @remarks
 * 必须在 setup（或别的 effect 作用域）里调用：订阅随当前作用域销毁自动退订。状态流由 BehaviorSubject 支撑，订阅当场就覆盖初值。
 *
 * @public
 */
export function useTeamCommitSync(sync: TeamCommitSyncSource): TeamCommitSyncResource {
  const state = shallowRef(sync.snapshot);
  const subscription = sync.state$.subscribe(next => {
    state.value = next;
  });
  onScopeDispose(() => subscription.unsubscribe());
  return {
    status: computed(() => state.value.status),
    lastPush: computed(() => state.value.lastPush),
    lastPull: computed(() => state.value.lastPull),
    error: computed(() => state.value.error),
    landing: computed(() => teamCommitLandingOf(state.value.lastPull))
  };
}
