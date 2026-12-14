import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import {
  ChevronRight,
  CloudOff,
  Lock,
  LucideAngularModule,
  MessageSquareText,
  PlugZap,
  Sparkles
} from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';
import type { AgentNotice } from '../../services/agent-conversation.service';
import type { ChatSessionItem } from './ai-session-list.component';

/** 空状态里最多列出的最近对话条数 */
const RECENT_LIMIT = 3;

/**
 * 新对话的空状态
 *
 * AI 可用时给出与模型状态相关的建议（空模型给建模示例，已有实体给解释与检查）和最近的对话；
 * AI 入口不可用时只说明原因，并给出对应的操作（登录、重试）。
 */
@Component({
  selector: 'lib-ai-empty-state',
  imports: [DatePipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-6">
      @switch (notice()) {
        @case ('loading') {
          <div class="text-base-content/60 m-auto flex items-center gap-2 text-sm" role="status">
            <span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
            {{ t().ai.noticeLoading }}
          </div>
        }
        @case ('signed-out') {
          <div class="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <span class="bg-base-200 text-base-content/60 flex h-12 w-12 items-center justify-center rounded-2xl">
              <lucide-icon [img]="LockIcon" aria-hidden="true" size="22" />
            </span>
            <h2 class="text-base font-semibold">{{ t().ai.noticeSignedOutTitle }}</h2>
            <p class="text-base-content/60 text-sm leading-6">{{ t().ai.noticeSignedOutBody }}</p>
            <a class="btn btn-primary btn-sm mt-1" href="/login.html">{{ t().ai.signIn }}</a>
          </div>
        }
        @case ('unconfigured') {
          <div class="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <span class="bg-base-200 text-base-content/60 flex h-12 w-12 items-center justify-center rounded-2xl">
              <lucide-icon [img]="PlugIcon" aria-hidden="true" size="22" />
            </span>
            <h2 class="text-base font-semibold">{{ t().ai.noticeUnconfiguredTitle }}</h2>
            <p class="text-base-content/60 text-sm leading-6">{{ t().ai.noticeUnconfiguredBody }}</p>
          </div>
        }
        @case ('unavailable') {
          <div class="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <span class="bg-warning/15 text-warning flex h-12 w-12 items-center justify-center rounded-2xl">
              <lucide-icon [img]="CloudOffIcon" aria-hidden="true" size="22" />
            </span>
            <h2 class="text-base font-semibold">{{ t().ai.noticeUnavailableTitle }}</h2>
            <p class="text-base-content/60 text-sm leading-6 break-words">
              {{ noticeDetail() || t().ai.noticeUnavailableBody }}
            </p>
            <button class="btn btn-outline btn-sm mt-1" (click)="retry.emit()" type="button">
              {{ t().ai.retry }}
            </button>
          </div>
        }
        @default {
          <div class="my-auto flex w-full flex-col gap-6">
            <div class="flex flex-col items-center gap-3 text-center">
              <span class="bg-primary/10 text-primary flex h-12 w-12 items-center justify-center rounded-2xl">
                <lucide-icon [img]="SparklesIcon" aria-hidden="true" size="22" />
              </span>
              <h2 class="text-base font-semibold">{{ t().ai.emptyTitle }}</h2>
              <p class="text-base-content/60 max-w-sm text-sm leading-6">{{ t().ai.emptyDescription }}</p>
            </div>

            <ul class="flex flex-col gap-2">
              @for (suggestion of suggestions(); track suggestion) {
                <li>
                  <button
                    class="border-base-300 hover:border-primary/60 hover:bg-primary/5 w-full rounded-xl border px-3 py-2.5 text-left text-sm leading-5 transition-colors"
                    (click)="selectSuggestion.emit(suggestion)"
                    type="button"
                  >
                    {{ suggestion }}
                  </button>
                </li>
              }
            </ul>

            @if (recentSessions().length) {
              <section class="flex flex-col gap-1" [attr.aria-label]="t().ai.recentSessions">
                <div class="flex items-center justify-between px-1">
                  <h3 class="text-base-content/50 text-xs font-medium">{{ t().ai.recentSessions }}</h3>
                  <button
                    class="text-base-content/50 hover:text-primary flex items-center gap-0.5 text-xs"
                    (click)="showHistory.emit()"
                    type="button"
                  >
                    {{ t().ai.allSessions }}
                    <lucide-icon [img]="ChevronRightIcon" aria-hidden="true" size="12" />
                  </button>
                </div>
                @for (session of recentSessions(); track session.id) {
                  <button
                    class="hover:bg-base-200 flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors"
                    [attr.data-recent-session]="session.id"
                    (click)="selectSession.emit(session.id)"
                    type="button"
                  >
                    <lucide-icon class="text-base-content/40 shrink-0" [img]="ChatIcon" aria-hidden="true" size="14" />
                    <span class="min-w-0 flex-1 truncate">{{ session.name }}</span>
                    <span class="text-base-content/40 shrink-0 text-xs">{{
                      session.lastUsedAt | date: 'M/d HH:mm'
                    }}</span>
                  </button>
                }
              </section>
            }
          </div>
        }
      }
    </div>
  `,
  styles: [':host { display: flex; min-height: 0; flex: 1; flex-direction: column; }']
})
export class AiEmptyStateComponent {
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly SparklesIcon = Sparkles;
  protected readonly LockIcon = Lock;
  protected readonly PlugIcon = PlugZap;
  protected readonly CloudOffIcon = CloudOff;
  protected readonly ChatIcon = MessageSquareText;
  protected readonly ChevronRightIcon = ChevronRight;

  protected readonly suggestions = computed(() => {
    const ai = this.t().ai;
    return this.entityCount() > 0 ?
        [ai.suggestionExplain, ai.suggestionReview, ai.suggestionIndexes]
      : [ai.suggestionBlog, ai.suggestionShop, ai.suggestionTasks];
  });

  protected readonly recentSessions = computed(() => this.sessions().slice(0, RECENT_LIMIT));

  /** AI 入口不可用的原因；为空时可以对话 */
  readonly notice = input<AgentNotice>(null);

  /** 「服务不可用」时网关给出的具体原因 */
  readonly noticeDetail = input<string | null>(null);

  /** 当前模型的实体数，决定给哪一组建议 */
  readonly entityCount = input(0);

  /** 会话列表（按最近使用排序） */
  readonly sessions = input<ChatSessionItem[]>([]);

  /** 选了一条建议，填进输入框 */
  readonly selectSuggestion = output<string>();

  /** 打开一条最近的对话 */
  readonly selectSession = output<string>();

  /** 查看全部对话 */
  readonly showHistory = output<void>();

  /** 重新确认 AI 服务是否可用 */
  readonly retry = output<void>();
}
