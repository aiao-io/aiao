# filterFingerprint()

```ts
function filterFingerprint(filter): string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:332](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L332)

实体同步规则的指纹：规则变了，分区进度要重建

## Parameters

| Parameter | Type                                                            | Description                            |
| --------- | --------------------------------------------------------------- | -------------------------------------- |
| `filter`  | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md) \| `undefined` | 实体同步规则；没有规则时为 `undefined` |

## Returns

`string`

没有规则时为 `'all'`，否则是规范化 JSON 的 FNV-1a 64 位摘要
