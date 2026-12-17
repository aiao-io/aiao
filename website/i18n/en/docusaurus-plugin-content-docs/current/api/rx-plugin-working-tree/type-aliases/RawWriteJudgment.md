# RawWriteJudgment

```ts
type RawWriteJudgment =
  | {
      kind: 'allow';
      reason: RawWriteAllowReason;
      step: 1 | 2 | 4;
    }
  | {
      code: typeof commit_capability_mismatch;
      kind: 'reject';
      step: 3;
      tables: readonly string[];
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts#L73)

判定落在第几步；第 3 步是唯一会拒绝的一步。

## Union Members

### Type Literal

```ts
{
  kind: 'allow';
  reason: RawWriteAllowReason;
  step: 1 | 2 | 4;
}
```

#### kind

```ts
readonly kind: "allow";
```

放行：语句照常执行

#### reason

```ts
readonly reason: RawWriteAllowReason;
```

为什么放行

#### step

```ts
readonly step: 1 | 2 | 4;
```

落在第几步

---

### Type Literal

```ts
{
  code: typeof commit_capability_mismatch;
  kind: "reject";
  step: 3;
  tables: readonly string[];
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

拒绝：语句**根本不下发**

#### step

```ts
readonly step: 3;
```

恒为 3

#### tables

```ts
readonly tables: readonly string[];
```

被命中的版本化表；解析不出目标表时为空数组
