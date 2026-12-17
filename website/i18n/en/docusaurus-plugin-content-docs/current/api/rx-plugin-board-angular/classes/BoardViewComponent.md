# BoardViewComponent

Defined in: [rx-plugin-board-angular/src/board-view.ts:196](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L196)

看板视图组件（看板 v2，GitHub Projects 风格）：页头 + 筛选条 + 列 / 卡片 + 叠加详情侧栏 +
根层菜单 / 选择器 + 模态对话框 + 带撤销的操作提示。

## Remarks

动作收进上下文菜单、就地编辑即改即存（每次改动一个可撤销事务）、一个选择器与一套筛选语法走天下。
三端只采集指针 / 键盘事件，落点、键盘目标、筛选与弹层定位都调用核心包同一份纯函数；
全部写入口经 [useBoard](/api/rx-plugin-board-angular/functions/useBoard.md) 的领域动作（恢复中写门禁与校验在服务层复核，不靠隐藏按钮）。
样式来自 `@aiao/rx-plugin-board/board.css`，经本包 `./board-view.css` 子路径交付（与 React / Vue 绑定同名），
宿主在全局样式中引入（如 `angular.json` 的 `styles`）。

## Implements

- `OnInit`
- `OnDestroy`

## Constructors

### Constructor

```ts
new BoardViewComponent(): BoardViewComponent;
```

#### Returns

`BoardViewComponent`

## Properties

### activeSuggestion \{#activesuggestion\}

```ts
protected readonly activeSuggestion: WritableSignal<number>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:279](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L279)

---

### activeSuggestionId \{#activesuggestionid\}

```ts
protected readonly activeSuggestionId: Signal<string | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L352)

---

### addColumnTitle \{#addcolumntitle\}

```ts
protected readonly addColumnTitle: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L260)

---

### addingColumn \{#addingcolumn\}

```ts
protected readonly addingColumn: WritableSignal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:259](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L259)

---

### addTaskColumnId \{#addtaskcolumnid\}

```ts
protected readonly addTaskColumnId: WritableSignal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:256](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L256)

---

### addTaskTitle \{#addtasktitle\}

```ts
protected readonly addTaskTitle: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:257](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L257)

---

### board \{#board\}

```ts
protected readonly board: WritableSignal<UseBoardReturn | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:220](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L220)

---

### boardArea \{#boardarea\}

```ts
protected readonly boardArea: Signal<ElementRef<HTMLElement> | undefined>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L221)

---

### boardComposerTitle \{#boardcomposertitle\}

```ts
protected readonly boardComposerTitle: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:261](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L261)

---

### boardDescriptionDraft \{#boarddescriptiondraft\}

```ts
protected readonly boardDescriptionDraft: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:251](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L251)

---

### boardTitleDraft \{#boardtitledraft\}

```ts
protected readonly boardTitleDraft: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L249)

---

### canCreateLabelFromPicker \{#cancreatelabelfrompicker\}

```ts
protected readonly canCreateLabelFromPicker: Signal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:387](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L387)

---

### columnTitleDraft \{#columntitledraft\}

```ts
protected readonly columnTitleDraft: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:253](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L253)

---

### creatingTask \{#creatingtask\}

```ts
protected readonly creatingTask: WritableSignal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:258](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L258)

---

### detailBase \{#detailbase\}

```ts
protected readonly detailBase: WritableSignal<TaskDraftSnapshot | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:267](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L267)

---

### detailDescription \{#detaildescription\}

```ts
protected readonly detailDescription: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L269)

---

### detailDescriptionId \{#detaildescriptionid\}

```ts
protected readonly detailDescriptionId: string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:230](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L230)

---

### detailDueId \{#detaildueid\}

```ts
protected readonly detailDueId: string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L231)

---

### detailLabels \{#detaillabels\}

```ts
protected readonly detailLabels: Signal<BoardLabel[]>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:365](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L365)

---

### detailStatus \{#detailstatus\}

```ts
protected readonly detailStatus: WritableSignal<string | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:270](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L270)

---

### detailTaskId \{#detailtaskid\}

```ts
protected readonly detailTaskId: WritableSignal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:266](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L266)

---

### detailTitle \{#detailtitle\}

```ts
protected readonly detailTitle: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:268](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L268)

---

### dialog \{#dialog\}

