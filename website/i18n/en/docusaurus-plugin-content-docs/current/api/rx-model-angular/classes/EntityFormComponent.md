# EntityFormComponent

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:317](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L317)

元数据驱动表单组件：按字段类型渲染对应输入控件，支持 create / edit / view 三模式；
解析、格式化与校验全部委托 @aiao/rx-model。

## Constructors

### Constructor

```ts
new EntityFormComponent(): EntityFormComponent;
```

#### Returns

`EntityFormComponent`

## Properties

### data \{#data\}

```ts
readonly data: InputSignal<EntityFormData>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:328](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L328)

---

### dateFieldDisplay \{#datefielddisplay\}

```ts
protected readonly dateFieldDisplay: (field) => DateFieldDisplay;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:322](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L322)

日期字段的显示方式（纯日期 / 纯时间 / 日期时间）

取日期字段的显示方式。

#### Parameters

| Parameter       | Type                                                                   | Description                                    |
| --------------- | ---------------------------------------------------------------------- | ---------------------------------------------- |
| `field`         | \{ `format?`: [`FieldFormat`](/api/rx/type-aliases/FieldFormat.md); \} | 带 `format` 的字段配置（表单字段或列配置均可） |
| `field.format?` | [`FieldFormat`](/api/rx/type-aliases/FieldFormat.md)                   | -                                              |

#### Returns

[`DateFieldDisplay`](/api/rx-model-angular/type-aliases/DateFieldDisplay.md)

`format` 是 `dateTime` 时取其 `display`，否则为 `datetime`

---

### displayValueMap \{#displayvaluemap\}

```ts
readonly displayValueMap: Signal<Map<string, string>>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:379](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L379)

---

### editableFields \{#editablefields\}

```ts
readonly editableFields: Signal<FormFieldConfig[]>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:360](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L360)

---

### errorMessages \{#errormessages\}

```ts
protected readonly errorMessages: Signal<Map<string, string>>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:323](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L323)

---

### fieldChanged \{#fieldchanged\}

```ts
readonly fieldChanged: OutputEmitterRef<FormFieldChangeEvent>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:339](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L339)

---

### fieldErrors \{#fielderrors\}

```ts
readonly fieldErrors: InputSignal<
  | readonly FormFieldValidationError[]
  | undefined>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:330](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L330)

要在对应控件旁显示的字段错误。

---

### fields \{#fields\}

```ts
readonly fields: InputSignal<FormFieldConfig[]>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:327](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L327)

---

### formBinding \{#formbinding\}

```ts
readonly formBinding: InjectEntityFormReturn;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:345](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L345)

输入 signal 在组件实例化后才可读取，因此先建立空控制器，再由 effect 同步真实输入。

---

### formCancelled \{#formcancelled\}

```ts
readonly formCancelled: OutputEmitterRef<void>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:341](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L341)

---

### formData \{#formdata\}

```ts
readonly formData: Signal<EntityFormData>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:358](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L358)

---

### formId \{#formid\}

```ts
protected readonly formId: string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:320](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L320)

---

### formInputSync \{#forminputsync\}

```ts
readonly formInputSync: EffectRef;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:346](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L346)

---

### formSubmitted \{#formsubmitted\}

```ts
readonly formSubmitted: OutputEmitterRef<EntityFormData>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:340](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L340)

---

### initialData \{#initialdata\}

```ts
readonly initialData: Signal<EntityFormData>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:357](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L357)

---

### isReadonly \{#isreadonly\}

```ts
readonly isReadonly: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:364](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L364)

---

### mode \{#mode\}

```ts
readonly mode: InputSignal<FormMode>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:331](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L331)

---

### relatedEntityProvider \{#relatedentityprovider\}

```ts
readonly relatedEntityProvider: InputSignal<
  | RelatedEntityProvider
  | undefined>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:332](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L332)

---

### relatedItemsMap \{#relateditemsmap\}

```ts
readonly relatedItemsMap: Signal<Map<string, RelatedEntityItem[]>>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:366](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L366)

---

### relationFieldAction \{#relationfieldaction\}

```ts
readonly relationFieldAction: InputSignal<
  | TemplateRef<RelationFieldActionContext>
  | undefined>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:334](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L334)

渲染可编辑关联字段的扩展操作。

---

### showActions \{#showactions\}

```ts
readonly showActions: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:335](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L335)

---

### submitDisabled \{#submitdisabled\}

```ts
readonly submitDisabled: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:337](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L337)

保存按钮不可用（如写入冲突还有字段待选，US-547）；为真时回车也不提交

---

### validationErrors \{#validationerrors\}

