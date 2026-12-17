# EntityFormController

Defined in: [rx-model/src/entity-form/headless.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L113)

表单的共享状态和动作。

## Remarks

实例可在任意框架和 Node 环境中使用；调用 `dispose` 后不会再通知消费方。

## Constructors

### Constructor

```ts
new EntityFormController(options): EntityFormController;
```

Defined in: [rx-model/src/entity-form/headless.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L132)

#### Parameters

| Parameter | Type                                                                                     |
| --------- | ---------------------------------------------------------------------------------------- |
| `options` | [`EntityFormControllerOptions`](/api/rx-model/interfaces/EntityFormControllerOptions.md) |

#### Returns

`EntityFormController`

## Accessors

### snapshot \{#snapshot\}

#### Get Signature

```ts
get snapshot(): EntityFormSnapshot;
```

Defined in: [rx-model/src/entity-form/headless.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L128)

当前不可变快照；每次读取都会返回新的数据对象。

##### Returns

[`EntityFormSnapshot`](/api/rx-model/interfaces/EntityFormSnapshot.md)

## Methods

### cancel() \{#cancel\}

```ts
cancel(): EntityFormData;
```

Defined in: [rx-model/src/entity-form/headless.ts:288](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L288)

恢复到最近一次 setData / setEntity 的输入并发出取消事件。

#### Returns

[`EntityFormData`](/api/rx-model/interfaces/EntityFormData.md)

---

### discardInput() \{#discardinput\}

```ts
discardInput(fieldName): void;
```

Defined in: [rx-model/src/entity-form/headless.ts:266](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L266)

丢弃字段尚未通过解析的输入，保留最近一次合法值。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `fieldName` | `string` |

#### Returns

`void`

#### Remarks

控件在解析失败后回显最近合法值时调用（如受控输入绑定 `snapshot.data`）；
保留原始输入的控件不要调用，解析错误会一直阻止提交，直到输入被修正。

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-model/src/entity-form/headless.ts:299](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L299)

解除订阅并阻止后续动作通知。

#### Returns

`void`

---

### getFieldState() \{#getfieldstate\}

```ts
getFieldState(fieldName):
  | EntityFormFieldSnapshot
  | undefined;
```

Defined in: [rx-model/src/entity-form/headless.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L150)

读取单个字段的渲染状态。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `fieldName` | `string` |

#### Returns

\| [`EntityFormFieldSnapshot`](/api/rx-model/interfaces/EntityFormFieldSnapshot.md)
\| `undefined`

---

### setData() \{#setdata\}

```ts
setData(data): void;
```

Defined in: [rx-model/src/entity-form/headless.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L162)

替换宿主数据，并清除旧的输入与错误。

#### Parameters

| Parameter | Type                                                           |
| --------- | -------------------------------------------------------------- |
| `data`    | [`EntityFormData`](/api/rx-model/interfaces/EntityFormData.md) |

#### Returns

`void`

---

### setEntity() \{#setentity\}

```ts
setEntity(entity): void;
```

Defined in: [rx-model/src/entity-form/headless.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L173)

将实体转换为表单数据后替换宿主数据。

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `entity`  | `Record`&lt;`string`, `unknown`&gt; |

#### Returns

`void`

---

### setField() \{#setfield\}

```ts
setField(fieldName, rawValue):
  | {
  event: FormFieldChangeEvent;
  ok: true;
}
  | {
  ok: false;
  result: FormValidationResult;
};
```

Defined in: [rx-model/src/entity-form/headless.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L215)

解析并写入字段。

#### Parameters

| Parameter   | Type      |
| ----------- | --------- |
| `fieldName` | `string`  |
| `rawValue`  | `unknown` |

#### Returns

\| \{
`event`: [`FormFieldChangeEvent`](/api/rx-model/interfaces/FormFieldChangeEvent.md);
`ok`: `true`;
\}
\| \{
`ok`: `false`;
`result`: [`FormValidationResult`](/api/rx-model/interfaces/FormValidationResult.md);
\}

成功时返回规范化值，失败时保留最近一次合法值；失败的 `result` 与随之发布的 `validationErrors` 一样只含本次输入的解析错误，
全量错误读 `snapshot.errors`。

---

### setFields() \{#setfields\}

```ts
setFields(fields): void;
```

Defined in: [rx-model/src/entity-form/headless.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L178)

更新字段元数据并清理无法映射到新字段的错误。

#### Parameters

| Parameter | Type                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `fields`  | readonly [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[] |

#### Returns

`void`

---

### setMode() \{#setmode\}

```ts
setMode(mode): void;
```

Defined in: [rx-model/src/entity-form/headless.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L201)

切换模式；view 模式会阻止所有字段写入和提交。

#### Parameters

| Parameter | Type                                                 |
| --------- | ---------------------------------------------------- |
| `mode`    | [`FormMode`](/api/rx-model/type-aliases/FormMode.md) |

#### Returns

`void`

---

### setRelatedEntityProvider() \{#setrelatedentityprovider\}

```ts
setRelatedEntityProvider(provider): void;
```

Defined in: [rx-model/src/entity-form/headless.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L192)

更新关系候选提供者并刷新只读展示值。

#### Parameters

| Parameter  | Type                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `provider` | \| [`RelatedEntityProvider`](/api/rx-model/interfaces/RelatedEntityProvider.md) \| `undefined` |

#### Returns

`void`

---

### submit() \{#submit\}

```ts
submit(): EntityFormSubmitResult;
```

Defined in: [rx-model/src/entity-form/headless.ts:273](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L273)

校验并返回数据及相对初始实体的变更集；尚未修正的解析错误同样使提交失败。

#### Returns

[`EntityFormSubmitResult`](/api/rx-model/type-aliases/EntityFormSubmitResult.md)

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-model/src/entity-form/headless.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L155)

订阅状态和动作事件，返回可安全重复调用的清理函数。

#### Parameters

| Parameter  | Type       |
| ---------- | ---------- |
| `listener` | `Listener` |

#### Returns

() => `void`

---

### validate() \{#validate\}

```ts
validate(): FormValidationResult;
```

Defined in: [rx-model/src/entity-form/headless.ts:256](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L256)

校验当前数据，不产生提交副作用。

#### Returns

[`FormValidationResult`](/api/rx-model/interfaces/FormValidationResult.md)

#### Remarks

尚未修正的解析错误一并计入：它们只在同字段输入合法值、`discardInput`、取消或宿主重置时清除，
重新校验最近合法值不能证明输入已修正。
