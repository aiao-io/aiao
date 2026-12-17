# modelEnMessages

```ts
const modelEnMessages: object;
```

Defined in: packages/rx-model/dist/messages.d.ts:275

组件内置英文目录。

## Type Declaration

#### common.actions \{#commonactions\}

```ts
readonly "common.actions": "Actions";
```

#### common.cancel \{#commoncancel\}

```ts
readonly "common.cancel": "Cancel";
```

#### common.clear \{#commonclear\}

```ts
readonly "common.clear": "Clear";
```

#### common.close \{#commonclose\}

```ts
readonly "common.close": "Close";
```

#### common.copy \{#commoncopy\}

```ts
readonly "common.copy": "Copy";
```

#### common.createdAt \{#commoncreatedat\}

```ts
readonly "common.createdAt": "Created at";
```

#### common.delete \{#commondelete\}

```ts
readonly "common.delete": "Delete";
```

#### common.enterValue \{#commonentervalue\}

```ts
readonly "common.enterValue": "Enter a value";
```

#### common.no \{#commonno\}

```ts
readonly "common.no": "No";
```

#### common.noData \{#commonnodata\}

```ts
readonly "common.noData": "No data";
```

#### common.noMatches \{#commonnomatches\}

```ts
readonly "common.noMatches": "No matching results";
```

#### common.save \{#commonsave\}

```ts
readonly "common.save": "Save";
```

#### common.search \{#commonsearch\}

```ts
readonly "common.search": "Search…";
```

#### common.updatedAt \{#commonupdatedat\}

```ts
readonly "common.updatedAt": "Updated at";
```

#### common.view \{#commonview\}

```ts
readonly "common.view": "View";
```

#### common.yes \{#commonyes\}

```ts
readonly "common.yes": "Yes";
```

#### detail.basic \{#detailbasic\}

```ts
readonly "detail.basic": "Basic information";
```

#### detail.branchChanged \{#detailbranchchanged\}

```ts
readonly "detail.branchChanged": "you started on branch {expected}, but the database is now on branch {actual}. Your input is kept";
```

#### detail.branchSwitched \{#detailbranchswitched\}

```ts
readonly "detail.branchSwitched": "branch {branch} was switched while you were editing, so it cannot be saved safely. Your input is kept";
```

#### detail.conflict.current \{#detailconflictcurrent\}

```ts
readonly "detail.conflict.current": "Current";
```

#### detail.conflict.empty \{#detailconflictempty\}

```ts
readonly "detail.conflict.empty": "(empty)";
```

#### detail.conflict.keepCurrent \{#detailconflictkeepcurrent\}

```ts
readonly "detail.conflict.keepCurrent": "Keep current value";
```

#### detail.conflict.mine \{#detailconflictmine\}

```ts
readonly "detail.conflict.mine": "Mine";
```

#### detail.conflict.original \{#detailconflictoriginal\}

```ts
readonly "detail.conflict.original": "Original";
```

#### detail.conflict.pending \{#detailconflictpending\}

```ts
readonly "detail.conflict.pending": "{count} field(s) still need a choice";
```

#### detail.conflict.title \{#detailconflicttitle\}

```ts
readonly "detail.conflict.title": "This record changed while you were editing. Choose a value for each field, then save.";
```

#### detail.conflict.useMine \{#detailconflictusemine\}

```ts
readonly "detail.conflict.useMine": "Use my change";
```

#### detail.recordMissing \{#detailrecordmissing\}

```ts
readonly "detail.recordMissing": "this record has been deleted";
```

#### detail.uniqueFieldConflict \{#detailuniquefieldconflict\}

```ts
readonly "detail.uniqueFieldConflict": "{field} is already in use. Change it and try again.";
```

#### editor.errors.more \{#editorerrorsmore\}

```ts
readonly "editor.errors.more": "⚠ {p0} (and {p1} more)";
```

#### editor.key \{#editorkey\}

```ts
readonly "editor.key": "Key";
```

#### editor.value \{#editorvalue\}

```ts
readonly "editor.value": "Value";
```

#### filter.incomplete \{#filterincomplete\}

```ts
readonly "filter.incomplete": "{count} incomplete condition(s)";
```

#### filter.ruleCount \{#filterrulecount\}

```ts
readonly "filter.ruleCount": "{count} condition(s)";
```

#### form.color.open \{#formcoloropen\}

```ts
readonly "form.color.open": "Open color picker";
```

#### form.date.end \{#formdateend\}

```ts
readonly "form.date.end": "End date";
```

#### form.date.nextMonth \{#formdatenextmonth\}

```ts
readonly "form.date.nextMonth": "Next month";
```

