# BoardShellComponent

Defined in: [rx-plugin-board-angular/src/board-shell.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L40)

看板外壳组件（`<board-shell>`，US-537 / US-539 AC#4 / #5）：启动选择（新建空看板 / 装载演示数据 / 从备份恢复）、
准备中与恢复中、工具栏（重置为演示数据 / 从备份恢复）与应用内确认，看板阶段嵌入 [BoardViewComponent](/api/rx-plugin-board-angular/classes/BoardViewComponent.md)。

## Remarks

编排全部在核心包 `BoardShellController`（活动位置、恢复到新库名后整页重载读回、跨页面恢复中与切库重载），
组件只渲染其状态并转发用户动作。与 React / Vue 的 `BoardShell` 同功能同 DOM 契约（类名 + data-testid）。
`options` 只在初始化时读取一次；样式随 `./board-view.css` 子路径交付。

## Implements

- `OnInit`
- `OnDestroy`

## Constructors

### Constructor

```ts
new BoardShellComponent(): BoardShellComponent;
```

#### Returns

`BoardShellComponent`

## Properties

### confirmTitleId \{#confirmtitleid\}

```ts
protected readonly confirmTitleId: string;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L52)

---

### options \{#options\}

```ts
readonly options: InputSignal<BoardShellOptions>;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L58)

宿主配置：实例工厂、本地适配器名、可选的演示数据（初始化时读取一次）。

---

### state \{#state\}

