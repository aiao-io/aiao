# WorktreesResource

```ts
type WorktreesResource = Readonly<WorktreeAsyncStates> & WorktreeCommands & object;
```

Defined in: [rx-plugin-working-tree-react/src/use-worktrees.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-react/src/use-worktrees.ts#L77)

[useWorktrees](/api/rx-plugin-working-tree-react/functions/useWorktrees.md) 在当前 render 返回的检出位入口（只读检出位 US-313、可写检出位 US-314）。

## Type Declaration

### mounted

```ts
readonly mounted: WorktreeTableSet;
```

本实例此刻挂的那套表；换挂收尾之后才变，重建之后是同后缀的新实例

## Remarks

十个状态字段与核心的 `WorktreeAsyncStates` 一一对应，方法签名与插件包 `WorktreeManager` 上的同名方法一致。
方法引用稳定（同一个库跨 render 复用同一组闭包），状态字段随相位变化产生新对象。
三端同名、同字段、同签名：Angular `useWorktrees()`（`Signal`）、Vue `useWorktrees()`（`ComputedRef`）。
`AiaoRxProvider` 换了库时十格回到初态、`mounted` 换成新库的，旧库迟到的结果丢弃；Angular / Vue 的入口绑定创建时的库，
换库靠重建组件。

`mounted` 是本实例此刻挂的那套表（`rx.worktreeTableSet$`，换挂收尾、实体缓存清空之后才变）：`mounted.isMain` 即挂在主检出位，
可写检出位的登记行里 `tableSetSuffix === mounted.suffix` 的那一行就是挂着的；当前分支是 `activeKey === mounted.holderKey` 的那条。
换挂之后 `useWorkingTree()` 的各格不会自己重读，要跟着换的组件订阅 `mounted` 再重读。

打开得到的视图把 `view.rx` 交给 `AiaoRxProvider`，现有的查询 hook 照用；查询要用 `view.entityOf()` 换过的类。
