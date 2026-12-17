# CommitExportPage

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L110)

一次 `exportCommits()` 的结果。

## Remarks

带 `headRevision`：调用方上传成功、服务端回一批提交要导入时，拿它与那一刻的 `status()` 一起核对 HEAD 有没有在中间动过。

## Properties

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L112)

读的是哪个分支；恒为读取时刻的 active 分支

---

### commits \{#commits\}

```ts
readonly commits: readonly CommitExchangeRecord[];
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L126)

选中的提交，**父先于子**：每个提交的父要么在它前面，要么在 `afterCommitId` 那一侧

#### Remarks

顺序就是 `listCommits()` 的倒序，最后一个是 HEAD——与导入要求的批次顺序相同，导出的这一段可以原样交给另一台设备导入。

---

### headCommitId \{#headcommitid\}

```ts
readonly headCommitId: string | null;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L115)

该分支此刻的 HEAD；空分支为 `null`

---

### headRevision \{#headrevision\}

```ts
readonly headRevision: number;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L118)

该分支此刻的 HEAD 修订号
