# RemoteMergeResult

Defined in: [rx/src/rx-adapter.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L52)

远端合并一批本地变更之后回传的结果

## Remarks

`results` 必须恰好覆盖调用时传入的全部 `changes`：每条源变更对应恰好一条结果，
不多不少。推送方据此做覆盖检查（见 `push-repository.ts`）——缺项、重复或多余的
`localId` 都视为契约违反，整轮失败、水位线不推进。不传 `changes` 时 `results`
为空数组（没有源变更可对应）。

## Properties

### maxChangeId? \{#maxchangeid\}

```ts
maxChangeId?: number;
```

Defined in: [rx/src/rx-adapter.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L54)

本次远端最大变更 id

---

### results \{#results\}

```ts
results: RemoteChangeResult[];
```

Defined in: [rx/src/rx-adapter.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L56)

每条源变更的结果；必须恰好覆盖调用时传入的全部 `changes`
