# EntityFormEvent

```ts
type EntityFormEvent =
  | {
      event: FormFieldChangeEvent;
      type: 'fieldChanged';
    }
  | {
      result: FormValidationResult;
      type: 'validationErrors';
    }
  | {
      data: EntityFormData;
      type: 'reset';
    }
  | {
      data: EntityFormData;
      type: 'submitted';
    }
  | {
      data: EntityFormData;
      type: 'cancelled';
    };
```

Defined in: [rx-model/src/entity-form/headless.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L63)

表单状态变化原因。

## Remarks

`validationErrors` 只描述本次 `setField` 输入的解析失败，与默认表单的 `validationErrors` 输出一致，
不含其他字段的既有错误；全量错误读快照 `errors`，`validate()` 发布的 `validationChanged` 也是全量结果。
