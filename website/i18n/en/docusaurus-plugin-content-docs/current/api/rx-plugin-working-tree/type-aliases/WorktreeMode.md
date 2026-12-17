# WorktreeMode

```ts
type WorktreeMode = 'read_only' | 'writable';
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L22)

检出位能不能写。

- `read_only`：独立的快照库，用第二个只读实例浏览（US-313）
- `writable`：同一个库里的一套影子表，主实例挂上它读写、提交（US-314）；HEAD 只能是分支
