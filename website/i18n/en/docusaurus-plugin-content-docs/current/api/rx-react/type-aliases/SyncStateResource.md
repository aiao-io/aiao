# SyncStateResource

```ts
type SyncStateResource = Readonly<SyncState>;
```

Defined in: [rx-react/src/use-sync-state.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-sync-state.ts#L21)

[useSyncState](/api/rx-react/functions/useSyncState.md) 在当前 render 返回的同步状态快照。

## Remarks

字段与核心的 `SyncState` 一一对应，取值就是普通只读值，可以直接解构。
其中 `lastRejections` 是最近一轮有被拒的推送产生的被拒列表，不会被后续成功清空，
下一轮有被拒时整体替换。

状态没变时**引用稳定**（同一个对象跨 render 复用），因此可以安全地放进
`useEffect` / `useMemo` 的依赖数组。

三端等价实现：Angular `useSyncState`（`Signal`）、Vue `useSyncState`（`ComputedRef`），
字段名与语义完全一致，只是容器形态不同。
