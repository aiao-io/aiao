---
sidebar_label: 'AiaoRxQueryOutput⟨T⟩'
---

# AiaoRxQueryOutput`<T>`

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L31)

AiaoRx 查询输出格式

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Properties

### combinator \{#combinator\}

```ts
combinator: 'and' | 'or';
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L32)

---

### rules \{#rules\}

```ts
rules: (
  | AiaoRxQueryOutput<T>
  | {
  field: keyof T & string;
  operator: string;
  value: unknown;
})[];
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L33)
