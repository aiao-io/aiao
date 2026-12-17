# isEntityMatchWhere()

```ts
function isEntityMatchWhere<T>(entity, ruleGroup): boolean;
```

Defined in: [rx/src/query/query-matching.utils.ts:398](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/query-matching.utils.ts#L398)

判断实体是否匹配规则组

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter   | Type                                                        | Description                                                                             |
| ----------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `entity`    | `object` \| `null` \| `undefined`                           | 待判定的实体；`null` / `undefined`（INSERT 的 inversePatch、DELETE 的 patch）一律不匹配 |
| `ruleGroup` | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`T`&gt; | 规则组                                                                                  |

## Returns

`boolean`

命中返回 `true`

## Remarks

与 SQL 侧 `WHERE` 求值同一套语义（空 `and` 组匹配全部、空 `or` 组同样匹配全部），
因此可以用它在内存里复算适配器本应下推给 SQL 的过滤条件。

## Throws

AiaoRxError 求值走到认不出的条件时（如大写组合子），错误里带该条件的原文；短路跳过的不报