#### form.date.open \{#formdateopen\}

```ts
readonly "form.date.open": "Open calendar";
```

#### form.date.previousMonth \{#formdatepreviousmonth\}

```ts
readonly "form.date.previousMonth": "Previous month";
```

#### form.date.start \{#formdatestart\}

```ts
readonly "form.date.start": "Start date";
```

#### form.date.time \{#formdatetime\}

```ts
readonly "form.date.time": "Time";
```

#### form.date.value \{#formdatevalue\}

```ts
readonly "form.date.value": "Date";
```

#### form.number.decrease \{#formnumberdecrease\}

```ts
readonly "form.number.decrease": "Decrease";
```

#### form.number.increase \{#formnumberincrease\}

```ts
readonly "form.number.increase": "Increase";
```

#### list.row.delete \{#listrowdelete\}

```ts
readonly "list.row.delete": "Delete row {p0}";
```

#### list.row.deleted \{#listrowdeleted\}

```ts
readonly "list.row.deleted": "Record deleted";
```

#### list.row.field \{#listrowfield\}

```ts
readonly "list.row.field": "{p0}: {p1}";
```

#### list.row.fieldSeparator \{#listrowfieldseparator\}

```ts
readonly "list.row.fieldSeparator": "; ";
```

#### list.row.hint \{#listrowhint\}

```ts
readonly "list.row.hint": "Up and down arrows move between records, Enter opens one, left and right arrows choose an action";
```

#### list.row.label \{#listrowlabel\}

```ts
readonly "list.row.label": "Row {p0} of {p1}: {p2}";
```

#### list.row.readonlyEdit \{#listrowreadonlyedit\}

```ts
readonly "list.row.readonlyEdit": "This record is read-only and cannot be edited.";
```

#### list.row.view \{#listrowview\}

```ts
readonly "list.row.view": "View row {p0}";
```

#### list.rows.label \{#listrowslabel\}

```ts
readonly "list.rows.label": "Records";
```

#### list.writeBlocked.grantsUnknown \{#listwriteblockedgrantsunknown\}

```ts
readonly "list.writeBlocked.grantsUnknown": "Permissions not loaded yet: create, edit and delete are unavailable";
```

#### list.writeBlocked.readOnly \{#listwriteblockedreadonly\}

```ts
readonly "list.writeBlocked.readOnly": "Read-only instance: create, edit and delete are unavailable";
```

#### query.selectField \{#queryselectfield\}

```ts
readonly "query.selectField": "Select field";
```

#### query.selectOperator \{#queryselectoperator\}

```ts
readonly "query.selectOperator": "Select operator";
```

#### text.00bd3960fe \{#text00bd3960fe\}

```ts
readonly "text.00bd3960fe": "Expand";
```

#### text.02e429a961 \{#text02e429a961\}

```ts
readonly "text.02e429a961": "Click a group heading to collapse it. Counts include loaded records only.";
```

#### text.035d78382d \{#text035d78382d\}

```ts
readonly "text.035d78382d": "Less than or equal";
```

#### text.0580fcee37 \{#text0580fcee37\}

```ts
readonly "text.0580fcee37": "Delete failed: ";
```

#### text.071f1566a1 \{#text071f1566a1\}

```ts
readonly "text.071f1566a1": "{p0} must use increments of {p1}";
```

#### text.07a7f1dd37 \{#text07a7f1dd37\}

```ts
readonly "text.07a7f1dd37": "Comma-separated values";
```

#### text.084463effd \{#text084463effd\}

```ts
readonly "text.084463effd": "Field settings";
```

#### text.0967bd4aee \{#text0967bd4aee\}

```ts
readonly "text.0967bd4aee": "Must be a number";
```

#### text.0c63b16f69 \{#text0c63b16f69\}

```ts
readonly "text.0c63b16f69": "Must be a bigint";
```

#### text.0c6b22a75a \{#text0c6b22a75a\}

```ts
readonly "text.0c6b22a75a": "Drag ";
```

#### text.0d4d0cde26 \{#text0d4d0cde26\}

```ts
readonly "text.0d4d0cde26": "Click “+ New” to create the first {p0}";
```

#### text.0d701b3e88 \{#text0d701b3e88\}

```ts
readonly "text.0d701b3e88": "✗ Cancel";
```

#### text.0dbd9be387 \{#text0dbd9be387\}

```ts
readonly "text.0dbd9be387": "Group options";
```

#### text.0f1505b6ad \{#text0f1505b6ad\}

```ts
readonly "text.0f1505b6ad": "Exit fullscreen";
```

#### text.0f4507b76e \{#text0f4507b76e\}

