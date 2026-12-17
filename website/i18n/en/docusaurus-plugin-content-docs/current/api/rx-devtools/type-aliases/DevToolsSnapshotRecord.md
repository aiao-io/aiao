# DevToolsSnapshotRecord

```ts
type DevToolsSnapshotRecord = readonly [
  side: DevToolsSnapshotSide,
  logicalPath: string,
  id: string | null,
  size: number | null,
  contentVersion: string | null
];
```

Defined in: [rx-devtools/src/provider/types.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/types.ts#L41)

快照的规范记录：`[side, logicalPath, id, size, contentVersion]`。

## Remarks

定成**元组**而不是对象，是为了让字节计量不受键序影响——对象在不同实现里
`JSON.stringify` 出的键序可能不同，那样「32 MiB」在各端就是不同的量。
缺失的标量一律写 `null`，不得省略字段：省略会让元组变短，同样破坏计量的一致性。