```ts
protected readonly dialog: WritableSignal<DialogState | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:226](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L226)

---

### dialogTitleId \{#dialogtitleid\}

```ts
protected readonly dialogTitleId: string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L229)

---

### dragging \{#dragging\}

```ts
protected readonly dragging: WritableSignal<
  | {
  id: string;
  kind: "column" | "task";
}
  | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:239](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L239)

---

### dropTarget \{#droptarget\}

```ts
protected readonly dropTarget: WritableSignal<
  | {
  columnId: `${string}-${string}-${string}-${string}-${string}`;
  kind: "task";
  mode: "before" | "after";
  taskId: `${string}-${string}-${string}-${string}-${string}`;
}
  | {
  columnId: `${string}-${string}-${string}-${string}-${string}`;
  kind: "task-end";
}
  | {
  columnId: `${string}-${string}-${string}-${string}-${string}`;
  kind: "column";
  mode: "before" | "after";
}
  | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L240)

---

### editingBoardDescription \{#editingboarddescription\}

```ts
protected readonly editingBoardDescription: WritableSignal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L250)

---

### editingBoardTitle \{#editingboardtitle\}

```ts
protected readonly editingBoardTitle: WritableSignal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:248](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L248)

---

### editingColumnId \{#editingcolumnid\}

```ts
protected readonly editingColumnId: WritableSignal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:252](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L252)

---

### editingTaskId \{#editingtaskid\}

```ts
protected readonly editingTaskId: WritableSignal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:254](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L254)

---

### exportBackup \{#exportbackup\}

```ts
readonly exportBackup: InputSignal<(() => void | Promise<void>) | undefined>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:406](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L406)

备份导出回调（US-537 编排由宿主接线；缺省展示占位提示）。
与 React / Vue 的 `onExportBackup` 是同一个回调：名字随各框架的属性绑定习惯（US-539 技术笔记允许的端差异）。

---

### filter \{#filter\}

```ts
protected readonly filter: Signal<BoardFilter>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:306](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L306)

---

### filterActive \{#filteractive\}

```ts
protected readonly filterActive: Signal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:307](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L307)

---

### filterFocused \{#filterfocused\}

```ts
protected readonly filterFocused: WritableSignal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:278](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L278)

---

### filterQuery \{#filterquery\}

```ts
protected readonly filterQuery: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:277](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L277)

---

### focusedTaskId \{#focusedtaskid\}

```ts
protected readonly focusedTaskId: WritableSignal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:282](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L282)

---

### labelColors \{#labelcolors\}

```ts
protected readonly labelColors: readonly object[] = BOARD_LABEL_COLORS;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:232](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L232)

---

### labelEditor \{#labeleditor\}

```ts
protected readonly labelEditor: WritableSignal<LabelEditorState | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:262](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L262)

---

### notice \{#notice\}

```ts
protected readonly notice: WritableSignal<string | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:223](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L223)

---

### pickerActive \{#pickeractive\}

```ts
protected readonly pickerActive: WritableSignal<number>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:274](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L274)

---

### pickerOptions \{#pickeroptions\}

```ts
protected readonly pickerOptions: Signal<readonly PickerOption[]>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:372](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L372)

---

### pickerQuery \{#pickerquery\}

```ts
protected readonly pickerQuery: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:273](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L273)

---

### popover \{#popover\}

```ts
protected readonly popover: WritableSignal<PopoverState | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:225](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L225)

---

### rovingTaskId \{#rovingtaskid\}

```ts
protected readonly rovingTaskId: Signal<`${string}-${string}-${string}-${string}-${string}`>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:359](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L359)

漫游 tabindex：上次聚焦的可见卡片，否则第一张可见卡片。

---

### rx \{#rx\}

```ts
readonly rx: InputSignal<AiaoRx>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:401](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L401)

已连接的看板 AiaoRx 实例（实体含 board 命名空间五实体，需历史插件）。

---

### searchErrorText \{#searcherrortext\}

```ts
protected readonly searchErrorText: WritableSignal<string | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:289](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L289)

---

### searchHasMore \{#searchhasmore\}

```ts
protected readonly searchHasMore: WritableSignal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:288](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L288)

---

### searchHighlightId \{#searchhighlightid\}

```ts
protected readonly searchHighlightId: WritableSignal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:290](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L290)

---

### searchQuery \{#searchquery\}

```ts
protected readonly searchQuery: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:285](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L285)

---

### searchResults \{#searchresults\}

```ts
protected readonly searchResults: WritableSignal<readonly SearchResult[]>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:287](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L287)

