# WorktreeLockRelease

```ts
type WorktreeLockRelease = () => Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-locks.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-locks.ts#L15)

释放一把检出位锁，锁真正还掉之后才落定；重复调用无副作用。

## Returns

`Promise`&lt;`void`&gt;
