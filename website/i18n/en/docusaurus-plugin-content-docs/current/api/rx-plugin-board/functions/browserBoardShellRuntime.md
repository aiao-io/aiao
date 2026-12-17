# browserBoardShellRuntime()

```ts
function browserBoardShellRuntime(): BoardShellRuntime;
```

Defined in: [rx-plugin-board/src/board-shell.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L139)

浏览器能力：`localStorage`、Web Locks、IndexedDB 库名列表、`storage` 事件与整页重载。

## Returns

[`BoardShellRuntime`](/api/rx-plugin-board/interfaces/BoardShellRuntime.md)

外壳运行时

## Remarks

库名列表取 IndexedDB——首轮支持组合（sqlite-wasm 主线程 `vfs: 'idb'`）的存储在那里。
其他存储（OPFS 等）的宿主自己实现 [BoardShellRuntime.listDatabases](/api/rx-plugin-board/interfaces/BoardShellRuntime.md#listdatabases)。
