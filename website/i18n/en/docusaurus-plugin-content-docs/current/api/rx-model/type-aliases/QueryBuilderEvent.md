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

Defined in: [rx-model/src/query-builder/services/headless.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L29)

查询状态、字段元数据或校验结果的变更事件。

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |
