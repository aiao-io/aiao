# WorkingTreeCommitLimit

Defined in: [rx-plugin-working-tree/src/working-tree/commit-batches.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-batches.ts#L32)

单个提交的上限

## Properties

### maxBytes? \{#maxbytes\}

```ts
readonly maxBytes?: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-batches.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-batches.ts#L42)

每个提交变更单元的估算字节数上限（UTF-8 编码的 JSON）；可选

#### Remarks

只是估算：真实的请求体还取决于使用方的交换编码。单条变更单元本身就超过它时整次拒绝。

---

### maxEntries \{#maxentries\}

```ts
readonly maxEntries: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-batches.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-batches.ts#L34)

每个提交最多多少条变更单元；正整数
