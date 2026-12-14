import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ChevronDown, CircleAlert, CircleCheck, CircleSlash, Loader2, LucideAngularModule } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';
import type { ChatToolCard } from './ai-chat.types';
import { fillTemplate } from './ai-format';

/** 列表里的一项：本轮已结束却没有结果的操作记为已中断。 */
type ToolRowState = ChatToolCard['state'] | 'interrupted';

/**
 * 一组连续的工具调用
 *
 * 默认折叠成一行摘要：进行中写明当前操作，结束后写「已完成 N 项操作」，未通过校验的单独计数
 * （智能体会按原因改正后重试，所以不当作整轮失败）。展开后逐项列出操作名与结果。
 */
@Component({
  selector: 'lib-ai-tool-group',
  imports: [LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="border-base-300 bg-base-100 rounded-lg border text-xs">
      <button
        class="hover:bg-base-200/60 flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors"
        [attr.aria-expanded]="expanded()"
        (click)="expanded.set(!expanded())"
        type="button"
      >
        @if (runningTool()) {
          <lucide-icon class="text-primary shrink-0 animate-spin" [img]="LoaderIcon" aria-hidden="true" size="14" />
        } @else if (doneCount() === 0) {
          <lucide-icon class="text-warning shrink-0" [img]="AlertIcon" aria-hidden="true" size="14" />
        } @else {
          <lucide-icon class="text-success shrink-0" [img]="CheckIcon" aria-hidden="true" size="14" />
        }
        <span class="text-base-content/80 min-w-0 flex-1 truncate">{{ summary() }}</span>
        <lucide-icon
          class="text-base-content/40 shrink-0 transition-transform"
          [class.rotate-180]="expanded()"
          [img]="ChevronIcon"
          aria-hidden="true"
          size="14"
        />
      </button>

      @if (expanded()) {
        <ul class="border-base-300 flex flex-col gap-1.5 border-t px-2.5 py-2" [attr.aria-label]="t().ai.toolCalls">
          @for (row of rows(); track row.id) {
            <li class="flex items-start gap-2" [attr.data-state]="row.state">
              @switch (row.state) {
                @case ('running') {
                  <lucide-icon class="mt-0.5 shrink-0 animate-spin" [img]="LoaderIcon" aria-hidden="true" size="12" />
                }
                @case ('done') {
                  <lucide-icon class="text-success mt-0.5 shrink-0" [img]="CheckIcon" aria-hidden="true" size="12" />
                }
                @case ('failed') {
                  <lucide-icon class="text-warning mt-0.5 shrink-0" [img]="AlertIcon" aria-hidden="true" size="12" />
                }
                @case ('interrupted') {
                  <lucide-icon
                    class="text-base-content/40 mt-0.5 shrink-0"
                    [img]="SlashIcon"
                    aria-hidden="true"
                    size="12"
                  />
                }
              }
              <div class="min-w-0 flex-1">
                <span class="font-medium">{{ row.label }}</span>
                @if (row.detail) {
                  <p class="text-base-content/60 break-words whitespace-pre-line">{{ row.detail }}</p>
                }
              </div>
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: [':host { display: block; }']
})
export class AiToolGroupComponent {
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly LoaderIcon = Loader2;
  protected readonly CheckIcon = CircleCheck;
  protected readonly AlertIcon = CircleAlert;
  protected readonly SlashIcon = CircleSlash;
  protected readonly ChevronIcon = ChevronDown;
  protected readonly expanded = signal(false);

  protected readonly rows = computed(() =>
    this.tools().map(tool => {
      const state: ToolRowState = tool.state === 'running' && !this.live() ? 'interrupted' : tool.state;
      const detail = state === 'interrupted' ? this.t().ai.toolInterrupted : tool.summary;
      return { id: tool.id, state, label: this.#label(tool.name), detail };
    })
  );

  protected readonly runningTool = computed(() =>
    this.live() ? this.tools().findLast(tool => tool.state === 'running') : undefined
  );

  protected readonly doneCount = computed(() => this.tools().filter(tool => tool.state === 'done').length);

  protected readonly summary = computed(() => {
    const ai = this.t().ai;
    const running = this.runningTool();
    if (running) return fillTemplate(ai.toolRunning, { tool: this.#label(running.name) });
    const failed = this.tools().filter(tool => tool.state === 'failed').length;
    const interrupted = this.rows().some(row => row.state === 'interrupted');
    return [
      fillTemplate(ai.toolsDone, { count: this.doneCount() }),
      ...(failed ? [fillTemplate(ai.toolsRejected, { count: failed })] : []),
      ...(interrupted ? [ai.toolInterrupted] : [])
    ].join(' · ');
  });

  /** 这一组工具调用，按发生顺序 */
  readonly tools = input.required<ChatToolCard[]>();

  /** 所在的这一轮是否还在进行 */
  readonly live = input(false);

  #label(name: string): string {
    return this.t().ai.tools[name] ?? name;
  }
}
