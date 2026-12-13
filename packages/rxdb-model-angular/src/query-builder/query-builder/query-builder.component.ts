import {
  createQueryBuilderService,
  type FieldMetadata,
  type QueryBuilderService,
  type RuleGroup,
  type SchemaInfo,
  type UIRule,
  type ValidationResult
} from '@aiao/rxdb-model';
import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  input,
  OnDestroy,
  output,
  Signal,
  viewChild
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Button } from '@ui-sdk/angular/button';
import { useModelI18n } from '../../i18n';
import { QueryDragDropHandler, QueryGroupComponent, type UIRuleGroup } from '../query-group/query-group.component';

/**
 * RxDB 查询输出格式
 */
export interface RxDBQueryOutput<T> {
  combinator: 'and' | 'or';
  rules: Array<RxDBQueryOutput<T> | { field: keyof T & string; operator: string; value: unknown }>;
}

/**
 * Angular Query Builder 主组件
 *
 * @description
 * 提供可视化的查询条件构建界面，支持：
 * - 传入 SchemaInfo 或 FieldMetadata[] 定义可用字段
 * - 拖拽重排规则和分组
 * - 嵌套分组（最大 5 层）
 * - 实时验证
 * - 标题栏（标题、条件数、清空）固定在顶部，只滚条件区；新增条件 / 分组后滚到它并聚焦
 *
 * @example
 * ```html
 * <rxdb-query-builder
 *   [schema]="schema"
 *   (queryChange)="onQueryChange($event)"
 * />
 * ```
 */
