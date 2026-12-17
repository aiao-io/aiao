---
sidebar_label: 'UseQueryBuilderResult⟨T⟩'
---

# UseQueryBuilderResult`<T>`

Defined in: [rx-model-vue/src/headless.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/headless.ts#L45)

UseQueryBuilderResult 的控制器与响应式快照。

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Properties

### controller \{#controller\}

```ts
readonly controller: QueryBuilderController<T>;
```

Defined in: [rx-model-vue/src/headless.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/headless.ts#L46)

---

### snapshot \{#snapshot\}

```ts
readonly snapshot: ShallowRef<QueryBuilderSnapshot<T>>;
```

Defined in: [rx-model-vue/src/headless.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/headless.ts#L47)
