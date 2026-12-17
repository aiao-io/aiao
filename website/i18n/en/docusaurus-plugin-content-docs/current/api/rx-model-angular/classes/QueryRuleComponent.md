# QueryRuleComponent

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L80)

单条查询规则组件

## Description

显示一条查询规则的编辑界面：

- 字段选择器
- 操作符选择器
- 值输入框
- 删除按钮

## Constructors

### Constructor

```ts
new QueryRuleComponent(): QueryRuleComponent;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L181)

#### Returns

`QueryRuleComponent`

## Properties

### currentEnumOptions \{#currentenumoptions\}

```ts
readonly currentEnumOptions: Signal<unknown[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L135)

---

### currentField \{#currentfield\}

```ts
readonly currentField: Signal<FieldMetadata | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L129)

---

### currentFieldType \{#currentfieldtype\}

```ts
readonly currentFieldType: Signal<PropertyType>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L134)

---

### currentRelationFields \{#currentrelationfields\}

```ts
readonly currentRelationFields: Signal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L138)

当前字段的关系目标实体字段列表

---

### errors \{#errors\}

```ts
readonly errors: InputSignal<ValidationError[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L91)

---

### errorTooltip \{#errortooltip\}

```ts
readonly errorTooltip: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L106)

---

### fieldAsString \{#fieldasstring\}

```ts
readonly fieldAsString: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L96)

---

### fields \{#fields\}

```ts
readonly fields: InputSignal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L90)

---

### fieldSelectorInputs \{#fieldselectorinputs\}

```ts
readonly fieldSelectorInputs: Signal<{
  fieldChangeFn: (field) => void;
  fields: FieldMetadata[];
  selectedField: string;
}>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L146)

NgComponentOutlet inputs：字段选择器（fieldChangeCb 是 lazy 引用，声明顺序不影响运行时）

---

### isExistsOperator \{#isexistsoperator\}

```ts
readonly isExistsOperator: Signal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L111)

---

### isNoValueOperator \{#isnovalueoperator\}

```ts
readonly isNoValueOperator: Signal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L112)

---

### operatorSelectorInputs \{#operatorselectorinputs\}

```ts
readonly operatorSelectorInputs: Signal<{
  fieldMetadata: FieldMetadata | undefined;
  fieldType: PropertyType;
  operatorChangeFn: (op) => void;
  selectedOperator: string;
}>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L153)

NgComponentOutlet inputs：操作符选择器

---

### remove \{#remove\}

```ts
readonly remove: OutputEmitterRef<void>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L94)

---

### rule \{#rule\}

```ts
readonly rule: InputSignal<UIRuleWithWhere>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L89)

---

### ruleErrors \{#ruleerrors\}

```ts
readonly ruleErrors: Signal<ValidationError[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L97)

---

### ruleWhere \{#rulewhere\}

```ts
readonly ruleWhere: Signal<
  | QueryBuilderRuleGroup<Record<string, unknown>>
  | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L143)

规则的 where 子查询

---

### showSubquery \{#showsubquery\}

```ts
readonly showSubquery: WritableSignal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L115)

子查询面板是否展开（已有 where 规则时自动展开）

---

### subqueryVisible \{#subqueryvisible\}

```ts
readonly subqueryVisible: Signal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L121)

当规则的 where 已有内容时自动展开。
使用 computed 包装监听 rule().where，在显示按钮前检查。

---

### theme \{#theme\}

```ts
protected readonly theme: QueryBuilderTheme;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L87)

注入的主题（回退到默认主题）

---

### update \{#update\}

```ts
readonly update: OutputEmitterRef<{
  id: string;
  updates: Partial<UIRuleWithWhere>;
}>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L93)

---

### valueInputInputs \{#valueinputinputs\}

```ts
readonly valueInputInputs: Signal<{
  enumOptions: unknown[];
  errorMessage: string;
  fieldType: PropertyType;
  operator: string;
  relationFields: FieldMetadata[];
  value: unknown;
  valueChangeFn: (value) => void;
  where:   | QueryBuilderRuleGroup<Record<string, unknown>>
     | undefined;
  whereChangeFn: (where) => void;
}>;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L161)

NgComponentOutlet inputs：值输入

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L177)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L174)

子条件清空/全部删除时自动收起面板并恢复 +子条件 按钮

##### Returns

(`key`, `params?`) => `string`

## Methods

### onAddSubcondition() \{#onaddsubcondition\}

```ts
onAddSubcondition(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L210)

添加子条件：展开面板并创建一条默认子规则

#### Returns

`void`

---

### onFieldChange() \{#onfieldchange\}

```ts
onFieldChange(fieldName): void;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:193](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L193)

字段变更

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `fieldName` | `string` |

#### Returns

`void`

---

### onOperatorChange() \{#onoperatorchange\}

```ts
onOperatorChange(operator): void;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:235](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L235)

操作符变更

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `operator` | `string` |

#### Returns

`void`

---

### onRemove() \{#onremove\}

```ts
onRemove(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L264)

删除规则

#### Returns

`void`

---

### onValueChange() \{#onvaluechange\}

```ts
onValueChange(value): void;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:248](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L248)

值变更

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `unknown` |

#### Returns

`void`

---

### onWhereChange() \{#onwherechange\}

```ts
onWhereChange(where): void;
```

Defined in: [rx-model-angular/src/query-builder/query-rule/query-rule.component.ts:256](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-rule/query-rule.component.ts#L256)

子查询条件变更

#### Parameters

| Parameter | Type                                                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `where`   | \| [`QueryBuilderRuleGroup`](/api/rx-model-angular/interfaces/QueryBuilderRuleGroup.md)&lt;`Record`&lt;`string`, `unknown`&gt;&gt; \| `undefined` |

#### Returns

`void`
