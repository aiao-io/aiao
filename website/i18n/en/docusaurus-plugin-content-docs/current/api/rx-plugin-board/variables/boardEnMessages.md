# boardEnMessages

```ts
const boardEnMessages: object;
```

Defined in: [rx-plugin-board/src/i18n/messages.ts:264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/i18n/messages.ts#L264)

看板英文目录；`satisfies` 保证与中文目录键集合完全一致。
值不使用 ASCII 单引号（ICU 引号字符），避免与消息格式控制符冲突。

## Type Declaration

#### common.cancel \{#commoncancel\}

```ts
"common.cancel": string = 'Cancel';
```

#### common.close \{#commonclose\}

```ts
"common.close": string = 'Close';
```

#### common.confirmDelete \{#commonconfirmdelete\}

```ts
"common.confirmDelete": string = 'Confirm delete';
```

#### common.delete \{#commondelete\}

```ts
"common.delete": string = 'Delete';
```

#### common.deleteTask \{#commondeletetask\}

```ts
"common.deleteTask": string = 'Delete task';
```

#### common.edit \{#commonedit\}

```ts
"common.edit": string = 'Edit';
```

#### common.keyboardShortcuts \{#commonkeyboardshortcuts\}

```ts
"common.keyboardShortcuts": string = 'Keyboard shortcuts';
```

#### common.newBoard \{#commonnewboard\}

```ts
"common.newBoard": string = 'New board';
```

#### common.save \{#commonsave\}

```ts
"common.save": string = 'Save';
```

#### shell.bar.brand \{#shellbarbrand\}

```ts
"shell.bar.brand": string = 'Task board';
```

#### shell.bar.fileLabel \{#shellbarfilelabel\}

```ts
"shell.bar.fileLabel": string = 'Choose backup file';
```

#### shell.bar.resetDemo \{#shellbarresetdemo\}

```ts
"shell.bar.resetDemo": string = 'Reset to demo data';
```

#### shell.bar.restore \{#shellbarrestore\}

```ts
"shell.bar.restore": string = 'Restore from backup…';
```

#### shell.confirm.resetLabel \{#shellconfirmresetlabel\}

```ts
"shell.confirm.resetLabel": string = 'Reset';
```

#### shell.confirm.resetMessage \{#shellconfirmresetmessage\}

```ts
"shell.confirm.resetMessage": string = 'Demo data will be loaded into a new database and the demo board opened; the current board stays in its database.';
```

#### shell.confirm.resetTitle \{#shellconfirmresettitle\}

```ts
"shell.confirm.resetTitle": string = 'Reset to demo data';
```

#### shell.confirm.restoreLabel \{#shellconfirmrestorelabel\}

```ts
"shell.confirm.restoreLabel": string = 'Restore';
```

#### shell.confirm.restoreMessage \{#shellconfirmrestoremessage\}

```ts
"shell.confirm.restoreMessage": string = 'The board in the backup will be opened after restoring; the current board stays untouched.';
```

#### shell.confirm.restoreTitle \{#shellconfirmrestoretitle\}

```ts
"shell.confirm.restoreTitle": string = 'Restore from backup';
```

#### shell.error.adapterUnsupported \{#shellerroradapterunsupported\}

```ts
"shell.error.adapterUnsupported": string = 'Adapter {adapter} does not support backup and restore (backup / restore / dropStorage required)';
```

#### shell.error.busy \{#shellerrorbusy\}

```ts
"shell.error.busy": string = 'Another page is preparing or restoring the board; please retry later';
```

#### shell.error.cleanupFailed \{#shellerrorcleanupfailed\}

```ts
"shell.error.cleanupFailed": string = 'Failed to clean up the restore target: {message}; reload the page to retry cleanup';
```

#### shell.error.disconnectFailed \{#shellerrordisconnectfailed\}

```ts
"shell.error.disconnectFailed": string = 'Failed to release the board connection';
```

#### shell.error.newBoardCleanupFailed \{#shellerrornewboardcleanupfailed\}

```ts
"shell.error.newBoardCleanupFailed": string = 'Failed to clean up the new board: {message}';
```

#### shell.error.noOpenBoard \{#shellerrornoopenboard\}

```ts
"shell.error.noOpenBoard": string = 'No board is currently open';
```

#### shell.error.noSeed \{#shellerrornoseed\}

```ts
"shell.error.noSeed": string = 'The host did not provide demo data';
```

#### shell.error.prefixed \{#shellerrorprefixed\}

```ts
"shell.error.prefixed": string = '{prefix}: {message}';
```

#### shell.error.readBackFailed \{#shellerrorreadbackfailed\}

```ts
"shell.error.readBackFailed": string = 'Restore read-back failed: {message}';
```

#### shell.error.restoreDisconnectFailed \{#shellerrorrestoredisconnectfailed\}

```ts
"shell.error.restoreDisconnectFailed": string = 'Failed to disconnect the restore target';
```

#### shell.error.seedOnlyNew \{#shellerrorseedonlynew\}

```ts
"shell.error.seedOnlyNew": string = 'Demo data can only be loaded into a new database';
```

#### shell.error.targetGone \{#shellerrortargetgone\}

```ts
"shell.error.targetGone": string = 'The restore target storage no longer exists';
```

#### shell.loading \{#shellloading\}

```ts
"shell.loading": string = 'Preparing board data…';
```

#### shell.restoring.status \{#shellrestoringstatus\}

```ts
"shell.restoring.status": string = 'Restoring: all write entries are paused.';
```

#### shell.restoring.switching \{#shellrestoringswitching\}

```ts
"shell.restoring.switching": string = 'Opening the restored board…';
```

#### shell.startup.ariaLabel \{#shellstartuparialabel\}

```ts
"shell.startup.ariaLabel": string = 'Choose how to start';
```

#### shell.startup.emptyDesc \{#shellstartupemptydesc\}

```ts
"shell.startup.emptyDesc": string = 'Create boards, columns and tasks from scratch';
```

#### shell.startup.emptyTitle \{#shellstartupemptytitle\}

```ts
"shell.startup.emptyTitle": string = 'Start with an empty board';
```

#### shell.startup.eyebrow \{#shellstartupeyebrow\}

```ts
"shell.startup.eyebrow": string = 'AiaoRX local-first board';
```

#### shell.startup.fileLabel \{#shellstartupfilelabel\}

```ts
"shell.startup.fileLabel": string = 'Choose backup file';
```

#### shell.startup.heading \{#shellstartupheading\}

```ts
"shell.startup.heading": string = 'Task board';
```

#### shell.startup.hint \{#shellstartuphint\}

```ts
"shell.startup.hint": string = 'Choose how to start; nothing is connected or created before you choose.';
```

#### shell.startup.restoreDesc \{#shellstartuprestoredesc\}

```ts
"shell.startup.restoreDesc": string = 'Choose a .rx backup file, restore it into a new database and open it';
```

#### shell.startup.restoreTitle \{#shellstartuprestoretitle\}

```ts
"shell.startup.restoreTitle": string = 'Restore from backup';
```

#### shell.startup.seedDesc \{#shellstartupseeddesc\}

```ts
"shell.startup.seedDesc": string = 'Load a demo board into a new database and try drag and drop, filtering, keyboard and undo';
```

#### shell.startup.seedTitle \{#shellstartupseedtitle\}

```ts
"shell.startup.seedTitle": string = 'Load demo data';
```

#### view.banner.closeNotice \{#viewbannerclosenotice\}

```ts
"view.banner.closeNotice": string = 'Close notice';
```

#### view.banner.loading \{#viewbannerloading\}

```ts
"view.banner.loading": string = 'Reading board data…';
```

#### view.banner.readError \{#viewbannerreaderror\}

```ts
"view.banner.readError": string = 'Failed to read board data: {message}';
```

#### view.banner.restoring \{#viewbannerrestoring\}

```ts
"view.banner.restoring": string = 'Restoring in progress: browsing is available, write entries are paused.';
```

#### view.banner.retry \{#viewbannerretry\}

```ts
"view.banner.retry": string = 'Retry';
```

#### view.boardMenu.deleteBoard \{#viewboardmenudeleteboard\}

```ts
"view.boardMenu.deleteBoard": string = 'Delete board';
```

#### view.boardMenu.exportBackup \{#viewboardmenuexportbackup\}

```ts
"view.boardMenu.exportBackup": string = 'Export backup';
```

#### view.column.add \{#viewcolumnadd\}

```ts
"view.column.add": string = 'Add column';
```

#### view.column.addTask \{#viewcolumnaddtask\}

```ts
"view.column.addTask": string = 'Add a task to {title}';
```

#### view.column.ariaLabel \{#viewcolumnarialabel\}

```ts
"view.column.ariaLabel": string = 'Column: {title}';
```

#### view.column.count \{#viewcolumncount\}

```ts
"view.column.count": string = '{count} tasks';
```

#### view.column.countFiltered \{#viewcolumncountfiltered\}

```ts
"view.column.countFiltered": string = '{visible} of {total} tasks after filtering';
```

#### view.column.empty.filtered \{#viewcolumnemptyfiltered\}

```ts
"view.column.empty.filtered": string = 'No tasks match the filter';
```

#### view.column.empty.plain \{#viewcolumnemptyplain\}

```ts
"view.column.empty.plain": string = 'No tasks yet';
```

#### view.column.menu \{#viewcolumnmenu\}

```ts
"view.column.menu": string = 'Column actions: {title}';
```

#### view.column.namePlaceholder \{#viewcolumnnameplaceholder\}

```ts
"view.column.namePlaceholder": string = 'Column name, e.g. In review';
```

#### view.column.newTitle \{#viewcolumnnewtitle\}

```ts
"view.column.newTitle": string = 'New column title';
```

#### view.column.overdue \{#viewcolumnoverdue\}

```ts
"view.column.overdue": string = '{count} overdue';
```

#### view.column.titleEditor \{#viewcolumntitleeditor\}

```ts
"view.column.titleEditor": string = 'Column title';
```

#### view.columnMenu.delete \{#viewcolumnmenudelete\}

```ts
"view.columnMenu.delete": string = 'Delete column';
```

#### view.columnMenu.group \{#viewcolumnmenugroup\}

```ts
"view.columnMenu.group": string = 'Column';
```

#### view.columnMenu.leftmost \{#viewcolumnmenuleftmost\}

```ts
"view.columnMenu.leftmost": string = 'Already the leftmost column';
```

#### view.columnMenu.moveLeft \{#viewcolumnmenumoveleft\}

```ts
"view.columnMenu.moveLeft": string = 'Move left';
```

#### view.columnMenu.moveRight \{#viewcolumnmenumoveright\}

```ts
"view.columnMenu.moveRight": string = 'Move right';
```

#### view.columnMenu.position \{#viewcolumnmenuposition\}

```ts
"view.columnMenu.position": string = 'Position';
```

#### view.columnMenu.rename \{#viewcolumnmenurename\}

```ts
"view.columnMenu.rename": string = 'Rename';
```

#### view.columnMenu.rightmost \{#viewcolumnmenurightmost\}

```ts
"view.columnMenu.rightmost": string = 'Already the rightmost column';
```

#### view.columnMenu.sortDue \{#viewcolumnmenusortdue\}

```ts
"view.columnMenu.sortDue": string = 'By due date';
```

#### view.columnMenu.sortGroup \{#viewcolumnmenusortgroup\}

```ts
"view.columnMenu.sortGroup": string = 'Sort this column (once)';
```

#### view.columnMenu.sortGroupLabel \{#viewcolumnmenusortgrouplabel\}

```ts
"view.columnMenu.sortGroupLabel": string = 'Sort this column';
```

#### view.columnMenu.sortTitle \{#viewcolumnmenusorttitle\}

```ts
"view.columnMenu.sortTitle": string = 'By title';
```

#### view.detail.ariaLabel \{#viewdetailarialabel\}

```ts
"view.detail.ariaLabel": string = 'Task details: {title}';
```

#### view.detail.clearDue \{#viewdetailcleardue\}

```ts
"view.detail.clearDue": string = 'Clear due date';
```

#### view.detail.close \{#viewdetailclose\}

```ts
"view.detail.close": string = 'Close details';
```

#### view.detail.column \{#viewdetailcolumn\}

```ts
"view.detail.column": string = 'Column';
```

#### view.detail.description \{#viewdetaildescription\}

```ts
"view.detail.description": string = 'Description';
```

#### view.detail.descriptionPlaceholder \{#viewdetaildescriptionplaceholder\}

```ts
"view.detail.descriptionPlaceholder": string = 'Add context, acceptance criteria or links…';
```

#### view.detail.due \{#viewdetaildue\}

```ts
"view.detail.due": string = 'Due date';
```

#### view.detail.fields \{#viewdetailfields\}

```ts
"view.detail.fields": string = 'Fields';
```

#### view.detail.labels \{#viewdetaillabels\}

```ts
"view.detail.labels": string = 'Labels';
```

#### view.detail.noLabels \{#viewdetailnolabels\}

```ts
"view.detail.noLabels": string = 'No labels';
```

#### view.detail.saveHint \{#viewdetailsavehint\}

```ts
"view.detail.saveHint": string = 'Blur or ⌘Enter saves, Esc reverts; every save can be undone.';
```

#### view.detail.statusSaved \{#viewdetailstatussaved\}

```ts
"view.detail.statusSaved": string = 'Saved';
```

#### view.detail.statusSaving \{#viewdetailstatussaving\}

```ts
"view.detail.statusSaving": string = 'Saving…';
```

#### view.detail.title \{#viewdetailtitle\}

```ts
"view.detail.title": string = 'Title';
```

#### view.dialog.boardName \{#viewdialogboardname\}

```ts
"view.dialog.boardName": string = 'Board name';
```

#### view.dialog.boardNamePlaceholder \{#viewdialogboardnameplaceholder\}

```ts
"view.dialog.boardNamePlaceholder": string = 'e.g. 2026 Q4 release plan';
```

#### view.dialog.color \{#viewdialogcolor\}

```ts
"view.dialog.color": string = 'Color';
```

#### view.dialog.confirmBoardDelete \{#viewdialogconfirmboarddelete\}

```ts
"view.dialog.confirmBoardDelete": string = 'Delete board “{title}”?';
```

#### view.dialog.confirmBoardImpact \{#viewdialogconfirmboardimpact\}

```ts
"view.dialog.confirmBoardImpact": string = '{columns} columns, {tasks} tasks, {labels} label definitions and {taskLabels} task-label links will be deleted.';
```

#### view.dialog.confirmColumnDelete \{#viewdialogconfirmcolumndelete\}

```ts
"view.dialog.confirmColumnDelete": string = 'Delete column “{title}”?';
```

#### view.dialog.confirmColumnImpact1 \{#viewdialogconfirmcolumnimpact1\}

```ts
"view.dialog.confirmColumnImpact1": string = 'The {count} tasks inside will be deleted too;';
```

#### view.dialog.confirmColumnImpact2 \{#viewdialogconfirmcolumnimpact2\}

```ts
"view.dialog.confirmColumnImpact2": string = '{count} task-label links are removed with them; board-level label definitions are kept.';
```

#### view.dialog.confirmLabelDelete \{#viewdialogconfirmlabeldelete\}

```ts
"view.dialog.confirmLabelDelete": string = 'Delete label “{name}”?';
```

#### view.dialog.confirmTaskDelete \{#viewdialogconfirmtaskdelete\}

```ts
"view.dialog.confirmTaskDelete": string = 'Delete task “{title}”?';
```

#### view.dialog.confirmTaskImpact \{#viewdialogconfirmtaskimpact\}

```ts
"view.dialog.confirmTaskImpact": string = 'This also removes {count} task-label links.';
```

#### view.dialog.create \{#viewdialogcreate\}

```ts
"view.dialog.create": string = 'Create';
```

#### view.dialog.customColor \{#viewdialogcustomcolor\}

```ts
"view.dialog.customColor": string = 'Custom';
```

#### view.dialog.customColorLabel \{#viewdialogcustomcolorlabel\}

```ts
"view.dialog.customColorLabel": string = 'Custom color (#rrggbb)';
```

#### view.dialog.deleteLabel \{#viewdialogdeletelabel\}

```ts
"view.dialog.deleteLabel": string = 'Delete label {name}';
```

#### view.dialog.deleteLabelTitle \{#viewdialogdeletelabeltitle\}

```ts
"view.dialog.deleteLabelTitle": string = 'Delete label';
```

#### view.dialog.deleteUndoHint \{#viewdialogdeleteundohint\}

```ts
"view.dialog.deleteUndoHint": string = 'You can restore with Undo after deletion (this session only).';
```

#### view.dialog.editLabel \{#viewdialogeditlabel\}

```ts
"view.dialog.editLabel": string = 'Edit label {name}';
```

#### view.dialog.editLabelTitle \{#viewdialogeditlabeltitle\}

```ts
"view.dialog.editLabelTitle": string = 'Edit label';
```

#### view.dialog.labelImpact \{#viewdialoglabelimpact\}

```ts
"view.dialog.labelImpact": string = 'This removes the label from {count} tasks.';
```

#### view.dialog.labelPreview \{#viewdialoglabelpreview\}

```ts
"view.dialog.labelPreview": string = 'Label preview';
```

#### view.dialog.labelsTitle \{#viewdialoglabelstitle\}

```ts
"view.dialog.labelsTitle": string = 'Labels';
```

#### view.dialog.name \{#viewdialogname\}

```ts
"view.dialog.name": string = 'Name';
```

#### view.dialog.newLabelTitle \{#viewdialognewlabeltitle\}

```ts
"view.dialog.newLabelTitle": string = 'New label';
```

#### view.dialog.noLabels \{#viewdialognolabels\}

```ts
"view.dialog.noLabels": string = 'This board has no labels yet.';
```

#### view.due.overdue \{#viewdueoverdue\}

```ts
"view.due.overdue": string = 'Overdue {date}';
```

#### view.due.today \{#viewduetoday\}

```ts
"view.due.today": string = 'Due today {date}';
```

#### view.empty.description \{#viewemptydescription\}

```ts
"view.empty.description": string = 'A board organizes tasks into columns; data stays in your local browser and can be exported as a backup anytime.';
```

#### view.empty.noBoards \{#viewemptynoboards\}

```ts
"view.empty.noBoards": string = 'No boards yet';
```

#### view.empty.selectBoard \{#viewemptyselectboard\}

```ts
"view.empty.selectBoard": string = 'Choose a board';
```

#### view.header.addDescription \{#viewheaderadddescription\}

```ts
"view.header.addDescription": string = 'Add a description';
```

#### view.header.boardDescription \{#viewheaderboarddescription\}

```ts
"view.header.boardDescription": string = 'Board description';
```

#### view.header.boardMenu \{#viewheaderboardmenu\}

```ts
"view.header.boardMenu": string = 'Board actions';
```

#### view.header.boardTitle \{#viewheaderboardtitle\}

```ts
"view.header.boardTitle": string = 'Board title';
```

#### view.header.editDescription \{#viewheadereditdescription\}

```ts
"view.header.editDescription": string = 'Edit board description';
```

#### view.header.labels \{#viewheaderlabels\}

```ts
"view.header.labels": string = 'Labels';
```

#### view.header.renameBoard \{#viewheaderrenameboard\}

```ts
"view.header.renameBoard": string = 'Rename board: {title}';
```

#### view.header.restoring \{#viewheaderrestoring\}

```ts
"view.header.restoring": string = 'Restoring';
```

#### view.header.search \{#viewheadersearch\}

```ts
"view.header.search": string = 'Search';
```

#### view.header.searchTitle \{#viewheadersearchtitle\}

```ts
"view.header.searchTitle": string = 'Search tasks (⌘K)';
```

#### view.header.selectBoard \{#viewheaderselectboard\}

```ts
"view.header.selectBoard": string = 'Choose board';
```

#### view.label.color.blue \{#viewlabelcolorblue\}

```ts
"view.label.color.blue": string = 'Blue';
```

#### view.label.color.gray \{#viewlabelcolorgray\}

```ts
"view.label.color.gray": string = 'Gray';
```

#### view.label.color.green \{#viewlabelcolorgreen\}

```ts
"view.label.color.green": string = 'Green';
```

#### view.label.color.orange \{#viewlabelcolororange\}

```ts
"view.label.color.orange": string = 'Orange';
```

#### view.label.color.pink \{#viewlabelcolorpink\}

```ts
"view.label.color.pink": string = 'Pink';
```

#### view.label.color.purple \{#viewlabelcolorpurple\}

```ts
"view.label.color.purple": string = 'Purple';
```

#### view.label.color.red \{#viewlabelcolorred\}

```ts
"view.label.color.red": string = 'Red';
```

#### view.label.color.yellow \{#viewlabelcoloryellow\}

```ts
"view.label.color.yellow": string = 'Yellow';
```

#### view.picker.chooseLabels \{#viewpickerchooselabels\}

```ts
"view.picker.chooseLabels": string = 'Choose labels';
```

#### view.picker.createLabel \{#viewpickercreatelabel\}

```ts
"view.picker.createLabel": string = 'Create label “{name}”';
```

#### view.picker.empty \{#viewpickerempty\}

```ts
"view.picker.empty": string = 'No matching options';
```

#### view.picker.filter \{#viewpickerfilter\}

```ts
"view.picker.filter": string = 'Filter options';
```

#### view.picker.moveToColumn \{#viewpickermovetocolumn\}

```ts
"view.picker.moveToColumn": string = 'Move to column';
```

#### view.redo.label \{#viewredolabel\}

```ts
"view.redo.label": string = 'Redo';
```

#### view.redo.title \{#viewredotitle\}

```ts
"view.redo.title": string = 'Redo (⇧⌘Z)';
```

#### view.search.empty \{#viewsearchempty\}

```ts
"view.search.empty": string = 'No matches';
```

#### view.search.loading \{#viewsearchloading\}

```ts
"view.search.loading": string = 'Searching…';
```

#### view.search.more \{#viewsearchmore\}

```ts
"view.search.more": string = 'Load more';
```

#### view.search.placeholder \{#viewsearchplaceholder\}

```ts
"view.search.placeholder": string = 'Full-text search in titles and descriptions';
```

#### view.search.queryFailed \{#viewsearchqueryfailed\}

```ts
"view.search.queryFailed": string = 'The search query failed';
```

#### view.search.title \{#viewsearchtitle\}

```ts
"view.search.title": string = 'Search tasks in the current board';
```

#### view.search.unavailableAdapter \{#viewsearchunavailableadapter\}

```ts
"view.search.unavailableAdapter": string = 'The current adapter does not support search';
```

#### view.search.unavailablePlugin \{#viewsearchunavailableplugin\}

```ts
"view.search.unavailablePlugin": string = 'The search plugin is not installed';
```

#### view.shortcuts.group.cards \{#viewshortcutsgroupcards\}

```ts
"view.shortcuts.group.cards": string = 'Cards';
```

#### view.shortcuts.group.editing \{#viewshortcutsgroupediting\}

```ts
"view.shortcuts.group.editing": string = 'Editing';
```

#### view.shortcuts.group.navigation \{#viewshortcutsgroupnavigation\}

```ts
"view.shortcuts.group.navigation": string = 'Navigation';
```

#### view.shortcuts.item.closeEsc \{#viewshortcutsitemcloseesc\}

```ts
"view.shortcuts.item.closeEsc": string = 'Close menu / dialog / details';
```

#### view.shortcuts.item.delete \{#viewshortcutsitemdelete\}

```ts
"view.shortcuts.item.delete": string = 'Delete';
```

#### view.shortcuts.item.editTitle \{#viewshortcutsitemedittitle\}

```ts
"view.shortcuts.item.editTitle": string = 'Edit title';
```

#### view.shortcuts.item.firstLastCard \{#viewshortcutsitemfirstlastcard\}

```ts
"view.shortcuts.item.firstLastCard": string = 'First / last card in this column';
```

#### view.shortcuts.item.focusFilter \{#viewshortcutsitemfocusfilter\}

```ts
"view.shortcuts.item.focusFilter": string = 'Focus filter';
```

#### view.shortcuts.item.moreActions \{#viewshortcutsitemmoreactions\}

```ts
"view.shortcuts.item.moreActions": string = 'More actions';
```

#### view.shortcuts.item.moveAdjacent \{#viewshortcutsitemmoveadjacent\}

```ts
"view.shortcuts.item.moveAdjacent": string = 'Move to adjacent column';
```

#### view.shortcuts.item.moveBetweenCards \{#viewshortcutsitemmovebetweencards\}

```ts
"view.shortcuts.item.moveBetweenCards": string = 'Move between cards';
```

#### view.shortcuts.item.moveUpDown \{#viewshortcutsitemmoveupdown\}

```ts
"view.shortcuts.item.moveUpDown": string = 'Move up / down';
```

#### view.shortcuts.item.openDetail \{#viewshortcutsitemopendetail\}

```ts
"view.shortcuts.item.openDetail": string = 'Open details';
```

#### view.shortcuts.item.redo \{#viewshortcutsitemredo\}

```ts
"view.shortcuts.item.redo": string = 'Redo';
```

#### view.shortcuts.item.searchTasks \{#viewshortcutsitemsearchtasks\}

```ts
"view.shortcuts.item.searchTasks": string = 'Search tasks';
```

#### view.shortcuts.item.showShortcuts \{#viewshortcutsitemshowshortcuts\}

```ts
"view.shortcuts.item.showShortcuts": string = 'Show shortcuts';
```

#### view.shortcuts.item.undo \{#viewshortcutsitemundo\}

```ts
"view.shortcuts.item.undo": string = 'Undo';
```

#### view.task.add \{#viewtaskadd\}

```ts
"view.task.add": string = 'Add';
```

#### view.task.addTask \{#viewtaskaddtask\}

```ts
"view.task.addTask": string = 'Add task';
```

#### view.task.ariaLabel \{#viewtaskarialabel\}

```ts
"view.task.ariaLabel": string = 'Task: {title}';
```

#### view.task.createPlaceholder \{#viewtaskcreateplaceholder\}

```ts
"view.task.createPlaceholder": string = 'Type a title and press Enter to create';
```

#### view.task.filterByLabel \{#viewtaskfilterbylabel\}

```ts
"view.task.filterByLabel": string = 'Filter by this label';
```

#### view.task.menu \{#viewtaskmenu\}

```ts
"view.task.menu": string = 'Task actions: {title}';
```

#### view.task.newTitle \{#viewtasknewtitle\}

```ts
"view.task.newTitle": string = 'New task title';
```

#### view.task.saveTitle \{#viewtasksavetitle\}

```ts
"view.task.saveTitle": string = 'Save title';
```

#### view.task.titleEditor \{#viewtasktitleeditor\}

```ts
"view.task.titleEditor": string = 'Task title';
```

#### view.taskMenu.editTitle \{#viewtaskmenuedittitle\}

```ts
"view.taskMenu.editTitle": string = 'Edit title';
```

#### view.taskMenu.moveDown \{#viewtaskmenumovedown\}

```ts
"view.taskMenu.moveDown": string = 'Move down';
```

#### view.taskMenu.moveToColumn \{#viewtaskmenumovetocolumn\}

```ts
"view.taskMenu.moveToColumn": string = 'Move to column…';
```

#### view.taskMenu.moveUp \{#viewtaskmenumoveup\}

```ts
"view.taskMenu.moveUp": string = 'Move up';
```

#### view.taskMenu.open \{#viewtaskmenuopen\}

```ts
"view.taskMenu.open": string = 'Open details';
```

#### view.toast.backupGenerated \{#viewtoastbackupgenerated\}

```ts
"view.toast.backupGenerated": string = 'Backup generated';
```

#### view.toast.backupHosted \{#viewtoastbackuphosted\}

```ts
"view.toast.backupHosted": string = 'Backup export is wired by the host (US-537)';
```

#### view.toast.deletedBoard \{#viewtoastdeletedboard\}

```ts
"view.toast.deletedBoard": string = 'Deleted board “{title}”';
```

#### view.toast.deletedColumn \{#viewtoastdeletedcolumn\}

```ts
"view.toast.deletedColumn": string = 'Deleted column “{title}”';
```

#### view.toast.deletedLabel \{#viewtoastdeletedlabel\}

```ts
"view.toast.deletedLabel": string = 'Deleted label “{name}”';
```

#### view.toast.deletedTask \{#viewtoastdeletedtask\}

```ts
"view.toast.deletedTask": string = 'Deleted task “{title}”';
```

#### view.toast.movedToColumn \{#viewtoastmovedtocolumn\}

```ts
"view.toast.movedToColumn": string = 'Moved to “{column}”';
```

#### view.toast.sortedBy \{#viewtoastsortedby\}

```ts
"view.toast.sortedBy": string = 'Sorted by {field} in “{column}”';
```

#### view.toast.sortedNoChange \{#viewtoastsortednochange\}

```ts
"view.toast.sortedNoChange": string = 'Already in the target order, no change';
```

#### view.toolbar.clearFilter \{#viewtoolbarclearfilter\}

```ts
"view.toolbar.clearFilter": string = 'Clear filter';
```

#### view.toolbar.count \{#viewtoolbarcount\}

```ts
"view.toolbar.count": string = '{count} items';
```

#### view.toolbar.filter \{#viewtoolbarfilter\}

```ts
"view.toolbar.filter": string = 'Filter tasks';
```

#### view.toolbar.filterPlaceholder \{#viewtoolbarfilterplaceholder\}

```ts
"view.toolbar.filterPlaceholder": string = 'Filter by keyword or field, e.g. label:core due:overdue';
```

#### view.toolbar.suggestions \{#viewtoolbarsuggestions\}

```ts
"view.toolbar.suggestions": string = 'Filter suggestions';
```

#### view.undo.label \{#viewundolabel\}

```ts
"view.undo.label": string = 'Undo';
```

#### view.undo.title \{#viewundotitle\}

```ts
"view.undo.title": string = 'Undo (⌘Z)';
```
