import {
  getDefaultValueForType as coreGetDefaultValue,
  getInputType as coreGetInputType,
  parseCommaSeparatedInput,
  UUID_RE,
  type FieldMetadata,
  type QueryBuilderRuleGroup
} from '@aiao/rx-model';
import { CommonModule } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ComponentRef,
  computed,
  effect,
  inject,
  Injector,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
  ViewChild,
  ViewContainerRef,
  type OutputRefSubscription
} from '@angular/core';
import type { DatePickerValue } from '@ui-sdk/angular/date-picker';
import { Input } from '@ui-sdk/angular/input';
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/angular/select';
import { Switch, SwitchThumb } from '@ui-sdk/angular/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/angular/tooltip';
import { DatePickerFieldComponent } from '../../controls/date-picker-field.component';
import { NumberFieldComponent } from '../../controls/number-field.component';
import { useModelI18n } from '../../i18n';
import { PopoverSelectComponent } from '../popover-select/popover-select.component';
import type { SubqueryBuilderComponent } from '../subquery-builder/subquery-builder.component';

/**
 * 值输入组件
 *
 * @description
 * 根据字段类型和操作符显示合适的输入控件：
 * - string: 文本输入框
 * - number: 数字输入框
 * - boolean: 切换开关
 * - date: 日期选择器
 * - enum: 下拉选择器
 * - array: 逗号分隔的文本输入
 * - range: 范围输入（双输入框或范围选择器）
 * - null/notNull 操作符: 无输入
 * - exists/notExists 操作符: 子查询构建器
 */
