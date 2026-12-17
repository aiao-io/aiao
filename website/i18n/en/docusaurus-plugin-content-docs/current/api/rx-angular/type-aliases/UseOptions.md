---
sidebar_label: 'UseOptions⟨T⟩'
---

# UseOptions`<T>`

```ts
type UseOptions<T> = T | (() => T);
```

Defined in: [rx-angular/src/hooks.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/hooks.ts#L19)

查询选项：可以是静态值，也可以是每次求值时调用的工厂函数。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Remarks

与 React 侧的 `UseOptions`（`@aiao/rx-react` 的 `query-options.ts`）保持同名同形 ——
三框架 API 对称要求同功能同 API，这里此前漏了 `export`，消费者无法为自己的封装标注类型（RAN-015）。
