---
sidebar_label: 'EntityListEvent⟨T⟩'
---

# EntityListEvent`<T>`

```ts
type EntityListEvent<T> =
  | {
      query: unknown;
      type: 'queryChanged';
    }
  | {
      page: number;
      pageSize: number;
      type: 'pageChanged';
    }
  | {
      records: readonly T[];
      type: 'recordsChanged';
    }
  | {
      selectedIds: readonly string[];
      type: 'selectionChanged';
    }
  | {
      type: 'loadStarted';
    }
  | {
      records: readonly T[];
      type: 'loadFinished';
    }
  | {
      record: T;
      type: 'created';
    }
  | {
      record: T;
      type: 'updated';
    }
  | {
      ids: readonly string[];
      type: 'deleted';
    }
  | {
      type: 'statusChanged';
    };
```

Defined in: packages/rx-model/dist/entity-list/headless.d.ts:21

列表动作或数据源推进状态时发出的事件。

## Type Parameters

| Type Parameter                                                                                                       | Default type                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) |