```ts
readonly "text.0f4507b76e": "Hexadecimal bytes (e.g. 0a0b)";
```

#### text.0f4733cf8c \{#text0f4733cf8c\}

```ts
readonly "text.0f4733cf8c": "Enter a 64-bit integer";
```

#### text.107319b8b3 \{#text107319b8b3\}

```ts
readonly "text.107319b8b3": "Contains";
```

#### text.10bbe3c44d \{#text10bbe3c44d\}

```ts
readonly "text.10bbe3c44d": "Failed to save sorting: {p0}";
```

#### text.127ad2bc86 \{#text127ad2bc86\}

```ts
readonly "text.127ad2bc86": "{p0} is required";
```

#### text.16476ecb44 \{#text16476ecb44\}

```ts
readonly "text.16476ecb44": "Duplicate key “{p0}”";
```

#### text.16b1a40300 \{#text16b1a40300\}

```ts
readonly "text.16b1a40300": "{p0} must be a byte sequence";
```

#### text.174856a357 \{#text174856a357\}

```ts
readonly "text.174856a357": "Search fields...";
```

#### text.1779b83a76 \{#text1779b83a76\}

```ts
readonly "text.1779b83a76": "Cannot delete the root group";
```

#### text.1a160efcb3 \{#text1a160efcb3\}

```ts
readonly "text.1a160efcb3": "Is not empty";
```

#### text.1a399b1a95 \{#text1a399b1a95\}

```ts
readonly "text.1a399b1a95": "No matching fields";
```

#### text.1a5ca15290 \{#text1a5ca15290\}

```ts
readonly "text.1a5ca15290": "Does not start with";
```

#### text.1bd91a7d0c \{#text1bd91a7d0c\}

```ts
readonly "text.1bd91a7d0c": "Saved";
```

#### text.1d83b16aa6 \{#text1d83b16aa6\}

```ts
readonly "text.1d83b16aa6": "Fields";
```

#### text.1e7a228207 \{#text1e7a228207\}

```ts
readonly "text.1e7a228207": "Maximum";
```

#### text.1ef3de06b3 \{#text1ef3de06b3\}

```ts
readonly "text.1ef3de06b3": "Clear";
```

#### text.220fa9b54a \{#text220fa9b54a\}

```ts
readonly "text.220fa9b54a": "Is not in list";
```

#### text.2279bb8362 \{#text2279bb8362\}

```ts
readonly "text.2279bb8362": "Must use increments of {p0}";
```

#### text.22ea3f47fe \{#text22ea3f47fe\}

```ts
readonly "text.22ea3f47fe": "Fullscreen";
```

#### text.256e07d03d \{#text256e07d03d\}

```ts
readonly "text.256e07d03d": "Maximum nesting depth {p0} reached";
```

#### text.25ed2ab519 \{#text25ed2ab519\}

```ts
readonly "text.25ed2ab519": "Add the first condition";
```

#### text.26cf65c431 \{#text26cf65c431\}

```ts
readonly "text.26cf65c431": "Enter a value";
```

#### text.288895b264 \{#text288895b264\}

```ts
readonly "text.288895b264": "{p0} is outside the allowed range";
```

#### text.295837849b \{#text295837849b\}

```ts
readonly "text.295837849b": "{p0} is an invalid date";
```

#### text.2b712a273d \{#text2b712a273d\}

```ts
readonly "text.2b712a273d": "Undo (Ctrl+Z)";
```

#### text.2ec52fff03 \{#text2ec52fff03\}

```ts
readonly "text.2ec52fff03": "Delete this {p0} record?";
```

#### text.2fbfbbc990 \{#text2fbfbbc990\}

```ts
readonly "text.2fbfbbc990": "Target group does not exist: {p0}";
```

#### text.30fdff6ce3 \{#text30fdff6ce3\}

```ts
readonly "text.30fdff6ce3": "Decrease sort priority for {p0}";
```

#### text.32fad74ab5 \{#text32fad74ab5\}

```ts
readonly "text.32fad74ab5": "{p0} requires one or more values";
```

#### text.336cba9a92 \{#text336cba9a92\}

```ts
readonly "text.336cba9a92": "No matches";
```

#### text.363c161321 \{#text363c161321\}

```ts
readonly "text.363c161321": "Operator “{p0}” does not support field “{p1}”";
```

#### text.3672264bf2 \{#text3672264bf2\}

```ts
readonly "text.3672264bf2": "{p0} uses a protocol that is not allowed";
```

#### text.367db3a370 \{#text367db3a370\}

```ts
readonly "text.367db3a370": "Type a number and press Enter to add";
```

#### text.369b82fa07 \{#text369b82fa07\}

