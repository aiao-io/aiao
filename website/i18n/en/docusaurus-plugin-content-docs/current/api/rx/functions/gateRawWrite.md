# gateRawWrite()

```ts
function gateRawWrite<T>(sql, context, execute): Promise<T>;
```

Defined in: [rx/src/capture/raw-write-gate.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/raw-write-gate.ts#L79)

判定一次 raw 写，放行时才执行语句

## Type Parameters

| Type Parameter                    | Description                                      |
| --------------------------------- | ------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` | 语句执行体的返回类型；门禁原样透传，不做任何包装 |

## Parameters

| Parameter | Type                                                         | Description                                              |
| --------- | ------------------------------------------------------------ | -------------------------------------------------------- |
| `sql`     | `string`                                                     | 待判定的语句原文                                         |
| `context` | [`RawWriteContext`](/api/rx/type-aliases/RawWriteContext.md) | 取自 `AiaoRxAdapterLocalBase.workingTreeRawWriteContext` |
| `execute` | () => `T` \| `Promise`&lt;`T`&gt;                            | **还没被调用的**语句执行体                               |

## Returns

`Promise`&lt;`T`&gt;

`execute()` 的返回值本身

## Throws

已启用提交能力且判定落在拒绝上时抛出；此时 `execute` 一次都不会被调用

## Remarks

未启用时**同步走到 `execute()`，不多绕任何一步**：FR-046 要求没启用提交能力的库与没有这个
版本时逐字节一致，而「绕一层再放行」在事务里是可观察的。

## Example

```ts
override rawQuery<T>(sql: string): Promise<T> {
  return gateRawWrite(sql, this.workingTreeRawWriteContext, () => this.#exec<T>(sql));
}
```
