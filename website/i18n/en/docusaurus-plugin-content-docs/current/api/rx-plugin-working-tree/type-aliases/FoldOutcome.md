# FoldOutcome

```ts
type FoldOutcome =
  | {
      entry: WorkingTreeEntryRow;
      entryCountDelta: 1;
      kind: 'insert';
    }
  | {
      entry: WorkingTreeEntryRow;
      entryCountDelta: 0;
      kind: 'update';
    }
  | {
      entryCountDelta: -1;
      kind: 'remove';
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L111)

折叠的结论；三种 `kind` 与 `entryCountDelta` 一一对应，调用方不必自己数行。

## Union Members

### Type Literal

```ts
{
  entry: WorkingTreeEntryRow;
  entryCountDelta: 1;
  kind: 'insert';
}
```

#### entry

```ts
readonly entry: WorkingTreeEntryRow;
```

新建的行

#### entryCountDelta

```ts
readonly entryCountDelta: 1;
```

恒为 `1`

#### kind

```ts
readonly kind: "insert";
```

这个实体此前没有未提交单元

---

### Type Literal

```ts
{
  entry: WorkingTreeEntryRow;
  entryCountDelta: 0;
  kind: 'update';
}
```

#### entry

```ts
readonly entry: WorkingTreeEntryRow;
```

折叠后的行

#### entryCountDelta

```ts
readonly entryCountDelta: 0;
```

恒为 `0`

#### kind

```ts
readonly kind: "update";
```

折进了已有单元

---

### Type Literal

```ts
{
  entryCountDelta: -1;
  kind: 'remove';
}
```

#### entryCountDelta

```ts
readonly entryCountDelta: -1;
```

恒为 `-1`；**不是**饱和减，否则「减到零再写入」之后计数会比行数多一

#### kind

```ts
readonly kind: "remove";
```

净无变化：删掉这一行