```ts
readonly "text.369b82fa07": "Choose a color";
```

#### text.399ee69347 \{#text399ee69347\}

```ts
readonly "text.399ee69347": "Group";
```

#### text.39a82a1330 \{#text39a82a1330\}

```ts
readonly "text.39a82a1330": "Ctrl+Enter to confirm · Esc to cancel";
```

#### text.3a517ca2dd \{#text3a517ca2dd\}

```ts
readonly "text.3a517ca2dd": "{p0} records";
```

#### text.3c8fa3dfd1 \{#text3c8fa3dfd1\}

```ts
readonly "text.3c8fa3dfd1": "Failed to save sorting: ";
```

#### text.3d5c3c3dba \{#text3d5c3c3dba\}

```ts
readonly "text.3d5c3c3dba": "(optional)";
```

#### text.3e3f6270ef \{#text3e3f6270ef\}

```ts
readonly "text.3e3f6270ef": "Enter a valid number (e.g. 3.14, -2)";
```

#### text.3f07cdd588 \{#text3f07cdd588\}

```ts
readonly "text.3f07cdd588": "e.g. 42, -7";
```

#### text.400dd902e6 \{#text400dd902e6\}

```ts
readonly "text.400dd902e6": "Remove sorting for {p0}";
```

#### text.40a57d561d \{#text40a57d561d\}

```ts
readonly "text.40a57d561d": "{p0} must be an integer";
```

#### text.4170c9792c \{#text4170c9792c\}

```ts
readonly "text.4170c9792c": "Copy JSON";
```

#### text.42bb5c118d \{#text42bb5c118d\}

```ts
readonly "text.42bb5c118d": "+ Add";
```

#### text.4431aae209 \{#text4431aae209\}

```ts
readonly "text.4431aae209": "+ Group";
```

#### text.4562165f63 \{#text4562165f63\}

```ts
readonly "text.4562165f63": "Sort all query results by the rules in order";
```

#### text.471e1159b0 \{#text471e1159b0\}

```ts
readonly "text.471e1159b0": "{p0} is an invalid color";
```

#### text.48b9fa6cb8 \{#text48b9fa6cb8\}

```ts
readonly "text.48b9fa6cb8": "{p0} must be at most {p1}";
```

#### text.4a558371f9 \{#text4a558371f9\}

```ts
readonly "text.4a558371f9": "Exists";
```

#### text.4b77c35468 \{#text4b77c35468\}

```ts
readonly "text.4b77c35468": "Descending";
```

#### text.4bc69a0562 \{#text4bc69a0562\}

```ts
readonly "text.4bc69a0562": "Equals";
```

#### text.4bfe1bca2b \{#text4bfe1bca2b\}

```ts
readonly "text.4bfe1bca2b": "e.g. 3.14, -2";
```

#### text.4e1449e7d5 \{#text4e1449e7d5\}

```ts
readonly "text.4e1449e7d5": "Show ";
```

#### text.4e51b67dd3 \{#text4e51b67dd3\}

```ts
readonly "text.4e51b67dd3": "Does not exist";
```

#### text.506ec8d92a \{#text506ec8d92a\}

```ts
readonly "text.506ec8d92a": "{p0} must be a bigint";
```

#### text.5124008c27 \{#text5124008c27\}

```ts
readonly "text.5124008c27": "{p0} has an invalid format";
```

#### text.51cbff10d1 \{#text51cbff10d1\}

```ts
readonly "text.51cbff10d1": "Group {p0}";
```

#### text.52c963128e \{#text52c963128e\}

```ts
readonly "text.52c963128e": "Selected ";
```

#### text.5366e25b36 \{#text5366e25b36\}

```ts
readonly "text.5366e25b36": "No “{p0}” available. Create a record first";
```

#### text.53aa7f3019 \{#text53aa7f3019\}

```ts
readonly "text.53aa7f3019": " records";
```

#### text.562a75620a \{#text562a75620a\}

```ts
readonly "text.562a75620a": "Cannot move a group into itself";
```

#### text.56a9f5c541 \{#text56a9f5c541\}

```ts
readonly "text.56a9f5c541": "Query builder";
```

#### text.58acf1cab8 \{#text58acf1cab8\}

```ts
readonly "text.58acf1cab8": "✓ Confirm";
```

#### text.5924e73802 \{#text5924e73802\}

```ts
readonly "text.5924e73802": "{p0} is an invalid phone number";
```

#### text.59ff87031e \{#text59ff87031e\}

```ts
readonly "text.59ff87031e": "Enter a color in #rrggbb format";
```

#### text.5a02694e20 \{#text5a02694e20\}

```ts
readonly "text.5a02694e20": "Sort {p0}";
```

