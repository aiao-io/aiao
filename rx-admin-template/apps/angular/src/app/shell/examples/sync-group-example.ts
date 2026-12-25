/**
 * 顶栏同步组的 Angular 替换示例（ADMIN-US-227 AC#6，D-26 改为单按钮）：用 Angular 原生组件实现与内置同步组同一份 testid 契约。
 *
 * @remarks
 * 状态与命令只经 `useSyncWorkbench()` 取。按钮的动作（先拉取，其次推送，都没有时检查更新）由内核的 `action` 给出，停用原因
 * 按协作包的 `syncActionReason()` 取；外壳判为移动端时按钮只显示图标与徽标，可访问名称带单位读出待推送与待拉取。
 * 文案沿用协作词条（`collaboration.<中文原文>`），经应用的 i18n 运行时翻译。
 * 本文件不被任何路由或根组件引用，因此不进生产包；要替换内置同步组时，把它放进 `AdminLayout` 的 `headerEnd`、排在账号菜单之前。
 */
import { injectAdminStore } from '@aiao/rx-admin-angular';
import {
  showsSyncRoundResult,
  syncActionReason,
  type SyncAction,
  type SyncDisabledReason
} from '@aiao/rx-collaboration';
import { useI18n } from '@aiao/rx-i18n-angular';
import { Component, computed, signal } from '@angular/core';
import { LucideCloudDownload, LucideCloudUpload, LucideDynamicIcon, LucideRefreshCw, LucideX } from '@lucide/angular';
import { useSyncWorkbench } from '../sync-workbench';
import { workbenchShell } from '../workbench-shell';

/** 同步按钮在各动作下的文字与图标。 */
const faces = {
  pull: { text: '拉取', icon: LucideCloudDownload },
  push: { text: '推送', icon: LucideCloudUpload },
  check: { text: '检查更新', icon: LucideRefreshCw }
} as const satisfies Record<SyncAction, unknown>;

let sequence = 0;

/** 顶栏同步组的 Angular 替换示例：单个同步按钮与操作结果（状态标识在底部状态栏）。 */
@Component({
  selector: 'app-sync-group-example',
  imports: [LucideDynamicIcon, LucideX],
  host: { style: 'display: contents' },
  template: `
    <div
      class="relative flex items-center gap-1.5"
      [attr.aria-label]="label('推送与拉取')"
      [attr.data-sync-round]="sync.round()"
      data-example="sync-group-example"
      data-testid="workbench-sync-group"
      role="group"
    >
      @let current = reason();
      <button
        class="btn btn-sm btn-ghost gap-1.5 text-sm font-medium"
        [attr.aria-busy]="sync.running() ? 'true' : null"
        [attr.aria-describedby]="current ? id + '-reason' : null"
        [attr.aria-disabled]="current ? 'true' : null"
        [attr.aria-label]="name()"
        [attr.data-action]="sync.action()"
        [attr.title]="current ? reasonText(current) : null"
        [class.btn-disabled]="!!current"
        [class.pointer-events-auto]="!!current"
        (click)="run()"
        data-testid="sync-action"
        type="button"
      >
        <svg class="size-4" [lucideIcon]="face().icon" aria-hidden="true"></svg>
        @if (!compact()) {
          {{ label(face().text) }}
        }
        @if (sync.running()) {
          <span class="loading loading-spinner loading-xs"></span>
        }
        @if (sync.pullable()) {
          <span class="badge badge-primary badge-sm gap-0.5" aria-hidden="true"
            >↓<span data-testid="sync-pullable-count">{{ sync.pullable() }}</span></span
          >
        }
        @if (sync.pushable()) {
          <span class="badge badge-primary badge-sm gap-0.5" aria-hidden="true"
            >↑<span data-testid="sync-pushable-count">{{ sync.pushable() }}</span></span
          >
        }
      </button>
      @if (current) {
        <span class="sr-only" [id]="id + '-reason'">{{ reasonText(current) }}</span>
      }
    </div>
    @if (result(); as current) {
      <div
        class="alert alert-soft mt-1 flex items-start gap-2 text-sm"
        [attr.data-kind]="current.kind"
        [attr.data-source]="'sync-round-' + current.round"
        [attr.role]="current.kind === 'success' ? 'status' : 'alert'"
        [class.alert-error]="current.kind !== 'success'"
        [class.alert-success]="current.kind === 'success'"
        data-testid="sync-result"
      >
        <span class="min-w-0 flex-1">{{ current.message }}</span>
        <button
          class="btn btn-xs btn-ghost btn-square"
          [attr.aria-label]="label('关闭')"
          [title]="label('关闭')"
          (click)="dismissedRound.set(current.round)"
          type="button"
        >
          <svg class="size-3.5" aria-hidden="true" lucideX></svg>
        </button>
      </div>
    }
  `
})
export class SyncGroupExample {
  private readonly t = useI18n().t;
  protected readonly compact = injectAdminStore(workbenchShell.isMobile);
  protected readonly sync: ReturnType<typeof useSyncWorkbench> = useSyncWorkbench();
  protected readonly id = `sync-group-example-${++sequence}`;
  protected readonly dismissedRound = signal(0);

  protected readonly face = computed(() => faces[this.sync.action()]);

  /** 同步按钮此刻的停用原因：推送看推送的，拉取与检查更新看拉取的。 */
  protected readonly reason = computed(() =>
    syncActionReason({
      action: this.sync.action(),
      pushDisabledReason: this.sync.pushDisabledReason(),
      pullDisabledReason: this.sync.pullDisabledReason()
    })
  );

  /** 带单位的待推送与待拉取：拉取时先写待拉取的数。 */
  protected readonly counts = computed(() => {
    const pullable = this.sync.pullable();
    const pushable = this.sync.pushable();
    if (pullable === null) return this.label('待推送 {v0} 条记录，待拉取尚未检查', { v0: pushable });
    if (this.sync.action() === 'pull')
      return this.label('待拉取 {v1} 个版本，待推送 {v0} 条记录', { v0: pushable, v1: pullable });
    return this.label('待推送 {v0} 条记录，待拉取 {v1} 个版本', { v0: pushable, v1: pullable });
  });

  /**
   * 同步按钮的可访问名称：动作名加带单位的待推送与待拉取。两个徽标都在时，看得见的「拉取 ↓M ↑N」整段写在开头
   * （WCAG 2.5.3 标签在名称里）。
   */
  protected readonly name = computed(() => {
    const pullable = this.sync.pullable();
    const pushable = this.sync.pushable();
    const badges = pullable && pushable ? ` ↓${pullable} ↑${pushable}` : '';
    return this.label('{v0}：{v1}', { v0: `${this.label(this.face().text)}${badges}`, v1: this.counts() });
  });

  /** 本轮的结果提示：保留到下一轮开始或被关闭。 */
  protected readonly result = computed(() => {
    const result = this.sync.lastResult();
    return result && !this.sync.running() && result.round > this.dismissedRound() && showsSyncRoundResult(result) ?
        result
      : null;
  });

  /** 协作词条的译文。 */
  protected label(text: string, values: Record<string, unknown> = {}): string {
    return this.t(`collaboration.${text}`, values);
  }

  /** 原因与下一步连成一句，读屏经 `aria-describedby` 读出。 */
  protected reasonText(reason: SyncDisabledReason): string {
    return this.label('{v0}。{v1}', { v0: reason.reason, v1: reason.next });
  }

  /** 点击时再按停用原因判一次：被拦下不调用命令。 */
  protected run(): void {
    if (!this.reason()) void this.sync[this.sync.action()]();
  }
}