---

### searchState \{#searchstate\}

```ts
protected readonly searchState: WritableSignal<"error" | "loading" | "idle" | "success" | "empty">;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:286](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L286)

---

### shortcutGroups \{#shortcutgroups\}

```ts
protected readonly shortcutGroups: readonly [{
  items: readonly [{
     keys: readonly ["↑", "↓", "←", "→"];
     labelKey: "view.shortcuts.item.moveBetweenCards";
   }, {
     keys: readonly ["Home", "End"];
     labelKey: "view.shortcuts.item.firstLastCard";
   }, {
     keys: readonly ["/"];
     labelKey: "view.shortcuts.item.focusFilter";
   }, {
     keys: readonly ["⌘/Ctrl", "K"];
     labelKey: "view.shortcuts.item.searchTasks";
   }, {
     keys: readonly ["?"];
     labelKey: "view.shortcuts.item.showShortcuts";
  }];
  titleKey: "view.shortcuts.group.navigation";
}, {
  items: readonly [{
     keys: readonly ["Enter"];
     labelKey: "view.shortcuts.item.openDetail";
   }, {
     keys: readonly ["F2"];
     labelKey: "view.shortcuts.item.editTitle";
   }, {
     keys: readonly ["⌥", "↑", "↓"];
     labelKey: "view.shortcuts.item.moveUpDown";
   }, {
     keys: readonly ["⌥", "←", "→"];
     labelKey: "view.shortcuts.item.moveAdjacent";
   }, {
     keys: readonly ["Del"];
     labelKey: "view.shortcuts.item.delete";
   }, {
     keys: readonly ["⇧", "F10"];
     labelKey: "view.shortcuts.item.moreActions";
  }];
  titleKey: "view.shortcuts.group.cards";
}, {
  items: readonly [{
     keys: readonly ["⌘/Ctrl", "Z"];
     labelKey: "view.shortcuts.item.undo";
   }, {
     keys: readonly ["⇧", "⌘/Ctrl", "Z"];
     labelKey: "view.shortcuts.item.redo";
   }, {
     keys: readonly ["Esc"];
     labelKey: "view.shortcuts.item.closeEsc";
  }];
  titleKey: "view.shortcuts.group.editing";
}] = SHORTCUT_GROUPS;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L233)

---

### sortingColumnId \{#sortingcolumnid\}

```ts
protected readonly sortingColumnId: WritableSignal<`${string}-${string}-${string}-${string}-${string}` | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L263)

---

### suggestionListId \{#suggestionlistid\}

```ts
protected readonly suggestionListId: string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:228](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L228)

---

### suggestions \{#suggestions\}

```ts
protected readonly suggestions: Signal<BoardFilterSuggestion[]>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:339](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L339)

---

### suggestionsOpen \{#suggestionsopen\}

```ts
protected readonly suggestionsOpen: Signal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:348](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L348)

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string = boardT;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L236)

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

---

### taskMap \{#taskmap\}

```ts
protected readonly taskMap: Signal<Map<`${string}-${string}-${string}-${string}-${string}`, Task[]>>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:297](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L297)

---

### taskTitleDraft \{#tasktitledraft\}

```ts
protected readonly taskTitleDraft: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:255](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L255)

---

### toast \{#toast\}

```ts
protected readonly toast: WritableSignal<
  | {
  message: string;
  undoable: boolean;
}
  | null>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L224)

---

### today \{#today\}

```ts
protected readonly today: WritableSignal<string>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:222](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L222)

---

### visibleCount \{#visiblecount\}

```ts
protected readonly visibleCount: Signal<number>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:335](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L335)

---

### visibleTaskMap \{#visibletaskmap\}

```ts
protected readonly visibleTaskMap: Signal<Map<`${string}-${string}-${string}-${string}-${string}`, readonly Task[]>>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L309)

---

### writeLocked \{#writelocked\}

```ts
protected readonly writeLocked: Signal<boolean>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:292](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L292)

## Accessors

### boardRef \{#boardref\}

#### Get Signature

```ts
get protected boardRef(): UseBoardReturn;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:394](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L394)

##### Returns

[`UseBoardReturn`](/api/rx-plugin-board-angular/interfaces/UseBoardReturn.md)

## Methods

### applySuggestion() \{#applysuggestion\}