#### text.5c1d789855 \{#text5c1d789855\}

```ts
readonly "text.5c1d789855": "Enter a valid UUID";
```

#### text.5f60ffcf60 \{#text5f60ffcf60\}

```ts
readonly "text.5f60ffcf60": "Does not contain";
```

#### text.63bdf7a490 \{#text63bdf7a490\}

```ts
readonly "text.63bdf7a490": "No “";
```

#### text.63def656c9 \{#text63def656c9\}

```ts
readonly "text.63def656c9": "Undo (Ctrl+Z) {p0}";
```

#### text.64105f43ad \{#text64105f43ad\}

```ts
readonly "text.64105f43ad": "Increase sort priority for {p0}";
```

#### text.648fdced03 \{#text648fdced03\}

```ts
readonly "text.648fdced03": "Query conditions";
```

#### text.657d9cbf45 \{#text657d9cbf45\}

```ts
readonly "text.657d9cbf45": "Clear filters";
```

#### text.65c1f50349 \{#text65c1f50349\}

```ts
readonly "text.65c1f50349": "Comma-separated numbers";
```

#### text.65edbf9f1c \{#text65edbf9f1c\}

```ts
readonly "text.65edbf9f1c": "to";
```

#### text.6804dc9dea \{#text6804dc9dea\}

```ts
readonly "text.6804dc9dea": "Value must be a string";
```

#### text.69594dd756 \{#text69594dd756\}

```ts
readonly "text.69594dd756": "Must be at most {p0}";
```

#### text.6afc8451ed \{#text6afc8451ed\}

```ts
readonly "text.6afc8451ed": "{p0} requires two values (a range)";
```

#### text.6b86260762 \{#text6b86260762\}

```ts
readonly "text.6b86260762": "List view settings";
```

#### text.6ba723c9e6 \{#text6ba723c9e6\}

```ts
readonly "text.6ba723c9e6": "Save failed: {p0}";
```

#### text.6bd1dcd84d \{#text6bd1dcd84d\}

```ts
readonly "text.6bd1dcd84d": "Earlier changes are inherited by branches {p0} and cannot be undone";
```

#### text.6c886ad5ce \{#text6c886ad5ce\}

```ts
readonly "text.6c886ad5ce": "Maximum nesting depth ({p0} levels) reached";
```

#### text.6f0db35f5c \{#text6f0db35f5c\}

```ts
readonly "text.6f0db35f5c": "Is empty";
```

#### text.71b3e13c24 \{#text71b3e13c24\}

```ts
readonly "text.71b3e13c24": "Sort options";
```

#### text.72dde8dfef \{#text72dde8dfef\}

```ts
readonly "text.72dde8dfef": "Confirm addition";
```

#### text.759f1a1020 \{#text759f1a1020\}

```ts
readonly "text.759f1a1020": "Delete this ";
```

#### text.7879eb052a \{#text7879eb052a\}

```ts
readonly "text.7879eb052a": "Reset fields";
```

#### text.789ca1313e \{#text789ca1313e\}

```ts
readonly "text.789ca1313e": "Is not in range";
```

#### text.7a8a11ead5 \{#text7a8a11ead5\}

```ts
readonly "text.7a8a11ead5": "Add";
```

#### text.7af360adc1 \{#text7af360adc1\}

```ts
readonly "text.7af360adc1": "Must be an integer";
```

#### text.7c9c29f280 \{#text7c9c29f280\}

```ts
readonly "text.7c9c29f280": "Changes are inherited by branches {p0} and cannot be redone";
```

#### text.7de9eb2080 \{#text7de9eb2080\}

```ts
readonly "text.7de9eb2080": " record?";
```

#### text.7e57926e87 \{#text7e57926e87\}

```ts
readonly "text.7e57926e87": "Outside the safe integer range";
```

#### text.7e6e4335c4 \{#text7e6e4335c4\}

```ts
readonly "text.7e6e4335c4": "Enter an integer (e.g. 42, -7)";
```

#### text.7ed37bf1ef \{#text7ed37bf1ef\}

```ts
readonly "text.7ed37bf1ef": "Query actions";
```

#### text.7f05190592 \{#text7f05190592\}

```ts
readonly "text.7f05190592": "Not provided";
```

#### text.8149de63ce \{#text8149de63ce\}

```ts
readonly "text.8149de63ce": "{p0}: {p1} ({p2} loaded)";
```

#### text.81ce7b0bb9 \{#text81ce7b0bb9\}

```ts
readonly "text.81ce7b0bb9": "Field “{p0}” does not exist";
```

#### text.826e3ac40e \{#text826e3ac40e\}

