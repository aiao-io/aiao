<script setup lang="ts">
/**
 * 顶栏同步组的 Vue 替换示例（ADMIN-US-227 AC#6，D-26 改为单按钮）：用 Vue 原生组件实现与内置同步组同一份 testid 契约。
 *
 * @remarks
 * 状态与命令只经 `useSyncWorkbench()` 取。按钮的动作（先拉取，其次推送，都没有时检查更新）由内核的 `action` 给出，停用原因
 * 按协作包的 `syncActionReason()` 取；外壳判为移动端时按钮只显示图标与徽标，可访问名称带单位读出待推送与待拉取。
 * 文案沿用协作词条（`collaboration.<中文原文>`），经应用的 i18n 运行时翻译。
 * 本文件不被任何路由或根组件引用，因此不进生产包；要替换内置同步组时，把它放进 `AdminLayout` 的 `#header-end`、排在账号菜单之前。
 */
import { useAdminStore } from '@aiao/rx-admin-vue';
import { useI18n } from '@aiao/rx-i18n-vue';
import { CloudDownload, CloudUpload, RefreshCw, X } from '@lucide/vue';
import {
  showsSyncRoundResult,
  syncActionReason,
  type SyncAction,
  type SyncDisabledReason
} from '@aiao/rx-collaboration';
import { computed, ref, useId } from 'vue';
import { useSyncWorkbench } from '../sync-workbench';
import { workbenchShell } from '../workbench-shell';

/** 同步按钮在各动作下的文字与图标。 */
const faces = {
  pull: { text: '拉取', icon: CloudDownload },
  push: { text: '推送', icon: CloudUpload },
  check: { text: '检查更新', icon: RefreshCw }
} as const satisfies Record<SyncAction, unknown>;

const {
  round,
  running,
  pushable,
  pullable,
  lastResult,
  action,
  pushDisabledReason,
  pullDisabledReason,
  push,
  pull,
  check
} = useSyncWorkbench();
const { t } = useI18n();
const id = useId();
const compact = useAdminStore(workbenchShell.isMobile);
const dismissedRound = ref(0);

/** 协作词条的译文。 */
const label = (text: string, values: Record<string, unknown> = {}): string => t(`collaboration.${text}`, values);
const reasonText = (reason: SyncDisabledReason): string => label('{v0}。{v1}', { v0: reason.reason, v1: reason.next });

const face = computed(() => faces[action.value]);
/** 同步按钮此刻的停用原因：推送看推送的，拉取与检查更新看拉取的。 */
const reason = computed(() =>
  syncActionReason({
    action: action.value,
    pushDisabledReason: pushDisabledReason.value,
    pullDisabledReason: pullDisabledReason.value
  })
);
/** 带单位的待推送与待拉取：拉取时先写待拉取的数。 */
const counts = computed(() => {
  const values = { v0: pushable.value, v1: pullable.value };
  if (pullable.value === null) return label('待推送 {v0} 条记录，待拉取尚未检查', { v0: pushable.value });
  if (action.value === 'pull') return label('待拉取 {v1} 个版本，待推送 {v0} 条记录', values);
  return label('待推送 {v0} 条记录，待拉取 {v1} 个版本', values);
});
/**
 * 同步按钮的可访问名称：动作名加带单位的待推送与待拉取。两个徽标都在时，看得见的「拉取 ↓M ↑N」整段写在开头
 * （WCAG 2.5.3 标签在名称里）。
 */
const name = computed(() => {
  const badges = pullable.value && pushable.value ? ` ↓${pullable.value} ↑${pushable.value}` : '';
  return label('{v0}：{v1}', { v0: `${label(face.value.text)}${badges}`, v1: counts.value });
});
/** 本轮的结果提示：保留到下一轮开始或被关闭。 */
const result = computed(() => {
  const current = lastResult.value;
  return current && !running.value && current.round > dismissedRound.value && showsSyncRoundResult(current) ?
      current
    : null;
});

/** 点击时再按停用原因判一次：被拦下不调用命令。 */
const run = (): void => {
  if (reason.value) return;
  const commands = { pull, push, check };
  void commands[action.value]();
};
</script>

<template>
  <div
    class="relative flex items-center gap-1.5"
    :aria-label="label('推送与拉取')"
    :data-sync-round="round"
    data-testid="workbench-sync-group"
    data-example="sync-group-example"
    role="group"
  >
    <button
      class="btn btn-sm btn-ghost gap-1.5 text-sm font-medium"
      :class="{ 'btn-disabled pointer-events-auto': !!reason }"
      :aria-busy="running ? 'true' : undefined"
      :aria-describedby="reason ? `${id}-reason` : undefined"
      :aria-disabled="reason ? 'true' : undefined"
      :aria-label="name"
      :data-action="action"
      :title="reason ? reasonText(reason) : undefined"
      data-testid="sync-action"
      type="button"
      @click="run"
    >
      <component
        :is="face.icon"
        class="size-4"
        aria-hidden="true"
      />
      <template v-if="!compact">{{ label(face.text) }}</template>
      <span
        v-if="running"
        class="loading loading-spinner loading-xs"
      />
      <span
        v-if="pullable"
        class="badge badge-primary badge-sm gap-0.5"
        aria-hidden="true"
        >↓<span data-testid="sync-pullable-count">{{ pullable }}</span></span
      >
      <span
        v-if="pushable"
        class="badge badge-primary badge-sm gap-0.5"
        aria-hidden="true"
        >↑<span data-testid="sync-pushable-count">{{ pushable }}</span></span
      >
    </button>
    <span
      v-if="reason"
      :id="`${id}-reason`"
      class="sr-only"
      >{{ reasonText(reason) }}</span
    >
  </div>
  <div
    v-if="result"
    class="alert alert-soft mt-1 flex items-start gap-2 text-sm"
    :class="result.kind === 'success' ? 'alert-success' : 'alert-error'"
    :data-kind="result.kind"
    :data-source="`sync-round-${result.round}`"
    :role="result.kind === 'success' ? 'status' : 'alert'"
    data-testid="sync-result"
  >
    <span class="min-w-0 flex-1">{{ result.message }}</span>
    <button
      class="btn btn-xs btn-ghost btn-square"
      :aria-label="label('关闭')"
      :title="label('关闭')"
      type="button"
      @click="dismissedRound = result.round"
    >
      <X
        class="size-3.5"
        aria-hidden="true"
      />
    </button>
  </div>
</template>
