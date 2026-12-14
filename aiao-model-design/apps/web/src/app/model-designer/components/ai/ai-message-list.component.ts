import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import { ArrowDown, LucideAngularModule } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';
import type { ChatAnswer, ChatMessageItem } from './ai-chat.types';
import { AiMessageComponent } from './ai-message.component';

/** 离底部小于这个距离就算「在底部」，新内容到达时跟着滚动。 */
const FOLLOW_DISTANCE = 48;

/** 离底部超过这个距离时显示「滚动到底部」按钮。 */
const BUTTON_DISTANCE = 96;

/**
 * AI 消息列表组件
 *
 * 可控的自动滚动：停在底部时跟随新内容，用户向上阅读时保留位置，并用底部按钮提示回到底部。
 */
@Component({
  selector: 'lib-ai-message-list',
  imports: [LucideAngularModule, AiMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4"
        #scrollContainer
        [attr.aria-label]="t().ai.conversation"
        (scroll)="onScroll()"
        role="log"
      >
        @for (msg of messages(); track msg.id) {
          <lib-ai-message [answerDisabled]="answerDisabled()" [message]="msg" (answer)="answer.emit($event)" />
        }
      </div>

      @if (showScrollToBottom()) {
        <button
          class="bg-base-100 border-base-300 hover:border-primary absolute bottom-3 left-1/2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border shadow-md transition-colors"
          [attr.aria-label]="t().ai.scrollToBottom"
          [title]="t().ai.scrollToBottom"
          (click)="scrollToBottom()"
          type="button"
        >
          <lucide-icon [img]="ArrowDownIcon" aria-hidden="true" size="16" />
        </button>
      }
    </div>
  `,
  styles: [':host { display: flex; min-height: 0; flex: 1; }']
})
export class AiMessageListComponent {
  readonly #follow = signal(true);
  readonly #showScrollToBottom = signal(false);
  protected readonly containerEl = viewChild.required<ElementRef<HTMLDivElement>>('scrollContainer');

  protected readonly ArrowDownIcon = ArrowDown;
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly showScrollToBottom = this.#showScrollToBottom.asReadonly();

  /** 消息列表 */
  readonly messages = input<ChatMessageItem[]>([]);

  /** 生成中时禁用提问的选项 */
  readonly answerDisabled = input(false);

  /** 用户回答了智能体的提问 */
  readonly answer = output<ChatAnswer>();

  constructor() {
    // 只跟着消息变化滚动；跟随状态在回调里读而不追踪，免得点「滚动到底部」时被一次瞬时滚动盖掉平滑滚动
    afterRenderEffect(() => {
      this.messages();
      if (untracked(this.#follow)) this.#scrollTo('auto');
    });
  }

  /** 回到底部并重新跟随新内容；用户发出消息后也调用它。 */
  scrollToBottom(): void {
    this.#follow.set(true);
    this.#showScrollToBottom.set(false);
    this.#scrollTo('smooth');
  }

  protected onScroll(): void {
    const element = this.containerEl().nativeElement;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    this.#follow.set(distance < FOLLOW_DISTANCE);
    this.#showScrollToBottom.set(distance >= BUTTON_DISTANCE);
  }

  #scrollTo(behavior: ScrollBehavior): void {
    const element = this.containerEl().nativeElement;
    element.scrollTo({ top: element.scrollHeight, behavior });
  }
}