```ts
protected readonly state: WritableSignal<
  | BoardShellState
  | null>;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L51)

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string = boardT;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L55)

看板文案翻译（board 命名空间；测试 vi.mock `./board-i18n.js` 注入固定语言运行时）。

绑定 board 命名空间的翻译函数：组件与模板直接用 `boardT('key')` / `boardT('key', { title })`。

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Description                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `key`     | \| `"common.cancel"` \| `"common.save"` \| `"common.edit"` \| `"common.delete"` \| `"common.close"` \| `"common.newBoard"` \| `"common.keyboardShortcuts"` \| `"common.deleteTask"` \| `"common.confirmDelete"` \| `"shell.startup.ariaLabel"` \| `"shell.startup.eyebrow"` \| `"shell.startup.heading"` \| `"shell.startup.hint"` \| `"shell.startup.emptyTitle"` \| `"shell.startup.emptyDesc"` \| `"shell.startup.seedTitle"` \| `"shell.startup.seedDesc"` \| `"shell.startup.restoreTitle"` \| `"shell.startup.restoreDesc"` \| `"shell.startup.fileLabel"` \| `"shell.loading"` \| `"shell.restoring.status"` \| `"shell.restoring.switching"` \| `"shell.bar.brand"` \| `"shell.bar.resetDemo"` \| `"shell.bar.restore"` \| `"shell.bar.fileLabel"` \| `"shell.confirm.resetTitle"` \| `"shell.confirm.resetMessage"` \| `"shell.confirm.resetLabel"` \| `"shell.confirm.restoreTitle"` \| `"shell.confirm.restoreMessage"` \| `"shell.confirm.restoreLabel"` \| `"shell.error.busy"` \| `"shell.error.prefixed"` \| `"shell.error.readBackFailed"` \| `"shell.error.cleanupFailed"` \| `"shell.error.targetGone"` \| `"shell.error.newBoardCleanupFailed"` \| `"shell.error.adapterUnsupported"` \| `"shell.error.disconnectFailed"` \| `"shell.error.restoreDisconnectFailed"` \| `"shell.error.noOpenBoard"` \| `"shell.error.noSeed"` \| `"shell.error.seedOnlyNew"` \| `"view.header.selectBoard"` \| `"view.header.boardTitle"` \| `"view.header.renameBoard"` \| `"view.header.boardDescription"` \| `"view.header.editDescription"` \| `"view.header.addDescription"` \| `"view.header.restoring"` \| `"view.header.search"` \| `"view.header.searchTitle"` \| `"view.header.labels"` \| `"view.header.boardMenu"` \| `"view.boardMenu.exportBackup"` \| `"view.boardMenu.deleteBoard"` \| `"view.undo.label"` \| `"view.undo.title"` \| `"view.redo.label"` \| `"view.redo.title"` \| `"view.toolbar.filter"` \| `"view.toolbar.filterPlaceholder"` \| `"view.toolbar.suggestions"` \| `"view.toolbar.clearFilter"` \| `"view.toolbar.count"` \| `"view.banner.loading"` \| `"view.banner.readError"` \| `"view.banner.retry"` \| `"view.banner.restoring"` \| `"view.banner.closeNotice"` \| `"view.column.ariaLabel"` \| `"view.column.titleEditor"` \| `"view.column.overdue"` \| `"view.column.menu"` \| `"view.column.addTask"` \| `"view.column.empty.filtered"` \| `"view.column.empty.plain"` \| `"view.column.newTitle"` \| `"view.column.namePlaceholder"` \| `"view.column.add"` \| `"view.column.count"` \| `"view.column.countFiltered"` \| `"view.columnMenu.group"` \| `"view.columnMenu.rename"` \| `"view.columnMenu.delete"` \| `"view.columnMenu.sortGroup"` \| `"view.columnMenu.sortGroupLabel"` \| `"view.columnMenu.sortDue"` \| `"view.columnMenu.sortTitle"` \| `"view.columnMenu.position"` \| `"view.columnMenu.moveLeft"` \| `"view.columnMenu.leftmost"` \| `"view.columnMenu.moveRight"` \| `"view.columnMenu.rightmost"` \| `"view.task.ariaLabel"` \| `"view.task.titleEditor"` \| `"view.task.saveTitle"` \| `"view.task.menu"` \| `"view.task.filterByLabel"` \| `"view.task.newTitle"` \| `"view.task.createPlaceholder"` \| `"view.task.add"` \| `"view.task.addTask"` \| `"view.taskMenu.open"` \| `"view.taskMenu.editTitle"` \| `"view.taskMenu.moveToColumn"` \| `"view.taskMenu.moveUp"` \| `"view.taskMenu.moveDown"` \| `"view.detail.ariaLabel"` \| `"view.detail.statusSaved"` \| `"view.detail.statusSaving"` \| `"view.detail.close"` \| `"view.detail.title"` \| `"view.detail.description"` \| `"view.detail.descriptionPlaceholder"` \| `"view.detail.saveHint"` \| `"view.detail.fields"` \| `"view.detail.column"` \| `"view.detail.labels"` \| `"view.detail.noLabels"` \| `"view.detail.due"` \| `"view.detail.clearDue"` \| `"view.picker.chooseLabels"` \| `"view.picker.moveToColumn"` \| `"view.picker.filter"` \| `"view.picker.empty"` \| `"view.picker.createLabel"` \| `"view.dialog.confirmTaskDelete"` \| `"view.dialog.confirmTaskImpact"` \| `"view.dialog.confirmColumnDelete"` \| `"view.dialog.confirmColumnImpact1"` \| `"view.dialog.confirmColumnImpact2"` \| `"view.dialog.confirmBoardDelete"` \| `"view.dialog.confirmBoardImpact"` \| `"view.dialog.deleteUndoHint"` \| `"view.dialog.deleteLabelTitle"` \| `"view.dialog.confirmLabelDelete"` \| `"view.dialog.labelImpact"` \| `"view.dialog.boardName"` \| `"view.dialog.boardNamePlaceholder"` \| `"view.dialog.create"` \| `"view.dialog.labelsTitle"` \| `"view.dialog.newLabelTitle"` \| `"view.dialog.editLabelTitle"` \| `"view.dialog.labelPreview"` \| `"view.dialog.name"` \| `"view.dialog.color"` \| `"view.dialog.customColor"` \| `"view.dialog.customColorLabel"` \| `"view.dialog.noLabels"` \| `"view.dialog.editLabel"` \| `"view.dialog.deleteLabel"` \| `"view.label.color.gray"` \| `"view.label.color.blue"` \| `"view.label.color.green"` \| `"view.label.color.yellow"` \| `"view.label.color.orange"` \| `"view.label.color.red"` \| `"view.label.color.pink"` \| `"view.label.color.purple"` \| `"view.search.title"` \| `"view.search.placeholder"` \| `"view.search.unavailablePlugin"` \| `"view.search.unavailableAdapter"` \| `"view.search.queryFailed"` \| `"view.search.loading"` \| `"view.search.empty"` \| `"view.search.more"` \| `"view.shortcuts.group.navigation"` \| `"view.shortcuts.group.cards"` \| `"view.shortcuts.group.editing"` \| `"view.shortcuts.item.moveBetweenCards"` \| `"view.shortcuts.item.firstLastCard"` \| `"view.shortcuts.item.focusFilter"` \| `"view.shortcuts.item.searchTasks"` \| `"view.shortcuts.item.showShortcuts"` \| `"view.shortcuts.item.openDetail"` \| `"view.shortcuts.item.editTitle"` \| `"view.shortcuts.item.moveUpDown"` \| `"view.shortcuts.item.moveAdjacent"` \| `"view.shortcuts.item.delete"` \| `"view.shortcuts.item.moreActions"` \| `"view.shortcuts.item.undo"` \| `"view.shortcuts.item.redo"` \| `"view.shortcuts.item.closeEsc"` \| `"view.toast.backupGenerated"` \| `"view.toast.backupHosted"` \| `"view.toast.movedToColumn"` \| `"view.toast.deletedTask"` \| `"view.toast.deletedColumn"` \| `"view.toast.deletedBoard"` \| `"view.toast.deletedLabel"` \| `"view.toast.sortedBy"` \| `"view.toast.sortedNoChange"` \| `"view.due.overdue"` \| `"view.due.today"` \| `"view.empty.noBoards"` \| `"view.empty.selectBoard"` \| `"view.empty.description"` | 看板文案目录键（[BoardMessageKey](/api/rx-plugin-board/type-aliases/BoardMessageKey.md)）。 |
| `params?` | `Record`&lt;`string`, `unknown`&gt;                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ICU 参数（如 `{ title }`、`{ count }`）。                                                   |

#### Returns

`string`

当前语言下的纯文本文案。

#### Remarks

`createBoardI18n` 建的运行时默认命名空间是 app，直接 `boardI18n.t('key')` 会渲染键本身；
这里固定传 [BOARD\_I18N\_NAMESPACE](/api/rx-plugin-board/variables/BOARD_I18N_NAMESPACE.md)。

## Methods

### downloadBackup() \{#downloadbackup\}

```ts
protected readonly downloadBackup(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L82)

