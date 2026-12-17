# useWorktrees()

```ts
function useWorktrees(): WorktreesResource;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L92)

读写当前数据库的检出位（只读检出位与可写检出位）；在 `setup()` 或 `effectScope` 里调用。

## Returns

[`WorktreesResource`](/api/rx-plugin-working-tree-vue/interfaces/WorktreesResource.md)

见 [WorktreesResource](/api/rx-plugin-working-tree-vue/interfaces/WorktreesResource.md)

## Throws

没有注入数据库、库没装工作树插件、或挂载流没在订阅当下交出当前那一套时抛错

## Remarks

创建入口本身一次 IO 都不发：十格初值全是 `idle`，只有调了方法才读库；`mounted` 读的是内存里的流，
所在作用域销毁时退订。`mounted` 用 `shallowRef` 装：表集有私有字段，深层代理会让它的方法失灵。
