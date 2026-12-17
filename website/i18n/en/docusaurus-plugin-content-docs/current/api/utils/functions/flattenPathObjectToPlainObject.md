# flattenPathObjectToPlainObject()

```ts
function flattenPathObjectToPlainObject(value): Record<string, unknown>;
```

Defined in: [utils/src/object/flattenPathObjectToPlainObject.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/flattenPathObjectToPlainObject.ts#L99)

将扁平路径对象转换为嵌套普通对象，是 [plainObjectToFlattenPathObject](/api/utils/functions/plainObjectToFlattenPathObject.md) 的逆运算

容器类型由路径语法决定：规范下标 `[n]` 所在的容器是数组，属性名（含 `a.0`、`a[01]`）
所在的容器是对象；根恒为普通对象。路径之间互相矛盾时直接抛错，不静默丢数据。

## Parameters

| Parameter | Type                                | Description                |
| --------- | ----------------------------------- | -------------------------- |
| `value`   | `Record`&lt;`string`, `unknown`&gt; | 键为点号或方括号路径的对象 |

## Returns

`Record`&lt;`string`, `unknown`&gt;

转换后的嵌套对象

## Throws

路径含 `__proto__` / `prototype` / `constructor` 段

## Throws

路径为空，或根级段是数组下标（如 `[0]`）

## Throws

同一容器混用下标与属性名（`a[0]` 与 `a.b`），或同一位置既是叶子又是容器（`a` 与 `a.b`）

## Example

```ts
flattenPathObjectToPlainObject({ 'a.b[0]': 1, 'a.c.0': 2 }); // { a: { b: [1], c: { '0': 2 } } }
```
