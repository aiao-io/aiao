---
sidebar_label: 'GraphQueryResult⟨T⟩'
---

# GraphQueryResult`<T>`

```ts
type GraphQueryResult<T> = T[] & object;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L145)

带资源截断状态的图查询数组。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Type Declaration

### truncated?

```ts
readonly truncated?: boolean;
```

真实结果超过本次 limit，或路径搜索触及内部资源上限时为 true。
