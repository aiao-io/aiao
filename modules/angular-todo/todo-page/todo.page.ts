import { AiaoRx, getEntityStatus, reorderTargetForMove, type UUID } from '@aiao/rx';
// 本页的撤销/重做读 `rx.versionManager`，而历史子系统自 US-025 阶段 C 起住在这个插件里。
// 本模块**不**装插件 —— 它拿的是宿主注入的 `AiaoRx`，装插件是宿主 `setup_rx_*.ts` 的活；
// 这里只借 `declare module '@aiao/rx'` 的类型声明，`import type` 在 emit 时整句擦除。
import { useAction, useFindAll } from '@aiao/rx-angular';
import type {} from '@aiao/rx-plugin-history';
import { Task, TaskStaticTypes } from '@aiao/rx-test/entities';
import { FixedRowDrag, type FixedRowDragState, type FixedRowDrop, nextMacroTask } from '@aiao/utils';
import { ScrollDispatcher, ScrollingModule } from '@angular/cdk/scrolling';
import { AsyncPipe, isPlatformBrowser } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  OnInit,
  PLATFORM_ID,
  signal,
  viewChild,
  WritableSignal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  LucideArrowDown as ArrowDown,
  LucideArrowUp as ArrowUp,
  LucideGripVertical as GripVertical,
  LucideHistory as History,
  LucideDynamicIcon,
  LucidePen as Pen,
  LucidePlus as Plus,
  LucideRedo2 as Redo2,
  LucideUndo2 as Undo2,
  LucideX as X
} from '@lucide/angular';
import { HISTORY_SIDEBAR_PRESENTATION, HistorySidebarComponent } from '@modules/angular';

/** 行高（px）：虚拟滚动的 itemSize 与拖拽落点换算共用 */
const ITEM_SIZE = 48;

