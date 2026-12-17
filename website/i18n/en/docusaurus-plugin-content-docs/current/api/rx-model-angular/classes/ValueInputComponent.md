# ValueInputComponent

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:311](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L311)

值输入组件

## Description

根据字段类型和操作符显示合适的输入控件：

- string: 文本输入框
- number: 数字输入框
- boolean: 切换开关
- date: 日期选择器
- enum: 下拉选择器
- array: 逗号分隔的文本输入
- range: 范围输入（双输入框或范围选择器）
- null/notNull 操作符: 无输入
- exists/notExists 操作符: 子查询构建器

## Implements

- `OnInit`
- `OnDestroy`

## Constructors

### Constructor

```ts
new ValueInputComponent(): ValueInputComponent;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:380](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L380)

#### Returns

`ValueInputComponent`

## Properties

### arrayInputValue \{#arrayinputvalue\}

```ts
readonly arrayInputValue: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L352)

---

### currentDateStr \{#currentdatestr\}

```ts
readonly currentDateStr: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:353](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L353)

---

### currentValue \{#currentvalue\}

```ts
readonly currentValue: WritableSignal<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:349](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L349)

信号状态 —— 替代原先的可变类属性

---

### dateRangeEnd \{#daterangeend\}

```ts
readonly dateRangeEnd: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:355](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L355)

---

### dateRangeStart \{#daterangestart\}

```ts
readonly dateRangeStart: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:354](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L354)

---

### dateRangeValue \{#daterangevalue\}

```ts
readonly dateRangeValue: Signal<[string, string] | null>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:362](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L362)

日期区间控件的值：两端齐全才是区间

---

### enumOptions \{#enumoptions\}

```ts
readonly enumOptions: InputSignal<unknown[]>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:333](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L333)

---

### enumSelectOptions \{#enumselectoptions\}

```ts
readonly enumSelectOptions: Signal<object[]>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:369](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L369)

---

### errorMessage \{#errormessage\}

```ts
readonly errorMessage: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:340](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L340)

---

### fieldType \{#fieldtype\}

```ts
readonly fieldType: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:330](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L330)

---

### hasError \{#haserror\}

```ts
readonly hasError: Signal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:341](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L341)

---

### inputType \{#inputtype\}

```ts
readonly inputType: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:368](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L368)

---

### operator \{#operator\}

```ts
readonly operator: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:331](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L331)

---

### rangeMax \{#rangemax\}

```ts
readonly rangeMax: WritableSignal<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:351](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L351)

---

### rangeMin \{#rangemin\}

```ts
readonly rangeMin: WritableSignal<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:350](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L350)

---

### relationFields \{#relationfields\}

```ts
readonly relationFields: InputSignal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:334](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L334)

---

### selectedEnumValues \{#selectedenumvalues\}

```ts
readonly selectedEnumValues: Signal<string[]>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:357](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L357)

已选的枚举值（按字符串比较，与选项值同形）

---

### subqueryContainer? \{#subquerycontainer\}

```ts
subqueryContainer?: ViewContainerRef;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:328](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L328)

---

### uuidError \{#uuiderror\}

```ts
readonly uuidError: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:321](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L321)

UUID 格式校验错误（基于 currentValue 派生，inputType 不是 uuid 时自动为空）

---

### value \{#value\}

```ts
readonly value: InputSignal<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:332](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L332)

---

### valueChange \{#valuechange\}

```ts
readonly valueChange: OutputEmitterRef<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:337](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L337)

---

### valueChangeFn \{#valuechangefn\}

```ts
readonly valueChangeFn: InputSignal<((value) => void) | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:343](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L343)

---

### where \{#where\}

```ts
readonly where: InputSignal<
  | QueryBuilderRuleGroup<Record<string, unknown>>
  | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:335](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L335)

---

### whereChange \{#wherechange\}

```ts
readonly whereChange: OutputEmitterRef<
  | QueryBuilderRuleGroup<Record<string, unknown>>
  | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:338](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L338)

---

### whereChangeFn \{#wherechangefn\}

```ts
readonly whereChangeFn: InputSignal<((where) => void) | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:344](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L344)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:376](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L376)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:373](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L373)

##### Returns

(`key`, `params?`) => `string`

## Methods

### asDate() \{#asdate\}

