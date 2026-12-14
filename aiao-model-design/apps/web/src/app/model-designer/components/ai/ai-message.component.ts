import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
  ViewEncapsulation
} from '@angular/core';
import { Check, CircleCheck, Copy, LucideAngularModule } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';
import type { ChatAnswer, ChatMessageBlock, ChatMessageItem } from './ai-chat.types';
import { fillTemplate } from './ai-format';
import { renderAiMarkdown } from './ai-markdown';
import { AiToolGroupComponent } from './ai-tool-group.component';

/** 渲染用的内容块：正文先转成受限 Markdown HTML。 */
type RenderedBlock = Exclude<ChatMessageBlock, { kind: 'text' }> | { kind: 'text'; id: string; html: string };

/**
 * AI 消息组件
 *
 * 用户消息是右侧气泡，按原文显示；助手消息不加头像与气泡，按发生顺序排列正文、操作组与提问，
 * 本轮进行中时在末尾写明此刻在做什么。复制按钮常驻，触屏设备也能用。
 */
@Component({
  selector: 'lib-ai-message',
  imports: [LucideAngularModule, AiToolGroupComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isUser()) {
      <div class="flex justify-end">
        <div
          class="bg-base-200 text-base-content max-w-[88%] rounded-2xl rounded-br-md px-3.5 py-2 text-sm leading-6 break-words whitespace-pre-wrap"
          [attr.aria-label]="t().ai.userRole"
          [textContent]="message().content"
          [title]="messageTime()"
          data-role="user"
        ></div>
      </div>
    } @else {
      <article
        class="flex min-w-0 flex-col gap-2"
        [attr.aria-busy]="message().isStreaming ? 'true' : null"
        [attr.aria-label]="t().ai.assistantRole"
        data-role="assistant"
      >
        @for (block of blocks(); track block.id) {
          @switch (block.kind) {
            @case ('text') {
              <div
                class="ai-message-content text-sm leading-6 break-words"
                [innerHTML]="block.html"
                data-block="text"
              ></div>
            }
            @case ('tools') {
              <lib-ai-tool-group [live]="!!message().isStreaming" [tools]="block.tools" data-block="tools" />
            }
            @case ('question') {
              <fieldset
                class="border-primary/25 bg-primary/5 rounded-xl border px-3 pt-1 pb-3"
                [attr.aria-label]="block.question.question"
                data-block="question"
              >
                <legend class="px-1 text-sm font-medium">{{ block.question.question }}</legend>
                @if (block.question.answer; as answered) {
                  <p class="flex items-start gap-2 text-sm">
                    <lucide-icon class="text-success mt-1 shrink-0" [img]="AnsweredIcon" aria-hidden="true" size="14" />
                    <span class="text-base-content/60 shrink-0">{{ t().ai.answered }}</span>
                    <span class="min-w-0 font-medium break-words">{{ answered }}</span>
                  </p>
                } @else {
                  <div class="flex flex-col gap-2">
                    @for (option of block.question.options; track option.id) {
                      <button
                        class="btn btn-outline btn-sm h-auto min-h-9 w-full flex-col items-start gap-0 py-1.5 text-left font-normal"
                        [disabled]="answerDisabled()"
                        (click)="
                          answer.emit({
                            toolCallId: block.question.toolCallId,
                            optionId: option.id,
                            label: option.label
                          })
                        "
                        type="button"
                      >
                        <span class="font-medium">{{ option.label }}</span>
                        @if (option.description) {
                          <span class="text-xs opacity-70">{{ option.description }}</span>
                        }
                      </button>
                    }
                  </div>
                  <p class="text-base-content/55 mt-2 text-xs">{{ t().ai.questionHint }}</p>
                }
              </fieldset>
            }
          }
        }

        @if (activityLabel(); as label) {
          <div class="text-base-content/60 flex items-center gap-2 text-xs" role="status">
            <span class="loading loading-dots loading-xs" aria-hidden="true"></span>
            <span>{{ label }}</span>
          </div>
        }

        @if (!message().isStreaming && message().content) {
          <div class="text-base-content/45 -mt-1 flex items-center gap-2 text-[11px]">
            <button
              class="btn btn-ghost btn-xs text-base-content/55 hover:text-base-content h-6 min-h-6 gap-1 px-1.5 font-normal"
              [attr.aria-label]="copied() ? t().ai.copiedMessage : t().ai.copyMessage"
              (click)="onCopy()"
              type="button"
            >
              <lucide-icon [img]="copied() ? CheckIcon : CopyIcon" aria-hidden="true" size="12" />
              {{ copied() ? t().ai.copiedMessage : t().ai.copyMessage }}
            </button>
            @if (messageTime(); as time) {
              <time [attr.datetime]="message().createdAt">{{ time }}</time>
            }
          </div>
        }
      </article>
    }
  `,
  // 正文是 innerHTML 插进来的元素，不带组件的样式作用域属性：仿真封装下这些选择器一个也匹配不上
  // （列表没有圆点、段落没有间距）。所以不封装，选择器都以 .ai-message-content 开头，不会影响别处。
  encapsulation: ViewEncapsulation.None,
  host: { class: 'block' },
  styles: [
    `
      .ai-message-content :where(p) {
        margin: 0 0 0.65rem;
      }

      .ai-message-content :where(p:last-child) {
        margin-bottom: 0;
      }

      .ai-message-content :where(h3, h4, h5) {
        margin: 0.75rem 0 0.4rem;
        font-size: 0.95rem;
        font-weight: 600;
        line-height: 1.45;
      }

      .ai-message-content :where(:first-child) {
        margin-top: 0;
      }

      .ai-message-content :where(ul, ol) {
        margin: 0.35rem 0 0.65rem 1.25rem;
        padding: 0;
      }

      .ai-message-content :where(ul) {
        list-style: disc;
      }

      .ai-message-content :where(ol) {
        list-style: decimal;
      }

      .ai-message-content :where(li + li) {
        margin-top: 0.25rem;
      }

      .ai-message-content :where(blockquote) {
        margin: 0.5rem 0;
        border-left: 3px solid color-mix(in srgb, currentColor 25%, transparent);
        padding-left: 0.75rem;
        opacity: 0.85;
      }

      .ai-message-content :where(code) {
        border-radius: 0.35rem;
        background: color-mix(in srgb, currentColor 9%, transparent);
        padding: 0.1rem 0.35rem;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 0.86em;
      }

      .ai-message-content :where(pre) {
        margin: 0.5rem 0;
        max-width: 100%;
        overflow-x: auto;
        border-radius: 0.6rem;
        background: color-mix(in srgb, currentColor 7%, transparent);
        padding: 0.7rem 0.8rem;
      }

      .ai-message-content :where(pre code) {
        display: block;
        background: transparent;
        padding: 0;
        white-space: pre;
      }

      .ai-message-content :where(a) {
        color: var(--color-primary);
        text-decoration: underline;
        text-underline-offset: 2px;
      }
    `
  ]
})
export class AiMessageComponent {
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly CopyIcon = Copy;
  protected readonly CheckIcon = Check;
  protected readonly AnsweredIcon = CircleCheck;
  protected readonly copied = signal(false);

  protected readonly isUser = computed(() => this.message().role === 'user');

  /** 内容块；旧会话没有块，整段正文当作一块 */
  protected readonly blocks = computed<RenderedBlock[]>(() => {
    const message = this.message();
    const blocks = message.blocks ?? [{ kind: 'text', id: message.id, text: message.content }];
    return blocks.map(block =>
      block.kind === 'text' ? { kind: 'text', id: block.id, html: renderAiMarkdown(block.text) } : block
    );
  });

  protected readonly activityLabel = computed(() => {
    const activity = this.message().activity;
    if (!activity) return '';
    const ai = this.t().ai;
    return activity.kind === 'tool' ?
        fillTemplate(ai.toolRunning, { tool: ai.tools[activity.name] ?? activity.name })
      : ai.thinking;
  });

  protected readonly messageTime = computed(() => {
    const createdAt = this.message().createdAt;
    if (!createdAt) return '';
    const date = new Date(createdAt);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  });

  readonly message = input.required<ChatMessageItem>();

  /** 生成中时禁用提问的选项 */
  readonly answerDisabled = input(false);

  /** 用户选择了提问的一个选项 */
  readonly answer = output<ChatAnswer>();

  protected onCopy(): void {
    void this.#copyMessage();
  }

  async #copyMessage(): Promise<void> {
    const content = this.message().content;
    if (!content || typeof navigator === 'undefined' || !navigator.clipboard) return;

    try {
      await navigator.clipboard.writeText(content);
      this.copied.set(true);
      window.setTimeout(() => this.copied.set(false), 1500);
    } catch {
      this.copied.set(false);
    }
  }
}