```ts
protected applySuggestion(query): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:697](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L697)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `query`   | `string` |

#### Returns

`void`

---

### cancelAddColumn() \{#canceladdcolumn\}

```ts
protected cancelAddColumn(event?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:795](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L795)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event?`  | `Event` |

#### Returns

`void`

---

### cancelAddTask() \{#canceladdtask\}

```ts
protected cancelAddTask(event?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:807](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L807)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event?`  | `Event` |

#### Returns

`void`

---

### cancelBoardTitle() \{#cancelboardtitle\}

```ts
protected cancelBoardTitle(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:591](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L591)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### cancelColumnTitle() \{#cancelcolumntitle\}

```ts
protected cancelColumnTitle(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:735](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L735)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### cancelLabelEditor() \{#cancellabeleditor\}

```ts
protected cancelLabelEditor(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1087](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1087)

#### Returns

`void`

---

### cancelTaskTitle() \{#canceltasktitle\}

```ts
protected cancelTaskTitle(event?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:850](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L850)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event?`  | `Event` |

#### Returns

`void`

---

### canMoveTask() \{#canmovetask\}

```ts
protected canMoveTask(task, direction): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:547](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L547)

#### Parameters

| Parameter   | Type                                                                            |
| ----------- | ------------------------------------------------------------------------------- |
| `task`      | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md)                       |
| `direction` | [`BoardMoveDirection`](/api/rx-plugin-board/type-aliases/BoardMoveDirection.md) |

#### Returns

`boolean`

---

### choosePickerOption() \{#choosepickeroption\}

```ts
protected choosePickerOption(optionId): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:981](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L981)

#### Parameters

| Parameter  | Type                                                      |
| ---------- | --------------------------------------------------------- |
| `optionId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;`void`&gt;

---

### clearDragFeedback() \{#cleardragfeedback\}

```ts
protected clearDragFeedback(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1173)

#### Returns

`void`

---

### clearFilter() \{#clearfilter\}

```ts
protected clearFilter(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:702](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L702)

#### Returns

`void`

---

### closeDetail() \{#closedetail\}

```ts
protected closeDetail(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:899](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L899)

#### Returns

`void`

---

### closeDialog() \{#closedialog\}

```ts
protected closeDialog(restoreFocus?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1022](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1022)

#### Parameters

| Parameter       | Type      | Default value |
| --------------- | --------- | ------------- |
| `restoreFocus?` | `boolean` | `true`        |

#### Returns

`void`

---

### closePopover() \{#closepopover\}

```ts
protected closePopover(restoreFocus?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1282](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1282)

#### Parameters

| Parameter       | Type      | Default value |
| --------------- | --------- | ------------- |
| `restoreFocus?` | `boolean` | `true`        |

#### Returns

`void`

---

### columnById() \{#columnbyid\}

```ts
protected columnById(columnId): Column | undefined;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:494](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L494)

#### Parameters

| Parameter  | Type                                                                |
| ---------- | ------------------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` `` \| `null` |

#### Returns

[`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) \| `undefined`

---

### columnTitleOf() \{#columntitleof\}

```ts
protected columnTitleOf(columnId): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:506](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L506)

#### Parameters

| Parameter  | Type                                                                |
| ---------- | ------------------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` `` \| `null` |

#### Returns

`string`

---

### commitAddColumn() \{#commitaddcolumn\}

```ts
protected commitAddColumn(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:786](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L786)

#### Returns

`Promise`&lt;`void`&gt;

---

### commitAddTask() \{#commitaddtask\}

```ts
protected commitAddTask(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:815](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L815)

列底建任务（GitHub 同款）：回车即建，输入框保持打开以便连续录入。

#### Returns

`Promise`&lt;`void`&gt;

---

### commitBoardDescription() \{#commitboarddescription\}

```ts
protected commitBoardDescription(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:602](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L602)

#### Returns

`Promise`&lt;`void`&gt;

---

### commitBoardTitle() \{#commitboardtitle\}

```ts
protected commitBoardTitle(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:581](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L581)

#### Returns

`Promise`&lt;`void`&gt;

---

### commitColumnTitle() \{#commitcolumntitle\}

```ts
protected commitColumnTitle(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:725](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L725)

#### Returns

`Promise`&lt;`void`&gt;

---

### commitDetailDescription() \{#commitdetaildescription\}

```ts
protected commitDetailDescription(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:918](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L918)

#### Returns

`Promise`&lt;`void`&gt;

---

### commitDetailDue() \{#commitdetaildue\}

```ts
protected commitDetailDue(value): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:932](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L932)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### commitDetailTitle() \{#commitdetailtitle\}

```ts
protected commitDetailTitle(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:908](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L908)

#### Returns

`Promise`&lt;`void`&gt;

---

### commitTaskTitle() \{#committasktitle\}

```ts
protected commitTaskTitle(task): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:842](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L842)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### confirmBoardDelete() \{#confirmboarddelete\}

```ts
protected confirmBoardDelete(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:641](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L641)

#### Returns

`Promise`&lt;`void`&gt;

---

### confirmColumnDelete() \{#confirmcolumndelete\}

```ts
protected confirmColumnDelete(column): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:774](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L774)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### confirmTaskDelete() \{#confirmtaskdelete\}

```ts
protected confirmTaskDelete(task): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:870](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L870)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### countLabel() \{#countlabel\}

```ts
protected countLabel(column): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:472](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L472)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`string`

---

### createLabelFromPicker() \{#createlabelfrompicker\}

```ts
protected createLabelFromPicker(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:996](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L996)

#### Returns

`Promise`&lt;`void`&gt;

---

### deleteDetailTask() \{#deletedetailtask\}

```ts
protected deleteDetailTask(event): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:953](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L953)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`Promise`&lt;`void`&gt;

---

### deleteLabel() \{#deletelabel\}

```ts
protected deleteLabel(label): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1098](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1098)

#### Parameters

| Parameter | Type                                                                  |
| --------- | --------------------------------------------------------------------- |
| `label`   | [`BoardLabel`](/api/rx-plugin-board-angular/interfaces/BoardLabel.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### dueStatusOf() \{#duestatusof\}

```ts
protected dueStatusOf(dueDate): DueStatus | null;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:483](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L483)

#### Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `dueDate` | `string` \| `null` |

#### Returns

[`DueStatus`](/api/rx-plugin-board/type-aliases/DueStatus.md) \| `null`

---

### dueText() \{#duetext\}

```ts
protected dueText(dueDate): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:487](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L487)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `dueDate` | `string` |

#### Returns

`string`

---

### executeConfirmedDelete() \{#executeconfirmeddelete\}

```ts
protected executeConfirmedDelete(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1037](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1037)

#### Returns

`Promise`&lt;`void`&gt;

---

### inputValue() \{#inputvalue\}

```ts
protected inputValue(event): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:451](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L451)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`string`

---

### isColumnDropAfter() \{#iscolumndropafter\}

```ts
protected isColumnDropAfter(column): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1203)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`boolean`

---

### isColumnDropBefore() \{#iscolumndropbefore\}

```ts
protected isColumnDropBefore(column): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1198)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`boolean`

---

### isDraggingColumn() \{#isdraggingcolumn\}

```ts
protected isDraggingColumn(column): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1212)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`boolean`

---

### isDraggingTask() \{#isdraggingtask\}

```ts
protected isDraggingTask(task): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1208)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`boolean`

---

### isDropAfter() \{#isdropafter\}

```ts
protected isDropAfter(task): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1183](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1183)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`boolean`

---

### isDropBefore() \{#isdropbefore\}

```ts
protected isDropBefore(task): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1178)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`boolean`

---

### isDropColumn() \{#isdropcolumn\}

```ts
protected isDropColumn(column): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1193](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1193)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`boolean`

---

### isDropEnd() \{#isdropend\}

```ts
protected isDropEnd(column): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1188)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`boolean`

---

### isFirstColumn() \{#isfirstcolumn\}

```ts
protected isFirstColumn(column): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:510](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L510)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`boolean`

---

### isLabelFiltered() \{#islabelfiltered\}

```ts
protected isLabelFiltered(name): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:523](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L523)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`boolean`

---

### isLastColumn() \{#islastcolumn\}

```ts
protected isLastColumn(column): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:514](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L514)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`boolean`

---

### isPopoverFor() \{#ispopoverfor\}

```ts
protected isPopoverFor(kind, targetId): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:518](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L518)

#### Parameters

| Parameter  | Type                                                      |
| ---------- | --------------------------------------------------------- |
| `kind`     | `BoardPopoverKind`                                        |
| `targetId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`boolean`

---

### isValidColor() \{#isvalidcolor\}

