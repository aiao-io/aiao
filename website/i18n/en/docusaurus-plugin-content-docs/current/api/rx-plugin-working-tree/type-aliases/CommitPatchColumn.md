# CommitPatchColumn

```ts
type CommitPatchColumn = 'patch' | 'inversePatch';
```

Defined in: [rx-plugin-working-tree/src/commit/commit-codec.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-codec.ts#L106)

承载变更内容的两列，两者同权：反向数据泄漏与正向数据泄漏是同一件事。
