# plainObjectToFlattenPathObject()

```ts
function plainObjectToFlattenPathObject(object): Record<string, unknown>;
```

Defined in: [utils/src/object/plainObjectToFlattenPathObject.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/plainObjectToFlattenPathObject.ts#L85)

将普通对象扁平化为路径键值对象

空数组与空对象作为**叶子**写入（值就是 `[]` / `{}`），否则它们会在扁平化中消失，
无法与「该字段不存在」区分（UTL-012）。根级空容器不写入，避免产生空字符串键。

根为普通对象、且键名不含 `.` / `[` / `]` 时，输出可由 [flattenPathObjectToPlainObject](/api/utils/functions/flattenPathObjectToPlainObject.md) 原样还原。
根为数组时扁平键以 `[i]` 开头，而还原结果的根恒为普通对象，还原会抛 TypeError。

稀疏数组：中间空洞不产生键（还原后仍是空洞）；末位是空洞的数组（含 `new Array(n)`）
无法表示长度，直接抛错，不静默缩短或丢弃。显式 `undefined` 是有值的位，照常写成叶子。

## Parameters

| Parameter | Type     | Description  |
| --------- | -------- | ------------ |
| `object`  | `object` | 待扁平化对象 |

## Returns

`Record`&lt;`string`, `unknown`&gt;

路径键值对象

## Throws

任一层非空数组的末位是空洞

## Example

```ts
plainObjectToFlattenPathObject({ a: { b: [0, 1] }, c: [], d: {} });
// `{ 'a.b[0]': 0, 'a.b[1]': 1, c: [], d: {} }`
```