@Component({
  selector: 'rx-value-input',
  standalone: true,
  imports: [
    CommonModule,
    DatePickerFieldComponent,
    Input,
    NumberFieldComponent,
    PopoverSelectComponent,
    Select,
    SelectContent,
    SelectItem,
    SelectList,
    SelectTrigger,
    Switch,
    SwitchThumb,
    Tooltip,
    TooltipContent,
    TooltipTrigger
  ],
  template: `
    @switch (inputType()) {
      @case ('none') {
        <span class="text-base-content/50 px-2 text-sm italic">{{ t('text.c91721bbca') }}</span>
      }
      @case ('uuid') {
        <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!uuidError() && !hasError()" uiTooltip>
          <div uiTooltipTrigger>
            <input
              class="input input-sm font-mono"
              [class.input-error]="hasError() || !!uuidError()"
              [placeholder]="t('text.e2c752399e')"
              [value]="$any(currentValue())"
              (input)="onUuidChange($any($event.target).value)"
              style="min-width: 16rem"
              type="text"
              uiInput
            />
          </div>
          <div
            class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
            *uiTooltipContent
          >
            {{ uuidError() || errorMessage() }}
          </div>
        </ng-container>
      }
      @case ('subquery') {
        <div class="subquery-container w-full">
          @if (!relationFields() || relationFields().length === 0) {
            <span class="text-base-content/50 px-2 text-sm italic">{{ t('text.b06078aff8') }}</span>
          } @else {
            <div #subqueryContainer></div>
          }
        </div>
      }
      @case ('boolean') {
        <button
          class="toggle toggle-sm"
          [checked]="!!currentValue()"
          (checkedChange)="onValueChange($event)"
          style="--size: calc(var(--size-selector, .25rem) * 5)"
          uiSwitch
        >
          <span uiSwitchThumb></span>
        </button>
      }
      @case ('enum') {
        <rx-popover-select
          [options]="enumSelectOptions()"
          [placeholder]="t('text.aff46a5acc')"
          [selected]="$any(currentValue())?.toString() ?? ''"
          (selectChange)="onEnumSelect($event)"
          minWidth="12rem"
        />
      }
      @case ('enum-array') {
        <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!hasError()" uiTooltip>
          <div uiTooltipTrigger>
            <ng-container [value]="selectedEnumValues()" (valueChange)="onEnumArrayChange($event)" multiple uiSelect>
              <button
                class="select select-sm w-auto max-w-full min-w-48 text-start"
                [attr.aria-label]="t('text.aff46a5acc')"
                [class.select-error]="hasError()"
                uiSelectTrigger
              >
                <span class="truncate">{{
                  selectedEnumValues().length ? selectedEnumText() : t('text.aff46a5acc')
                }}</span>
              </button>
              <div
                class="bg-base-100 rounded-box border-base-300 z-50 border shadow-xl"
                *uiSelectContent="{ alignItemWithTrigger: false }"
              >
                <div class="max-h-60 overflow-y-auto p-1" uiSelectList>
                  @for (opt of enumSelectOptions(); track opt.value) {
                    <div
                      class="data-[highlighted]:bg-base-200 data-[selected]:bg-primary/10 cursor-pointer rounded px-3 py-1 text-sm data-[selected]:font-semibold"
                      [label]="opt.label"
                      [value]="opt.value"
                      uiSelectItem
                    >
                      {{ opt.label }}
                    </div>
                  }
                </div>
              </div>
            </ng-container>
          </div>
          <div
            class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
            *uiTooltipContent
          >
            {{ errorMessage() }}
          </div>
        </ng-container>
      }
      @case ('range') {
        @if (fieldType() === 'date') {
          <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!hasError()" uiTooltip>
            <div class="w-72" uiTooltipTrigger>
              <rx-date-picker-field
                [endLabel]="t('form.date.end')"
                [invalid]="hasError()"
                [label]="t('form.date.start')"
                [value]="dateRangeValue()"
                (valueChange)="onDateRangeChange(asRange($event))"
                mode="range"
                size="sm"
              />
            </div>
            <div
              class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
              *uiTooltipContent
            >
              {{ errorMessage() }}
            </div>
          </ng-container>
        } @else {
          <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!hasError()" uiTooltip>
            <div class="flex items-center gap-2" uiTooltipTrigger>
              <rx-number-field
                class="w-32"
                [invalid]="hasError()"
                [label]="t('text.b2dcdcfabb')"
                [placeholder]="t('text.b2dcdcfabb')"
                [value]="asNumber(rangeMin())"
                (valueChange)="onRangeMinChange($event)"
                size="sm"
              />
              <span class="text-base-content/50">{{ t('text.65edbf9f1c') }}</span>
              <rx-number-field
                class="w-32"
                [invalid]="hasError()"
                [label]="t('text.1e7a228207')"
                [placeholder]="t('text.1e7a228207')"
                [value]="asNumber(rangeMax())"
                (valueChange)="onRangeMaxChange($event)"
                size="sm"
              />
            </div>
            <div
              class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
              *uiTooltipContent
            >
              {{ errorMessage() }}
            </div>
          </ng-container>
        }
      }
      @case ('number') {
        <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!hasError()" uiTooltip>
          <div class="w-40" uiTooltipTrigger>
            <rx-number-field
              [invalid]="hasError()"
              [label]="t('text.9bc4dfa6ca')"
              [placeholder]="t('text.9bc4dfa6ca')"
              [value]="asNumber(currentValue())"
              (valueChange)="onNumberInputChange($event)"
              size="sm"
            />
          </div>
          <div
            class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
            *uiTooltipContent
          >
            {{ errorMessage() }}
          </div>
        </ng-container>
      }
      @case ('date') {
        <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!hasError()" uiTooltip>
          <div class="w-44" uiTooltipTrigger>
            <rx-date-picker-field
              [invalid]="hasError()"
              [label]="t('form.date.value')"
              [value]="currentDateStr() || null"
              (valueChange)="onDateChange(asDate($event))"
              size="sm"
            />
          </div>
          <div
            class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
            *uiTooltipContent
          >
            {{ errorMessage() }}
          </div>
        </ng-container>
      }
      @case ('array') {
        <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!hasError()" uiTooltip>
          <div uiTooltipTrigger>
            <input
              class="input input-sm"
              [class.input-error]="hasError()"
              [placeholder]="t('text.ca6668dc4c')"
              [value]="arrayInputValue()"
              (input)="onArrayInputChange($any($event.target).value)"
              style="width: 100%; min-width: 12rem"
              type="text"
              uiInput
            />
          </div>
          <div
            class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
            *uiTooltipContent
          >
            {{ errorMessage() }}
          </div>
        </ng-container>
      }
      @default {
        <ng-container [closeOnPress]="false" [delay]="0" [disabled]="!hasError()" uiTooltip>
          <div uiTooltipTrigger>
            <input
              class="input input-sm"
              [class.input-error]="hasError()"
              [placeholder]="t('text.26cf65c431')"
              [value]="$any(currentValue()) ?? ''"
              (input)="onValueChange($any($event.target).value)"
              style="width: 100%; min-width: 12rem"
              type="text"
              uiInput
            />
          </div>
          <div
            class="bg-neutral text-neutral-content rounded-field max-w-80 px-2 py-1 text-center text-sm"
            *uiTooltipContent
          >
            {{ errorMessage() }}
          </div>
        </ng-container>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ValueInputComponent implements OnInit, OnDestroy {
  readonly #modelBinding = useModelI18n();

  private previousInputType: string | null = null;
  private subqueryComponentRef?: ComponentRef<SubqueryBuilderComponent>;
  private subquerySubscription?: OutputRefSubscription;
  private subqueryLoading = false;
  private readonly injector = inject(Injector);

  /** UUID 格式校验错误（基于 currentValue 派生，inputType 不是 uuid 时自动为空） */
  readonly uuidError = computed(() => {
    if (this.inputType() !== 'uuid') return '';
    const val = String(this.currentValue() ?? '').trim();
    return val && !UUID_RE.test(val) ? this.t('text.5c1d789855') : '';
  });

  @ViewChild('subqueryContainer', { read: ViewContainerRef })
  subqueryContainer?: ViewContainerRef;

  readonly fieldType = input<string>('string');
  readonly operator = input<string>('=');
  readonly value = input<unknown>('');
  readonly enumOptions = input<unknown[]>([]);
  /** 枚举值的显示名，键是 `String(值)` */
  readonly enumLabels = input<Readonly<Record<string, string>>>({});
  readonly relationFields = input<FieldMetadata[]>([]);
  readonly where = input<QueryBuilderRuleGroup<Record<string, unknown>>>();

  readonly valueChange = output<unknown>();
  readonly whereChange = output<QueryBuilderRuleGroup<Record<string, unknown>> | undefined>();

  readonly errorMessage = input<string>('');
  readonly hasError = computed(() => !!this.errorMessage());

  readonly valueChangeFn = input<((value: unknown) => void) | undefined>(undefined);
  readonly whereChangeFn = input<
    ((where: QueryBuilderRuleGroup<Record<string, unknown>> | undefined) => void) | undefined
  >(undefined);

  /** 信号状态 —— 替代原先的可变类属性 */
  readonly currentValue = signal<unknown>('');
  readonly rangeMin = signal<unknown>(null);
  readonly rangeMax = signal<unknown>(null);
  readonly arrayInputValue = signal('');
  readonly currentDateStr = signal('');
  readonly dateRangeStart = signal('');
  readonly dateRangeEnd = signal('');
  /** 已选的枚举值（按字符串比较，与选项值同形） */
  readonly selectedEnumValues = computed(() => {
    const value = this.currentValue();
    return Array.isArray(value) ? value.map(String) : [];
  });
  /** 日期区间控件的值：两端齐全才是区间 */
  readonly dateRangeValue = computed<[string, string] | null>(() => {
    const start = this.dateRangeStart();
    const end = this.dateRangeEnd();
    return start && end ? [start, end] : null;
  });

  readonly inputType = computed(() => coreGetInputType(this.fieldType(), this.operator(), this.enumOptions()));
  readonly enumSelectOptions = computed(() =>
    this.enumOptions().map(opt => ({ value: String(opt), label: this.#enumLabel(String(opt)) }))
  );
  readonly selectedEnumText = computed(() =>
    this.selectedEnumValues()
      .map(value => this.#enumLabel(value))
      .join(', ')
  );

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    effect(() => {
      const currentType = this.inputType();
      if (this.previousInputType !== null && this.previousInputType !== currentType) {
        const defaultVal = coreGetDefaultValue(currentType);
        this.currentValue.set(defaultVal);
        this.valueChange.emit(defaultVal);
        this.valueChangeFn()?.(defaultVal);
      }
      this.previousInputType = currentType;
    });

    afterNextRender(
      () => {
        effect(
          () => {
            const isSubquery = this.inputType() === 'subquery';
            const hasRelationFields = this.relationFields().length > 0;
            if (isSubquery && hasRelationFields) {
              this.loadSubqueryComponent();
            } else {
              this.destroySubqueryComponent();
            }
          },
          { injector: this.injector }
        );
      },
      { injector: this.injector }
    );
  }

  ngOnDestroy(): void {
    this.destroySubqueryComponent();
  }

  ngOnInit(): void {
    const value = this.value();
    if (this.inputType() === 'range' && Array.isArray(value)) {
      if (this.fieldType() === 'date') {
        this.dateRangeStart.set(String(value[0] ?? ''));
        this.dateRangeEnd.set(String(value[1] ?? ''));
      } else {
        this.rangeMin.set(value[0]);
        this.rangeMax.set(value[1]);
      }
    } else if (this.inputType() === 'array' && Array.isArray(value)) {
      this.arrayInputValue.set(value.join(', '));
    } else if (this.inputType() === 'enum-array') {
      this.currentValue.set(Array.isArray(value) ? value : []);
    } else if (this.inputType() === 'date') {
      this.currentDateStr.set(typeof value === 'string' ? value : '');
    } else if (this.inputType() === 'uuid') {
      this.currentValue.set(typeof value === 'string' ? value : '');
    } else {
      this.currentValue.set(this.fieldType() === 'number' && value === '' ? null : value);
    }
  }

  /** 通用值变更（string / boolean…） */
  onValueChange(value: unknown): void {
    this.currentValue.set(value);
    this.valueChange.emit(value);
    this.valueChangeFn()?.(value);
  }

  /** UUID 值变更（带格式校验） */
  onUuidChange(value: string): void {
    this.currentValue.set(value);
    const trimmed = value.trim();
    this.valueChange.emit(trimmed.toLowerCase() || '');
    this.valueChangeFn()?.(trimmed.toLowerCase() || '');
  }

  /** 数字输入变更 */
  onNumberInputChange(num: number | null): void {
    this.currentValue.set(num);
    this.valueChange.emit(num);
    this.valueChangeFn()?.(num);
  }

  /** 枚举多选变更 */
  onEnumArrayChange(selected: string[]): void {
    this.currentValue.set(selected);
    this.valueChange.emit(selected);
    this.valueChangeFn()?.(selected);
  }

  /** 数字值（非数字归一为 null） */
  asNumber(raw: unknown): number | null {
    return typeof raw === 'number' ? raw : null;
  }

  /** 日期控件的单选值 */
  asDate(value: DatePickerValue): string | null {
    return typeof value === 'string' ? value : null;
  }

  /** 日期控件的区间值 */
  asRange(value: DatePickerValue): [string, string] | null {
    return Array.isArray(value) ? [value[0], value[1]] : null;
  }

  /** 枚举值选中（来自 PopoverSelectComponent） */
  onEnumSelect(value: string): void {
    this.currentValue.set(value);
    this.valueChange.emit(value);
    this.valueChangeFn()?.(value);
  }

  /** 日期输入变更：清空 emit 空串 */
  onDateChange(date: string | null): void {
    this.currentDateStr.set(date ?? '');
    this.valueChange.emit(date ?? '');
    this.valueChangeFn()?.(date ?? '');
  }

  /** 日期区间变更：两端齐全才是区间，清空 emit 空数组 */
  onDateRangeChange(range: readonly [string, string] | null): void {
    this.dateRangeStart.set(range?.[0] ?? '');
    this.dateRangeEnd.set(range?.[1] ?? '');
    this.onDateRangePartChange();
  }

  onDateRangePartChange(): void {
    const start = this.dateRangeStart();
    const end = this.dateRangeEnd();
    if (start && end) {
      this.valueChange.emit([start, end]);
      this.valueChangeFn()?.([start, end]);
    } else {
      this.valueChange.emit([]);
      this.valueChangeFn()?.([]);
    }
  }

  /** 范围最小值变更 */
  onRangeMinChange(min: number | null): void {
    this.rangeMin.set(min);
    this.onRangeChange();
  }

  /** 范围最大值变更 */
  onRangeMaxChange(max: number | null): void {
    this.rangeMax.set(max);
    this.onRangeChange();
  }

  onRangeChange(): void {
    const min = this.rangeMin();
    const max = this.rangeMax();
    if (min != null && max != null) {
      this.valueChange.emit([min, max]);
      this.valueChangeFn()?.([min, max]);
    } else {
      this.valueChange.emit([]);
      this.valueChangeFn()?.([]);
    }
  }

  /** 数组输入值变更（逗号分隔字符串） */
  onArrayInputChange(value: string): void {
    this.arrayInputValue.set(value);
    const result = parseCommaSeparatedInput(value, this.fieldType());
    this.valueChange.emit(result);
    this.valueChangeFn()?.(result);
  }

  handleWhereChange(where: { combinator: 'and' | 'or'; rules: unknown[] } | undefined): void {
    const typedWhere = where as QueryBuilderRuleGroup<Record<string, unknown>> | undefined;
    this.whereChange.emit(typedWhere);
    this.whereChangeFn()?.(typedWhere);
  }

  private async loadSubqueryComponent(): Promise<void> {
    if (!this.subqueryContainer || this.subqueryComponentRef || this.subqueryLoading) return;
    this.subqueryLoading = true;
    try {
      const { SubqueryBuilderComponent } = await import('../subquery-builder/subquery-builder.component');
      this.subqueryComponentRef = this.subqueryContainer.createComponent(SubqueryBuilderComponent);
      this.subqueryComponentRef.setInput('fields', this.relationFields());
      this.subqueryComponentRef.setInput('initialQuery', this.where());
      this.subquerySubscription = this.subqueryComponentRef.instance.queryChange.subscribe(
        (query: { combinator: 'and' | 'or'; rules: unknown[] } | undefined) => {
          this.handleWhereChange(query);
        }
      );
    } catch (error) {
      console.error('[ValueInput] Failed to load SubqueryBuilderComponent:', error);
    } finally {
      this.subqueryLoading = false;
    }
  }

  private destroySubqueryComponent(): void {
    this.subquerySubscription?.unsubscribe();
    this.subquerySubscription = undefined;
    if (this.subqueryComponentRef) {
      this.subqueryComponentRef.destroy();
      this.subqueryComponentRef = undefined;
    }
  }

  #enumLabel(value: string): string {
    return this.enumLabels()[value] ?? value;
  }
}
