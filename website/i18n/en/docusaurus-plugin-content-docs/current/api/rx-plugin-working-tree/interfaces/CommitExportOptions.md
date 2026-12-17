# CommitExportOptions

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L91)

一次 `exportCommits()` 的入参。

## Properties

### afterCommitId? \{#aftercommitid\}

```ts
readonly afterCommitId?: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L99)

只要这个提交**之后**的那一段：HEAD 可达、它自己不可达的提交（git 的 `after..HEAD`）

#### Remarks

不给就是整条可达历史，含根节点——第一次上传时用。给的 id 必须是本库里有的提交，不要求在当前分支的历史上：
它不在的话，交回的是两条线分叉以来本分支这一侧的全部提交，服务端照样拿得到它们的父。本库里没有这个提交时抛错。
