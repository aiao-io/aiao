/**
 * Angular 最小示例（US-403 AC#18）：只经公开入口消费 headless 能力，普通 CSS，没有 Tailwind / daisyUI。
 *
 * 表单录入、查询筛选、列表与详情编辑的状态和动作来自 `@aiao/rx-model-angular/headless`，
 * 联动规则来自 `@aiao/rx-model/headless`；模板、控件与外观都是示例自己的。示例按 JIT 编译，
 * 不需要 Angular CLI，所以组件的输入输出用装饰器声明（JIT 认不出 `input()` / `output()`）；
 * 应用里用 AOT 构建时写法相同，也可以换成信号输入。
 */
import {
  injectEntityDetail,
  injectEntityForm,
  injectEntityList,
  injectQueryBuilder
} from '@aiao/rx-model-angular/headless';
import {
  defaultQueryRule,
  isRuleGroup,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  type EntityDetailControllerOptions,
  type EntityFormController,
  type EntityFormFieldSnapshot,
  type QueryBuilderRule
} from '@aiao/rx-model/headless';
import '@angular/compiler';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  EventEmitter,
  inject,
  Input,
  OnInit,
  Output,
  provideZonelessChangeDetection,
  signal,
  untracked,
  ViewChild
} from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import '../shared/app.css';
import {
  articleFields,
  articleSource,
  blankArticle,
  queryFields,
  queryOperators,
  toQueryValue,
  type Article
} from '../shared/articles';

const targetValue = (event: Event): string => (event.target as HTMLInputElement | HTMLSelectElement).value;

/** 控件回显用户键入的原始文本；控制器发出 reset / cancelled 时清空。 */
function rawInputs(controller: EntityFormController) {
  const raw = signal<Record<string, string>>({});
  const stop = controller.subscribe((_snapshot, event) => {
    if (event.type === 'reset' || event.type === 'cancelled') raw.set({});
  });
  inject(DestroyRef).onDestroy(stop);
  return {
    raw,
    input(field: string, value: string): void {
      raw.update(previous => ({ ...previous, [field]: value }));
      controller.setField(field, value);
    }
  };
}

@Component({
  selector: 'ex-field-row',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ex-field">
      <label [attr.for]="id">{{ state.config.displayName }}</label>
      <input
        [attr.aria-describedby]="error ? id + '-error' : null"
        [attr.aria-invalid]="error ? 'true' : null"
        [attr.aria-required]="state.config.required ? 'true' : null"
        [disabled]="state.readonly"
        [id]="id"
        [value]="raw[state.config.field] ?? state.displayValue"
        (input)="changed.emit({ field: state.config.field, value: valueOf($event) })"
      />
      @if (error; as message) {
        <p class="ex-error" [attr.data-testid]="prefix + '-error-' + state.config.field" [id]="id + '-error'">
          {{ message }}
        </p>
      }
    </div>
  `
})
class FieldRowComponent {
  @Input({ required: true }) prefix!: string;
  @Input({ required: true }) state!: EntityFormFieldSnapshot;
  @Input({ required: true }) raw!: Record<string, string>;
  @Input() showErrors = false;
  @Output() readonly changed = new EventEmitter<{ field: string; value: string }>();
  readonly valueOf = targetValue;

  get id(): string {
    return `${this.prefix}-${this.state.config.field}`;
  }

  get error(): string | undefined {
    const visible = this.showErrors || this.state.config.field in this.raw;
    return this.state.error !== undefined && visible ? this.state.error.message : undefined;
  }
}

@Component({
  selector: 'ex-article-form',
  standalone: true,
  imports: [FieldRowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ex-section" aria-labelledby="form-heading" data-testid="form">
      <h2 id="form-heading">新建文章</h2>
      <form (submit)="submit($event)" novalidate>
        @for (state of form.snapshot().fieldStates; track state.config.field) {
          <ex-field-row
            [raw]="inputs.raw()"
            [showErrors]="attempted()"
            [state]="state"
            (changed)="inputs.input($event.field, $event.value)"
            prefix="form"
          />
        }
        <div class="ex-actions"><button type="submit">提交</button></div>
      </form>
    </section>
  `
})
class ArticleFormComponent {
  @Input({ required: true }) create!: (data: Record<string, unknown>) => Promise<unknown>;
  readonly form = injectEntityForm({ fields: articleFields, data: blankArticle, mode: 'create' });
  readonly inputs = rawInputs(this.form.controller);
  readonly attempted = signal(false);

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    const result = this.form.controller.submit();
    if (!result.valid) {
      this.attempted.set(true);
      const first = result.result.errors[0];
      if (first) document.getElementById(`form-${first.field}`)?.focus();
      return;
    }
    await this.create(result.data);
    this.attempted.set(false);
    this.form.controller.cancel();
  }
}

