# WriteEntranceDecision

```ts
type WriteEntranceDecision =
  | {
      kind: 'capture';
      origin: WriteEntryOrigin;
      pushableChange: boolean;
      revisionBump: true;
    }
  | {
      kind: 'no_capture';
      reason: NoCaptureReason;
      revisionBump: false;
    }
  | {
      code: typeof commit_capability_mismatch;
      kind: 'reject';
      revisionBump: false;
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L125)

[classifyWriteEntrance](/api/rx-plugin-working-tree/functions/classifyWriteEntrance.md) 的结论。

## Union Members

### Type Literal

```ts
{
  kind: 'capture';
  origin: WriteEntryOrigin;
  pushableChange: boolean;
  revisionBump: true;
}
```

#### kind

```ts
readonly kind: "capture";
```

这次写要落成一个工作树单元

#### origin

```ts
readonly origin: WriteEntryOrigin;
```

单元的作者是本地用户还是同步机制

#### pushableChange

```ts
readonly pushableChange: boolean;
```

这个单元推得回远端吗；`remote_sync` 的单元推回去就是 push echo

#### revisionBump

```ts
readonly revisionBump: true;
```

恒为 `true`：落单元与递增 revision 同生同死

---

### Type Literal

```ts
{
  kind: 'no_capture';
  reason: NoCaptureReason;
  revisionBump: false;
}
```

#### kind

```ts
readonly kind: "no_capture";
```

这次写照常发生，但不产生单元

#### reason

```ts
readonly reason: NoCaptureReason;
```

为什么不产生

#### revisionBump

```ts
readonly revisionBump: false;
```

恒为 `false`

---

### Type Literal

```ts
{
  code: typeof commit_capability_mismatch;
  kind: 'reject';
  revisionBump: false;
}
```

#### code

```ts
readonly code: typeof commit_capability_mismatch;
```

epic-006 的稳定错误码

#### kind

```ts
readonly kind: "reject";
```

这次写**根本不许发生**；调用方必须在语句下发前抛

#### revisionBump

```ts
readonly revisionBump: false;
```

恒为 `false`
