# boardZhMessages

```ts
const boardZhMessages: object;
```

Defined in: [rx-plugin-board/src/i18n/messages.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/i18n/messages.ts#L13)

看板简体中文文案目录；键集合是 [BoardMessageKey](/api/rx-plugin-board/type-aliases/BoardMessageKey.md) 的唯一来源。

## Type Declaration

#### common.cancel \{#commoncancel\}

```ts
readonly "common.cancel": "取消" = '取消';
```

#### common.close \{#commonclose\}

```ts
readonly "common.close": "关闭" = '关闭';
```

#### common.confirmDelete \{#commonconfirmdelete\}

```ts
readonly "common.confirmDelete": "确认删除" = '确认删除';
```

#### common.delete \{#commondelete\}

```ts
readonly "common.delete": "删除" = '删除';
```

#### common.deleteTask \{#commondeletetask\}

```ts
readonly "common.deleteTask": "删除任务" = '删除任务';
```

#### common.edit \{#commonedit\}

```ts
readonly "common.edit": "编辑" = '编辑';
```

#### common.keyboardShortcuts \{#commonkeyboardshortcuts\}

```ts
readonly "common.keyboardShortcuts": "键盘快捷键" = '键盘快捷键';
```

#### common.newBoard \{#commonnewboard\}

```ts
readonly "common.newBoard": "新建看板" = '新建看板';
```

#### common.save \{#commonsave\}

```ts
readonly "common.save": "保存" = '保存';
```

#### shell.bar.brand \{#shellbarbrand\}

```ts
readonly "shell.bar.brand": "任务看板" = '任务看板';
```

#### shell.bar.fileLabel \{#shellbarfilelabel\}

```ts
readonly "shell.bar.fileLabel": "选择备份文件" = '选择备份文件';
```

#### shell.bar.resetDemo \{#shellbarresetdemo\}

```ts
readonly "shell.bar.resetDemo": "重置为演示数据" = '重置为演示数据';
```

#### shell.bar.restore \{#shellbarrestore\}

```ts
readonly "shell.bar.restore": "从备份恢复…" = '从备份恢复…';
```

#### shell.confirm.resetLabel \{#shellconfirmresetlabel\}

```ts
readonly "shell.confirm.resetLabel": "重置" = '重置';
```

#### shell.confirm.resetMessage \{#shellconfirmresetmessage\}

```ts
readonly "shell.confirm.resetMessage": "将在新库上装载演示数据，成功后打开演示看板；当前看板留在原库。" = '将在新库上装载演示数据，成功后打开演示看板；当前看板留在原库。';
```

#### shell.confirm.resetTitle \{#shellconfirmresettitle\}

```ts
readonly "shell.confirm.resetTitle": "重置为演示数据" = '重置为演示数据';
```

#### shell.confirm.restoreLabel \{#shellconfirmrestorelabel\}

```ts
readonly "shell.confirm.restoreLabel": "恢复" = '恢复';
```

#### shell.confirm.restoreMessage \{#shellconfirmrestoremessage\}

```ts
readonly "shell.confirm.restoreMessage": "恢复成功后将打开备份中的看板，当前看板原样保留。" = '恢复成功后将打开备份中的看板，当前看板原样保留。';
```

#### shell.confirm.restoreTitle \{#shellconfirmrestoretitle\}

```ts
readonly "shell.confirm.restoreTitle": "从备份恢复" = '从备份恢复';
```

#### shell.error.adapterUnsupported \{#shellerroradapterunsupported\}

```ts
readonly "shell.error.adapterUnsupported": "适配器 {adapter} 不支持备份与恢复（需要 backup / restore / dropStorage）" = '适配器 {adapter} 不支持备份与恢复（需要 backup / restore / dropStorage）';
```

#### shell.error.busy \{#shellerrorbusy\}

```ts
readonly "shell.error.busy": "另一页面正在准备或恢复看板，请稍后重试" = '另一页面正在准备或恢复看板，请稍后重试';
```

#### shell.error.cleanupFailed \{#shellerrorcleanupfailed\}

```ts
readonly "shell.error.cleanupFailed": "恢复目标清理失败：{message}，可重新打开页面重试清理" = '恢复目标清理失败：{message}，可重新打开页面重试清理';
```

#### shell.error.disconnectFailed \{#shellerrordisconnectfailed\}

```ts
readonly "shell.error.disconnectFailed": "看板连接释放失败" = '看板连接释放失败';
```

#### shell.error.newBoardCleanupFailed \{#shellerrornewboardcleanupfailed\}

```ts
readonly "shell.error.newBoardCleanupFailed": "新看板清理失败：{message}" = '新看板清理失败：{message}';
```

#### shell.error.noOpenBoard \{#shellerrornoopenboard\}

```ts
readonly "shell.error.noOpenBoard": "当前没有打开的看板" = '当前没有打开的看板';
```

#### shell.error.noSeed \{#shellerrornoseed\}

```ts
readonly "shell.error.noSeed": "宿主没有提供演示数据" = '宿主没有提供演示数据';
```

#### shell.error.prefixed \{#shellerrorprefixed\}

```ts
readonly "shell.error.prefixed": "{prefix}：{message}" = '{prefix}：{message}';
```

#### shell.error.readBackFailed \{#shellerrorreadbackfailed\}

```ts
readonly "shell.error.readBackFailed": "恢复读回失败：{message}" = '恢复读回失败：{message}';
```

#### shell.error.restoreDisconnectFailed \{#shellerrorrestoredisconnectfailed\}

```ts
readonly "shell.error.restoreDisconnectFailed": "恢复目标断开失败" = '恢复目标断开失败';
```

#### shell.error.seedOnlyNew \{#shellerrorseedonlynew\}

```ts
readonly "shell.error.seedOnlyNew": "演示数据只能装进新库" = '演示数据只能装进新库';
```

#### shell.error.targetGone \{#shellerrortargetgone\}

```ts
readonly "shell.error.targetGone": "恢复目标存储已不存在" = '恢复目标存储已不存在';
```

#### shell.loading \{#shellloading\}

```ts
readonly "shell.loading": "正在准备看板数据…" = '正在准备看板数据…';
```

#### shell.restoring.status \{#shellrestoringstatus\}

```ts
readonly "shell.restoring.status": "恢复中：全部写入口已暂停。" = '恢复中：全部写入口已暂停。';
```

#### shell.restoring.switching \{#shellrestoringswitching\}

```ts
readonly "shell.restoring.switching": "正在打开恢复的看板…" = '正在打开恢复的看板…';
```

#### shell.startup.ariaLabel \{#shellstartuparialabel\}

```ts
readonly "shell.startup.ariaLabel": "选择如何开始" = '选择如何开始';
```

#### shell.startup.emptyDesc \{#shellstartupemptydesc\}

```ts
readonly "shell.startup.emptyDesc": "从零开始建板、建列、建任务" = '从零开始建板、建列、建任务';
```

#### shell.startup.emptyTitle \{#shellstartupemptytitle\}

```ts
readonly "shell.startup.emptyTitle": "新建空看板" = '新建空看板';
```

#### shell.startup.eyebrow \{#shellstartupeyebrow\}

```ts
readonly "shell.startup.eyebrow": "AiaoRX 本地优先看板" = 'AiaoRX 本地优先看板';
```

#### shell.startup.fileLabel \{#shellstartupfilelabel\}

```ts
readonly "shell.startup.fileLabel": "选择备份文件" = '选择备份文件';
```

#### shell.startup.heading \{#shellstartupheading\}

```ts
readonly "shell.startup.heading": "任务看板" = '任务看板';
```

#### shell.startup.hint \{#shellstartuphint\}

```ts
readonly "shell.startup.hint": "选择如何开始；选择前不会连接或创建任何数据。" = '选择如何开始；选择前不会连接或创建任何数据。';
```

#### shell.startup.restoreDesc \{#shellstartuprestoredesc\}

```ts
readonly "shell.startup.restoreDesc": "选择 .rx 备份文件，恢复到新库后打开" = '选择 .rx 备份文件，恢复到新库后打开';
```

#### shell.startup.restoreTitle \{#shellstartuprestoretitle\}

```ts
readonly "shell.startup.restoreTitle": "从备份恢复" = '从备份恢复';
```

#### shell.startup.seedDesc \{#shellstartupseeddesc\}

```ts
readonly "shell.startup.seedDesc": "在新库里装一份演示看板，体验拖拽、筛选、键盘与撤销" = '在新库里装一份演示看板，体验拖拽、筛选、键盘与撤销';
```

#### shell.startup.seedTitle \{#shellstartupseedtitle\}

```ts
readonly "shell.startup.seedTitle": "装载演示数据" = '装载演示数据';
```

#### view.banner.closeNotice \{#viewbannerclosenotice\}

```ts
readonly "view.banner.closeNotice": "关闭提示" = '关闭提示';
```

#### view.banner.loading \{#viewbannerloading\}

```ts
readonly "view.banner.loading": "正在读取看板数据…" = '正在读取看板数据…';
```

#### view.banner.readError \{#viewbannerreaderror\}

```ts
readonly "view.banner.readError": "读取看板数据失败：{message}" = '读取看板数据失败：{message}';
```

#### view.banner.restoring \{#viewbannerrestoring\}

```ts
readonly "view.banner.restoring": "恢复进行中：浏览可用，写入口已暂停。" = '恢复进行中：浏览可用，写入口已暂停。';
```

#### view.banner.retry \{#viewbannerretry\}

```ts
readonly "view.banner.retry": "重试" = '重试';
```

#### view.boardMenu.deleteBoard \{#viewboardmenudeleteboard\}

```ts
readonly "view.boardMenu.deleteBoard": "删除看板" = '删除看板';
```

#### view.boardMenu.exportBackup \{#viewboardmenuexportbackup\}

```ts
readonly "view.boardMenu.exportBackup": "导出备份" = '导出备份';
```

#### view.column.add \{#viewcolumnadd\}

```ts
readonly "view.column.add": "添加列" = '添加列';
```

#### view.column.addTask \{#viewcolumnaddtask\}

```ts
readonly "view.column.addTask": "添加任务到 {title}" = '添加任务到 {title}';
```

#### view.column.ariaLabel \{#viewcolumnarialabel\}

```ts
readonly "view.column.ariaLabel": "列：{title}" = '列：{title}';
```

#### view.column.count \{#viewcolumncount\}

```ts
readonly "view.column.count": "{count} 个任务" = '{count} 个任务';
```

#### view.column.countFiltered \{#viewcolumncountfiltered\}

```ts
readonly "view.column.countFiltered": "筛选后 {visible} / 共 {total} 个任务" = '筛选后 {visible} / 共 {total} 个任务';
```

#### view.column.empty.filtered \{#viewcolumnemptyfiltered\}

```ts
readonly "view.column.empty.filtered": "没有匹配筛选的任务" = '没有匹配筛选的任务';
```

#### view.column.empty.plain \{#viewcolumnemptyplain\}

```ts
readonly "view.column.empty.plain": "暂无任务" = '暂无任务';
```

#### view.column.menu \{#viewcolumnmenu\}

```ts
readonly "view.column.menu": "列操作：{title}" = '列操作：{title}';
```

#### view.column.namePlaceholder \{#viewcolumnnameplaceholder\}

```ts
readonly "view.column.namePlaceholder": "列名，如 In review" = '列名，如 In review';
```

#### view.column.newTitle \{#viewcolumnnewtitle\}

```ts
readonly "view.column.newTitle": "新列标题" = '新列标题';
```

#### view.column.overdue \{#viewcolumnoverdue\}

```ts
readonly "view.column.overdue": "逾期 {count}" = '逾期 {count}';
```

#### view.column.titleEditor \{#viewcolumntitleeditor\}

```ts
readonly "view.column.titleEditor": "列标题" = '列标题';
```

#### view.columnMenu.delete \{#viewcolumnmenudelete\}

```ts
readonly "view.columnMenu.delete": "删除列" = '删除列';
```

#### view.columnMenu.group \{#viewcolumnmenugroup\}

```ts
readonly "view.columnMenu.group": "列" = '列';
```

#### view.columnMenu.leftmost \{#viewcolumnmenuleftmost\}

```ts
readonly "view.columnMenu.leftmost": "已是最左列" = '已是最左列';
```

#### view.columnMenu.moveLeft \{#viewcolumnmenumoveleft\}

```ts
readonly "view.columnMenu.moveLeft": "左移" = '左移';
```

#### view.columnMenu.moveRight \{#viewcolumnmenumoveright\}

```ts
readonly "view.columnMenu.moveRight": "右移" = '右移';
```

#### view.columnMenu.position \{#viewcolumnmenuposition\}

```ts
readonly "view.columnMenu.position": "位置" = '位置';
```

#### view.columnMenu.rename \{#viewcolumnmenurename\}

```ts
readonly "view.columnMenu.rename": "改名" = '改名';
```

#### view.columnMenu.rightmost \{#viewcolumnmenurightmost\}

```ts
readonly "view.columnMenu.rightmost": "已是最右列" = '已是最右列';
```

#### view.columnMenu.sortDue \{#viewcolumnmenusortdue\}

```ts
readonly "view.columnMenu.sortDue": "按截止日" = '按截止日';
```

#### view.columnMenu.sortGroup \{#viewcolumnmenusortgroup\}

```ts
readonly "view.columnMenu.sortGroup": "本列排序（一次性）" = '本列排序（一次性）';
```

#### view.columnMenu.sortGroupLabel \{#viewcolumnmenusortgrouplabel\}

```ts
readonly "view.columnMenu.sortGroupLabel": "本列排序" = '本列排序';
```

#### view.columnMenu.sortTitle \{#viewcolumnmenusorttitle\}

```ts
readonly "view.columnMenu.sortTitle": "按标题" = '按标题';
```

#### view.detail.ariaLabel \{#viewdetailarialabel\}

```ts
readonly "view.detail.ariaLabel": "任务详情：{title}" = '任务详情：{title}';
```

#### view.detail.clearDue \{#viewdetailcleardue\}

```ts
readonly "view.detail.clearDue": "清除截止日" = '清除截止日';
```

#### view.detail.close \{#viewdetailclose\}

```ts
readonly "view.detail.close": "关闭详情" = '关闭详情';
```

#### view.detail.column \{#viewdetailcolumn\}

```ts
readonly "view.detail.column": "所在列" = '所在列';
```

#### view.detail.description \{#viewdetaildescription\}

```ts
readonly "view.detail.description": "描述" = '描述';
```

#### view.detail.descriptionPlaceholder \{#viewdetaildescriptionplaceholder\}

```ts
readonly "view.detail.descriptionPlaceholder": "补充背景、验收标准或链接…" = '补充背景、验收标准或链接…';
```

#### view.detail.due \{#viewdetaildue\}

```ts
readonly "view.detail.due": "截止日" = '截止日';
```

#### view.detail.fields \{#viewdetailfields\}

```ts
readonly "view.detail.fields": "字段" = '字段';
```

#### view.detail.labels \{#viewdetaillabels\}

```ts
readonly "view.detail.labels": "标签" = '标签';
```

#### view.detail.noLabels \{#viewdetailnolabels\}

```ts
readonly "view.detail.noLabels": "无标签" = '无标签';
```

#### view.detail.saveHint \{#viewdetailsavehint\}

```ts
readonly "view.detail.saveHint": "失焦或 ⌘Enter 保存，Esc 还原；每次保存都可撤销。" = '失焦或 ⌘Enter 保存，Esc 还原；每次保存都可撤销。';
```

#### view.detail.statusSaved \{#viewdetailstatussaved\}

```ts
readonly "view.detail.statusSaved": "已保存" = '已保存';
```

#### view.detail.statusSaving \{#viewdetailstatussaving\}

```ts
readonly "view.detail.statusSaving": "保存中…" = '保存中…';
```

#### view.detail.title \{#viewdetailtitle\}

```ts
readonly "view.detail.title": "标题" = '标题';
```

#### view.dialog.boardName \{#viewdialogboardname\}

```ts
readonly "view.dialog.boardName": "看板名称" = '看板名称';
```

#### view.dialog.boardNamePlaceholder \{#viewdialogboardnameplaceholder\}

```ts
readonly "view.dialog.boardNamePlaceholder": "如：2026 Q4 发布计划" = '如：2026 Q4 发布计划';
```

#### view.dialog.color \{#viewdialogcolor\}

```ts
readonly "view.dialog.color": "颜色" = '颜色';
```

#### view.dialog.confirmBoardDelete \{#viewdialogconfirmboarddelete\}

```ts
readonly "view.dialog.confirmBoardDelete": "删除看板「{title}」？" = '删除看板「{title}」？';
```

#### view.dialog.confirmBoardImpact \{#viewdialogconfirmboardimpact\}

```ts
readonly "view.dialog.confirmBoardImpact": "{columns} 列、{tasks} 个任务、{labels} 个标签定义、{taskLabels} 条任务标签关联会一并删除。" = '{columns} 列、{tasks} 个任务、{labels} 个标签定义、{taskLabels} 条任务标签关联会一并删除。';
```

#### view.dialog.confirmColumnDelete \{#viewdialogconfirmcolumndelete\}

```ts
readonly "view.dialog.confirmColumnDelete": "删除列「{title}」？" = '删除列「{title}」？';
```

#### view.dialog.confirmColumnImpact1 \{#viewdialogconfirmcolumnimpact1\}

```ts
readonly "view.dialog.confirmColumnImpact1": "其中 {count} 个任务会一并删除；" = '其中 {count} 个任务会一并删除；';
```

#### view.dialog.confirmColumnImpact2 \{#viewdialogconfirmcolumnimpact2\}

```ts
readonly "view.dialog.confirmColumnImpact2": "{count} 条任务标签关联随之移除，板级标签定义保留。" = '{count} 条任务标签关联随之移除，板级标签定义保留。';
```

#### view.dialog.confirmLabelDelete \{#viewdialogconfirmlabeldelete\}

```ts
readonly "view.dialog.confirmLabelDelete": "删除标签「{name}」？" = '删除标签「{name}」？';
```

#### view.dialog.confirmTaskDelete \{#viewdialogconfirmtaskdelete\}

```ts
readonly "view.dialog.confirmTaskDelete": "删除任务「{title}」？" = '删除任务「{title}」？';
```

#### view.dialog.confirmTaskImpact \{#viewdialogconfirmtaskimpact\}

```ts
readonly "view.dialog.confirmTaskImpact": "将同时移除 {count} 条标签关联。" = '将同时移除 {count} 条标签关联。';
```

#### view.dialog.create \{#viewdialogcreate\}

```ts
readonly "view.dialog.create": "创建" = '创建';
```

#### view.dialog.customColor \{#viewdialogcustomcolor\}

```ts
readonly "view.dialog.customColor": "自定义" = '自定义';
```

#### view.dialog.customColorLabel \{#viewdialogcustomcolorlabel\}

```ts
readonly "view.dialog.customColorLabel": "自定义颜色（#rrggbb）" = '自定义颜色（#rrggbb）';
```

#### view.dialog.deleteLabel \{#viewdialogdeletelabel\}

```ts
readonly "view.dialog.deleteLabel": "删除标签 {name}" = '删除标签 {name}';
```

#### view.dialog.deleteLabelTitle \{#viewdialogdeletelabeltitle\}

```ts
readonly "view.dialog.deleteLabelTitle": "删除标签" = '删除标签';
```

#### view.dialog.deleteUndoHint \{#viewdialogdeleteundohint\}

```ts
readonly "view.dialog.deleteUndoHint": "删除后可用「撤销」恢复（仅限本次会话）。" = '删除后可用「撤销」恢复（仅限本次会话）。';
```

#### view.dialog.editLabel \{#viewdialogeditlabel\}

```ts
readonly "view.dialog.editLabel": "编辑标签 {name}" = '编辑标签 {name}';
```

#### view.dialog.editLabelTitle \{#viewdialogeditlabeltitle\}

```ts
readonly "view.dialog.editLabelTitle": "编辑标签" = '编辑标签';
```

#### view.dialog.labelImpact \{#viewdialoglabelimpact\}

```ts
readonly "view.dialog.labelImpact": "将从 {count} 个任务上移除这个标签。" = '将从 {count} 个任务上移除这个标签。';
```

#### view.dialog.labelPreview \{#viewdialoglabelpreview\}

```ts
readonly "view.dialog.labelPreview": "标签预览" = '标签预览';
```

#### view.dialog.labelsTitle \{#viewdialoglabelstitle\}

```ts
readonly "view.dialog.labelsTitle": "标签" = '标签';
```

#### view.dialog.name \{#viewdialogname\}

```ts
readonly "view.dialog.name": "名称" = '名称';
```

#### view.dialog.newLabelTitle \{#viewdialognewlabeltitle\}

```ts
readonly "view.dialog.newLabelTitle": "新建标签" = '新建标签';
```

#### view.dialog.noLabels \{#viewdialognolabels\}

```ts
readonly "view.dialog.noLabels": "当前看板还没有标签。" = '当前看板还没有标签。';
```

#### view.due.overdue \{#viewdueoverdue\}

```ts
readonly "view.due.overdue": "已逾期 {date}" = '已逾期 {date}';
```

#### view.due.today \{#viewduetoday\}

```ts
readonly "view.due.today": "今天到期 {date}" = '今天到期 {date}';
```

#### view.empty.description \{#viewemptydescription\}

```ts
readonly "view.empty.description": "看板把任务按列组织；数据只保存在本地浏览器，可随时导出备份。" = '看板把任务按列组织；数据只保存在本地浏览器，可随时导出备份。';
```

#### view.empty.noBoards \{#viewemptynoboards\}

```ts
readonly "view.empty.noBoards": "还没有看板" = '还没有看板';
```

#### view.empty.selectBoard \{#viewemptyselectboard\}

```ts
readonly "view.empty.selectBoard": "请选择看板" = '请选择看板';
```

#### view.header.addDescription \{#viewheaderadddescription\}

```ts
readonly "view.header.addDescription": "添加描述" = '添加描述';
```

#### view.header.boardDescription \{#viewheaderboarddescription\}

```ts
readonly "view.header.boardDescription": "看板描述" = '看板描述';
```

#### view.header.boardMenu \{#viewheaderboardmenu\}

```ts
readonly "view.header.boardMenu": "看板操作" = '看板操作';
```

#### view.header.boardTitle \{#viewheaderboardtitle\}

```ts
readonly "view.header.boardTitle": "看板标题" = '看板标题';
```

#### view.header.editDescription \{#viewheadereditdescription\}

```ts
readonly "view.header.editDescription": "编辑看板描述" = '编辑看板描述';
```

#### view.header.labels \{#viewheaderlabels\}

```ts
readonly "view.header.labels": "标签" = '标签';
```

#### view.header.renameBoard \{#viewheaderrenameboard\}

```ts
readonly "view.header.renameBoard": "改板标题：{title}" = '改板标题：{title}';
```

#### view.header.restoring \{#viewheaderrestoring\}

```ts
readonly "view.header.restoring": "恢复中" = '恢复中';
```

#### view.header.search \{#viewheadersearch\}

```ts
readonly "view.header.search": "搜索" = '搜索';
```

#### view.header.searchTitle \{#viewheadersearchtitle\}

```ts
readonly "view.header.searchTitle": "搜索任务（⌘K）" = '搜索任务（⌘K）';
```

#### view.header.selectBoard \{#viewheaderselectboard\}

```ts
readonly "view.header.selectBoard": "选择看板" = '选择看板';
```

#### view.label.color.blue \{#viewlabelcolorblue\}

```ts
readonly "view.label.color.blue": "蓝" = '蓝';
```

#### view.label.color.gray \{#viewlabelcolorgray\}

```ts
readonly "view.label.color.gray": "灰" = '灰';
```

#### view.label.color.green \{#viewlabelcolorgreen\}

```ts
readonly "view.label.color.green": "绿" = '绿';
```

#### view.label.color.orange \{#viewlabelcolororange\}

```ts
readonly "view.label.color.orange": "橙" = '橙';
```

#### view.label.color.pink \{#viewlabelcolorpink\}

```ts
readonly "view.label.color.pink": "粉" = '粉';
```

#### view.label.color.purple \{#viewlabelcolorpurple\}

```ts
readonly "view.label.color.purple": "紫" = '紫';
```

#### view.label.color.red \{#viewlabelcolorred\}

```ts
readonly "view.label.color.red": "红" = '红';
```

#### view.label.color.yellow \{#viewlabelcoloryellow\}

```ts
readonly "view.label.color.yellow": "黄" = '黄';
```

#### view.picker.chooseLabels \{#viewpickerchooselabels\}

```ts
readonly "view.picker.chooseLabels": "选择标签" = '选择标签';
```

#### view.picker.createLabel \{#viewpickercreatelabel\}

```ts
readonly "view.picker.createLabel": "创建标签「{name}」" = '创建标签「{name}」';
```

#### view.picker.empty \{#viewpickerempty\}

```ts
readonly "view.picker.empty": "没有匹配的选项" = '没有匹配的选项';
```

#### view.picker.filter \{#viewpickerfilter\}

```ts
readonly "view.picker.filter": "过滤选项" = '过滤选项';
```

#### view.picker.moveToColumn \{#viewpickermovetocolumn\}

```ts
readonly "view.picker.moveToColumn": "移到列" = '移到列';
```

#### view.redo.label \{#viewredolabel\}

```ts
readonly "view.redo.label": "重做" = '重做';
```

#### view.redo.title \{#viewredotitle\}

```ts
readonly "view.redo.title": "重做（⇧⌘Z）" = '重做（⇧⌘Z）';
```

#### view.search.empty \{#viewsearchempty\}

```ts
readonly "view.search.empty": "无匹配" = '无匹配';
```

#### view.search.loading \{#viewsearchloading\}

```ts
readonly "view.search.loading": "搜索中…" = '搜索中…';
```

#### view.search.more \{#viewsearchmore\}

```ts
readonly "view.search.more": "加载更多" = '加载更多';
```

#### view.search.placeholder \{#viewsearchplaceholder\}

```ts
readonly "view.search.placeholder": "全文搜索标题与描述" = '全文搜索标题与描述';
```

#### view.search.queryFailed \{#viewsearchqueryfailed\}

```ts
readonly "view.search.queryFailed": "搜索查询失败" = '搜索查询失败';
```

#### view.search.title \{#viewsearchtitle\}

```ts
readonly "view.search.title": "搜索当前板任务" = '搜索当前板任务';
```

#### view.search.unavailableAdapter \{#viewsearchunavailableadapter\}

```ts
readonly "view.search.unavailableAdapter": "当前适配器不支持搜索" = '当前适配器不支持搜索';
```

#### view.search.unavailablePlugin \{#viewsearchunavailableplugin\}

```ts
readonly "view.search.unavailablePlugin": "搜索插件未安装" = '搜索插件未安装';
```

#### view.shortcuts.group.cards \{#viewshortcutsgroupcards\}

```ts
readonly "view.shortcuts.group.cards": "卡片" = '卡片';
```

#### view.shortcuts.group.editing \{#viewshortcutsgroupediting\}

```ts
readonly "view.shortcuts.group.editing": "编辑" = '编辑';
```

#### view.shortcuts.group.navigation \{#viewshortcutsgroupnavigation\}

```ts
readonly "view.shortcuts.group.navigation": "导航" = '导航';
```

#### view.shortcuts.item.closeEsc \{#viewshortcutsitemcloseesc\}

```ts
readonly "view.shortcuts.item.closeEsc": "关闭菜单 / 对话框 / 详情" = '关闭菜单 / 对话框 / 详情';
```

#### view.shortcuts.item.delete \{#viewshortcutsitemdelete\}

```ts
readonly "view.shortcuts.item.delete": "删除" = '删除';
```

#### view.shortcuts.item.editTitle \{#viewshortcutsitemedittitle\}

```ts
readonly "view.shortcuts.item.editTitle": "编辑标题" = '编辑标题';
```

#### view.shortcuts.item.firstLastCard \{#viewshortcutsitemfirstlastcard\}

```ts
readonly "view.shortcuts.item.firstLastCard": "本列第一张 / 最后一张" = '本列第一张 / 最后一张';
```

#### view.shortcuts.item.focusFilter \{#viewshortcutsitemfocusfilter\}

```ts
readonly "view.shortcuts.item.focusFilter": "聚焦筛选" = '聚焦筛选';
```

#### view.shortcuts.item.moreActions \{#viewshortcutsitemmoreactions\}

```ts
readonly "view.shortcuts.item.moreActions": "更多操作" = '更多操作';
```

#### view.shortcuts.item.moveAdjacent \{#viewshortcutsitemmoveadjacent\}

```ts
readonly "view.shortcuts.item.moveAdjacent": "移到相邻列" = '移到相邻列';
```

#### view.shortcuts.item.moveBetweenCards \{#viewshortcutsitemmovebetweencards\}

```ts
readonly "view.shortcuts.item.moveBetweenCards": "在卡片间移动" = '在卡片间移动';
```

#### view.shortcuts.item.moveUpDown \{#viewshortcutsitemmoveupdown\}

```ts
readonly "view.shortcuts.item.moveUpDown": "上移 / 下移" = '上移 / 下移';
```

#### view.shortcuts.item.openDetail \{#viewshortcutsitemopendetail\}

```ts
readonly "view.shortcuts.item.openDetail": "打开详情" = '打开详情';
```

#### view.shortcuts.item.redo \{#viewshortcutsitemredo\}

```ts
readonly "view.shortcuts.item.redo": "重做" = '重做';
```

#### view.shortcuts.item.searchTasks \{#viewshortcutsitemsearchtasks\}

```ts
readonly "view.shortcuts.item.searchTasks": "搜索任务" = '搜索任务';
```

#### view.shortcuts.item.showShortcuts \{#viewshortcutsitemshowshortcuts\}

```ts
readonly "view.shortcuts.item.showShortcuts": "显示快捷键" = '显示快捷键';
```

#### view.shortcuts.item.undo \{#viewshortcutsitemundo\}

```ts
readonly "view.shortcuts.item.undo": "撤销" = '撤销';
```

#### view.task.add \{#viewtaskadd\}

```ts
readonly "view.task.add": "添加" = '添加';
```

#### view.task.addTask \{#viewtaskaddtask\}

```ts
readonly "view.task.addTask": "添加任务" = '添加任务';
```

#### view.task.ariaLabel \{#viewtaskarialabel\}

```ts
readonly "view.task.ariaLabel": "任务：{title}" = '任务：{title}';
```

#### view.task.createPlaceholder \{#viewtaskcreateplaceholder\}

```ts
readonly "view.task.createPlaceholder": "输入标题后回车创建" = '输入标题后回车创建';
```

#### view.task.filterByLabel \{#viewtaskfilterbylabel\}

```ts
readonly "view.task.filterByLabel": "按此标签筛选" = '按此标签筛选';
```

#### view.task.menu \{#viewtaskmenu\}

```ts
readonly "view.task.menu": "任务操作：{title}" = '任务操作：{title}';
```

#### view.task.newTitle \{#viewtasknewtitle\}

```ts
readonly "view.task.newTitle": "新任务标题" = '新任务标题';
```

#### view.task.saveTitle \{#viewtasksavetitle\}

```ts
readonly "view.task.saveTitle": "保存标题" = '保存标题';
```

#### view.task.titleEditor \{#viewtasktitleeditor\}

```ts
readonly "view.task.titleEditor": "任务标题" = '任务标题';
```

#### view.taskMenu.editTitle \{#viewtaskmenuedittitle\}

```ts
readonly "view.taskMenu.editTitle": "编辑标题" = '编辑标题';
```

#### view.taskMenu.moveDown \{#viewtaskmenumovedown\}

```ts
readonly "view.taskMenu.moveDown": "下移" = '下移';
```

#### view.taskMenu.moveToColumn \{#viewtaskmenumovetocolumn\}

```ts
readonly "view.taskMenu.moveToColumn": "移到列…" = '移到列…';
```

#### view.taskMenu.moveUp \{#viewtaskmenumoveup\}

```ts
readonly "view.taskMenu.moveUp": "上移" = '上移';
```

#### view.taskMenu.open \{#viewtaskmenuopen\}

```ts
readonly "view.taskMenu.open": "打开详情" = '打开详情';
```

#### view.toast.backupGenerated \{#viewtoastbackupgenerated\}

```ts
readonly "view.toast.backupGenerated": "备份已生成" = '备份已生成';
```

#### view.toast.backupHosted \{#viewtoastbackuphosted\}

```ts
readonly "view.toast.backupHosted": "备份导出由宿主接线（US-537）" = '备份导出由宿主接线（US-537）';
```

#### view.toast.deletedBoard \{#viewtoastdeletedboard\}

```ts
readonly "view.toast.deletedBoard": "已删除看板「{title}」" = '已删除看板「{title}」';
```

#### view.toast.deletedColumn \{#viewtoastdeletedcolumn\}

```ts
readonly "view.toast.deletedColumn": "已删除列「{title}」" = '已删除列「{title}」';
```

#### view.toast.deletedLabel \{#viewtoastdeletedlabel\}

```ts
readonly "view.toast.deletedLabel": "已删除标签「{name}」" = '已删除标签「{name}」';
```

#### view.toast.deletedTask \{#viewtoastdeletedtask\}

```ts
readonly "view.toast.deletedTask": "已删除任务「{title}」" = '已删除任务「{title}」';
```

#### view.toast.movedToColumn \{#viewtoastmovedtocolumn\}

```ts
readonly "view.toast.movedToColumn": "已移动到「{column}」" = '已移动到「{column}」';
```

#### view.toast.sortedBy \{#viewtoastsortedby\}

```ts
readonly "view.toast.sortedBy": "已按{field}排序「{column}」" = '已按{field}排序「{column}」';
```

#### view.toast.sortedNoChange \{#viewtoastsortednochange\}

```ts
readonly "view.toast.sortedNoChange": "已按目标顺序排列，无变化" = '已按目标顺序排列，无变化';
```

#### view.toolbar.clearFilter \{#viewtoolbarclearfilter\}

```ts
readonly "view.toolbar.clearFilter": "清除筛选" = '清除筛选';
```

#### view.toolbar.count \{#viewtoolbarcount\}

```ts
readonly "view.toolbar.count": "{count} 项" = '{count} 项';
```

#### view.toolbar.filter \{#viewtoolbarfilter\}

```ts
readonly "view.toolbar.filter": "筛选任务" = '筛选任务';
```

#### view.toolbar.filterPlaceholder \{#viewtoolbarfilterplaceholder\}

```ts
readonly "view.toolbar.filterPlaceholder": "按关键词或字段筛选，如 label:核心 due:overdue" = '按关键词或字段筛选，如 label:核心 due:overdue';
```

#### view.toolbar.suggestions \{#viewtoolbarsuggestions\}

```ts
readonly "view.toolbar.suggestions": "筛选补全" = '筛选补全';
```

#### view.undo.label \{#viewundolabel\}

```ts
readonly "view.undo.label": "撤销" = '撤销';
```

#### view.undo.title \{#viewundotitle\}

```ts
readonly "view.undo.title": "撤销（⌘Z）" = '撤销（⌘Z）';
```

## Remarks

中文值为三端（Angular / React / Vue）看板 UI 的现行逐字文案，e2e 以 zh-CN 断言，
迁移组件时不得改写措辞。带 `{...}` 的是 ICU 参数，如 `{title}`、`{count}`。