```ts
protected isValidColor(color): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:538](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L538)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `color`   | `string` |

#### Returns

`boolean`

---

### labelsOf() \{#labelsof\}

```ts
protected labelsOf(taskId): readonly BoardLabel[];
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:460](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L460)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

readonly [`BoardLabel`](/api/rx-plugin-board-angular/interfaces/BoardLabel.md)[]

---

### labelTextColor() \{#labeltextcolor\}

```ts
protected labelTextColor(color): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:456](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L456)

标签文字色（对比度，US-539 AC#6）。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `color`   | `string` |

#### Returns

`string`

---

### moveColumnBy() \{#movecolumnby\}

```ts
protected moveColumnBy(columnId, direction): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:760](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L760)

#### Parameters

| Parameter   | Type                                                      |
| ----------- | --------------------------------------------------------- |
| `columnId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `direction` | `-1` \| `1`                                               |

#### Returns

`Promise`&lt;`void`&gt;

---

### moveTaskBy() \{#movetaskby\}

```ts
protected moveTaskBy(task, direction): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:863](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L863)

#### Parameters

| Parameter   | Type                                                                            |
| ----------- | ------------------------------------------------------------------------------- |
| `task`      | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md)                       |
| `direction` | [`BoardMoveDirection`](/api/rx-plugin-board/type-aliases/BoardMoveDirection.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:435](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L435)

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

Defined in: [rx-plugin-board-angular/src/board-view.ts:408](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L408)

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

### onBackdropMousedown() \{#onbackdropmousedown\}

```ts
protected onBackdropMousedown(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1033](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1033)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |

#### Returns

`void`

---

### onBoardDescriptionKeydown() \{#onboarddescriptionkeydown\}

```ts
protected onBoardDescriptionKeydown(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:611](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L611)

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |

#### Returns

`void`

---

### onBoardSelectionChange() \{#onboardselectionchange\}

```ts
protected onBoardSelectionChange(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:553](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L553)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### onCardKeydown() \{#oncardkeydown\}

```ts
protected onCardKeydown(event, task): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:876](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L876)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `event`   | `KeyboardEvent`                                           |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`void`

---

### onColumnDragOver() \{#oncolumndragover\}

```ts
protected onColumnDragOver(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1138)

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `event`   | `DragEvent` |

#### Returns

`void`

---

### onColumnDragStart() \{#oncolumndragstart\}

```ts
protected onColumnDragStart(event, column): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1132)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `event`   | `DragEvent`                                                   |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`void`

---

### onColumnDrop() \{#oncolumndrop\}

```ts
protected onColumnDrop(event): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1163)

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `event`   | `DragEvent` |

#### Returns

`Promise`&lt;`void`&gt;

---

### onDetailDescriptionKeydown() \{#ondetaildescriptionkeydown\}

```ts
protected onDetailDescriptionKeydown(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:925](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L925)

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |

#### Returns

`void`

---

### onExportBackup() \{#onexportbackup\}

```ts
protected onExportBackup(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:628](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L628)

#### Returns

`Promise`&lt;`void`&gt;

---

### onFilterInput() \{#onfilterinput\}

```ts
protected onFilterInput(value): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:665](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L665)

输入即筛；补全默认高亮第一项，回车直接采纳（GitHub 筛选条同款）。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`void`

---

### onFilterKeydown() \{#onfilterkeydown\}

```ts
protected onFilterKeydown(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:671](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L671)

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |

#### Returns

`void`

---

### onPickerInput() \{#onpickerinput\}

```ts
protected onPickerInput(value): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:961](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L961)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`void`

---

### onPickerKeydown() \{#onpickerkeydown\}

```ts
protected onPickerKeydown(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:966](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L966)

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |

#### Returns

`void`

---

### onPopoverKeydown() \{#onpopoverkeydown\}

```ts
protected onPopoverKeydown(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1005](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1005)

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |

#### Returns

`void`

---

### onSearchInput() \{#onsearchinput\}

```ts
protected onSearchInput(value): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1219)

输入变化：空查询销毁句柄退出搜索态；否则复用同一句柄。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`void`

---

### onSearchMore() \{#onsearchmore\}

```ts
protected onSearchMore(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1243](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1243)

#### Returns

`void`

---

### onSearchResultClick() \{#onsearchresultclick\}

