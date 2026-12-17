# BoardView()

```ts
function BoardView(__namedParameters): ReactNode;
```

Defined in: [rx-plugin-board-react/src/board-view.tsx:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-react/src/board-view.tsx#L107)

看板视图组件（看板 v2，GitHub Projects 风格）：页头 + 筛选条 + 列 / 卡片 + 叠加详情侧栏 +
根层菜单 / 选择器 + 模态对话框 + 带撤销的操作提示。

## Parameters

| Parameter           | Type                                                                        |
| ------------------- | --------------------------------------------------------------------------- |
| `__namedParameters` | [`BoardViewProps`](/api/rx-plugin-board-react/interfaces/BoardViewProps.md) |

## Returns

`ReactNode`

## Remarks

动作收进上下文菜单、就地编辑即改即存（每次改动一个可撤销事务）、一个选择器与一套筛选语法走天下。
三端只采集指针 / 键盘事件，落点、键盘目标、筛选与弹层定位都调用核心包同一份纯函数；
全部写入口经 [useBoard](/api/rx-plugin-board-react/functions/useBoard.md) 的领域动作（恢复中写门禁与校验在服务层复核，不靠隐藏按钮）。
样式来自 `@aiao/rx-plugin-board/board.css`（本包 `./board-view.css` 子路径已内联；库构建把样式抽成独立文件、
产物不自动注入，消费端在入口引入该子路径），
DOM 契约（类名 + data-testid）与 Angular / Vue 绑定同构。
