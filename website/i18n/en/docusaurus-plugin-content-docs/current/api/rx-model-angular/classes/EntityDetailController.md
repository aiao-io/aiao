# EntityDetailController

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:24

详情页的 Tab、草稿、保存与取消状态。

## Constructors

### Constructor

```ts
new EntityDetailController(options): EntityDetailController;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:30

#### Parameters

| Parameter | Type                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------- |
| `options` | [`EntityDetailControllerOptions`](/api/rx-model-angular/interfaces/EntityDetailControllerOptions.md) |

#### Returns

`EntityDetailController`

## Properties

### form \{#form\}

```ts
readonly form: EntityFormController;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:27

同一详情实例使用的共享表单控制器。

## Accessors

### snapshot \{#snapshot\}

#### Get Signature

```ts
get snapshot(): EntityDetailSnapshot;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:29

读取详情页当前状态。

##### Returns

[`EntityDetailSnapshot`](/api/rx-model-angular/interfaces/EntityDetailSnapshot.md)

## Methods

### cancel() \{#cancel\}

```ts
cancel(): void;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:40

恢复最近宿主输入，并使正在保存的旧会话失效。

#### Returns

`void`

---

### close() \{#close\}

```ts
close(): void;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:46

关闭当前详情会话，使迟到保存不能关闭后续会话。

#### Returns

`void`

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:50

释放表单订阅和资源，阻止迟到任务更新。

#### Returns

`void`

---

### open() \{#open\}

```ts
open(): void;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:48

打开一个新的详情会话。

#### Returns

`void`

---

### save() \{#save\}

```ts
save(onSave?): Promise<EntityFormSubmitResult>;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:42

持久化当前草稿；重入、过期会话和销毁后的迟到结果均不会回写界面。

#### Parameters

| Parameter | Type                                            |
| --------- | ----------------------------------------------- |
| `onSave?` | (`result`) => `void` \| `Promise`&lt;`void`&gt; |

#### Returns

`Promise`&lt;[`EntityFormSubmitResult`](/api/rx-model-angular/type-aliases/EntityFormSubmitResult.md)&gt;

---

### selectTab() \{#selecttab\}

```ts
selectTab(key): void;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:34

激活已声明的 Tab，未知 key 会抛错。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`void`

---

### setField() \{#setfield\}

```ts
setField(field, value):
  | {
  event: FormFieldChangeEvent;
  ok: true;
}
  | {
  ok: false;
  result: FormValidationResult;
};
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:36

沿用表单的严格解析和只读约束修改字段。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `field`   | `string`  |
| `value`   | `unknown` |

#### Returns

\| \{
`event`: [`FormFieldChangeEvent`](/api/rx-model-angular/interfaces/FormFieldChangeEvent.md);
`ok`: `true`;
\}
\| \{
`ok`: `false`;
`result`: [`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md);
\}

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:32

订阅详情状态事件，返回取消订阅函数。

#### Parameters

| Parameter  | Type             |
| ---------- | ---------------- |
| `listener` | `DetailListener` |

#### Returns

() => `void`

---

### validate() \{#validate\}

```ts
validate(): FormValidationResult;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:38

校验当前草稿并同步字段错误。

#### Returns

[`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md)