@Component({
  selector: 'rxdb-query-builder',
  standalone: true,
  imports: [Button, CommonModule, QueryGroupComponent],
  template: `
    <div
      class="rxdb-query-builder bg-base-100 flex min-h-0 flex-1 flex-col"
      [attr.aria-label]="t('text.56a9f5c541')"
      [style.max-height]="height()"
      role="search"
      tabindex="0"
    >
      <!-- 标题栏不随条件滚动：标题、条件数与「清空」始终在顶部 -->
      <div class="mb-2 flex shrink-0 items-center justify-between gap-2" data-rxdb-query-header>
        <h3 class="flex items-center gap-2 text-base" id="query-builder-title">
          {{ t('text.648fdced03') }}
          @if (hasRules()) {
            <span
              class="badge badge-ghost badge-sm"
              [attr.aria-label]="t('filter.ruleCount', { count: ruleCount() })"
              data-rxdb-rule-count
              >{{ ruleCount() }}</span
            >
          }
        </h3>
        <div class="flex gap-2" [attr.aria-label]="t('text.7ed37bf1ef')" role="toolbar">
          @if (hasRules()) {
            <button
              class="btn btn-ghost btn-sm"
              [attr.aria-label]="t('text.d5766fc7e7')"
              [title]="t('text.aa3624ed89')"
              (action)="clearAll()"
              type="button"
              uiButton
            >
              {{ t('text.1ef3de06b3') }}
            </button>
          }
        </div>
      </div>

      <!-- 只滚条件区 -->
      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain" #scrollContainer data-rxdb-query-scroll>
        <!-- 空状态提示 -->
        @if (!hasRules()) {
          <div class="text-base-content/60 min-w-md py-8 text-center" aria-live="polite" role="status">
            <div class="mb-2 flex justify-center" aria-hidden="true">
              <svg
                class="size-12 opacity-40"
                fill="none"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                viewBox="0 0 24 24"
                xmlns="http://www.w3.org/2000/svg"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </div>
            <p class="mb-4">{{ t('text.d9f64a68c4') }}</p>
            <button
              class="btn btn-sm"
              [attr.aria-label]="t('text.25ed2ab519')"
              (action)="addFirstRule()"
              type="button"
              uiButton
            >
              {{ t('text.25ed2ab519') }}
            </button>
          </div>
        } @else {
          <!-- 根规则组 -->
          <rxdb-query-group
            [allowCollapse]="enableCollapse()"
            [depth]="0"
            [dragDropHandler]="enableDrag() ? dragDropHandler : undefined"
            [errors]="validationErrors()"
            [fields]="fieldsComputed()"
            [group]="rootGroup()!"
            [maxDepth]="maxDepth()"
            (addGroup)="onAddGroup($event)"
            (addRule)="onAddRule($event)"
            (removeItem)="onRemoveItem($event)"
            (updateCombinator)="onUpdateCombinator($event)"
            (updateRule)="onUpdateRule($event)"
            role="region"
          />
        }
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class QueryBuilderComponent<T extends object> implements OnDestroy {
  readonly #modelBinding = useModelI18n();

  private readonly service: QueryBuilderService<T>;
  /** 上次应用的 initialQuery 引用，用于检测是否有新查询需要加载 */
  private lastAppliedInitialQuery: unknown = undefined;

  private readonly scrollContainer = viewChild<ElementRef<HTMLElement>>('scrollContainer');

  /** 根规则组 Signal */
  private readonly rootGroupSignal: Signal<unknown>;

  /** 验证 Signal */
  private readonly validationSignal: Signal<ValidationResult | undefined>;

  /**
   * Schema 信息，包含字段定义
   */
  readonly schema = input<SchemaInfo>();

  /**
   * 字段列表（直接传入，优先于 schema）
   */
  readonly fields = input<FieldMetadata[]>([]);

  /**
   * 初始查询条件（可选）
   */
  readonly initialQuery = input<RxDBQueryOutput<T>>();

  /**
   * 最大嵌套层级（默认 5）
   */
  readonly maxDepth = input<number>(5);

  /**
   * 内容区域最大高度（超出后滚动），支持任意 CSS 长度值，如 `'400px'`、`'50vh'`
   */
  readonly height = input<string>('80vh');

  /**
   * 是否开启拖拽排序功能（默认开启）
   */
  readonly enableDrag = input<boolean>(true);

  /**
   * 是否开启分组展开/收起功能（默认开启）
   */
  readonly enableCollapse = input<boolean>(true);

  readonly dragDropHandler: QueryDragDropHandler;

  /**
   * 查询条件变更事件
   */
  readonly queryChange = output<RxDBQueryOutput<T>>();

  /**
   * 验证状态变更事件
   */
  readonly validationChange = output<ValidationResult>();

  /** 计算后的字段列表 */
  readonly fieldsComputed: Signal<FieldMetadata[]> = computed(() => {
    // 优先使用直接传入的 fields
    const directFields = this.fields();
    if (directFields && directFields.length > 0) {
      return directFields;
    }
    // 否则从 schema 获取
    const schemaInfo = this.schema();
    return schemaInfo?.fields ?? [];
  });

  /** 根规则组 */
  readonly rootGroup: Signal<UIRuleGroup | undefined> = computed(() => {
    return this.rootGroupSignal() as UIRuleGroup | undefined;
  });

  /** 验证错误列表 */
  readonly validationErrors = computed(() => {
    const validation = this.validationSignal();
    return validation?.errors ?? [];
  });

  /** 是否有规则 */
  readonly hasRules = computed(() => {
    const group = this.rootGroup();
    return group && group.rules.length > 0;
  });

  /** 条件数（含子分组里的条件），显示在标题栏。 */
  readonly ruleCount = computed(() => {
    const group = this.rootGroup();
    return group ? countRules(group) : 0;
  });

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    // 在构造函数中初始化服务（非 reactive context）
    this.service = createQueryBuilderService<T>({
      i18n: this.modelI18n,
      config: {
        maxNestingLevel: this.maxDepth()
      }
    });

    this.dragDropHandler = new QueryDragDropHandler((itemId, targetGroupId, targetIndex) =>
      this.service.moveItem(itemId, targetGroupId, targetIndex)
    );

    // 转换 Observable 为 Signal（必须在 reactive context 外部）
    this.rootGroupSignal = toSignal(this.service.rootGroup$, { requireSync: true });
    this.validationSignal = toSignal(this.service.validation$, { initialValue: undefined });

    // 监听字段变化并同步到服务：空列表同样同步——字段被撤下后，既有规则要立即按「字段不存在」校验，
    // 不能让服务留着界面上已经选不到的旧字段
    effect(() => {
      this.service.setFields(this.fieldsComputed());
    });

    // 监听初始查询并加载（引用变化时重新加载，用户修改不影响此 signal 故不会覆盖）
    effect(() => {
      const initial = this.initialQuery();
      if (initial !== undefined && initial !== this.lastAppliedInitialQuery) {
        this.lastAppliedInitialQuery = initial;
        this.service.fromRxDBQuery(initial as unknown as RuleGroup<T>);
      }
    });

    // 监听查询变化并发出事件
    effect(() => {
      const group = this.rootGroup();
      if (group) {
        const query = this.service.toRxDBQuery();
        this.queryChange.emit(query as RxDBQueryOutput<T>);
      }
    });

    // 监听验证变化并发出事件
    effect(() => {
      const validation = this.validationSignal();
      if (validation) {
        this.validationChange.emit(validation);
      }
    });
  }

  /** 销毁服务 */
  ngOnDestroy(): void {
    this.service.destroy();
  }

  /** 添加第一个规则 */
  addFirstRule(): void {
    const firstField = this.fieldsComputed()[0];
    if (firstField) {
      this.revealItem(
        this.service.addRule(undefined, {
          field: firstField.name,
          operator:
            firstField.isRelation ? 'exists'
            : firstField.type === 'keyValue' ? 'null'
            : '=',
          value: firstField.type === 'boolean' ? false : ''
        })
      );
    }
  }

  /** 清空所有规则 */
  clearAll(): void {
    this.service.clear();
  }

  /** 添加规则到指定组 */
  onAddRule(event: { parentId: string; rule: Omit<UIRule, 'id'> }): void {
    this.revealItem(this.service.addRule(event.parentId, event.rule));
  }

  /** 添加子组到指定组 */
  onAddGroup(parentId: string): void {
    this.revealItem(this.service.addGroup(parentId));
  }

  /** 删除规则或组 */
  onRemoveItem(id: string): void {
    this.service.remove(id);
  }

  /** 更新规则 */
  onUpdateRule(event: { id: string; updates: Partial<UIRule> }): void {
    this.service.updateRule(event.id, event.updates);
  }

  /** 更新组合器 */
  onUpdateCombinator(event: { id: string; combinator: 'and' | 'or' }): void {
    this.service.updateGroupCombinator(event.id, event.combinator);
  }

  /** 新增的条件 / 分组：滚到可见处并聚焦它的第一个选择器（加在子分组里时不一定在底部）。 */
  private revealItem(id: string | undefined): void {
    if (!id) return;
    setTimeout(() => {
      const item = this.scrollContainer()?.nativeElement.querySelector<HTMLElement>(`[data-rxdb-query-item="${id}"]`);
      if (!item) return;
      item.scrollIntoView?.({ block: 'nearest' });
      (
        item.querySelector<HTMLElement>('[data-rxdb-query-picker]') ?? item.querySelector<HTMLElement>('button')
      )?.focus();
    }, 0);
  }
}

/** 分组里的条件数（含子分组）。 */
function countRules(group: UIRuleGroup): number {
  return group.rules.reduce((total, item) => total + ('rules' in item ? countRules(item as UIRuleGroup) : 1), 0);
}
