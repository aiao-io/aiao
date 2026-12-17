# useWorktrees()

```ts
function useWorktrees(): WorktreesResource;
```

Defined in: [rx-plugin-working-tree-react/src/use-worktrees.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-react/src/use-worktrees.ts#L101)

读写当前数据库的检出位：只读检出位与可写检出位。

## Returns

[`WorktreesResource`](/api/rx-plugin-working-tree-react/type-aliases/WorktreesResource.md)

见 [WorktreesResource](/api/rx-plugin-working-tree-react/type-aliases/WorktreesResource.md)

## Throws

组件树中没有 Provider、库没装工作树插件、或挂载流没在订阅当下交出当前那一套时抛错

## Remarks

创建入口本身一次 IO 都不发：十格初值全是 `idle`，只有调了方法才读库；`mounted` 读的是内存里的流。

## Example

```tsx
const worktrees = useWorktrees();
const row = await worktrees.add('feature');
await worktrees.mount(row.id);
return <span>{worktrees.mounted.isMain ? 'Main Worktree' : row.name}</span>;
```