```ts
protected onSearchResultClick(result): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1249)

点结果：关闭对话框、滚动到目标卡片、聚焦并短暂高亮（更新中不可点）。

#### Parameters

| Parameter | Type                                                              |
| --------- | ----------------------------------------------------------------- |
| `result`  | [`SearchResult`](/api/rx-plugin-board/interfaces/SearchResult.md) |

#### Returns

`void`

---

### onTaskDragOver() \{#ontaskdragover\}

```ts
protected onTaskDragOver(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1111)

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `event`   | `DragEvent` |

#### Returns

`void`

---

### onTaskDragStart() \{#ontaskdragstart\}

```ts
protected onTaskDragStart(event, task): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1105)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `event`   | `DragEvent`                                               |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`void`

---

### onTaskDrop() \{#ontaskdrop\}

```ts
protected onTaskDrop(event): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1150)

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `event`   | `DragEvent` |

#### Returns

`Promise`&lt;`void`&gt;

---

### openAddColumn() \{#openaddcolumn\}

```ts
protected openAddColumn(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:780](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L780)

#### Returns

`void`

---

### openAddTask() \{#openaddtask\}

```ts
protected openAddTask(columnId): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:800](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L800)

#### Parameters

| Parameter  | Type                                                      |
| ---------- | --------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`void`

---

### openBoardComposer() \{#openboardcomposer\}

```ts
protected openBoardComposer(event?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:559](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L559)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event?`  | `Event` |

#### Returns

`void`

---

### openBoardMenu() \{#openboardmenu\}

```ts
protected openBoardMenu(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:619](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L619)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### openColumnMenu() \{#opencolumnmenu\}

```ts
protected openColumnMenu(event, column): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:714](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L714)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `event`   | `Event`                                                       |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`void`

---

### openDetail() \{#opendetail\}

```ts
protected openDetail(taskId): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:884](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L884)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;`void`&gt;

---

### openDetailColumnPicker() \{#opendetailcolumnpicker\}

```ts
protected openDetailColumnPicker(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:939](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L939)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### openDetailLabelPicker() \{#opendetaillabelpicker\}

```ts
protected openDetailLabelPicker(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:945](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L945)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### openLabels() \{#openlabels\}

```ts
protected openLabels(event?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1013](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1013)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event?`  | `Event` |

#### Returns

`void`

---

### openMovePicker() \{#openmovepicker\}

```ts
protected openMovePicker(task): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:857](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L857)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`void`

---

### openSearch() \{#opensearch\}

```ts
protected openSearch(event?): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1018](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1018)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event?`  | `Event` |

#### Returns

`void`

---

### openShortcuts() \{#openshortcuts\}

```ts
protected openShortcuts(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:623](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L623)

#### Returns

`void`

---

### openTaskMenu() \{#opentaskmenu\}

```ts
protected openTaskMenu(event, task): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:831](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L831)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `event`   | `Event`                                                   |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`void`

---

### overdueCount() \{#overduecount\}

```ts
protected overdueCount(column): number;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:479](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L479)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

`number`

---

### popoverLabel() \{#popoverlabel\}

```ts
protected popoverLabel(pop): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:527](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L527)

#### Parameters

| Parameter | Type           |
| --------- | -------------- |
| `pop`     | `PopoverState` |

#### Returns

`string`

---

### previewColor() \{#previewcolor\}

```ts
protected previewColor(color): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:543](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L543)

预览色：输入未完成时沿用灰色，不把非法色交给对比度计算。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `color`   | `string` |

#### Returns

`string`

---

### redo() \{#redo\}

```ts
protected redo(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:653](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L653)

#### Returns

`Promise`&lt;`void`&gt;

---

### revertDetailTitle() \{#revertdetailtitle\}

```ts
protected revertDetailTitle(event): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:914](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L914)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`

---

### sameColor() \{#samecolor\}

```ts
protected sameColor(a, b): boolean;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:534](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L534)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `a`       | `string` |
| `b`       | `string` |

#### Returns

`boolean`

---

### saveLabelEditor() \{#savelabeleditor\}

```ts
protected saveLabelEditor(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1091](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1091)

#### Returns

`Promise`&lt;`void`&gt;

---

### searchColumnTitle() \{#searchcolumntitle\}

```ts
protected searchColumnTitle(result): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1263)

#### Parameters

| Parameter | Type                                                              |
| --------- | ----------------------------------------------------------------- |
| `result`  | [`SearchResult`](/api/rx-plugin-board/interfaces/SearchResult.md) |

#### Returns

`string`

---

### searchResultTitle() \{#searchresulttitle\}

```ts
protected searchResultTitle(result): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1267](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1267)

