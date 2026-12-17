---
sidebar_label: 'QueryBuilderEvent⟨T⟩'
---

# QueryBuilderEvent`<T>`

```ts
type QueryBuilderEvent<T> =
  | {
      state: QueryBuilderState<T>;
      type: 'stateChanged';
    }
  | {
      fields: readonly FieldMetadata[];
      type: 'fieldsChanged';
    }
  | {
      type: 'validationChanged';
      validation: ValidationResult;
    };
```

Defined in: packages/rx-model/dist/query-builder/services/headless.d.ts:15

查询状态、字段元数据或校验结果的变更事件。

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |
