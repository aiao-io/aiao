import type { FormIssue } from '@aiao/rx-model';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  input,
  output,
  signal,
  viewChild
} from '@angular/core';
import { useModelI18n } from '../i18n';

let nextSummaryId = 0;

/**
 * 详情的错误摘要（US-105）：列出待修改的问题与加载失败的原因，点一条定位到对应控件。
 *
 * @remarks
 * 有哪些问题、摘要要不要出现由 `@aiao/rx-model` 的详情控制器决定，这里只渲染；结构、文案与 testid 与 React / Vue 一致。
 * 能定位的问题是按钮，表单级问题与加载失败是文字。
 */
@Component({
  selector: 'rx-entity-issue-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (shown().length > 0 || loadError() !== null) {
      <div
        class="border-base-300 text-error flex shrink-0 flex-col gap-1 border-b px-4 py-3 text-sm"
        #panel
        [attr.aria-describedby]="title() ? id + '-items' : null"
        [attr.aria-labelledby]="title() ? id + '-title' : id + '-items'"
        data-testid="entity-detail-errors"
        role="group"
        tabindex="-1"
      >
        @if (title()) {
          <p class="font-medium" [id]="id + '-title'">{{ title() }}</p>
        }
        <ul class="flex flex-col gap-1" [id]="id + '-items'">
          @for (issue of shown(); track issue.key) {
            <li>
              @if (issue.fields.length > 0) {
                <button class="link text-start" (click)="focusIssue.emit(issue.fields[0]!)" type="button">
                  {{ issue.message }}
                </button>
              } @else {
                {{ issue.message }}
              }
            </li>
          }
          @if (loadError() !== null) {
            <li>{{ loadError() }}</li>
          }
        </ul>
      </div>
    }
    <div class="sr-only" data-testid="entity-detail-status" role="status">{{ spoken() }}</div>
  `
})
export class EntityIssueSummaryComponent {
  readonly #i18n = useModelI18n();
  /** 播报过的清单：清单一变就不再是它，同样的失败再来一次才会重新读出 */
  readonly #announced = signal<readonly FormIssue[] | null>(null);

  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  protected readonly id = `rx-entity-issue-summary-${nextSummaryId++}`;
  protected readonly shown = computed(() => (this.summaryVisible() ? this.issues() : []));
  protected readonly title = computed(() => {
    const count = this.shown().filter(({ fields }) => fields.length > 0).length;
    return count > 0 ? this.#i18n.t('detail.issues.title', { count }) : '';
  });
  protected readonly spoken = computed(() => {
    const summary =
      this.#announced() === this.issues() ? [this.title(), ...this.shown().map(({ message }) => message)] : [];
    return [...summary, this.loadError()].filter(Boolean).join(' ');
  });

  /** 详情快照的问题清单 */
  readonly issues = input.required<readonly FormIssue[]>();
  /** 是否显示问题清单 */
  readonly summaryVisible = input.required<boolean>();
  /** 加载失败的原因，没有时为 `null` */
  readonly loadError = input.required<string | null>();
  /** 点了一条能定位的问题 */
  readonly focusIssue = output<string>();

  /** 聚焦摘要，读屏随焦点读出它 */
  focus(): void {
    this.panel()?.nativeElement.focus();
  }

  /** 不动焦点，由常驻的状态区播报摘要内容；摘要没有出现时不播报 */
  announce(): void {
    this.#announced.set(this.issues());
  }
}