@Component({
  selector: 'ex-query-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ex-section" aria-labelledby="query-heading" data-testid="query">
      <h2 id="query-heading">筛选</h2>
      @for (rule of rules(); track rule.id) {
        <div class="ex-rule" data-testid="rule">
          <select [value]="rule.field" (change)="changeField(rule, $event)" aria-label="字段">
            @for (field of fields; track field.name) {
              <option [value]="field.name">{{ field.displayName }}</option>
            }
          </select>
          <select [value]="rule.operator" (change)="changeOperator(rule, $event)" aria-label="操作符">
            @for (operator of operators; track operator) {
              <option [value]="operator">{{ operator }}</option>
            }
          </select>
          <input [value]="rule.value ?? ''" (input)="changeValue(rule, $event)" aria-label="值" />
          <button (click)="query.controller.remove(rule.id)" type="button">删除条件</button>
        </div>
      }
      <div class="ex-actions">
        <button (click)="addRule()" type="button">添加条件</button>
        <button
          [disabled]="!query.snapshot().valid"
          (click)="apply.emit(query.controller.toAiaoRxQuery())"
          type="button"
        >
          应用筛选
        </button>
      </div>
      <output data-testid="query-output">{{ queryJson() }}</output>
    </section>
  `
})
class QueryPanelComponent {
  @Output() readonly apply = new EventEmitter<unknown>();
  readonly fields = queryFields;
  readonly operators = queryOperators;
  readonly query = injectQueryBuilder({ fields: queryFields });
  readonly queryJson = computed(() => JSON.stringify(this.query.snapshot().query));
  readonly rules = computed(() =>
    this.query.snapshot().state.rootGroup.rules.filter((item): item is QueryBuilderRule => !isRuleGroup(item))
  );

  addRule(): void {
    this.query.controller.addRule(this.query.snapshot().state.rootGroup.id, defaultQueryRule(queryFields[0]!));
  }

  changeField(rule: QueryBuilderRule, event: Event): void {
    this.query.controller.updateRule(rule.id, queryRuleFieldChange(queryFields, targetValue(event)));
  }

  changeOperator(rule: QueryBuilderRule, event: Event): void {
    this.query.controller.updateRule(rule.id, queryRuleOperatorChange(targetValue(event)));
  }

  changeValue(rule: QueryBuilderRule, event: Event): void {
    this.query.controller.updateRule(rule.id, { value: toQueryValue(rule.field, targetValue(event)) });
  }
}

@Component({
  selector: 'ex-detail-dialog',
  standalone: true,
  imports: [FieldRowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog class="ex-dialog" #dialog (cancel)="cancel($event)" aria-labelledby="detail-heading" data-testid="detail">
      <form (submit)="save($event)" novalidate>
        <h2 id="detail-heading">编辑文章</h2>
        @for (state of detail.snapshot().form.fieldStates; track state.config.field) {
          <ex-field-row
            [raw]="inputs.raw()"
            [showErrors]="true"
            [state]="state"
            (changed)="inputs.input($event.field, $event.value)"
            prefix="detail"
          />
        }
        <div class="ex-actions">
          <button [disabled]="detail.snapshot().saving" type="submit">保存</button>
          <button (click)="closed.emit()" type="button">取消</button>
        </div>
      </form>
    </dialog>
  `
})
class DetailDialogComponent implements OnInit {
  @Input({ required: true }) article!: Article;
  @Input({ required: true }) persist!: (id: string, changes: Record<string, unknown>) => Promise<unknown>;
  @Output() readonly closed = new EventEmitter<void>();
  @ViewChild('dialog', { static: true }) dialog!: ElementRef<HTMLDialogElement>;
  /** 选项依赖输入：先用占位选项注入，输入就绪后写入实体。 */
  readonly options = signal<EntityDetailControllerOptions>({ fields: articleFields, mode: 'edit' });
  readonly detail = injectEntityDetail(this.options);
  readonly inputs = rawInputs(this.detail.controller.form);

  constructor() {
    afterNextRender(() => this.dialog.nativeElement.showModal());
  }

  ngOnInit(): void {
    this.options.set({ fields: articleFields, mode: 'edit', entity: this.article });
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    const result = await this.detail.controller.save(async ({ changes }) => {
      await this.persist(this.article.id, changes);
    });
    if (result.valid) this.closed.emit();
  }

  cancel(event: Event): void {
    event.preventDefault();
    this.closed.emit();
  }
}

@Component({
  selector: 'ex-app',
  standalone: true,
  imports: [ArticleFormComponent, QueryPanelComponent, DetailDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="ex-page" data-testid="app">
      <h1>文章管理（Angular headless 示例）</h1>
      <ex-article-form [create]="create" />
      <ex-query-panel (apply)="filter.set($event)" />
      <section class="ex-section" aria-labelledby="list-heading" data-testid="list">
        <h2 id="list-heading">文章（{{ list.snapshot().total ?? list.snapshot().records.length }}）</h2>
        <table class="ex-table">
          <thead>
            <tr>
              <th scope="col">标题</th>
              <th scope="col">浏览量</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            @for (record of list.snapshot().records; track record.id) {
              <tr data-testid="row">
                <td>{{ record.title }}</td>
                <td>{{ record.views }}</td>
                <td>
                  <button (click)="editing.set(record)" type="button">编辑 {{ record.title }}</button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </section>
      @if (editing(); as article) {
        <ex-detail-dialog [article]="article" [persist]="update" (closed)="editing.set(null)" />
      }
    </main>
  `
})
class AppComponent {
  readonly filter = signal<unknown>(undefined);
  readonly list = injectEntityList<Article>(() => ({ ...articleSource, query: this.filter() }));
  readonly editing = signal<Article | null>(null);
  /** 查询、排序或分页变了就重新取数。 */
  readonly requestKey = computed(() => {
    const snapshot = this.list.snapshot();
    return JSON.stringify([snapshot.query, snapshot.sorts, snapshot.page]);
  });

  constructor() {
    effect(() => {
      this.requestKey();
      untracked(() => void this.list.controller.refresh());
    });
  }

  readonly create = (data: Record<string, unknown>): Promise<unknown> => this.list.controller.create(data);
  readonly update = (id: string, changes: Record<string, unknown>): Promise<unknown> =>
    this.list.controller.update(id, changes);
}

void bootstrapApplication(AppComponent, { providers: [provideZonelessChangeDetection()] });