看板视图的导出回调：归档完整生成后才交给浏览器下载。

#### Returns

`Promise`&lt;`void`&gt;

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L76)

A callback method that performs custom clean-up, invoked immediately
before a directive, pipe, or service instance is destroyed.

#### Returns

`void`

#### Implementation of

`OnDestroy.ngOnDestroy`

---

### ngOnInit() \{#ngoninit\}

```ts
ngOnInit(): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L60)

A callback method that is invoked immediately after the
default change detector has checked the directive's
data-bound properties for the first time,
and before any of the view or content children have been checked.
It is invoked only once when the directive is instantiated.

#### Returns

`void`

#### Implementation of

`OnInit.ngOnInit`

---

### onConfirmKeydown() \{#onconfirmkeydown\}

```ts
protected onConfirmKeydown(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L109)

确认对话框的键盘：Esc 取消；Tab 不离开对话框（WAI-ARIA 模态对话框）。

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |

#### Returns

`void`

---

### onRestoreFile() \{#onrestorefile\}

```ts
protected onRestoreFile(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L96)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### resetDemo() \{#resetdemo\}

```ts
protected resetDemo(): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L92)

#### Returns

`void`

---

### settleConfirm() \{#settleconfirm\}

```ts
protected settleConfirm(confirmed): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L104)

#### Parameters

| Parameter   | Type      |
| ----------- | --------- |
| `confirmed` | `boolean` |

#### Returns

`void`

---

### startEmpty() \{#startempty\}

```ts
protected startEmpty(): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L84)

#### Returns

`void`

---

### startSeed() \{#startseed\}

```ts
protected startSeed(): void;
```

Defined in: [rx-plugin-board-angular/src/board-shell.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-shell.ts#L88)

#### Returns

`void`
