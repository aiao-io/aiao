import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild
} from '@angular/core';
import { ArrowUp, Loader2, LucideAngularModule, Square } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';

/** 输入框自动增高的上限（px），超出后滚动 */
const MAX_TEXTAREA_HEIGHT = 192;

/**
 * AI 输入框
 *
 * 生成中仍可编辑（只是不能发送），焦点不会因为禁用而丢失；Enter 发送、Shift+Enter 换行，输入法组字时
 * Enter 不发送。提问待回答时发送的文字就是回答，提示也随之改变。
 */
@Component({
  selector: 'lib-ai-composer',
  imports: [LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="border-base-300 bg-base-100 focus-within:border-primary/60 focus-within:ring-primary/15 rounded-2xl border shadow-sm transition focus-within:ring-2"
      [class.opacity-60]="disabled()"
    >
      <textarea
        class="block max-h-48 min-h-12 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-sm leading-6 outline-none disabled:cursor-not-allowed"
        #textarea
        [attr.aria-label]="placeholder()"
        [disabled]="disabled()"
        [placeholder]="placeholder()"
        [value]="value()"
        (compositionend)="composing.set(false)"
        (compositionstart)="composing.set(true)"
        (input)="onInput($event)"
        (keydown.enter)="onEnter($event)"
        rows="1"
      ></textarea>

      <div class="flex items-center gap-2 py-1.5 pr-1.5 pl-3.5">
        <span class="text-base-content/45 min-w-0 flex-1 truncate text-[11px]" aria-live="polite">{{ hint() }}</span>
        @if (busy()) {
          <button
            class="btn btn-neutral btn-sm btn-circle shrink-0 pointer-coarse:min-h-10 pointer-coarse:min-w-10"
            [attr.aria-label]="aborting() ? t().ai.stopping : t().ai.stopGenerating"
            [disabled]="aborting()"
            [title]="aborting() ? t().ai.stopping : t().ai.stopGenerating"
            (click)="stop.emit()"
            type="button"
          >
            @if (aborting()) {
              <lucide-icon class="animate-spin" [img]="LoaderIcon" aria-hidden="true" size="15" />
            } @else {
              <lucide-icon class="[&_svg]:fill-current" [img]="StopIcon" aria-hidden="true" size="12" />
            }
          </button>
        } @else {
          <button
            class="btn btn-primary btn-sm btn-circle shrink-0 pointer-coarse:min-h-10 pointer-coarse:min-w-10"
            [attr.aria-label]="t().ai.send"
            [disabled]="!canSend()"
            [title]="t().ai.send"
            (click)="submit()"
            type="button"
          >
            <lucide-icon [img]="SendIcon" aria-hidden="true" size="16" />
          </button>
        }
      </div>
    </div>
  `,
  styles: [':host { display: block; }']
})
export class AiComposerComponent {
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly SendIcon = ArrowUp;
  protected readonly StopIcon = Square;
  protected readonly LoaderIcon = Loader2;
  protected readonly composing = signal(false);
  protected readonly textareaRef = viewChild.required<ElementRef<HTMLTextAreaElement>>('textarea');

  protected readonly canSend = computed(() => !this.disabled() && !this.busy() && this.value().trim().length > 0);

  protected readonly hint = computed(() => {
    const ai = this.t().ai;
    if (this.busy()) return this.aborting() ? ai.stopping : ai.generatingHint;
    return this.awaitingAnswer() ? ai.answerHint : ai.inputHint;
  });

  /** 输入框里的文字，面板可以写入（例如选了一条建议） */
  readonly value = model('');

  /** 本轮进行中：可以输入，不能发送 */
  readonly busy = input(false);

  /** 正在停止本轮 */
  readonly aborting = input(false);

  /** AI 入口不可用或会话只读 */
  readonly disabled = input(false);

  /** 智能体的提问待回答：发送的文字作为回答 */
  readonly awaitingAnswer = input(false);

  readonly placeholder = input('');

  /** 发送一条消息（已去掉首尾空白） */
  readonly send = output<string>();

  /** 停止本轮 */
  readonly stop = output<void>();

  constructor() {
    afterRenderEffect(() => {
      this.value();
      this.#resize();
    });
  }

  /** 聚焦输入框，光标放到末尾 */
  focus(): void {
    const element = this.textareaRef().nativeElement;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }

  /** 换成给定的文字并聚焦，例如选了一条建议 */
  fill(text: string): void {
    this.value.set(text);
    this.textareaRef().nativeElement.value = text;
    this.#resize();
    this.focus();
  }

  protected onInput(event: Event): void {
    this.value.set((event.target as HTMLTextAreaElement).value);
  }

  protected onEnter(event: Event): void {
    const keyboard = event as KeyboardEvent;
    const modified = keyboard.shiftKey || keyboard.altKey || keyboard.ctrlKey || keyboard.metaKey;
    if (modified || keyboard.isComposing || keyboard.keyCode === 229 || this.composing()) return;
    event.preventDefault();
    this.submit();
  }

  protected submit(): void {
    if (!this.canSend()) return;
    this.send.emit(this.value().trim());
    this.value.set('');
    this.textareaRef().nativeElement.value = '';
    this.#resize();
  }

  #resize(): void {
    const element = this.textareaRef().nativeElement;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }
}
