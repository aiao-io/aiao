import {
  createQueryBuilderController,
  defaultQueryRule,
  type FieldMetadata,
  type QueryBuilderController,
  type QueryBuilderRuleGroup,
  type UIRule,
  type ValidationResult
} from '@aiao/rx-model';
import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  OnDestroy,
  output,
  signal,
  Signal,
  type WritableSignal
} from '@angular/core';
import { Button } from '@ui-sdk/angular/button';
import { useModelI18n } from '../../i18n';
import { QueryGroupComponent, type UIRuleGroup } from '../query-group/query-group.component';

/**
 * 子查询构建器组件
 *
 * @description
 * 用于 EXISTS/NOT EXISTS 操作符的嵌套查询条件。
 * 支持：
 * - 添加子条件
 * - 嵌套规则组
 * - 清空子条件
 */
@Component({
  selector: 'rx-subquery-builder',
  standalone: true,
  imports: [Button, CommonModule, QueryGroupComponent],
  template: `
    <div class="subquery-builder border-base-300 bg-base-200/50 border-l-2 p-2">
      @if (!hasRules()) {
        <div class="text-base-content/60 flex items-center gap-2">
          <button class="btn btn-ghost btn-xs" (action)="handleAddFirstRule()" type="button" uiButton>
            {{ t('text.cb29450db8') }}
          </button>
          <span class="text-xs opacity-50">{{ t('text.3d5c3c3dba') }}</span>
        </div>
      } @else {
        <rx-query-group
          [depth]="0"
          [fields]="fields()"
          [group]="rootGroup()!"
          [maxDepth]="maxDepth()"
          (addGroup)="onAddGroup($event)"
          (addRule)="onAddRule($event)"
          (removeItem)="onRemoveItem($event)"
          (updateCombinator)="onUpdateCombinator($event)"
          (updateRule)="onUpdateRule($event)"
        />
        <div class="mt-2 flex justify-end">
          <button class="btn btn-ghost btn-xs text-error" (action)="handleClear()" type="button" uiButton>
            {{ t('text.1ef3de06b3') }}
          </button>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      rx-query-group ::ng-deep > .rx-query-group {
        border: 0;
        padding: 0;
      }

      /* 子条件已被外层缩进挤占宽度：每条子规则保持单行（字段 / 操作符 / 值 / 删除），
         选择器与输入框允许收缩并截断，而不是换行成多排。 */
      :host ::ng-deep .subquery-builder .rx-query-rule-row {
        flex-wrap: nowrap;
      }

      :host ::ng-deep .subquery-builder .rx-query-rule-row > * {
        min-width: 0;
      }

      :host ::ng-deep .subquery-builder .rx-query-rule-row [data-rx-query-picker],
      :host ::ng-deep .subquery-builder .rx-query-rule-row .input,
      :host ::ng-deep .subquery-builder .rx-query-rule-row .select {
        min-width: 5rem !important;
      }
    `
  ]
})
export class SubqueryBuilderComponent implements OnDestroy {
  readonly #modelBinding = useModelI18n();
  /** 退订控制器事件（销毁时调用） */
  readonly #unsubscribe: () => void;

  private readonly controller: QueryBuilderController<Record<string, unknown>>;
  /** initialQuery 是否已应用（只应用一次） */
  private initialQueryApplied = false;

  /** 根规则组 Signal */
  private readonly rootGroupSignal: WritableSignal<unknown>;

  /** 验证 Signal */
  private readonly validationSignal: WritableSignal<ValidationResult | undefined>;

  /** 字段列表 */
  readonly fields = input.required<FieldMetadata[]>();

  /** 初始查询 */
  readonly initialQuery = input<QueryBuilderRuleGroup<Record<string, unknown>>>();

  /** 最大嵌套层级 */
  readonly maxDepth = input<number>(3);

  /** 查询变更事件 */
  readonly queryChange = output<{ combinator: 'and' | 'or'; rules: unknown[] } | undefined>();

  /** 验证变更事件 */
  readonly validationChange = output<ValidationResult>();

  /** 根规则组 */
  readonly rootGroup: Signal<UIRuleGroup | undefined> = computed(() => {
    return this.rootGroupSignal() as UIRuleGroup | undefined;
  });

  /** 是否有规则 */
  readonly hasRules = computed(() => {
    const group = this.rootGroup();
    return group && group.rules.length > 0;
  });

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    // 在构造函数中创建控制器（headless 的 QueryBuilderController，与自定义展示同一个）
    this.controller = createQueryBuilderController<Record<string, unknown>>({
      i18n: this.modelI18n,
      config: {
        maxNestingLevel: this.maxDepth()
      }
    });

    // 控制器订阅不回放当前状态：信号先取创建时的快照，之后只跟随状态与校验事件
    const start = this.controller.snapshot;
    this.rootGroupSignal = signal<unknown>(start.state.rootGroup);
    this.validationSignal = signal<ValidationResult | undefined>(start.validation);
    this.#unsubscribe = this.controller.subscribe((snapshot, event) => {
      if (event.type === 'stateChanged') this.rootGroupSignal.set(snapshot.state.rootGroup);
      else if (event.type === 'validationChanged') this.validationSignal.set(snapshot.validation);
    });

    // 监听字段变化并同步到控制器：空列表同样同步，字段被撤下后既有子规则立即按「字段不存在」校验
    effect(() => {
      this.controller.setFields(this.fields());
    });

    // 监听初始查询并加载（只应用一次，避免用户修改后被重置）
    effect(() => {
      if (!this.initialQueryApplied) {
        const initial = this.initialQuery();
        if (initial) {
          this.initialQueryApplied = true;
          this.controller.fromAiaoRxQuery(initial);
        }
      }
    });

    // 监听查询变化并发出事件
    effect(() => {
      const group = this.rootGroup();
      if (group) {
        const query = this.controller.toAiaoRxQuery();
        // 如果没有规则，返回 undefined 而不是空的 RuleGroup
        if (!query.rules || query.rules.length === 0) {
          this.queryChange.emit(undefined);
        } else {
          this.queryChange.emit(query);
        }
      }
    });

    // 监听验证变化并发出事件
    effect(() => {
      const validation = this.validationSignal();
      if (validation) {
        this.validationChange.emit(validation);
      }
    });

    // 同步 maxDepth 到控制器
    effect(() => {
      this.controller.setMaxNestingLevel(this.maxDepth());
    });
  }

  /** 退订并释放控制器 */
  ngOnDestroy(): void {
    this.#unsubscribe();
    this.controller.dispose();
  }

  /** 添加第一条规则 */
  handleAddFirstRule(): void {
    const firstField = this.fields()[0];
    if (firstField) this.controller.addRule(undefined, defaultQueryRule(firstField));
  }

  /** 清空所有规则 */
  handleClear(): void {
    this.controller.clear();
  }

  /** 添加规则到指定组 */
  onAddRule(event: { parentId: string; rule: Omit<UIRule, 'id'> }): void {
    this.controller.addRule(event.parentId, event.rule);
  }

  /** 添加子组到指定组 */
  onAddGroup(parentId: string): void {
    this.controller.addGroup(parentId);
  }

  /** 删除规则或组 */
  onRemoveItem(id: string): void {
    this.controller.remove(id);
  }

  /** 更新规则 */
  onUpdateRule(event: { id: string; updates: Partial<UIRule> }): void {
    this.controller.updateRule(event.id, event.updates);
  }

  /** 更新组合器 */
  onUpdateCombinator(event: { id: string; combinator: 'and' | 'or' }): void {
    this.controller.updateGroupCombinator(event.id, event.combinator);
  }
}