@Component({
  selector: 'ao-todo-page',
  imports: [AsyncPipe, FormsModule, LucideDynamicIcon, ScrollingModule, HistorySidebarComponent],
  standalone: true,
  templateUrl: './todo.page.html',
  styleUrls: ['./todo.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TodoPage implements OnInit, AfterViewInit {
  #todo_state_map = new Map<Task, WritableSignal<{ isEditing: boolean }>>();
  #destroyRef = inject(DestroyRef);
  #rx = inject(AiaoRx);
  #scrollDispatcher = inject(ScrollDispatcher);
  #loading = false;
  #hasMore = true;
  // 会话绑定起拖时的 id 序列：活查询插入 / 删除、切 tab、重排让列表变了就取消，不把旧下标套到新列表上
  readonly #drag = new FixedRowDrag<UUID>({
    rowHeight: ITEM_SIZE,
    scrollElement: () => this.#required(this.mainContainerRef(), 'mainContainer'),
    listElement: () => this.#required(this.todoListRef(), 'todoList'),
    ids: () => this.todo_resource.value().map(todo => todo.id),
    onChange: state => this.$drag.set(state),
    onDrop: drop => void this.drop_todo(drop)
  });

  readonly historyPresentation = inject(HISTORY_SIDEBAR_PRESENTATION);
  readonly itemSize = ITEM_SIZE;
  readonly history = this.#rx.versionManager.history(Task);

  // 图标
  readonly Undo2 = Undo2;
  readonly Redo2 = Redo2;
  readonly Pen = Pen;
  readonly X = X;
  readonly Plus = Plus;
  readonly ArrowUp = ArrowUp;
  readonly ArrowDown = ArrowDown;
  readonly History = History;
  readonly GripVertical = GripVertical;

  readonly title = signal<string>('');
  readonly $current_tab = signal<string>('all');
  readonly $completed_sort = signal<'asc' | 'desc'>('asc');
  readonly $init_date = signal(new Date()).asReadonly();
  readonly $next_new_data = signal(new Date());
  /** 历史侧栏：桌面默认展开；移动端浮层会挡住内容，默认收起（与 app 侧栏同口径 768px）。 */
  readonly $show_history = signal(window.innerWidth >= 768);
  readonly $show_sticky_header = signal(false);
  /** 拖拽中的起点与落点；`null` 表示没在拖 */
  readonly $drag = signal<FixedRowDragState | null>(null);
  /** 一次重排正在落库；期间不允许开始新的拖拽 */
  readonly $reorder_pending = signal(false);
  /** 最近一次重排失败的原因；下一次重排开始时清掉 */
  readonly $reorder_error = signal<string | null>(null);

  // 查询条件
  readonly $todo_query_options = computed<TaskStaticTypes['findAllOptions']>(() => {
    const current_tab = this.$current_tab();
    const options: TaskStaticTypes['findAllOptions'] = {
      where: {
        combinator: 'and',
        rules: []
      },
      orderBy: [
        {
          field: 'completed',
          sort: this.$completed_sort()
        },
        // 组内手动顺序；id 只在 sortOrder 相同时定序，保证结果稳定
        {
          field: 'sortOrder',
          sort: 'asc'
        },
        {
          field: 'id',
          sort: 'asc'
        }
      ]
    };
    if (current_tab === 'active') {
      options.where.rules.push({
        field: 'completed',
        operator: '=',
        value: false
      });
    } else if (current_tab === 'completed') {
      options.where.rules.push({
        field: 'completed',
        operator: '=',
        value: true
      });
    }
    return options;
  });

  // Resource
  readonly todo_resource = useFindAll(Task, this.$todo_query_options);

  readonly $todo_count_left = computed(() => this.todo_resource.value().filter(d => d.completed === false).length);
  readonly $completed_todos = computed(() => this.todo_resource.value().filter(d => d.completed));
  readonly $is_all_completed = computed(() => this.todo_resource.value().every(d => d.completed));
  readonly $disabled_clear_completed_btn = computed(() => !this.$completed_todos().length);
  readonly $disabled_toggle_all_btn = computed(() => this.todo_resource.value().length === 0);
  /**
   * 是否允许拖拽排序。「全部」页混着两个分组且受排序方向影响，拖动语义不清，不提供手柄；
   * 加载中的列表下标与库里顺序可能对不上，待决重排期间再拖会基于过期邻居计算目标。
   */
  readonly $can_drag = computed(
    () =>
      this.$current_tab() !== 'all' &&
      !this.todo_resource.isLoading() &&
      !this.$reorder_pending() &&
      this.todo_resource.value().length >= 2
  );

  readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly add_1 = useAction<number>(options => this.add_many_todo(options));
  readonly add_2 = useAction<number>(options => this.add_many_todo(options));
  readonly add_3 = useAction<number>(options => this.add_many_todo(options));
  readonly add_4 = useAction<number>(options => this.add_many_todo(options));
  readonly add_5 = useAction<number>(options => this.add_many_todo(options));

  fullHeaderRef = viewChild<ElementRef<HTMLElement>>('fullHeader');
  mainContainerRef = viewChild<ElementRef<HTMLElement>>('mainContainer');
  todoListRef = viewChild('todoList', { read: ElementRef<HTMLElement> });

  constructor() {
    this.#destroyRef.onDestroy(() => this.#drag.dispose());
    // 断点跨越（旋转 / 窗口缩放）时同步历史侧栏开合
    if (typeof window !== 'undefined') {
      const media = window.matchMedia('(min-width: 768px)');
      const onChange = (event: MediaQueryListEvent) => this.$show_history.set(event.matches);
      media.addEventListener('change', onChange);
      this.#destroyRef.onDestroy(() => media.removeEventListener('change', onChange));
    }
  }

  trackByFn = (index: number, todo: Task) => getEntityStatus(todo).fingerprint;

  ngOnInit() {
    if (!this.isBrowser) return;
  }

  ngAfterViewInit() {
    const fullHeader = this.fullHeaderRef();
    const mainContainer = this.mainContainerRef();

    if (!this.isBrowser || !fullHeader || !mainContainer) return;

    const checkVisibility = () => {
      const headerElement = fullHeader.nativeElement;
      const mainElement = mainContainer.nativeElement;

      const scrollTop = mainElement.scrollTop;
      const headerOffsetTop = headerElement.offsetTop;
      const headerHeight = headerElement.offsetHeight;

      const shouldShow = scrollTop > headerOffsetTop + headerHeight;
      this.$show_sticky_header.set(shouldShow);
    };

    this.#scrollDispatcher
      .scrolled()
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe(() => checkVisibility());

    checkVisibility();
  }

  /** 按下拖拽手柄：从第 `index` 行开始拖 */
  start_drag(event: PointerEvent, index: number) {
    if (!this.$can_drag()) return;
    this.#drag.start(event, index);
  }

  /**
   * 把被拖行放到落点：对着起拖时的 id 序列换算成邻居目标后交给 `Repository.reorder()`
   *
   * 换算也在错误处理之内：失败显示在页面上，返回的 Promise 不拒绝。
   */
  async drop_todo({ id, ids, fromIndex, toIndex }: FixedRowDrop<UUID>) {
    this.$reorder_pending.set(true);
    this.$reorder_error.set(null);
    try {
      const target = reorderTargetForMove(ids, fromIndex, toIndex);
      if (target) await this.#rx.entityManager.getRepository(Task).reorder(id, target);
    } catch (error) {
      this.$reorder_error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.$reorder_pending.set(false);
    }
  }

  load_more() {
    if (this.#loading || !this.#hasMore) return;
    this.#loading = true;
  }

  todo_edit(event: Event, liEle: HTMLDivElement, todo: Task) {
    event.preventDefault();
    event.stopImmediatePropagation();
    this.get_todo_state_signal(todo).update(state => ({ ...state, isEditing: true }));
    nextMacroTask(() => {
      const input = liEle.querySelector<HTMLInputElement>('input.todo-input');
      input?.focus();
    });
  }

  async todo_save(event: Event, input: HTMLInputElement, todo: Task) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const stateSignal = this.get_todo_state_signal(todo);
    if (stateSignal().isEditing === false) return;
    await todo.save();
    stateSignal.update(state => ({ ...state, isEditing: false }));
    input.blur();
  }

  todo_cancel_edit(todo: Task) {
    const state = this.get_todo_state_signal(todo);
    if (state().isEditing === false) return;
    state.update(state => ({ ...state, isEditing: false }));
    todo.reset();
  }

  get_todo_state_signal(todo: Task) {
    if (this.#todo_state_map.has(todo) === false) this.#todo_state_map.set(todo, signal({ isEditing: false }));
    return this.#todo_state_map.get(todo)!;
  }

  async todo_remove(event: Event, todo: Task) {
    event.preventDefault();
    event.stopImmediatePropagation();
    await todo.remove();
  }

  async clear_completed() {
    console.time('removeMany');
    const completed_todos = this.$completed_todos();
    await this.#rx.entityManager.removeMany(completed_todos);
    console.timeEnd('removeMany');
  }

  async toggle_all() {
    const all_completed = this.$is_all_completed();
    const toggle = !all_completed;
    const todos = this.todo_resource.value().filter(d => d.completed === all_completed);
    for (const todo of todos) {
      todo.completed = toggle;
    }
    console.time('saveMany');
    await this.#rx.entityManager.saveMany(todos);
    console.timeEnd('saveMany');
  }

  toggle_complete_sort() {
    this.$completed_sort.update(sort => (sort === 'asc' ? 'desc' : 'asc'));
  }

  toggle_history() {
    this.$show_history.update(show => !show);
  }

  set_current_tab(tab: string) {
    this.$current_tab.set(tab);
  }

  sticky_tab_click(tab: string) {
    const mainContainer = this.mainContainerRef();
    if (!mainContainer) return;

    const element = mainContainer.nativeElement;

    // 监听滚动结束
    let scrollTimeout: number;
    const onScrollEnd = () => {
      clearTimeout(scrollTimeout);
      scrollTimeout = window.setTimeout(() => {
        // 滚动结束后切换 tab
        this.set_current_tab(tab);
        element.removeEventListener('scroll', onScrollEnd);
      }, 50);
    };

    element.addEventListener('scroll', onScrollEnd);
    element.scrollTo({ top: 0, behavior: 'smooth' });

    // 防止监听器泄漏：5秒后强制清理
    setTimeout(() => {
      element.removeEventListener('scroll', onScrollEnd);
      clearTimeout(scrollTimeout);
    }, 5000);
  }

  async add_todo(event: Event) {
    event.preventDefault();
    const titleValue = this.title();
    if (titleValue) {
      const todo = new Task({
        title: titleValue
      });
      await todo.save();
      this.title.set('');
    }
  }

  async toggle_todo_completed(event: Event, todo: Task) {
    const state = this.get_todo_state_signal(todo)();
    if (state.isEditing) return;
    event.preventDefault();
    todo.completed = (event.target as HTMLInputElement).checked;
    await todo.save();
  }

  async add_many_todo(total: number) {
    const todos: Task[] = [];
    for (let i = 0; i < total; i++) {
      const todo = new Task();
      todo.title = 'test' + '-' + i;
      todos.push(todo);
    }
    console.time('saveMany');
    await this.#rx.entityManager.saveMany(todos);
    console.timeEnd('saveMany');
  }

  // 与计数、侧栏同一份 Task 作用域：无参 history() 是整库作用域，会撤销页面外的实体
  undo() {
    void this.history.undo();
  }

  redo() {
    void this.history.redo();
  }

  #required(ref: ElementRef<HTMLElement> | undefined, name: string): HTMLElement {
    if (!ref) throw new Error(`拖拽需要的元素 #${name} 尚未渲染`);
    return ref.nativeElement;
  }
}