```ts
readonly "text.826e3ac40e": "Sort direction for {p0}";
```

#### text.82e3d0a39b \{#text82e3d0a39b\}

```ts
readonly "text.82e3d0a39b": "Does not end with";
```

#### text.85bdca3be7 \{#text85bdca3be7\}

```ts
readonly "text.85bdca3be7": "+ Condition";
```

#### text.8880ae4982 \{#text8880ae4982\}

```ts
readonly "text.8880ae4982": "Value must be a valid date";
```

#### text.8aca673072 \{#text8aca673072\}

```ts
readonly "text.8aca673072": "Value must be a number";
```

#### text.8c4c2b3124 \{#text8c4c2b3124\}

```ts
readonly "text.8c4c2b3124": "Is in list";
```

#### text.8ed1bd0881 \{#text8ed1bd0881\}

```ts
readonly "text.8ed1bd0881": "Delete row";
```

#### text.908c2e08dd \{#text908c2e08dd\}

```ts
readonly "text.908c2e08dd": "{p0} is an invalid URL";
```

#### text.90fd33a793 \{#text90fd33a793\}

```ts
readonly "text.90fd33a793": "No options available";
```

#### text.952a084e8f \{#text952a084e8f\}

```ts
readonly "text.952a084e8f": "Click “+ New” to create the first ";
```

#### text.9619d77cba \{#text9619d77cba\}

```ts
readonly "text.9619d77cba": "Delete failed: {p0}";
```

#### text.9678e3a7cb \{#text9678e3a7cb\}

```ts
readonly "text.9678e3a7cb": "Does not equal";
```

#### text.96b26e8299 \{#text96b26e8299\}

```ts
readonly "text.96b26e8299": "(existence check)";
```

#### text.96d7b159d2 \{#text96d7b159d2\}

```ts
readonly "text.96d7b159d2": "Delete condition";
```

#### text.97460c34d2 \{#text97460c34d2\}

```ts
readonly "text.97460c34d2": "Value must be a valid enum option";
```

#### text.98057319c7 \{#text98057319c7\}

```ts
readonly "text.98057319c7": "(empty)";
```

#### text.98b734a132 \{#text98b734a132\}

```ts
readonly "text.98b734a132": "Select the ";
```

#### text.98e2f98546 \{#text98e2f98546\}

```ts
readonly "text.98e2f98546": "{p0} must be at least {p1}";
```

#### text.9b25f95c75 \{#text9b25f95c75\}

```ts
readonly "text.9b25f95c75": "No conditions";
```

#### text.9bc4dfa6ca \{#text9bc4dfa6ca\}

```ts
readonly "text.9bc4dfa6ca": "Enter a number";
```

#### text.9c75115484 \{#text9c75115484\}

```ts
readonly "text.9c75115484": "Enter an integer";
```

#### text.9dccc48c10 \{#text9dccc48c10\}

```ts
readonly "text.9dccc48c10": "Invalid date";
```

#### text.9f1f2cb220 \{#text9f1f2cb220\}

```ts
readonly "text.9f1f2cb220": "Yes (true)";
```

#### text.a27f5e856e \{#texta27f5e856e\}

```ts
readonly "text.a27f5e856e": "+ Add row";
```

#### text.a39accd359 \{#texta39accd359\}

```ts
readonly "text.a39accd359": "Less than";
```

#### text.a69d64b03a \{#texta69d64b03a\}

```ts
readonly "text.a69d64b03a": "Must be a hexadecimal byte sequence";
```

#### text.a8e3b35a63 \{#texta8e3b35a63\}

```ts
readonly "text.a8e3b35a63": "Redo (Ctrl+Shift+Z) {p0}";
```

#### text.a91e87b292 \{#texta91e87b292\}

```ts
readonly "text.a91e87b292": "+ New";
```

#### text.a96c9a8541 \{#texta96c9a8541\}

```ts
readonly "text.a96c9a8541": "Sort";
```

#### text.aa3624ed89 \{#textaa3624ed89\}

```ts
readonly "text.aa3624ed89": "Clear all query conditions (Escape)";
```

#### text.abdc9d7ace \{#textabdc9d7ace\}

```ts
readonly "text.abdc9d7ace": "Cannot move the root group";
```

#### text.ac581257fe \{#textac581257fe\}

```ts
readonly "text.ac581257fe": "EXISTS subquery cannot be empty";
```

#### text.afd4b78353 \{#textafd4b78353\}

```ts
readonly "text.afd4b78353": "Collapse";
```

#### text.aff46a5acc \{#textaff46a5acc\}

```ts
readonly "text.aff46a5acc": "Select value";
```

