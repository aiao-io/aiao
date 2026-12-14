import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { ChevronDown, GitBranch, LucideAngularModule } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';
import type { BranchDiff } from '../../services/ai-branch.service';
import { fillTemplate } from './ai-format';
import { BranchDiffViewComponent } from './branch-diff-view.component';

/**
 * AI 修改的审阅条
 *
 * AI 分支有写入时停在输入框上方：说明画布上显示的是 AI 的修改，给出新增 / 修改 / 删除计数，
 * 可展开按实体分组的变更，用文字按钮合并或丢弃。AI 还在修改时两个按钮禁用。
 */
@Component({
  selector: 'lib-ai-review-bar',
  imports: [LucideAngularModule, BranchDiffViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="border-primary/30 bg-primary/5 rounded-xl border" [attr.aria-label]="t().ai.reviewTitle">
      <div class="flex items-center gap-2 px-3 pt-2.5">
        <lucide-icon class="text-primary shrink-0" [img]="BranchIcon" aria-hidden="true" size="15" />
        <h3 class="min-w-0 truncate text-sm font-medium">{{ t().ai.reviewTitle }}</h3>
        <span class="flex shrink-0 items-center gap-1.5 font-mono text-xs">
          @for (count of counts(); track count.kind) {
            <span [attr.data-count]="count.kind" [class]="count.color" [title]="count.title">{{ count.label }}</span>
          }
        </span>
        <span class="flex-1"></span>
        <button
          class="btn btn-ghost btn-xs text-base-content/70 shrink-0 pointer-coarse:min-h-9 pointer-coarse:px-3"
          [disabled]="busy()"
          [title]="busy() ? t().ai.reviewBusy : t().ai.discard"
          (click)="discard.emit()"
          type="button"
        >
          {{ t().ai.discard }}
        </button>
        <button
          class="btn btn-primary btn-xs shrink-0 pointer-coarse:min-h-9 pointer-coarse:px-3"
          [disabled]="busy()"
          [title]="busy() ? t().ai.reviewBusy : t().ai.merge"
          (click)="merge.emit()"
          type="button"
        >
          {{ t().ai.merge }}
        </button>
      </div>
      <div class="flex items-center gap-2 px-3 pt-0.5 pb-2">
        <p class="text-base-content/60 min-w-0 flex-1 truncate text-xs">{{ t().ai.reviewHint }}</p>
        <button
          class="text-primary hover:text-primary/80 flex shrink-0 items-center gap-0.5 text-xs"
          [attr.aria-expanded]="expanded()"
          (click)="expanded.set(!expanded())"
          type="button"
        >
          {{ expanded() ? t().ai.hideChanges : t().ai.showChanges }}
          <lucide-icon
            class="transition-transform"
            [class.rotate-180]="expanded()"
            [img]="ChevronIcon"
            aria-hidden="true"
            size="12"
          />
        </button>
      </div>
      @if (expanded()) {
        <lib-branch-diff-view
          class="border-primary/20 block max-h-48 overflow-y-auto border-t px-3 py-2"
          [diff]="diff()"
        />
      }
    </section>
  `,
  styles: [':host { display: block; }']
})
export class AiReviewBarComponent {
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly BranchIcon = GitBranch;
  protected readonly ChevronIcon = ChevronDown;
  protected readonly expanded = signal(false);

  /** 非零的计数，按新增、修改、删除排列 */
  protected readonly counts = computed(() => {
    const ai = this.t().ai;
    const diff = this.diff();
    return [
      { kind: 'added', size: diff.added.length, sign: '+', color: 'text-success', template: ai.countAdded },
      { kind: 'modified', size: diff.modified.length, sign: '~', color: 'text-warning', template: ai.countModified },
      { kind: 'deleted', size: diff.deleted.length, sign: '−', color: 'text-error', template: ai.countDeleted }
    ]
      .filter(count => count.size > 0)
      .map(count => ({
        kind: count.kind,
        color: count.color,
        label: `${count.sign}${count.size}`,
        title: fillTemplate(count.template, { count: count.size })
      }));
  });

  /** AI 分支相对 fork 时的变更 */
  readonly diff = input<BranchDiff>({ added: [], modified: [], deleted: [] });

  /** AI 还在修改：合并与丢弃要等这一轮结束 */
  readonly busy = input(false);

  readonly merge = output<void>();
  readonly discard = output<void>();
}
