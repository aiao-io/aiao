# BoardShellProps

Defined in: [rx-plugin-board-react/src/board-shell.tsx:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/board-shell.tsx#L17)

[BoardShell](/api/rx-plugin-board-react/functions/BoardShell.md) 的属性。

## Properties

### options \{#options\}

```ts
readonly options: BoardShellOptions;
```

Defined in: [rx-plugin-board-react/src/board-shell.tsx:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/board-shell.tsx#L22)

宿主配置：实例工厂、本地适配器名、可选的演示数据。传稳定引用（模块级常量或 `useMemo`）——
引用变化会重建外壳并断开当前看板。Angular 绑定的同名输入为 `options`。