```ts
readonly validationErrors: OutputEmitterRef<FormValidationResult>;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:342](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L342)

## Accessors

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:389](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L389)

##### Returns

(`key`, `params?`) => `string`

## Methods

### binaryToHex() \{#binarytohex\}

```ts
binaryToHex(value): string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:514](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L514)

字节序列回显为 hex 字符串

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `unknown` |

#### Returns

`string`

---

### colorValue() \{#colorvalue\}

```ts
colorValue(field): string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:502](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L502)

取色器回显值：非法或空值退回黑色

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`string`

---

### enumOptionDisabled() \{#enumoptiondisabled\}

```ts
enumOptionDisabled(field, value): boolean;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:477](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L477)

options 中声明 disabled 的值不可选

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |
| `value`   | `string`                                                                 |

#### Returns

`boolean`

---

### enumOptionLabel() \{#enumoptionlabel\}

```ts
enumOptionLabel(field, value): string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:472](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L472)

enum / 多选值的展示 label（无 options 时退回原值）

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |
| `value`   | `string`                                                                 |

#### Returns

`string`

---

### enumSelectOptions() \{#enumselectoptions\}

```ts
protected enumSelectOptions(field): object[];
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:545](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L545)

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`object`[]

---

### isFieldReadonly() \{#isfieldreadonly\}

```ts
isFieldReadonly(field): boolean;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:416](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L416)

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`boolean`

---

### isTextareaFormat() \{#istextareaformat\}

```ts
isTextareaFormat(field): boolean;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:432](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L432)

多行文本类 format：渲染 textarea

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`boolean`

---

### isWideField() \{#iswidefield\}

```ts
isWideField(field): boolean;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:421](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L421)

占据两列栅格的字段：json / keyValue / binary / 多行文本类 format / 显式 span

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`boolean`

---

### multiSelected() \{#multiselected\}

```ts
multiSelected(field, value): boolean;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:519](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L519)

复选组的当前选中状态（支持数组与逗号字符串两种存储形态）

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |
| `value`   | `string`                                                                 |

#### Returns

`boolean`

---

### numberValue() \{#numbervalue\}

```ts
numberValue(field): number | null;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:496](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L496)

数字控件的回显值（非数字为 null）

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`number` \| `null`

---

### numericBounds() \{#numericbounds\}

```ts
numericBounds(field): object;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:438](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L438)

数字类 format 的值域约束（min / max / step）

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`object`

##### max?

```ts
max?: number;
```

##### min?

```ts
min?: number;
```

##### step?

```ts
step?: number;
```

---

### numericUnitLabel() \{#numericunitlabel\}

```ts
numericUnitLabel(field): string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:458](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L458)

数字类 format 的单位标注（currency 代码 / 百分号 / 时长单位）

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`string`

---

### onCancel() \{#oncancel\}

```ts
onCancel(): void;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:411](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L411)

#### Returns

`void`

---

### onFieldChange() \{#onfieldchange\}

```ts
onFieldChange(field, rawValue): void;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:393](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L393)

解析失败的输入随即作废：错误只经 validationErrors 报告，提交仍按最近合法值校验（已发布语义）。

#### Parameters

| Parameter  | Type                                                                     |
| ---------- | ------------------------------------------------------------------------ |
| `field`    | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |
| `rawValue` | `unknown`                                                                |

#### Returns

`void`

---

### onMultiSelectChange() \{#onmultiselectchange\}

```ts
onMultiSelectChange(
   field,
   value,
   checked
): void;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:531](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L531)

复选组切换：合并出新数组后走统一解析链路

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |
| `value`   | `string`                                                                 |
| `checked` | `boolean`                                                                |

#### Returns

`void`

---

### onSubmit() \{#onsubmit\}

```ts
onSubmit(): void;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:404](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L404)

#### Returns

`void`

---

### relatedSelectOptions() \{#relatedselectoptions\}

```ts
protected relatedSelectOptions(field): object[];
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:553](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L553)

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`object`[]

---

### relationActionContext() \{#relationactioncontext\}

```ts
protected relationActionContext(field): RelationFieldActionContext;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:569](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L569)

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

[`RelationFieldActionContext`](/api/rx-model-angular/interfaces/RelationFieldActionContext.md)

---

### selectedRelatedId() \{#selectedrelatedid\}

```ts
protected selectedRelatedId(field): string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:565](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L565)

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`string`

---

### textInputType() \{#textinputtype\}

```ts
textInputType(field): string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:482](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L482)

字符串 format 映射到原生输入类型

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`string`

---

### textValue() \{#textvalue\}

```ts
protected textValue(field): string;
```

Defined in: [rx-model-angular/src/entity-form/rx-entity-form-angular.ts:561](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L561)

文本类输入的回显值：uiInput / uiTextarea 的 value 只收字符串，空值回显空串，数字与 bigint 按字符串回显

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `field`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md) |

#### Returns

`string`
