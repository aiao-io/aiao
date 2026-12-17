# isEqual()

```ts
function isEqual(a, b): boolean;
```

Defined in: [utils/src/object/isEqual.ts:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/isEqual.ts#L187)

深度比较两个值是否相等

支持数组 / Uint8Array / Date / RegExp / Map / Set / 包装类型 / 普通对象，
并能安全处理循环引用。

通用对象按**自有可枚举**键比较，字符串键与 symbol 键同等对待。

已知边界：

- 数组逐位比较，稀疏数组的空洞与 `undefined` 不相等（与 `createStableKey` 一致）。
- `Map` 的 key 按引用比较，只有 value 深比较（与 `Map#get` 的查找语义一致）。
- 仅覆盖 `toString` 的对象（如 `URL`、`Error`）按 `toString()` 结果比较。
- 不可枚举属性不参与比较（symbol 键与字符串键规则一致）。
- 取值会触发 getter；accessor 属性按其返回值比较。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `a`       | `unknown` | 第一个值    |
| `b`       | `unknown` | 第二个值    |

## Returns

`boolean`

是否深度相等
