# CommitResult

```ts
type CommitResult =
  | {
      batches?: readonly WorkingTreeCommitBatch[];
      changeSetCount: number;
      commitId: string;
      headRevision: number;
      ok: true;
    }
  | {
      batches?: readonly WorkingTreeCommitBatch[];
      conflict: CommitConflict;
      ok: false;
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-command.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-command.ts#L93)

一次 `commit()` 的结果。

## Union Members

### Type Literal

```ts
{
  batches?: readonly WorkingTreeCommitBatch[];
  changeSetCount: number;
  commitId: string;
  headRevision: number;
  ok: true;
}
```

#### batches?

```ts
readonly batches?: readonly WorkingTreeCommitBatch[];
```

按上限拆出的全部提交，按落库顺序（US-324）；只在给了 `limit` 时出现

##### Remarks

此时 `commitId` 是最后一个提交、`changeSetCount` 是各段之和、`headRevision` 是最后一段之后的值。

#### changeSetCount

```ts
readonly changeSetCount: number;
```

本次提交的变更单元数

#### commitId

```ts
readonly commitId: string;
```

新 commit 的 id

#### headRevision

```ts
readonly headRevision: number;
```

推进之后的 HEAD revision

#### ok

```ts
readonly ok: true;
```

本次提交已落库

---

### Type Literal

```ts
{
  batches?: readonly WorkingTreeCommitBatch[];
  conflict: CommitConflict;
  ok: false;
}
```

#### batches?

```ts
readonly batches?: readonly WorkingTreeCommitBatch[];
```

冲突之前已经落库的段（US-324）；只在给了 `limit` 时出现，第一段就冲突时为空数组

##### Remarks

已落库的段不回滚：每一段单独成立。剩余条目仍在工作树里，重读状态拿到新凭据后再提交即接着拆。

#### conflict

```ts
readonly conflict: CommitConflict;
```

诊断值；**不入库**，也没有「清除冲突」的 API

#### ok

```ts
readonly ok: false;
```

三个捕获位中有一个对不上，本次提交一个字节都没落地

## Remarks

判别位是 `ok` 而不是「`conflict` 在不在」：后者要求调用方用 `'conflict' in result`
或可选属性判空，而可选属性在 `strictNullChecks` 关掉的消费端会静默塌成「总是成功」。