```ts
asDate(value): string | null;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:473](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L473)

日期控件的单选值

#### Parameters

| Parameter | Type              |
| --------- | ----------------- |
| `value`   | `DatePickerValue` |

#### Returns

`string` \| `null`

---

### asNumber() \{#asnumber\}

```ts
asNumber(raw): number | null;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:468](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L468)

数字值（非数字归一为 null）

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `raw`     | `unknown` |

#### Returns

`number` \| `null`

---

### asRange() \{#asrange\}

```ts
asRange(value): [string, string] | null;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:478](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L478)

日期控件的区间值

#### Parameters

| Parameter | Type              |
| --------- | ----------------- |
| `value`   | `DatePickerValue` |

#### Returns

\[`string`, `string`\] \| `null`

---

### handleWhereChange() \{#handlewherechange\}

```ts
handleWhereChange(where): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:547](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L547)

#### Parameters

| Parameter | Type                                                                           |
| --------- | ------------------------------------------------------------------------------ |
| `where`   | \| \{ `combinator`: `"and"` \| `"or"`; `rules`: `unknown`[]; \} \| `undefined` |

#### Returns

`void`

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:411](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L411)

A callback method that performs custom clean-up, invoked immediately
before a directive, pipe, or service instance is destroyed.

#### Returns

`void`

#### Implementation of

`OnDestroy.ngOnDestroy`

---

### ngOnInit() \{#ngoninit\}

```ts
ngOnInit(): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:415](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L415)

A callback method that is invoked immediately after the
default change detector has checked the directive's
data-bound properties for the first time,
and before any of the view or content children have been checked.
It is invoked only once when the directive is instantiated.

#### Returns

`void`

#### Implementation of

`OnInit.ngOnInit`

---

### onArrayInputChange() \{#onarrayinputchange\}

```ts
onArrayInputChange(value): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:540](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L540)

数组输入值变更（逗号分隔字符串）

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`void`

---

### onDateChange() \{#ondatechange\}

```ts
onDateChange(date): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:490](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L490)

日期输入变更：清空 emit 空串

#### Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `date`    | `string` \| `null` |

#### Returns

`void`

---

### onDateRangeChange() \{#ondaterangechange\}

```ts
onDateRangeChange(range): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:497](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L497)

日期区间变更：两端齐全才是区间，清空 emit 空数组

#### Parameters

| Parameter | Type                                      |
| --------- | ----------------------------------------- |
| `range`   | readonly \[`string`, `string`\] \| `null` |

#### Returns

`void`

---

### onDateRangePartChange() \{#ondaterangepartchange\}

```ts
onDateRangePartChange(): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:503](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L503)

#### Returns

`void`

---

### onEnumArrayChange() \{#onenumarraychange\}

```ts
onEnumArrayChange(selected): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:461](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L461)

枚举多选变更

#### Parameters

| Parameter  | Type       |
| ---------- | ---------- |
| `selected` | `string`[] |

#### Returns

`void`

---

### onEnumSelect() \{#onenumselect\}

```ts
onEnumSelect(value): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:483](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L483)

枚举值选中（来自 PopoverSelectComponent）

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`void`

---

### onNumberInputChange() \{#onnumberinputchange\}

```ts
onNumberInputChange(num): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:454](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L454)

数字输入变更

#### Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `num`     | `number` \| `null` |

#### Returns

`void`

---

### onRangeChange() \{#onrangechange\}

```ts
onRangeChange(): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:527](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L527)

#### Returns

`void`

---

### onRangeMaxChange() \{#onrangemaxchange\}

```ts
onRangeMaxChange(max): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:522](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L522)

范围最大值变更

#### Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `max`     | `number` \| `null` |

#### Returns

`void`

---

### onRangeMinChange() \{#onrangeminchange\}

```ts
onRangeMinChange(min): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:516](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L516)

范围最小值变更

#### Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `min`     | `number` \| `null` |

#### Returns

`void`

---

### onUuidChange() \{#onuuidchange\}

```ts
onUuidChange(value): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:446](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L446)

UUID 值变更（带格式校验）

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`void`

---

### onValueChange() \{#onvaluechange\}

```ts
onValueChange(value): void;
```

Defined in: [rx-model-angular/src/query-builder/value-input/value-input.component.ts:439](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/value-input/value-input.component.ts#L439)

通用值变更（string / boolean…）

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `unknown` |

#### Returns

`void`
