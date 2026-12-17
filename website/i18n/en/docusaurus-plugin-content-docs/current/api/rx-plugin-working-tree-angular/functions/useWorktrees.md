# useWorktrees()

```ts
function useWorktrees(): WorktreesResource;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L93)

读写当前数据库的检出位（只读检出位与可写检出位）；在注入上下文里调用。

## Returns

[`WorktreesResource`](/api/rx-plugin-working-tree-angular/interfaces/WorktreesResource.md)

见 [WorktreesResource](/api/rx-plugin-working-tree-angular/interfaces/WorktreesResource.md)

## Throws

注入上下文里取不到数据库、库没装工作树插件、或挂载流没在订阅当下交出当前那一套时抛错

## Remarks

创建入口本身一次 IO 都不发：十格初值全是 `idle`，只有调了方法才读库；`mounted` 读的是内存里的流，
注入器销毁时退订。
