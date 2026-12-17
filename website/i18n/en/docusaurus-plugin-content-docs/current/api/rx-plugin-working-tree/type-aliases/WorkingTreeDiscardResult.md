# WorkingTreeDiscardResult

```ts
type WorkingTreeDiscardResult =
  | {
      discardedCount: number;
      ok: true;
      workingTreeRevision: number;
    }
  | {
      conflict: CommitConflict;
      ok: false;
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/discard-command.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/discard-command.ts#L89)

一次 `discard()` 的结果。

## Union Members

### Type Literal

```ts
{
  discardedCount: number;
  ok: true;
  workingTreeRevision: number;
}
```

#### discardedCount

```ts
readonly discardedCount: number;
```

本次丢掉的单元数；`0` 即语义 no-op

#### ok

```ts
readonly ok: true;
```

工作树已经回到 HEAD，业务表随之逐行回到 HEAD

#### workingTreeRevision

```ts
readonly workingTreeRevision: number;
```

丢弃之后的工作树 revision；no-op 时是原值

---

### Type Literal

```ts
{
  conflict: CommitConflict;
  ok: false;
}
```

#### conflict

```ts
readonly conflict: CommitConflict;
```

诊断值；**不入库**

#### ok

```ts
readonly ok: false;
```

三个捕获位中有一个对不上，本次丢弃一个字节都没落地

## Remarks

成功出口**没有 `noop` 布尔位**：`discardedCount === 0` 就是 no-op，多一位就是第二份
真相，而两份真相里迟早有一份是旧的。
