# WriteOperation

```ts
type WriteOperation = 'insert' | 'update' | 'delete';
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L40)

一次写的操作种类；只有 `update` 可能构不成净变化。