#### text.b02941cb88 \{#textb02941cb88\}

```ts
readonly "text.b02941cb88": "Data table focus control";
```

#### text.b06078aff8 \{#textb06078aff8\}

```ts
readonly "text.b06078aff8": "Exists / does not exist (no subcondition)";
```

#### text.b2dcdcfabb \{#textb2dcdcfabb\}

```ts
readonly "text.b2dcdcfabb": "Minimum";
```

#### text.b2e4b652b5 \{#textb2e4b652b5\}

```ts
readonly "text.b2e4b652b5": "{p0} requires a value";
```

#### text.b4614ab230 \{#textb4614ab230\}

```ts
readonly "text.b4614ab230": "Greater than";
```

#### text.b5f15473fd \{#textb5f15473fd\}

```ts
readonly "text.b5f15473fd": "Filter";
```

#### text.b651c091e4 \{#textb651c091e4\}

```ts
readonly "text.b651c091e4": "No (false)";
```

#### text.b6717239b9 \{#textb6717239b9\}

```ts
readonly "text.b6717239b9": "Type and press Enter to add";
```

#### text.b688e4530c \{#textb688e4530c\}

```ts
readonly "text.b688e4530c": "Enter a valid UUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)";
```

#### text.b696b2e453 \{#textb696b2e453\}

```ts
readonly "text.b696b2e453": "Is in range";
```

#### text.b79914c1ca \{#textb79914c1ca\}

```ts
readonly "text.b79914c1ca": "Show {p0}";
```

#### text.b85068a840 \{#textb85068a840\}

```ts
readonly "text.b85068a840": "Delete group";
```

#### text.bdb86a1198 \{#textbdb86a1198\}

```ts
readonly "text.bdb86a1198": "Add {p0}";
```

#### text.c006ecd7b5 \{#textc006ecd7b5\}

```ts
readonly "text.c006ecd7b5": "Check whether {p0} exists";
```

#### text.c1493300cf \{#textc1493300cf\}

```ts
readonly "text.c1493300cf": "Keep at least one field";
```

#### text.c304ad3873 \{#textc304ad3873\}

```ts
readonly "text.c304ad3873": "Search...";
```

#### text.c91721bbca \{#textc91721bbca\}

```ts
readonly "text.c91721bbca": "No value required";
```

#### text.ca6668dc4c \{#textca6668dc4c\}

```ts
readonly "text.ca6668dc4c": "Enter comma-separated values";
```

#### text.ca715c0d8d \{#textca715c0d8d\}

```ts
readonly "text.ca715c0d8d": "Ascending";
```

#### text.cb29450db8 \{#textcb29450db8\}

```ts
readonly "text.cb29450db8": "+ Add subcondition";
```

#### text.cc8c9bcf98 \{#textcc8c9bcf98\}

```ts
readonly "text.cc8c9bcf98": "” available. Create a record first";
```

#### text.cdf8bcd4bf \{#textcdf8bcd4bf\}

```ts
readonly "text.cdf8bcd4bf": "Clear sorting";
```

#### text.cf03ea085f \{#textcf03ea085f\}

```ts
readonly "text.cf03ea085f": "Enter / comma to add · Backspace to delete · Esc to cancel";
```

#### text.cfd02b3e86 \{#textcfd02b3e86\}

```ts
readonly "text.cfd02b3e86": "+ Subcondition (optional)";
```

#### text.d0e91136a2 \{#textd0e91136a2\}

```ts
readonly "text.d0e91136a2": "Invalid JSON";
```

#### text.d1e6c6f018 \{#textd1e6c6f018\}

```ts
readonly "text.d1e6c6f018": "Enter a valid number";
```

#### text.d3e37adc11 \{#textd3e37adc11\}

```ts
readonly "text.d3e37adc11": "Move exceeds maximum nesting depth {p0}";
```

#### text.d5766fc7e7 \{#textd5766fc7e7\}

```ts
readonly "text.d5766fc7e7": "Clear all query conditions";
```

#### text.d6e9f3d96d \{#textd6e9f3d96d\}

```ts
readonly "text.d6e9f3d96d": "Drag to reorder and toggle visibility. Keep at least one field";
```

#### text.d7efba02db \{#textd7efba02db\}

```ts
readonly "text.d7efba02db": "Add subcondition";
```

#### text.d9c96ad4bd \{#textd9c96ad4bd\}

```ts
readonly "text.d9c96ad4bd": "Group field";
```

#### text.d9f64a68c4 \{#textd9f64a68c4\}

```ts
readonly "text.d9f64a68c4": "No query conditions yet";
```

#### text.da590a8fe3 \{#textda590a8fe3\}