#### Parameters

| Parameter | Type                                                              |
| --------- | ----------------------------------------------------------------- |
| `result`  | [`SearchResult`](/api/rx-plugin-board/interfaces/SearchResult.md) |

#### Returns

`string`

---

### searchUnavailableText() \{#searchunavailabletext\}

```ts
protected searchUnavailableText(reason): string;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1271)

#### Parameters

| Parameter | Type                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `reason`  | \| [`BoardSearchUnavailableReason`](/api/rx-plugin-board-angular/type-aliases/BoardSearchUnavailableReason.md) \| `null` |

#### Returns

`string`

---

### sortColumnBy() \{#sortcolumnby\}

```ts
protected sortColumnBy(columnId, mode): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:740](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L740)

#### Parameters

| Parameter  | Type                                                      |
| ---------- | --------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `mode`     | `"dueDate"` \| `"title"`                                  |

#### Returns

`Promise`&lt;`void`&gt;

---

### startBoardDescription() \{#startboarddescription\}

```ts
protected startBoardDescription(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:596](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L596)

#### Returns

`void`

---

### startBoardTitle() \{#startboardtitle\}

```ts
protected startBoardTitle(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:575](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L575)

#### Returns

`void`

---

### startColumnTitle() \{#startcolumntitle\}

```ts
protected startColumnTitle(columnId): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:718](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L718)

#### Parameters

| Parameter  | Type                                                      |
| ---------- | --------------------------------------------------------- |
| `columnId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`void`

---

### startCreateLabel() \{#startcreatelabel\}

```ts
protected startCreateLabel(): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1072](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1072)

#### Returns

`void`

---

### startEditLabel() \{#starteditlabel\}

```ts
protected startEditLabel(label): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1077](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1077)

#### Parameters

| Parameter | Type                                                                  |
| --------- | --------------------------------------------------------------------- |
| `label`   | [`BoardLabel`](/api/rx-plugin-board-angular/interfaces/BoardLabel.md) |

#### Returns

`void`

---

### startTaskTitle() \{#starttasktitle\}

```ts
protected startTaskTitle(task): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:835](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L835)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `task`    | [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) |

#### Returns

`void`

---

### submitBoardComposer() \{#submitboardcomposer\}

```ts
protected submitBoardComposer(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:565](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L565)

建板后切到新板；建板落库期间用户已自己切过板则尊重用户的选择。

#### Returns

`Promise`&lt;`void`&gt;

---

### taskById() \{#taskbyid\}

```ts
protected taskById(taskId): Task | undefined;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:500](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L500)

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `taskId`  | `` `${string}-${string}-${string}-${string}-${string}` `` \| `null` |

#### Returns

[`Task`](/api/rx-plugin-board-angular/interfaces/Task.md) \| `undefined`

---

### tasksOf() \{#tasksof\}

```ts
protected tasksOf(column): readonly Task[];
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:464](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L464)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

readonly [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md)[]

---

### toggleLabelFilter() \{#togglelabelfilter\}

```ts
protected toggleLabelFilter(name): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:707](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L707)

点击卡片上的标签即筛选（再次点击取消）。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`void`

---

### undo() \{#undo\}

```ts
protected undo(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:649](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L649)

#### Returns

`Promise`&lt;`void`&gt;

---

### undoFromToast() \{#undofromtoast\}

```ts
protected undoFromToast(): Promise<void>;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:657](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L657)

#### Returns

`Promise`&lt;`void`&gt;

---

### updateLabelEditor() \{#updatelabeleditor\}

```ts
protected updateLabelEditor(patch): void;
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:1082](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L1082)

#### Parameters

| Parameter | Type                                |
| --------- | ----------------------------------- |
| `patch`   | `Partial`&lt;`LabelEditorState`&gt; |

#### Returns

`void`

---

### visibleTasksOf() \{#visibletasksof\}

```ts
protected visibleTasksOf(column): readonly Task[];
```

Defined in: [rx-plugin-board-angular/src/board-view.ts:468](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/board-view.ts#L468)

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `column`  | [`Column`](/api/rx-plugin-board-angular/interfaces/Column.md) |

#### Returns

readonly [`Task`](/api/rx-plugin-board-angular/interfaces/Task.md)[]
