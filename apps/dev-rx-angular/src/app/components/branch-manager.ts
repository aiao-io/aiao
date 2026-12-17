import { AiaoRx, AiaoRxBranch } from '@aiao/rx';
import { useFindAll } from '@aiao/rx-angular';
import { useWorktrees } from '@aiao/rx-plugin-working-tree-angular';
import { OverlayModule } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  model,
  signal,
  viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideGitBranch as GitBranch, LucideDynamicIcon, LucidePlus as Plus } from '@lucide/angular';
import { currentBranchOf } from '../pages/working-tree/working-tree.worktrees';
import { I18nPipe } from '../pipes/i18n.pipe';

@Component({
  selector: 'app-branch-manager',
  imports: [FormsModule, OverlayModule, LucideDynamicIcon, I18nPipe],
  template: `
    <div class="flex items-center gap-1.5 p-1">
      <div class="join">
        <div>
          <span class="btn btn-xs join-item flex items-center px-2 text-xs">
            <svg [lucideIcon]="GitBranch" size="16"></svg>
          </span>
        </div>
        <select
          class="select select-xs join-item"
          [attr.aria-label]="'branch.current' | i18n"
          [disabled]="$switching()"
          (change)="switchBranch($event)"
          data-testid="app-branch-select"
        >
          @for (branch of branches.value(); track $index) {
            <option [selected]="branch.id === activeBranch()" [value]="branch.id">
              {{ branch.id }}
            </option>
          }
        </select>
      </div>

      @if ($switching()) {
        <span class="loading loading-spinner loading-xs pointer-events-none absolute right-6"></span>
      }
      @if ($switchError(); as switchError) {
        <span class="text-error max-w-48 truncate text-xs" [attr.title]="switchError" role="alert">{{
          switchError
        }}</span>
      }

      <!-- 创建分支按钮 -->
      <button
        class="btn btn-xs btn-ghost btn-circle"
        #trigger="cdkOverlayOrigin"
        [attr.title]="'branch.create' | i18n"
        [disabled]="$switching()"
        (click)="togglePopover()"
        cdkOverlayOrigin
      >
        <svg [lucideIcon]="Plus" size="16"></svg>
      </button>

      <!-- Popover 弹出框 (CDK Overlay) -->
      <ng-template
        [cdkConnectedOverlayBackdropClass]="'cdk-overlay-transparent-backdrop'"
        [cdkConnectedOverlayHasBackdrop]="true"
        [cdkConnectedOverlayOpen]="$showPopover()"
        [cdkConnectedOverlayOrigin]="trigger"
        [cdkConnectedOverlayPositions]="overlayPositions"
        (backdropClick)="closePopover()"
        cdkConnectedOverlay
      >
        <div class="bg-base-100 border-base-300 rounded-lg border p-3 shadow-xl">
          <div class="flex flex-col gap-2">
            <div class="text-xs font-medium">{{ 'branch.createNew' | i18n }}</div>
            <input
              class="input input-sm input-bordered w-48"
              #popoverInput
              [(ngModel)]="$branchName"
              [placeholder]="'branch.namePlaceholder' | i18n"
              (keydown.enter)="createBranch($branchName())"
              (keydown.escape)="closePopover()"
              type="text"
            />
            <div class="flex justify-end gap-2">
              <button class="btn btn-ghost btn-sm" (click)="closePopover()">{{ 'common.cancel' | i18n }}</button>
              <button
                class="btn btn-primary btn-sm"
                [disabled]="!$branchName().trim()"
                (click)="createBranch($branchName())"
              >
                {{ 'common.create' | i18n }}
              </button>
            </div>
          </div>
        </div>
      </ng-template>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BranchManager {
  #rx = inject(AiaoRx);
  /** 挂着哪一套表决定当前分支（US-314 C2.1） */
  readonly #worktrees = useWorktrees();

  $switching = model<boolean>(false);
  $branchName = model<string>('');
  $showPopover = signal(false);
  /** 最近一次切换失败的原因；下一次切换开始时清掉 */
  $switchError = signal<string | null>(null);

  popoverInput = viewChild<ElementRef<HTMLInputElement>>('popoverInput');
  GitBranch = GitBranch;
  Plus = Plus;
  /** 当前分支：本实例挂着那套表持有的那一条（挂在可写检出位上时它的 `activated` 是假） */
  activeBranch = computed(() => currentBranchOf(this.branches.value(), this.#worktrees.mounted()));

  branches = useFindAll(AiaoRxBranch, {
    where: {
      combinator: 'and',
      rules: []
    }
  });

  // CDK Overlay 定位策略：优先上方，其次下方
  overlayPositions = [
    {
      originX: 'start' as const,
      originY: 'top' as const,
      overlayX: 'start' as const,
      overlayY: 'bottom' as const,
      offsetY: -8
    },
    {
      originX: 'start' as const,
      originY: 'bottom' as const,
      overlayX: 'start' as const,
      overlayY: 'top' as const,
      offsetY: 8
    },
    {
      originX: 'end' as const,
      originY: 'top' as const,
      overlayX: 'end' as const,
      overlayY: 'bottom' as const,
      offsetY: -8
    },
    {
      originX: 'end' as const,
      originY: 'bottom' as const,
      overlayX: 'end' as const,
      overlayY: 'top' as const,
      offsetY: 8
    }
  ];

  constructor() {
    // 打开时聚焦输入框
    effect(() => {
      if (this.$showPopover()) {
        setTimeout(() => {
          this.popoverInput()?.nativeElement.focus();
        }, 0);
      }
    });
  }

  togglePopover() {
    this.$showPopover.update(v => !v);
  }

  closePopover() {
    this.$showPopover.set(false);
  }

  async createBranch(branchName: string) {
    if (!branchName.trim()) return;
    try {
      await this.#rx.versionManager.createBranch(branchName.trim());
      this.$branchName.set('');
      this.closePopover();
    } catch (error) {
      console.error(error);
    }
  }

  async switchBranch(event: Event) {
    const select = event.target as HTMLSelectElement;
    this.$switching.set(true);
    this.$switchError.set(null);
    try {
      await this.#rx.versionManager.switchBranch(select.value);
    } catch (error) {
      this.$switchError.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.$switching.set(false);
      // 浏览器在 change 之前就改了选中项；切换被拒时当前分支数据不变，option 的 [selected] 绑定也不会重写 DOM，
      // 只能显式写回。切换成功而分支数据还没回来时同样先显示真实分支，数据到了再由绑定切过去（与 React 受控 value 同口径）
      select.value = this.activeBranch();
    }
  }
}
