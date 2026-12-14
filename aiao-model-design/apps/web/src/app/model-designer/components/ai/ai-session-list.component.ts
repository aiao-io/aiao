import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { LucideAngularModule, MessageSquareText, Search, SquarePen, Trash2 } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';

export interface ChatSessionItem {
  id: string;
  name: string;
  lastUsedAt: string;
  /** 迁移前的旧会话，只能查看 */
  readOnly?: boolean;
}

/**
 * 对话记录
 *
 * 按最近使用排列当前模型的对话，可按名称搜索、切换与删除。删除按钮悬停或聚焦时出现，触屏设备上常驻。
 */
@Component({
  selector: 'lib-ai-session-list',
  imports: [DatePipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div class="px-3 pt-3 pb-2">
        <label
          class="border-base-300 bg-base-100 focus-within:border-primary/60 flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
        >
          <lucide-icon class="text-base-content/45 shrink-0" [img]="SearchIcon" aria-hidden="true" size="14" />
          <input
            class="w-full bg-transparent text-sm outline-none"
            [attr.aria-label]="t().ai.searchSessions"
            [placeholder]="t().ai.searchSessions"
            [value]="searchTerm()"
            (input)="onSearch($event)"
            type="search"
          />
        </label>
      </div>

      <ul class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        @for (session of filteredSessions(); track session.id) {
          <li class="group flex items-center gap-1" [attr.data-session]="session.id">
            <button
              class="hover:bg-base-200 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors"
              [attr.aria-current]="activeSessionId() === session.id ? 'page' : null"
              [class.bg-primary/10]="activeSessionId() === session.id"
              (click)="selectSession.emit(session.id)"
              type="button"
            >
              <lucide-icon
                class="shrink-0"
                [class.text-base-content/40]="activeSessionId() !== session.id"
                [class.text-primary]="activeSessionId() === session.id"
                [img]="ChatIcon"
                aria-hidden="true"
                size="15"
              />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-sm" [class.font-medium]="activeSessionId() === session.id">{{
                  session.name
                }}</span>
                <span class="text-base-content/45 flex min-w-0 items-center gap-1.5 text-xs">
                  <span class="truncate">{{ session.lastUsedAt | date: 'M/d HH:mm' }}</span>
                  @if (session.readOnly) {
                    <span class="badge badge-ghost badge-xs shrink-0">{{ t().ai.legacySession }}</span>
                  }
                </span>
              </span>
            </button>
            <button
              class="btn btn-ghost btn-square btn-xs text-base-content/50 hover:text-error shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
              [attr.aria-label]="t().ai.deleteSession + ' ' + session.name"
              [title]="t().ai.deleteSession"
              (click)="deleteSession.emit(session.id)"
              type="button"
            >
              <lucide-icon [img]="TrashIcon" aria-hidden="true" size="14" />
            </button>
          </li>
        } @empty {
          <li class="flex flex-col items-center justify-center gap-3 px-8 py-14 text-center">
            <lucide-icon class="text-base-content/20" [img]="ChatIcon" aria-hidden="true" size="32" />
            <p class="text-base-content/55 text-sm">
              {{ sessions().length > 0 ? t().ai.noMatchingSessions : t().ai.noSessions }}
            </p>
            @if (sessions().length === 0) {
              <button class="btn btn-primary btn-sm gap-1" (click)="newChat.emit()" type="button">
                <lucide-icon [img]="NewIcon" aria-hidden="true" size="14" />
                {{ t().ai.newChat }}
              </button>
            }
          </li>
        }
      </ul>
    </div>
  `,
  styles: [':host { display: flex; min-height: 0; flex: 1; flex-direction: column; }']
})
export class AiSessionListComponent {
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly ChatIcon = MessageSquareText;
  protected readonly NewIcon = SquarePen;
  protected readonly TrashIcon = Trash2;
  protected readonly SearchIcon = Search;
  protected readonly searchTerm = signal('');
  protected readonly filteredSessions = computed(() => {
    const term = this.searchTerm().trim().toLocaleLowerCase();
    if (!term) return this.sessions();
    return this.sessions().filter(session => session.name.toLocaleLowerCase().includes(term));
  });

  readonly sessions = input<ChatSessionItem[]>([]);
  readonly activeSessionId = input<string>();
  readonly selectSession = output<string>();
  /** 请求删除一条对话（由宿主确认） */
  readonly deleteSession = output<string>();
  readonly newChat = output<void>();

  protected onSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
  }
}
