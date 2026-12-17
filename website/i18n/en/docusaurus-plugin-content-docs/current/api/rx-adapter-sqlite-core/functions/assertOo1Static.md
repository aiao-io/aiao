# assertOo1Static()

```ts
function assertOo1Static(value): asserts value is Oo1Static;
```

Defined in: [rx-adapter-sqlite-core/src/oo1-types.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/oo1-types.ts#L103)

断言第三方 sqlite-wasm 初始化结果满足共享 oo1 客户端的最小运行时契约。

## Parameters

| Parameter | Type      | Description                        |
| --------- | --------- | ---------------------------------- |
| `value`   | `unknown` | sqlite-wasm 初始化函数返回的未知值 |

## Returns

`asserts value is Oo1Static`

## Throws

返回值缺少数据库构造器、更新钩子或版本信息时抛出 `TypeError`
