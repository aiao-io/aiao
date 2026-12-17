# WorkingTreeResource

```ts
type WorkingTreeResource = Readonly<WorkingTreeAsyncStates> & WorkingTreeCommands;
```

Defined in: [rx-plugin-working-tree-react/src/use-working-tree.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-react/src/use-working-tree.ts#L67)

[useWorkingTree](/api/rx-plugin-working-tree-react/functions/useWorkingTree.md) 在当前 render 返回的工作树入口。

## Remarks

十六个状态字段与核心的 `WorkingTreeAsyncStates` 一一对应，取值就是普通只读值，可以直接
解构。十六个方法的签名与插件包 `WorkingTreeManager`（`switchBranch` 那一个是 `VersionManager`）
上的同名方法完全一致 —— 入参与返回值用的都是 `@aiao/rx-plugin-working-tree` 那一份类型，
本包**不重定义**（tri-framework-api.md §1）。

方法**引用稳定**（同一个库跨 render 复用同一组闭包），因此可以安全地放进 `useEffect`
/ `useMemo` 的依赖数组；状态字段则随每一次相位变化产生新对象，这正是重渲染的触发源。

三端等价实现：Angular `useWorkingTree()`（`Signal`）、Vue `useWorkingTree()`
（`ComputedRef`），字段名、方法名与语义完全一致，只是容器形态不同。`AiaoRxProvider` 换了库时
十六格回到初态，旧库迟到的结果丢弃；Angular / Vue 的入口绑定创建时的库，换库靠重建组件。

`restore()` 的五个被拒成因走**返回值**而不是异常，`restoreState` 因此也**没有 empty**：
「被拒」与「一条都没恢复」都是结果，不是「没有结果」。`restoreSessionState` 的空则只有一个
含义 —— 当前分支没有未结束的恢复会话；`conflicted` 的会话照样**不是**空，它仍占着唯一索引、
仍拦着下一次恢复。

`switchBranch(branchId, options?)` 的 `WorkingTreeSwitchBranchOptions` 由 T123 接进来：
不传第二参时与今天逐字节一致（无条件切换），`{ requireClean: true }` 在工作树非空时**抛**
`WorkingTreeDirtyError` —— 被拒不是返回值，因为那一刻分支根本没切。

`importCommits(commits, options)` / `exportCommits(options?)` 由 US-319 接进来：导入的十种被拒成因
（`not_fast_forward`、`fingerprint_mismatch`、`precondition_mismatch` 等）走**返回值**，`importCommitsState` 因此**没有 empty**，成功与否
都重读一次 status（HEAD 快进过，或面板上那份凭据已经过期）；`exportCommitsState` 的空只有一个含义——那个提交之后
这条分支上没有新提交，上传逻辑据此跳过一轮。导入的提交不经 `commits$` 发事件。
