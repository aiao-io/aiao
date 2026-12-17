# structuralEqual()

```ts
function structuralEqual(a, b): boolean;
```

Defined in: [rx-model/src/structural-equal.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/structural-equal.ts#L10)

结构化深比较，替代 JSON.stringify 比较。
递归比较对象和数组，不依赖 key 序列化顺序。
支持循环引用检测，避免无限递归。

## Parameters

| Parameter | Type      | Description        |
| --------- | --------- | ------------------ |
| `a`       | `unknown` | 参与比较的第一个值 |
| `b`       | `unknown` | 参与比较的第二个值 |

## Returns

`boolean`

两者结构相等时返回 true
