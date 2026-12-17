# Vue 看板

`BoardView` 消费已连接的看板 AiaoRX 实例。应用入口同时加载发布包的样式：

```ts
import { BoardView } from '@aiao/rx-plugin-board-vue';
import '@aiao/rx-plugin-board-vue/board-view.css';
```

样式包含列布局、详情面板和拖拽落点反馈，与 React / Angular 绑定的 `board-view.css` 子路径同名。`useBoard` 提供领域数据与动作，独立使用时无需加载视图样式。

需要启动选择与备份恢复时改用外壳 `BoardShell`：它按核心包 `BoardShellController` 的编排先显示「新建空看板 / 装载演示数据 / 从备份恢复」（选择前不连接），看板阶段提供「重置为演示数据 / 从备份恢复」，恢复到新库名后整页重载、读回成功才切换。宿主只给实例工厂与可选的演示数据（挂载时读取一次）：

```vue
<script lang="ts" setup>
import { BoardShell } from '@aiao/rx-plugin-board-vue';
import type { BoardShellOptions } from '@aiao/rx-plugin-board';

const shellOptions: BoardShellOptions = { createAiaoRx, adapterName: 'sqlite-wasm', seed: seedReleaseBoardDataset };
</script>

<template>
  <BoardShell :options="shellOptions" />
</template>
```

rx-plugin-board-vue - Vue 集成层

提供 `useBoard()`：看板领域数据 ref + 领域动作集合；
`BoardView` 是看板视图，`BoardShell` 是带启动选择与备份恢复的外壳。
命名与 Angular / React 绑定层一致。

## Classes

| Class                                                                    | Description                           |
| ------------------------------------------------------------------------ | ------------------------------------- |
| [BoardDomainError](/api/rx-plugin-board-vue/classes/BoardDomainError.md) | 看板领域错误：稳定错误码 + 可读消息。 |

## Interfaces

| Interface                                                                     | Description                                                                                           |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [Board](/api/rx-plugin-board-vue/interfaces/Board.md)                         | `Board` —— 看板的板：标题必填，描述可选；列与板级标签都挂在板上（US-534 / US-536）。                  |
| [BoardHostContext](/api/rx-plugin-board-vue/interfaces/BoardHostContext.md)   | 看板宿主上下文（US-534 技术笔记「恢复中」是共同写门禁）。                                             |
| [BoardLabel](/api/rx-plugin-board-vue/interfaces/BoardLabel.md)               | `BoardLabel` —— 板级标签定义：板内唯一的名字 + 颜色，任务以多对多引用（US-536）。                     |
| [BoardShellOptions](/api/rx-plugin-board-vue/interfaces/BoardShellOptions.md) | [BoardShellController](/api/rx-plugin-board/classes/BoardShellController.md) 的宿主配置。             |
| [Column](/api/rx-plugin-board-vue/interfaces/Column.md)                       | `Column` —— 看板的列：以 `boardId` 为分组字段的排序域（板内拖列）。                                   |
| [LabelDeletePlan](/api/rx-plugin-board-vue/interfaces/LabelDeletePlan.md)     | 标签删除清单（确认在事务外读取）。                                                                    |
| [Task](/api/rx-plugin-board-vue/interfaces/Task.md)                           | `Task` —— 看板任务：以 `columnId` 为分组字段的排序域（列内手动排序）。                                |
| [TaskDraft](/api/rx-plugin-board-vue/interfaces/TaskDraft.md)                 | 详情草稿：打开后只编辑内存态。                                                                        |
| [TaskDraftSnapshot](/api/rx-plugin-board-vue/interfaces/TaskDraftSnapshot.md) | 详情打开时的快照：保存时对照复核。                                                                    |
| [UseBoardActions](/api/rx-plugin-board-vue/interfaces/UseBoardActions.md)     | 看板领域动作：逐个委托核心包领域服务，恢复中写门禁与校验在服务层复核。                                |
| [UseBoardOptions](/api/rx-plugin-board-vue/interfaces/UseBoardOptions.md)     | [useBoard](/api/rx-plugin-board-vue/functions/useBoard.md) 的可选参数。                               |
| [UseBoardReturn](/api/rx-plugin-board-vue/interfaces/UseBoardReturn.md)       | [useBoard](/api/rx-plugin-board-vue/functions/useBoard.md) 的返回值：看板状态（只读 ref）与领域动作。 |
| [UseBoardStorage](/api/rx-plugin-board-vue/interfaces/UseBoardStorage.md)     | 本地记录存储：记住上次打开的板（默认 localStorage，测试注入内存表）。                                 |

## Type Aliases

| Type Alias                                                                                            | Description                                                              |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [BoardSearchUnavailableReason](/api/rx-plugin-board-vue/type-aliases/BoardSearchUnavailableReason.md) | 搜索入口不可用的稳定原因。                                               |
| [BoardWriteEvent](/api/rx-plugin-board-vue/type-aliases/BoardWriteEvent.md)                           | 写入状态机事件：移动与本列排序的落库结果（成功已提交 / 失败带原因）。    |
| [CardDropTarget](/api/rx-plugin-board-vue/type-aliases/CardDropTarget.md)                             | 卡片落点：两邻之间（首部 `prevId=null`、尾部 `nextId=null`）或空列追加。 |
| [ColumnSortMode](/api/rx-plugin-board-vue/type-aliases/ColumnSortMode.md)                             | 本列排序方式（US-535 AC#4 / #10）。                                      |
| [DeletePlan](/api/rx-plugin-board-vue/type-aliases/DeletePlan.md)                                     | 删除清单：任务 / 列 / 板三种，`kind` 区分。                              |
| [SaveTaskDraftResult](/api/rx-plugin-board-vue/type-aliases/SaveTaskDraftResult.md)                   | 保存结果：已写入（带重查后的任务）或内容未变零写。                       |

## Variables

| Variable                                                                     | Description                                                                         |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [BoardShell](/api/rx-plugin-board-vue/variables/BoardShell.md)               | -                                                                                   |
| [LAST\_BOARD\_KEY](/api/rx-plugin-board-vue/variables/LAST_BOARD_KEY.md)     | 上一次打开板的本地记录键。                                                          |
| [resolveCardDrop](/api/rx-plugin-board-vue/variables/resolveCardDrop.md)     | 指针坐标 → 列首 / 两邻之间 / 列尾 / 空列；原位落点返回 `null`（调用方不发起重排）。 |
| [resolveColumnDrop](/api/rx-plugin-board-vue/variables/resolveColumnDrop.md) | 列头横向拖动 → 前后两邻；原位返回 `null`。列序以板内完整序列换算。                  |

## Functions

| Function                                                   | Description                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| [useBoard](/api/rx-plugin-board-vue/functions/useBoard.md) | 看板领域桥：Vue ref + 动作集合。组件卸载（或作用域释放）时自动清理订阅。 |

## References

### BoardView \{#boardview\}

Renames and re-exports [BoardShell](/api/rx-plugin-board-vue/variables/BoardShell.md)
