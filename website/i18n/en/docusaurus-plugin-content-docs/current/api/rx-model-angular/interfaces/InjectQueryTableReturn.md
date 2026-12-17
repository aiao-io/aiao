---
sidebar_label: 'InjectQueryTableReturn⟨T⟩'
---

# InjectQueryTableReturn`<T>`

Defined in: [rx-model-angular/src/headless/bindings.ts:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/headless/bindings.ts#L187)

InjectQueryTableReturn 的控制器与响应式快照。

## Type Parameters

| Type Parameter                                                                                                       | Default type                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md) |

## Properties

### controller \{#controller\}

```ts
readonly controller: QueryTableController<T>;
```

Defined in: [rx-model-angular/src/headless/bindings.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/headless/bindings.ts#L188)

---

### snapshot \{#snapshot\}

```ts
readonly snapshot: Signal<QueryTableSnapshot<T>>;
```

Defined in: [rx-model-angular/src/headless/bindings.ts:189](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/headless/bindings.ts#L189)
