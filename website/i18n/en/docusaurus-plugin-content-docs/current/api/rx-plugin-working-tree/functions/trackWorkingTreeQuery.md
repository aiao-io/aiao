# trackWorkingTreeQuery()

```ts
function trackWorkingTreeQuery<T>(emit, isEmpty, run): Promise<T>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L264)

跑一次查询，沿途发出 loading → success | empty | error。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                                                                                                                                                      | Description                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `emit`    | [`WorkingTreeStateSink`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeStateSink.md)&lt;[`WorkingTreeQueryState`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeQueryState.md)&lt;`T`&gt;&gt; | 状态去处                     |
| `isEmpty` | (`value`) => `boolean`                                                                                                                                                                                    | 判空谓词；只在成功结果上求值 |
| `run`     | () => `Promise`&lt;`T`&gt;                                                                                                                                                                                | 真正的调用                   |

## Returns

`Promise`&lt;`T`&gt;

`run` 的返回值

## Throws

`run` 抛出的**原样**错误

## Remarks

判空**只跑在成功结果上**：一次失败的查询不知道自己空不空，先发 empty 再发 error
会让 UI 闪一下空状态插画。
