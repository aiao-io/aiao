import { AiaoRx } from '@aiao/rx';
import { useCount, useFind } from '@aiao/rx-angular';
import { useI18n } from '@aiao/rx-i18n-angular';
import { type WorkspaceCacheEntry } from '@aiao/rx-plugin-workspace';
import { Todo, type TodoStaticTypes } from '@aiao/rx-test/entities';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  formatWorkspaceDate,
  workspaceError,
  workspaceNoticeText,
  type WorkspaceNotice
} from '@modules/demo-i18n/workspace';
import { firstValueFrom } from 'rxjs';
import { I18nPipe } from '../../pipes/i18n.pipe';

/**
 * Todo 主表每页条数。此前页面订阅的是 `findAll`（整表、不带 limit），
 * 记录一多就是「一次性拉全表 + 渲染全部 <tr>」，主线程直接卡住。
 */
const TODO_PAGE_SIZE = 20;

/**
 * 清空主表时每轮取多少条来删。刻意与页大小解耦：
 * 「页面显示多少」和「一次删多少」是两回事，删除不该被前者限制。
 */
const TODO_DELETE_BATCH_SIZE = 200;

@Component({
  selector: 'app-workspace-demo-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'page-host' },
  imports: [I18nPipe],
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <!-- 顶部 toolbar -->
      <div class="border-base-300 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="text-lg font-semibold">{{ 'page.workspace.title' | i18n }}</h1>
          <span class="badge badge-ghost badge-sm">{{
            'page.workspace.drafts' | i18n: { count: workspaceEntries().length }
          }}</span>
          <span class="text-base-content/55 hidden text-xs lg:inline">
            {{ 'page.workspace.cacheHint' | i18n }}
          </span>
        </div>
        <div class="flex items-center gap-2">
          <button class="btn btn-ghost btn-sm" [disabled]="busy()" (click)="refreshWorkspace()" type="button">
            {{ 'common.refresh' | i18n }}
          </button>
          <button class="btn btn-ghost btn-sm" [disabled]="busy()" (click)="reloadPage()" type="button">
            {{ 'page.workspace.reloadVerify' | i18n }}
          </button>
          <button class="btn btn-ghost btn-sm text-error" [disabled]="busy()" (click)="resetDemo()" type="button">
            {{ 'common.reset' | i18n }}
          </button>
        </div>
      </div>

      <!-- 主体（可滚动） -->
      <div class="min-h-0 flex-1 overflow-auto p-4">
        @if (notice(); as currentNotice) {
          <div [class]="alertClass(currentNotice.tone) + ' mb-4'" role="alert">
            <span class="text-sm">{{ noticeText(currentNotice) }}</span>
          </div>
        }

        <!-- 紧凑统计行 -->
        <div class="stats stats-vertical bg-base-100 border-base-300 md:stats-horizontal mb-4 w-full border shadow-sm">
          <div class="stat py-3">
            <div class="stat-title text-xs">{{ 'page.workspace.draftStat' | i18n }}</div>
            <div class="stat-value text-primary text-2xl">{{ formatNumber(workspaceEntries().length) }}</div>
            <div class="stat-desc">{{ 'page.workspace.draftStatDescription' | i18n }}</div>
          </div>
          <div class="stat py-3">
            <div class="stat-title text-xs">{{ 'page.workspace.todoStat' | i18n }}</div>
            <div class="stat-value text-2xl">{{ formatNumber(savedTodoTotal()) }}</div>
            <div class="stat-desc">{{ 'page.workspace.todoStatDescription' | i18n }}</div>
          </div>
          <div class="stat py-3">
            <div class="stat-title text-xs">{{ 'page.workspace.activeDraftStat' | i18n }}</div>
            <div class="stat-value text-secondary text-2xl">{{ formatNumber(activeDraftEntry() ? 1 : 0) }}</div>
            <div class="stat-desc">{{ 'page.workspace.activeDraftStatDescription' | i18n }}</div>
          </div>
        </div>

        <div class="grid gap-4 2xl:grid-cols-[minmax(0,1.15fr)_360px]">
          <div class="flex flex-col gap-4">
            <!-- 创建草稿 -->
            <section class="card border-base-300 bg-base-100 border shadow-sm">
              <div class="card-body gap-3 p-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h2 class="text-base font-semibold">{{ 'page.workspace.createDraft' | i18n }}</h2>
                  <span class="badge badge-outline badge-sm">{{ 'page.workspace.workspaceOnly' | i18n }}</span>
                </div>
                <p class="text-base-content/65 text-xs">
                  {{ 'page.workspace.createDescription' | i18n }}
                </p>

                <div class="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-end">
                  <label class="floating-label">
                    <input
                      class="input input-sm w-full"
                      #titleInput
                      [placeholder]="'page.workspace.titlePlaceholder' | i18n"
                      [value]="draftTitle()"
                      (input)="draftTitleInput.set(titleInput.value)"
                      type="text"
                    />
                    <span>{{ 'page.workspace.draftTitle' | i18n }}</span>
                  </label>
                  <label class="label rounded-box border-base-300 cursor-pointer gap-2 border px-3 py-2">
                    <span class="label-text text-xs">{{ 'page.workspace.completed' | i18n }}</span>
                    <input
                      class="checkbox checkbox-sm checkbox-primary"
                      [checked]="draftCompleted()"
                      (change)="draftCompleted.set($any($event.target).checked)"
                      type="checkbox"
                    />
                  </label>
                  <button
                    class="btn btn-primary btn-sm"
                    [disabled]="!canCreateDraft() || busy()"
                    (click)="createDraft()"
                    type="button"
                  >
                    {{ 'page.workspace.createButton' | i18n }}
                  </button>
                </div>
              </div>
            </section>

            <!-- 草稿列表 -->
            <section class="card border-base-300 bg-base-100 border shadow-sm">
              <div class="card-body gap-3 p-4">
                <div class="flex items-center justify-between">
                  <h2 class="text-base font-semibold">{{ 'page.workspace.draftList' | i18n }}</h2>
                  <span class="badge badge-ghost badge-sm">{{
                    'page.workspace.drafts' | i18n: { count: workspaceEntries().length }
                  }}</span>
                </div>

                @if (workspaceEntries().length === 0) {
                  <div
                    class="border-base-300 text-base-content/55 rounded-box border border-dashed p-6 text-center text-sm"
                  >
                    {{ 'page.workspace.emptyDrafts' | i18n }}
                  </div>
                } @else {
                  <div class="space-y-2">
                    @for (entry of workspaceEntries(); track entry.cacheId) {
                      <article
                        class="rounded-box border-base-300 space-y-2 border p-3 transition-colors"
                        [class]="entry.id === activeDraftId() ? 'bg-primary/5 border-primary' : 'bg-base-100'"
                      >
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <div class="flex min-w-0 flex-1 items-center gap-2">
                            <h3 class="truncate text-sm font-medium">{{ titleOf(entry) }}</h3>
                            @if (recoveredIds().has(entry.id)) {
                              <span class="badge badge-secondary badge-soft badge-xs">{{
                                'page.workspace.recovered' | i18n
                              }}</span>
                            }
                          </div>
                          <div class="flex flex-wrap gap-1.5">
                            <button class="btn btn-xs btn-ghost" (click)="selectDraft(entry.id)" type="button">
                              {{ 'page.workspace.view' | i18n }}
                            </button>
                            <button
                              class="btn btn-xs btn-primary"
                              [disabled]="busy()"
                              (click)="saveDraft(entry)"
                              type="button"
                            >
                              {{ 'common.save' | i18n }}
                            </button>
                            <button
                              class="btn btn-xs btn-ghost text-error"
                              [disabled]="busy()"
                              (click)="discardDraft(entry)"
                              type="button"
                            >
                              {{ 'common.discard' | i18n }}
                            </button>
                          </div>
                        </div>
                        <div class="text-base-content/55 grid gap-1 font-mono text-xs sm:grid-cols-3">
                          <span class="truncate">{{
                            'page.workspace.completedValue' | i18n: { value: completedText(entry) }
                          }}</span>
                          <span class="truncate">{{ formatDateTime(createdAtOf(entry)) }}</span>
                          <span class="truncate">{{ entry.cacheId }}</span>
                        </div>
                      </article>
                    }
                  </div>
                }
              </div>
            </section>

            <!-- Todo 主表 -->
            <section class="card border-base-300 bg-base-100 border shadow-sm">
              <div class="card-body gap-3 p-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 class="text-base font-semibold">{{ 'page.workspace.todoTable' | i18n }}</h2>
                    <p class="text-base-content/55 text-xs">
                      {{ 'page.workspace.todoDescription' | i18n: { size: todoPageSize } }}
                    </p>
                  </div>
                  <button
                    class="btn btn-ghost btn-sm"
                    [disabled]="busy() || savedTodoTotal() === 0"
                    (click)="clearSavedTodos()"
                    type="button"
                  >
                    {{ 'page.workspace.clearTable' | i18n }}
                  </button>
                </div>
                <div class="rounded-box border-base-300 overflow-x-auto border">
                  <table class="table-zebra table-sm table">
                    <thead>
                      <tr>
                        <th>{{ 'page.workspace.titleColumn' | i18n }}</th>
                        <th>{{ 'page.workspace.statusColumn' | i18n }}</th>
                        <th>{{ 'page.workspace.idColumn' | i18n }}</th>
                        <th>{{ 'page.workspace.updatedAtColumn' | i18n }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      @if (savedTodos().length === 0) {
                        <tr>
                          <td class="text-base-content/55 text-center text-sm" colspan="4">
                            {{ 'page.workspace.emptyTodos' | i18n }}
                          </td>
                        </tr>
                      } @else {
                        @for (todo of savedTodos(); track todo.id) {
                          <tr>
                            <td class="font-medium">{{ todo.title }}</td>
                            <td>
                              <span class="badge badge-outline badge-sm">{{
                                todo.completed ?
                                  ('page.workspace.statusCompleted' | i18n)
                                : ('page.workspace.statusOpen' | i18n)
                              }}</span>
                            </td>
                            <td class="font-mono text-xs">{{ todo.id.slice(0, 8) }}</td>
                            <td class="text-xs">{{ formatDateTime(todo.updatedAt) }}</td>
                          </tr>
                        }
                      }
                    </tbody>
                  </table>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-base-content/55 text-xs">
                    {{
                      'page.workspace.pagination'
                        | i18n
                          : {
                              count: savedTodoTotal(),
                              current: todoPage() + 1,
                              total: todoPageCount()
                            }
                    }}
                  </span>
                  <div class="join">
                    <button
                      class="btn btn-sm join-item"
                      [disabled]="todoPage() === 0"
                      (click)="previousTodoPage()"
                      type="button"
                    >
                      {{ 'common.previous' | i18n }}
                    </button>
                    <button
                      class="btn btn-sm join-item"
                      [disabled]="todoPage() >= todoPageCount() - 1"
                      (click)="nextTodoPage()"
                      type="button"
                    >
                      {{ 'common.next' | i18n }}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <!-- 侧栏 -->
          <aside class="flex flex-col gap-4">
            <section class="card border-base-300 bg-base-100 border shadow-sm">
              <div class="card-body gap-3 p-4">
                <h2 class="text-base font-semibold">{{ 'page.workspace.recoveryPanel' | i18n }}</h2>
                @if (activeDraftEntry(); as entry) {
                  <div class="space-y-3">
                    <div class="flex flex-wrap items-center gap-2">
                      <h3 class="font-semibold">{{ titleOf(entry) }}</h3>
                      @if (recoveredIds().has(entry.id)) {
                        <span class="badge badge-secondary badge-soft badge-sm">{{
                          'page.workspace.recoveredAfterRefresh' | i18n
                        }}</span>
                      }
                    </div>
                    <div class="space-y-1.5 text-sm">
                      <div class="flex items-center justify-between gap-3">
                        <span class="text-base-content/55">{{ 'page.workspace.draftId' | i18n }}</span>
                        <span class="font-mono text-xs">{{ entry.id }}</span>
                      </div>
                      <div class="flex items-center justify-between gap-3">
                        <span class="text-base-content/55">{{ 'page.workspace.completedStatus' | i18n }}</span>
                        <span>{{ completedText(entry) }}</span>
                      </div>
                      <div class="flex items-center justify-between gap-3">
                        <span class="text-base-content/55">{{ 'page.workspace.createdAt' | i18n }}</span>
                        <span>{{ formatDateTime(createdAtOf(entry)) }}</span>
                      </div>
                    </div>
                    <div class="flex gap-2">
                      <button
                        class="btn btn-primary btn-sm flex-1"
                        [disabled]="busy()"
                        (click)="saveDraft(entry)"
                        type="button"
                      >
                        {{ 'common.save' | i18n }}
                      </button>
                      <button
                        class="btn btn-ghost btn-sm text-error"
                        [disabled]="busy()"
                        (click)="discardDraft(entry)"
                        type="button"
                      >
                        {{ 'common.discard' | i18n }}
                      </button>
                    </div>
                  </div>
                } @else {
                  <div class="border-base-300 text-base-content/55 rounded-box border border-dashed p-4 text-sm">
                    {{ 'page.workspace.emptySelection' | i18n }}
                  </div>
                }
              </div>
            </section>
          </aside>
        </div>
      </div>
    </div>
  `
})
export default class WorkspaceDemoPage {
  private readonly rx = inject(AiaoRx);
  private readonly i18n = useI18n();
  private readonly destroyRef = inject(DestroyRef);

  /** 用户点出来的页码。记录被删后可能越界，对外一律读 {@link todoPage}。 */
  private readonly requestedTodoPage = signal(0);

  protected readonly formatNumber = this.i18n.formatNumber;
  protected readonly draftTitleInput = signal<string | null>(null);

  readonly todoPageSize = TODO_PAGE_SIZE;

  /** 主表总数走 count，不再靠「把整表拉下来数数组长度」。 */
  readonly savedTodoTotal = useCount(Todo, { where: { combinator: 'and', rules: [] } }).value;

  readonly todoPageCount = computed(() => Math.max(1, Math.ceil(this.savedTodoTotal() / TODO_PAGE_SIZE)));

  /**
   * 越界自愈：清空主表、或删到剩下的页数比当前页少时，总数一变页码自己回落，
   * 不需要再挂一个副作用去纠正 {@link requestedTodoPage}。
   */
  readonly todoPage = computed(() => Math.min(this.requestedTodoPage(), this.todoPageCount() - 1));

  readonly savedTodos = useFind(Todo, (): TodoStaticTypes['findOptions'] => ({
    where: { combinator: 'and', rules: [] },
    orderBy: [
      { field: 'updatedAt', sort: 'desc' },
      { field: 'id', sort: 'desc' }
    ],
    limit: TODO_PAGE_SIZE,
    offset: this.todoPage() * TODO_PAGE_SIZE
  })).value;

  readonly workspaceEntries = signal<WorkspaceCacheEntry[]>([]);
  readonly recoveredIds = signal<Set<string>>(new Set());
  readonly activeDraftId = signal<string | null>(null);
  readonly draftTitle = computed(() => this.draftTitleInput() ?? this.i18n.t('page.workspace.defaultTitle'));
  readonly draftCompleted = signal(false);
  readonly busy = signal(false);
  readonly notice = signal<WorkspaceNotice | null>(null);

  readonly activeDraftEntry = computed(() => {
    const activeId = this.activeDraftId();
    if (!activeId) return null;
    return this.workspaceEntries().find(entry => entry.id === activeId) ?? null;
  });

  readonly canCreateDraft = computed(() => this.draftTitle().trim().length > 0);

  constructor() {
    this.rx.workspace.changes$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.refreshWorkspace(this.activeDraftId());
    });

    this.refreshWorkspace(null);
    void this.restoreWorkspaceEntries();
  }

  formatDateTime(value: Date | string | null | undefined): string {
    return formatWorkspaceDate(value, this.i18n.locale());
  }

  protected noticeText(notice: WorkspaceNotice): string {
    return workspaceNoticeText(notice, this.i18n.t);
  }

  protected previousTodoPage() {
    this.requestedTodoPage.set(Math.max(0, this.todoPage() - 1));
  }

  protected nextTodoPage() {
    this.requestedTodoPage.set(Math.min(this.todoPageCount() - 1, this.todoPage() + 1));
  }

  protected alertClass(tone: WorkspaceNotice['tone']) {
    switch (tone) {
      case 'success':
        return 'alert alert-success alert-soft';
      case 'warning':
        return 'alert alert-warning alert-soft';
      case 'error':
        return 'alert alert-error alert-soft';
      default:
        return 'alert alert-info alert-soft';
    }
  }

  protected titleOf(entry: WorkspaceCacheEntry): string {
    const title = entry.data['title'];
    return typeof title === 'string' && title.trim().length > 0 ? title : this.i18n.t('page.workspace.untitled');
  }

  protected completedText(entry: WorkspaceCacheEntry): string {
    return entry.data['completed'] === true ?
        this.i18n.t('page.workspace.statusCompleted')
      : this.i18n.t('page.workspace.statusOpen');
  }

  protected createdAtOf(entry: WorkspaceCacheEntry): Date | string | null {
    const createdAt = entry.data['createdAt'];
    return createdAt instanceof Date || typeof createdAt === 'string' ? createdAt : null;
  }

  protected async createDraft() {
    const title = this.draftTitle().trim();
    if (!title) return;

    this.busy.set(true);
    try {
      const todo = new Todo({
        title,
        completed: this.draftCompleted()
      });

      this.activeDraftId.set(todo.id);
      this.draftTitleInput.set('');
      this.draftCompleted.set(false);

      await this.syncWorkspace(todo.id);
      this.notice.set({ key: 'page.workspace.noticeCreated', params: { title: todo.title }, tone: 'success' });
    } catch (error) {
      this.notice.set(workspaceError('page.workspace.errorCreate', error));
    } finally {
      this.busy.set(false);
    }
  }

  protected selectDraft(id: string) {
    this.activeDraftId.set(id);
  }

  protected async saveDraft(entry: WorkspaceCacheEntry) {
    const todo = this.resolveDraft(entry);
    if (!todo) {
      this.notice.set({ key: 'page.workspace.errorNoDraft', tone: 'error' });
      return;
    }

    this.busy.set(true);
    try {
      await todo.save();
      await this.syncWorkspace(this.activeDraftId());
      this.notice.set({ key: 'page.workspace.noticeSaved', params: { title: todo.title }, tone: 'success' });
    } catch (error) {
      this.notice.set(workspaceError('page.workspace.errorSave', error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async discardDraft(entry: WorkspaceCacheEntry) {
    this.busy.set(true);
    try {
      const discarded = this.rx.workspace.discard(entry.cacheId);
      await this.syncWorkspace(this.activeDraftId() === entry.id ? null : this.activeDraftId());
      this.notice.set({
        key: discarded ? 'page.workspace.noticeDiscarded' : 'page.workspace.errorMissingDraft',
        params: { title: this.titleOf(entry) },
        tone: discarded ? 'warning' : 'info'
      });
    } finally {
      this.busy.set(false);
    }
  }

  protected async clearSavedTodos() {
    if (this.savedTodoTotal() === 0) return;

    this.busy.set(true);
    try {
      await this.deleteAllTodos();
      this.requestedTodoPage.set(0);
      this.notice.set({ key: 'page.workspace.noticeCleared', tone: 'warning' });
    } catch (error) {
      this.notice.set(workspaceError('page.workspace.errorClear', error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async resetDemo() {
    this.busy.set(true);
    try {
      for (const entry of this.readWorkspaceEntries()) {
        this.rx.workspace.discard(entry.cacheId);
      }
      await this.syncWorkspace(null);

      await this.deleteAllTodos();
      this.requestedTodoPage.set(0);

      this.notice.set({ key: 'page.workspace.noticeReset', tone: 'warning' });
      this.recoveredIds.set(new Set());
    } catch (error) {
      this.notice.set(workspaceError('page.workspace.errorReset', error));
    } finally {
      this.busy.set(false);
    }
  }

  protected reloadPage() {
    window.location.reload();
  }

  protected refreshWorkspace(preferredId = this.activeDraftId()) {
    const entries = this.readWorkspaceEntries();
    this.workspaceEntries.set(entries);

    const nextId =
      preferredId && entries.some(entry => entry.id === preferredId) ? preferredId : (entries[0]?.id ?? null);
    this.activeDraftId.set(nextId);
  }

  /**
   * 分批取、分批删。页面只订阅一页之后 `savedTodos()` 不再是全表，
   * 拿它去 `removeMany` 只会删掉当前这一页 —— 「清空」必须自己去翻整表。
   */
  private async deleteAllTodos() {
    let lastBatchHeadId: Todo['id'] | null = null;
    for (;;) {
      const batch = await firstValueFrom(
        Todo.find({ where: { combinator: 'and', rules: [] }, limit: TODO_DELETE_BATCH_SIZE })
      );
      if (batch.length === 0) return;
      // 游标没推进说明这一批根本没删掉，继续循环就是死循环，宁可把失败抛给调用方。
      if (batch[0].id === lastBatchHeadId) throw new Error(this.i18n.t('page.workspace.deleteStalled'));
      lastBatchHeadId = batch[0].id;
      await this.rx.entityManager.removeMany(batch);
    }
  }

  private async restoreWorkspaceEntries() {
    try {
      await this.rx.workspace.ready;
      const restoredEntries = this.readWorkspaceEntries();
      this.recoveredIds.set(new Set(restoredEntries.map(entry => entry.id)));
      this.refreshWorkspace(this.activeDraftId() ?? restoredEntries[0]?.id ?? null);
    } catch (error) {
      this.notice.set(workspaceError('page.workspace.errorLoad', error));
    }
  }

  private async syncWorkspace(preferredId = this.activeDraftId()) {
    await Promise.resolve();
    await this.rx.workspace.flush();
    this.refreshWorkspace(preferredId);
  }

  private readWorkspaceEntries(): WorkspaceCacheEntry[] {
    return this.rx.workspace
      .list()
      .filter(entry => entry.entity === 'Todo')
      .sort((left, right) => right.cacheId.localeCompare(left.cacheId));
  }

  private resolveDraft(entry: WorkspaceCacheEntry): Todo | null {
    return (
      this.rx.entityManager.getEntityRef(Todo, entry.id) ??
      this.rx.entityManager.createEntityRef(Todo, entry.data as Partial<Todo> & { id: string }, {
        local: false,
        remote: false,
        modified: true
      })
    );
  }
}