```ts
readonly "text.da590a8fe3": "Select an option";
```

#### text.dcf021380e \{#textdcf021380e\}

```ts
readonly "text.dcf021380e": "{p0} must be a number";
```

#### text.df042a00f5 \{#textdf042a00f5\}

```ts
readonly "text.df042a00f5": "Value has an invalid format";
```

#### text.dfd3db5fee \{#textdfd3db5fee\}

```ts
readonly "text.dfd3db5fee": "{p0} selected";
```

#### text.e14e86ebc3 \{#texte14e86ebc3\}

```ts
readonly "text.e14e86ebc3": "Add a sort field";
```

#### text.e1feef07d1 \{#texte1feef07d1\}

```ts
readonly "text.e1feef07d1": "Greater than or equal";
```

#### text.e25e6ad482 \{#texte25e6ad482\}

```ts
readonly "text.e25e6ad482": "Invalid EXISTS subquery";
```

#### text.e2c3043c3d \{#texte2c3043c3d\}

```ts
readonly "text.e2c3043c3d": "(empty check)";
```

#### text.e2c752399e \{#texte2c752399e\}

```ts
readonly "text.e2c752399e": "Enter a UUID";
```

#### text.e3131c7560 \{#texte3131c7560\}

```ts
readonly "text.e3131c7560": "Ends with";
```

#### text.e4341f4a90 \{#texte4341f4a90\}

```ts
readonly "text.e4341f4a90": "{p0} is invalid JSON";
```

#### text.e514cb19f5 \{#texte514cb19f5\}

```ts
readonly "text.e514cb19f5": "+ Create";
```

#### text.e8f69d1ab3 \{#texte8f69d1ab3\}

```ts
readonly "text.e8f69d1ab3": "Redo (Ctrl+Shift+Z)";
```

#### text.e9045a7d8f \{#texte9045a7d8f\}

```ts
readonly "text.e9045a7d8f": "Updated by";
```

#### text.ea9c3f732d \{#textea9c3f732d\}

```ts
readonly "text.ea9c3f732d": "Item does not exist: {p0}";
```

#### text.eb8010ea2d \{#texteb8010ea2d\}

```ts
readonly "text.eb8010ea2d": "Must be an array of numbers";
```

#### text.ec43629967 \{#textec43629967\}

```ts
readonly "text.ec43629967": "Create {p0}";
```

#### text.ed04121b89 \{#texted04121b89\}

```ts
readonly "text.ed04121b89": "Drag to reorder, or use the up and down arrow keys";
```

#### text.ee86d36696 \{#textee86d36696\}

```ts
readonly "text.ee86d36696": "(not set)";
```

#### text.f023a0285d \{#textf023a0285d\}

```ts
readonly "text.f023a0285d": "Value must be a boolean";
```

#### text.f2baa39ff0 \{#textf2baa39ff0\}

```ts
readonly "text.f2baa39ff0": "Select the {p0} to link";
```

#### text.f35b23dcbb \{#textf35b23dcbb\}

```ts
readonly "text.f35b23dcbb": "Starts with";
```

#### text.f46c86c028 \{#textf46c86c028\}

```ts
readonly "text.f46c86c028": "Created by";
```

#### text.f4cad2319e \{#textf4cad2319e\}

```ts
readonly "text.f4cad2319e": "Check whether {p0} is empty";
```

#### text.f5089b66ad \{#textf5089b66ad\}

```ts
readonly "text.f5089b66ad": "{p0} is an invalid email address";
```

#### text.f514f3563c \{#textf514f3563c\}

```ts
readonly "text.f514f3563c": "Drag to reorder {p0}";
```

#### text.f9d529eacd \{#textf9d529eacd\}

```ts
readonly "text.f9d529eacd": " items";
```

#### text.fac2a67ad8 \{#textfac2a67ad8\}

```ts
readonly "text.fac2a67ad8": "Confirm";
```

#### text.fc284c2a3e \{#textfc284c2a3e\}

```ts
readonly "text.fc284c2a3e": "Current table cell";
```

#### text.fcd40ee3f0 \{#textfcd40ee3f0\}

```ts
readonly "text.fcd40ee3f0": "No grouping";
```

#### text.fdfb60afaf \{#textfdfb60afaf\}

```ts
readonly "text.fdfb60afaf": "Enter a 64-bit integer (e.g. 42, -7)";
```

#### text.fe43bc43c2 \{#textfe43bc43c2\}

```ts
readonly "text.fe43bc43c2": "Confirm deletion";
```

#### text.ffd639a2f3 \{#textffd639a2f3\}

```ts
readonly "text.ffd639a2f3": "Must be at least {p0}";
```
