# CommitErrorCode

```ts
type CommitErrorCode = (typeof CommitErrorCode)[keyof typeof CommitErrorCode];
```

Defined in: [rx-plugin-working-tree/src/commit/commit-error-codes.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-error-codes.ts#L36)

[CommitErrorCode](/api/rx-plugin-working-tree/variables/CommitErrorCode.md) 的值联合

## Remarks

与同名常量声明合并，`CommitErrorCode` 因此既可当值用（`CommitErrorCode.xxx`）
也可当类型用，书写手感与 enum 一致，但成员类型是普通字符串字面量而非标称类型。
