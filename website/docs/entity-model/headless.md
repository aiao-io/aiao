# Headless 实体能力

Headless 入口提供状态、动作和事件，不创建 DOM，也不引入 Tailwind、daisyUI 或 VTable。消费方负责字段控件、布局、样式、键盘和焦点语义。默认组件入口继续可用，并且复用同一套控制器：默认表单、查询构建器、列表（活查询模式）与详情分别用表单、查询构建器、列表与详情控制器。

## 框架无关表单状态

从 `@aiao/rx-model/headless` 导入 `createEntityFormController`。需要隔离展示依赖时使用这个子路径；根入口同时导出默认表格设施。

```ts
import { createEntityFormController } from '@aiao/rx-model/headless';

const form = createEntityFormController({ fields, data: { title: '初始值', count: 0 }, mode: 'edit' });
const stop = form.subscribe((snapshot, event) => {
  render(snapshot);
  log(event);
});

form.setField('title', inputValue);
const result = form.submit();
if (result.valid) await save(result.data, result.changes);
form.cancel();
stop();
form.dispose();
```

`snapshot` 提供 `fieldStates`、`fields`、`data`、`initialData`、`errors`、`visibleErrors`、`valid`、`dirty`、`mode` 和 `readonly`。快照中的结构化表单值与内部状态隔离。`fieldStates` 按字段顺序给出渲染所需的状态，默认表单读的是同一份：

| 属性           | 含义                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `config`       | 字段配置：类型、`format`、`options`、`enumValues`、占位与帮助文本等                                |
| `value`        | 当前值                                                                                             |
| `rawInput`     | 还没通过解析的原始输入，没有时没有这个属性；控件应回显它而不是 `value`                             |
| `error`        | 该字段的错误：必填等约束，以及尚未修正的解析失败；打开表单时就有值，要显示的读 `visibleErrors`     |
| `readonly`     | `view` 模式或字段只读；此时 `setField` 不改数据、不发布事件，变更集也不含该字段                    |
| `hidden`       | 默认表单不渲染、也不校验的字段；值仍随数据提交                                                     |
| `displayValue` | 只读展示文本：关系字段按候选回显显示名，枚举与多选按 `options` 回显标签，其余按 `format` 格式化    |
| `relatedItems` | 关系字段（`oneToOne` / `manyToOne`）的候选，读自 `relatedEntityProvider`；没有 provider 时为空数组 |

关系候选在创建控制器、`setFields` 与 `setRelatedEntityProvider` 时读取 provider。传入同一个 provider 也会重读，候选有变化才发布 `relatedItemsChanged`；草稿、输入与解析失败都保留，自己保存输入文本的控件不要据此清空输入，进行中的详情保存也不会因此失效。Angular / Vue 绑定在 effect / `watchEffect` 里重读，provider 读取的 signal / ref（如关联列表）变化时候选与关系显示名自动刷新；React 绑定按 provider 引用同步，候选数据变化时传入新的 provider。

`setField` 先严格解析，失败时保留最近合法值并暴露字段错误；该错误保留到同字段输入合法值、`cancel()` 或宿主重置，期间 `validate()` 与 `submit()` 都拒绝。失败时返回的 `result` 和同时发布的 `validationErrors` 事件只含本次输入的解析错误（与默认表单的 `validationErrors` 输出一致），表单的全量错误读 `snapshot.errors`；`validate()` 发布的 `validationChanged` 是全量结果。控件在解析失败后应继续显示 `rawInput`，让用户看着错误改；默认表单即是如此，没修正之前不能提交。控件只能回显最近合法值时（如受控输入绑定 `snapshot.data`），调用 `discardInput(field)` 丢弃这次输入，提交改按最近合法值校验。`setData` / `setEntity` 将宿主输入设为新基线并清除旧错误；`cancel` 恢复最近基线。`view` 模式阻止编辑和提交。核心实例由消费方调用 `dispose()` 释放。

### 何时显示字段错误

新建表单一打开，必填字段就已经在 `errors` 里。要显示给用户的读 `visibleErrors`，它只含已经揭示的错误：

- 用户离开字段时调用 `touchField(field)`，字段有错才揭示；合法、只读或隐藏的字段不做任何事。
- `submit()` 与 `validate()` 不通过时揭示全部出错字段；`submit()` 另发 `submitRejected`。
- 字段变合法即移出，再改坏要等下次揭示。`cancel`、`setData`、`setMode` 会全部收起；同一个控制器重新打开、数据又相同时，自己调用 `resetVisibility()`。

揭示状态变化发 `visibilityChanged`。`requestFocus(field)` 发 `focusRequested`，由渲染层滚动并聚焦控件；只读、隐藏的字段不发。

```ts
input.addEventListener('blur', () => form.touchField('title'));
form.subscribe((snapshot, event) => {
  renderErrors(snapshot.visibleErrors);
  if (event.type === 'focusRequested') controls.get(event.field)?.focus();
});
```

## React

```tsx
import { useEntityForm } from '@aiao/rx-model-react/headless';

function Form({ fields, data }: Props): React.JSX.Element {
  const { controller, snapshot } = useEntityForm({ fields, data, mode: 'edit' });
  return (
    <input
      value={String(snapshot.data.title ?? '')}
      onChange={event => controller.setField('title', event.target.value)}
    />
  );
}
```

各 `use*` hook 返回 `{ controller, snapshot }`，订阅随 effect 建立与清理，外部快照缓存保持 React 所需的稳定引用。控制器保存在组件 state 中，hook 不调用 `dispose()`：StrictMode 回放、`<Activity>` 隐藏与 Fast Refresh 都会清理并重建 effects、保留 state，与真正卸载无从区分。重显后同一控制器的草稿与动作照常可用；卸载后控制器随组件回收，进行中的列表查询不会被中止，迟到结果只写入已脱离的控制器。控制器对翻译运行时与历史来源的订阅只弱引用控制器，不会因为这些与应用同寿命的流而回收不了。表单与详情的字段、模式、关系候选更新保留本地草稿；内容实际变化的 `data` / `entity` 才重置输入。

## Angular

```ts
import { signal } from '@angular/core';
import { injectEntityForm, injectEntityList } from '@aiao/rx-model-angular/headless';

const source = signal({ fields, data, mode: 'edit' as const });
const form = injectEntityForm(source);
const list = injectEntityList(() => ({ query: activeQuery(), load }));
const title = form.snapshot().data['title'];
```

在注入上下文调用 `injectEntityForm`、`injectQueryBuilder`、`injectEntityList`、`injectEntityDetail`、`injectEntityDialog` 或 `injectQueryTable`。输入可以是普通对象、signal 或返回选项的 getter；需要跟随 signal 更新时传 signal/getter。返回的 `snapshot()` 是只读 signal，`DestroyRef` 销毁时自动清理。表单/详情输入按内容比较，其他配置更新不覆盖未提交草稿。

## Vue

```ts
import { reactive } from 'vue';
import { useEntityForm } from '@aiao/rx-model-vue/headless';

const options = reactive({ fields, data, mode: 'edit' as const });
const form = useEntityForm(options);
const title = form.snapshot.value.data['title'];
```

Vue 的同名 `use*` composable 返回 `{ controller, snapshot }`，`snapshot` 是 ref。传入响应式选项以跟随输入变化；组件卸载时清理订阅与控制器。

## 三框架对照

三端绑定都只做输入同步与订阅，状态转换全在核心控制器里，`controller` 就是核心实例，动作与事件三端相同。差别只在框架惯用的命名与响应式：

| 核心工厂（`@aiao/rx-model/headless`） | React（`/headless`） | Angular（`/headless`） | Vue（`/headless`） |
| ------------------------------------- | -------------------- | ---------------------- | ------------------ |
| `createEntityFormController`          | `useEntityForm`      | `injectEntityForm`     | `useEntityForm`    |
| `createQueryBuilderController`        | `useQueryBuilder`    | `injectQueryBuilder`   | `useQueryBuilder`  |
| `createEntityListController`          | `useEntityList`      | `injectEntityList`     | `useEntityList`    |
| `createEntityDetailController`        | `useEntityDetail`    | `injectEntityDetail`   | `useEntityDetail`  |
| `createEntityDialogController`        | `useEntityDialog`    | `injectEntityDialog`   | `useEntityDialog`  |
| `createQueryTableController`          | `useQueryTable`      | `injectQueryTable`     | `useQueryTable`    |

| 项目       | React                                | Angular                                                | Vue                            |
| ---------- | ------------------------------------ | ------------------------------------------------------ | ------------------------------ |
| 返回类型名 | `Use*Result`                         | `Inject*Return`                                        | `Use*Result`                   |
| 快照       | `snapshot`（值，随重渲染更新）       | `snapshot()`（只读 signal）                            | `snapshot.value`（shallowRef） |
| 输入       | 普通对象，每次渲染传入               | 普通对象、signal 或 getter（`AngularHeadlessOptions`） | 普通对象或 `reactive` / props  |
| 释放       | 不调用 `dispose()`，卸载后随组件回收 | `DestroyRef` 销毁时 `dispose()`                        | 卸载前 `dispose()`             |
| 别名       | `use*Headless`                       | `inject*Headless`                                      | `use*Headless`                 |

核心工厂另有 `create*Headless` 别名。

## 查询、列表与详情动作

`createQueryBuilderController` 复用已有 `QueryBuilderService` 的分组、规则、校验和查询转换，三端默认查询构建器用的也是它。`setFields` 更新字段元数据，`setMaxNestingLevel` 调整之后新增分组的嵌套上限；规则操作通过 `addRule`、`addGroup`、`updateRule`、`updateGroupCombinator`、`moveItem`、`remove` 和 `clear` 完成。

列表和 QueryTable 的 `load` 接收 `{ query, sorts, page, pageSize, signal }`，返回 `{ records, total? }`。`setQuery`、`setSorts`、`setPage` 会使旧查询失效并清掉旧页，与当前值相同时不做任何事；调用 `refresh()` 执行当前请求。刷新同一页时保留已有记录，失败通过 `snapshot.error` 暴露。过期结果不会回写，数据源应将 `signal` 传入自己的可取消请求。

三框架绑定把 `query`、`sorts`、`page`、`pageSize`、`records` 和 `capabilities` 视为可随宿主更新的输入，经 `syncInput()` 只转发相对上一次输入真正变化的项，并按查询、排序、分页、记录、能力的次序应用：同批传入的新页记录不会被随后的翻页清掉，重传等值输入也不会中止进行中的查询。控制器保存查询、排序与能力的副本，宿主原地修改这些对象后再同步同样能识别变化。`load` 与写入回调只在创建时读取。

`create`、`update`、`remove` 使用消费方提供的写入回调，沿用传入的 `capabilities`。同一实体的更新按调用顺序执行；有数据源时写入成功后重新查询。没有数据源时，`create` 在无查询、无排序的首页与默认列表的最新在前一致：新记录排在最前并保持每页条数，被挤出本页的最旧一条连同选择一起移出；有查询、排序或不在首页时清空当前页，等宿主补数据。写入开始会中止进行中的查询，公开 `loading` 随即回到 false；写入失败只以 rejected Promise 报告，不写入 `snapshot.error`，也不自动重新查询，需要时由消费方调用 `setError()` 或 `refresh()`。批量 `remove` 可能部分成功：成功项先从当前记录和选择中移除，失败原因以 `AggregateError.errors` 抛出，消费方应按实际结果提示并决定是否刷新。

### 活查询取数与合并写入

列表需要随库实时更新时，用 `watch` 代替 `load`（二者只能选一个）：`watch` 收到 `{ query, sorts, page, pageSize, limit }`，返回一个可订阅的结果流（RxJS 的 `Observable` 即可），每次推送都是这个窗口的完整结果。控制器在第一个订阅者登记时开始订阅、最后一个退订或 `dispose()` 时停止；查询、排序、分页变化时按新上下文重新订阅，旧流迟到的推送不会落进列表。第一次推送之前 `loading` 为 true。`loadMore()` 把窗口扩大一页（`limit` 加 `pageSize`）并重新订阅，期间保留已显示的记录；正在加载或已知没有下一页时什么也不做。`hasNext` 在没有总数时按窗口是否装满判断。写入之后不重新取数，`refresh()` 只是重新订阅并等下一次推送。默认 `EntityList` 就是这样接实体游标查询的（`createRepositoryListController`，固定条件与用户条件 AND 合并、排序按列表视图生成），数据随库实时更新。

`queueUpdate(id, changes)` 把同一微任务里排入的改动按行合并，交给 `onUpdateMany(rows)` 一次落库（默认列表的单元格编辑与粘贴走这里，`applyEntityRowChanges` 只写真正变化的字段、失败时还原）。排入即算未完成的写入，重排随之关闭，这一批落定后恢复。

缺省时换查询、排序或分页即清空选择，记录更新后只保留当前页仍在的记录。`retainSelection: true` 让已选的 id 跨这些变化保留，`select` 仍只能新选当前页里的记录；默认列表用它，关联选择弹窗里先勾选、再筛选找下一条时勾选不丢，确认时输出当前列表里勾选的实体。

### 撤销 / 重做与手动排序

列表与 QueryTable 可以接入默认列表用的同一套历史与手动排序，可用性判据与默认列表一致：

```ts
import { createEntityListController, defaultListOrderBy, describeHistoryBarrier } from '@aiao/rx-model/headless';

const metadata = getEntityMetadata(Task);
const list = createEntityListController({
  load, // 未按列排序时以 defaultListOrderBy(metadata) 作 orderBy，并返回 total
  history: rx.versionManager.history(),
  reorder: {
    metadata,
    fixedQuery: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] },
    commit: ({ id, prevId, nextId }) => repository.reorder(id, { prevId, nextId })
  }
});
const undoHint =
  list.snapshot.history?.canUndo ? null : describeHistoryBarrier('undo', list.snapshot.history?.undoBarrier ?? null);
```

- `history` 接 `@aiao/rx-plugin-history` 的作用域（与默认列表同一个）。`snapshot.history` 给出 `undoCount` / `redoCount`、`canUndo` / `canRedo` 与停止原因 `undoBarrier` / `redoBarrier`，后者交给 `describeHistoryBarrier()` 得到按钮停用时的说明；变化时发出 `historyChanged`。`undo()` / `redo()` 在没有可撤销 / 可重做的变更时什么也不做；执行前先中止进行中的查询，完成后有 `load` 时重新加载当前页。
- `reorder` 只对声明了 `manualOrder` 的实体有意义。`snapshot.reorder.canReorder` 与默认列表的拖拽开关同一判据（`canReorderEntityList`）：字符串主键、未按列排序、`query` 没有条件、固定条件钉住一条完整排序域（分组排序须对全部分组字段各一条等值条件）、首页即全部（总数已知且记录数等于总数）、不在加载中、没有只读行（`canEditRow` 缺省按 `capabilities.canEdit`，按行权限可传 `deriveRowCapabilities` 的结论）、没有未完成的更新、上一次重排已落定。`query` 只放用户条件，固定条件写在 `reorder.fixedQuery`，由 `load` 自行合并。
- `reorder({ id, prevId, nextId })` 在不能重排时拒绝且零写入，被移动的行或邻居不在当前列表时同样拒绝；成功后有 `load` 时重新加载，以数据库的顺序为准，没有时按邻居就地移动并发出 `reordered`。落库失败只以 rejected Promise 报告，记录保持原顺序，`snapshot.reorder.pending` 回到 false。
- 两项都只在创建时读取；`dispose()` 退订历史来源。

详情 `save(onSave)` 只把合法草稿交给持久化回调；创建实例和关系装配由消费方完成。`onSave` 返回 `false` 表示这次没有写入（如写入冲突还待用户选择）：保存结束、详情保持打开、不记错误，发出 `saveDeclined`；`saveEntityDetail(controller, onSave)` 给出这次保存的结局（`saved` / `invalid` / `declined` / `superseded`），只有 `saved` 时才该关闭弹窗或通知宿主。重复保存会拒绝；保存期间切换数据、继续编辑、取消或关闭后，迟到的成功不会覆盖新草稿或重新关闭新会话。保存失败一律通过 rejected Promise 抛出，仍属于当前会话的另记进快照（见下）。`cancel()` 重置草稿，`close()` 关闭状态；自己的弹窗应连接这两个动作及结果处理。对话框的 `setData` 按内容比较，与最近一次数据结构相同时不发布 `dataChanged`：宿主每次渲染重建同样内容的 `data`（如 React 里的内联对象）不会引发重渲染循环，数据里的函数按引用比较，需保持引用稳定。

### 保存失败与错误摘要

保存时传入 `metadata`，控制器就能把唯一、CHECK 与区间排他约束的拒绝归到字段，并换成不含 SQL 与物理表名的文案：

```ts
await saveEntityDetail(detail, persist, { metadata: getEntityMetadata(Asset) }).catch(report); // 原始异常照常抛出

const { issues, summaryVisible, saveFailure } = detail.snapshot;
const besideFields = [...detail.snapshot.form.visibleErrors, ...saveIssueFieldErrors(issues)];
```

- `issues` 是还没解决的问题：已揭示的校验错误与保存失败合成一份，按表单顺序排列。一条约束涉及几个字段也只有一条，`fields` 列出其中能在表单里改的；`fields` 为空的是表单级问题（没有权限、连接中断、原因不明，或只涉及隐藏、只读字段），只能放进摘要。`saveIssueFieldErrors(issues)` 把保存问题按字段展开。
- `summaryVisible` 表示该不该显示摘要：只在提交失败那一刻出现，条件是问题不止一条单字段问题；修到只剩一条单字段问题或清零时收起。有两个例外：提交失败时停在关系页签上，单字段问题也出摘要；相关字段后来变成只读或隐藏，保存失败没有字段可放时，摘要也会出现。所以要随快照更新，不要只在提交失败时读一次。
- `focusIssues()` 在 `submitRejected`、`saveFailed` 之后、界面渲染完成时调用。返回 `'field'` 表示已请求聚焦唯一出错的字段，`'summary'` 表示应由你聚焦摘要，`null` 表示不要动焦点。点摘要里的一条时调用 `focusField(field)`，它会先切回表单页签。
- `saveFailure` 是归因（`kind`、`fields`、提交时的值与原始异常 `cause`），`error` 是原始异常。不用详情控制器、自己保存时，用 `attributeEntitySaveFailure(error, data, metadata)` 得到同一份归因。

归到字段的失败，改了相关字段才清除，改无关字段保留；没有归到字段的，改任意字段即清除；再次提交、取消、`setData`、`open()` 与 `close()` 都会清除，切换语言、字段配置变化只重算文案。保存期间改过草稿、之后才失败的：归到字段的只在这些字段仍是提交时的值才显示，没有归到字段的照常显示；已经换了会话的不显示。

### 详情的关系页签

`buildDetailTabs(metadata, i18n)` 生成与默认详情页相同的页签：首个是基本信息表单，其后每个一对多、多对多关系各一个 `type: 'table'` 的页签，带 `relationName`、`relatedEntityName`、`relationKind` 以及外键或映射属性。关系视图用一个列表控制器展示，固定条件与新建预填取自默认详情页关系表格用的同一组函数：

```ts
import {
  buildRelationFixedFormData,
  buildRelationFixedQuery,
  createEntityListController
} from '@aiao/rx-model/headless';

const fixedQuery = buildRelationFixedQuery(tab, entity.id); // 一对多按外键，多对多按「映射属性.id」
const fixedData = buildRelationFixedFormData(tab, entity.id); // 一对多预填外键，多对多为 undefined
const related = createEntityListController({
  load: async ({ query }) => {
    const user = (query as RuleGroup | undefined)?.rules ?? [];
    const where = { combinator: 'and', rules: [...(fixedQuery?.rules ?? []), ...user] };
    return { records: await firstValueFrom(repository.find({ where })) };
  },
  onCreate: async data => {
    const comment = Object.assign(new Comment(), data, fixedData);
    await comment.save();
    return comment;
  }
});
```

实体还没有主键时两个函数都返回 `undefined`，这时不展示关系视图。

## 未保存输入

`createEntityDirtyTracker()`（`EntityDirtyTracker`）汇总「有没有未保存输入」，三端默认 `EntityList` / `EntityDetail` 的 `onDirtyChange` / `dirtyChange` / `dirty-change` 都由它判定，自建表单与弹窗也可以直接用：

```ts
import { createEntityDirtyTracker } from '@aiao/rx-model/headless';

const dirty = createEntityDirtyTracker();
const stop = dirty.subscribe(value => setLeaveGuard(value));

form.subscribe((_snapshot, event) => {
  if (event.type === 'fieldChanged') dirty.recordField(event.event);
});
dirty.setSource('children', childList.hasDrafts); // 嵌套部件的状态
dirty.reset(); // 保存成功、交给宿主、取消、关闭时
stop();
```

- `recordField(event)` 记下表单的字段变化：每个字段在一次编辑里第一次变化时的 `previousValue` 是基线，之后取值与基线结构相同就不算未保存；`null`、`undefined` 与空串都算空值、彼此相等（表单把清空的输入解析成 `null`）。它不读表单控制器的 `dirty`：默认详情把用户输入回灌成表单的 `data`，每次回灌都把表单基线挪到最新输入。
- `setSource(key, dirty)` 报告具名子来源（对话框里的详情、关系 Tab 里的嵌套列表、随父实体保存的本地草稿），任一来源为 `true` 即为 `true`；没通过解析的输入不产生字段变化，默认详情按表单快照里有没有 `rawInput` 报成一个来源；`reset()` 结束一次编辑，字段与子来源一起清空。
- 只在状态真正变化时通知。订阅即对齐：订阅时已有未保存输入立即通知 `true`；取消订阅时这个监听最近收到的是 `true`，就补发 `false`。每个监听看到的都是从 `false` 开始、以 `false` 收尾的交替序列，组件卸载时取消订阅，宿主就不会停在 `true`。

## 接入真实应用

三个演示应用各有一个只经 headless 入口驱动的示例页 `/headless`（`apps/dev-rx-{angular,react,vue}/` 的 `pages/headless/`）：表单、筛选、列表、详情与弹窗的 DOM、控件和样式都是页面自己的，不渲染默认组件。`apps/dev-rx-*-e2e/src/headless-entity.spec.ts` 是三端同一份用例，在生产构建上跑。

演示应用本身带 Tailwind / daisyUI 管线。完全不用这套管线的最小示例在仓库的 `scripts/examples/headless-ui/`：React、Vue、Angular 各一个入口，共用一份普通 CSS 和一个内存数据源，只从公开入口导入（`@aiao/rx`、`@aiao/rx-model/headless` 与各框架的 `/headless`），完成新建、筛选、列表与详情编辑。Vue 示例用渲染函数，不需要 SFC 编译；Angular 示例按 JIT 运行，组件输入输出用装饰器声明。发布消费门禁会把三个示例装进工作区外的消费者里构建，并在 Chromium 里跑完整场景（见下文「依赖和交互责任」）。

下面是接入时需要留意的点。

### 查询构建器的字段、操作符与输入类型

字段、操作符和输入类型都从 `/headless` 取，不必为此引入根入口：

```ts
import { createSchemaFromEntity, getDefaultOperatorRegistry, getInputType, modelText } from '@aiao/rx-model/headless';

const fields = createSchemaFromEntity(getEntityMetadata(Article), {
  fieldFilter: field => ['title', 'viewCount'].includes(field.name)
});
const operators = getDefaultOperatorRegistry().getForField(fields[0]);
const kind = getInputType(field.type, rule.operator, field.enum); // 'string' | 'number' | 'enum' | 'none' …
```

规则的 `value` 按控件传入的值原样记录，数值字段请把输入框文本转成 number 再写入。能力约束同样来自这里的 `deriveEntityCapabilities(metadata, { readOnly, grants })`（`grants` 取 `rx.grants.snapshot`，快照变化时重新传），传给列表的 `capabilities`；声明了规则形式的实体按行能不能改、能不能删用 `deriveRowCapabilities()`，见[界面按行派生](../model-definition/permissions.md#界面按行派生)。

### 查询构建器的联动、拖放与错误定位

新增规则从哪个操作符起步、换字段与换操作符时怎么重置值和子查询、拖放落点换算成哪个分组的第几位，三端默认查询构建器调用的都是 `/headless` 里的同一组函数。自定义展示用它们，就能得到与默认构建器相同的结果：

```ts
import {
  defaultQueryRule,
  defaultQuerySubcondition,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  resolveQueryDrop
} from '@aiao/rx-model/headless';

controller.addRule(groupId, defaultQueryRule(fields[0])); // 关系字段 exists、键值字段 null、其余 =
controller.updateRule(rule.id, queryRuleFieldChange(fields, name)); // 换字段：重置操作符与值，清掉子查询
controller.updateRule(rule.id, queryRuleOperatorChange(operator)); // exists / null 类清空值，非 exists 类清掉子查询
const where = defaultQuerySubcondition(field.relationFields ?? []); // 关系规则「添加子条件」的起点

// 拖放：position 为 'before' | 'after' | 'into'；目标不存在、放进规则或拖到自身时返回 undefined
const to = resolveQueryDrop(controller.snapshot.state.rootGroup, draggedId, targetId, position);
if (to) controller.moveItem(draggedId, to.groupId, to.index);
```

换字段与换操作符的结果里，`where: undefined` 是显式的键：`updateRule` 按展开合并，自己拼更新时漏掉这个键等于保留旧子查询。

`snapshot.validation.errors` 里每条错误带 `ruleId`。同一字段有多条规则时，据此把错误显示在出错的那一行；子查询里的错误归到外层的关系规则，`field` 带外层字段前缀（如 `author.name`）。

### 新建表单的基线

默认组件创建实体时先用 `entityManager.instantiate(Entity)` 建草稿，保留实体构造函数里的默认值。控制器缺省的基线 `createDefaultFormData` 把未填字段置 `null`，整份 `data` 拿去建实体会覆盖这些默认值；遇到带默认值且 NOT NULL 的列（示例里 `Article.viewCount`）写入直接失败。新建时用实例化的草稿作基线：

```ts
const blank = entityToFormData(rx.entityManager.instantiate(Article), fields);
const form = createEntityFormController({ fields, data: blank, mode: 'create' });
```

也可以只持久化 `submit()` 返回的 `changes`：没改过的字段不在其中。

### 国际化

控制器不会自动读取应用的翻译运行时：表单、详情和查询构建器的 `i18n` 选项缺省时用内置中文。把应用的运行时传进去（各框架 `@aiao/rx-i18n-{react,vue,angular}` 的 `useI18nRuntime()`），校验文案才跟随应用语言；内置操作符的展示文案用 `modelText(operator.labelKey, undefined, i18n)` 翻译。随包目录只带中文，要显示英文需在应用的运行时里注册英文目录，两个目录都从 `/headless` 取：

```ts
import { modelEnMessages, modelMessages } from '@aiao/rx-model/headless';

const catalogs = [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }];
```

运行时带 `changes$`（应用的 `I18n` 就有）时，控制器会在语言或目录变化后用新语言重建已显示的校验文案，不必自己触发：表单与查询构建器重新发出 `validationChanged`（详情经 `formChanged` 转发），数据、输入和查询输出都不变；没有错误可刷新时不重建也不通知。重新校验不改草稿，所以详情进行中的保存不受影响。订阅只弱引用控制器：宿主不调用 `dispose()`（如 React 绑定，卸载后随组件回收）时，控制器被回收后订阅随之清理。

字段配置里的显示名由你构建（例如 `buildFormFields(metadata, mode, i18n)` 的系统字段名），语言变化后用 `setFields` 重建。`setFields` 会发出 `reset`，但保留同类型字段尚未修正的解析失败；自己保存输入文本的控件，不要在 `reset` 时无条件清空仍有解析错误的字段。

### 列表何时取数

用 `load` 时列表控制器不会自己取数：查询、排序、分页变化只会清掉旧页，之后要调用 `refresh()`（用 `watch` 时控制器自己订阅，见上文）。不要把整个快照当依赖，用序列化后的请求键触发：

```ts
const key = JSON.stringify([snapshot.query, snapshot.sorts, snapshot.page, snapshot.pageSize]);
useEffect(() => {
  void controller.refresh().catch(() => undefined); // 失败已写入 snapshot.error
}, [controller, key]);
```

### 各框架的注意事项

- **Angular**：signal 输入在组件实例化后才可读取，而 `injectEntity*` 在注入上下文里立即读取选项。选项依赖输入时，先用占位选项创建，再由 effect 写入真实选项（默认表单组件也是这样做的）。
- **三个框架通用**：详情的 `tabs` 与 `activeTab` 只在创建时读取，绑定不会同步后续变化；页签要随宿主更新时调用 `controller.setTabs(tabs)`，内容变了会回到第一个页签。Tab 只随模式显隐时，保持 `tabs` 不变，在自己的模板里隐藏不需要的 Tab。
- **Vue**：`useEntity*` 返回的 `controller` 不能放进 `reactive` / `ref`，ES 私有字段会报 `Cannot read private member`，直接使用返回值即可。列表与 QueryTable 的 `history`、`reorder` 只在创建时读取，绑定按原对象使用：选项放进 `reactive()` 时它们也不会被深层代理（实体元数据里冻结的 Map 经代理读取会抛错）。
- **自有弹窗的焦点**：`<dialog>.showModal()` 提供焦点约束，但弹窗随组件卸载后浏览器不会把焦点还给打开它的元素；打开前记下 `document.activeElement`，关闭时自己 `focus()`。

## 依赖和交互责任

四个公开包的 `/headless` 是独立构建入口，VTable 为可选 peer。默认 `EntityTable` / `QueryTable` 渲染或 VTable 列工具仍需安装表格 peer。`pnpm verify:headless-consumer` 检查构建产物入口及拒绝 VTable 的运行时导入，四个模型包或该脚本有改动时 CI 的 extras job 同样执行；它复用工作区第三方依赖。仓外安装由发布消费门禁的 `model-headless` 组合验证（`pnpm nx run @aiao/source:release-consumers -- --combo=model-headless`）：真实 tgz 在工作区外分别用 npm 与 pnpm 安装、不装 VTable，四个 headless 入口类型检查、打包并在 Node 里运行；`scripts/examples/headless-ui/` 的三个示例在消费端类型检查、打包成浏览器产物，并在 Chromium 里走完新建、筛选与详情编辑，同时核对页面只有示例自己的样式表、axe 零违规。

库只提供可读的状态：表单快照的 `visibleErrors`，字段快照的 `readonly`、`hidden` 与 `config.required`，详情快照的 `issues` 与 `summaryVisible`，`submit()` 返回的错误列表，弹窗的开关与结果；不渲染元素，也不设任何 ARIA 属性。消费方据此接线：控件配原生标签（`<label for>`）或 `aria-label`；出错时给控件加 `aria-invalid`，用 `aria-describedby` 指向错误文本；必填加 `aria-required`，只读字段禁用控件；单独的表单提交失败时把焦点移到第一个出错的控件，详情按 `focusIssues()` 的结果移动；提交 / 取消的键盘行为；自定义弹窗的初始焦点、焦点约束与关闭后的焦点恢复（`<dialog>.showModal()` 负责前两项）。三端 `/headless` 示例页按这套接线，`headless-entity.a11y.spec.ts` 用 axe 与焦点断言核对。默认组件的样式接线见[样式接入](styling.md)。

## 渐进迁移

1. 先选一个表单换成自定义控件，事件处理接到共享控制器（对照 `scripts/examples/headless-ui/` 里同框架的示例）。
2. 确认标签、错误关联、键盘和焦点行为（见上文的接线清单），再扩展到查询、列表和详情。
3. 同页可以并存默认组件与 headless 消费方：默认查询构建器与自定义展示用的是同一个控制器，查询输出相同；默认表单复用表单控制器，也可以经 `controller` 输入接你自己的表单控制器；默认列表的状态在活查询模式的列表控制器里（独立数据源 `dataSource` 时由宿主的数据源负责），默认详情的页签、表单草稿与保存会话在详情控制器里。
4. 不再需要默认组件时可以去掉 Tailwind / daisyUI 管线；只用 `/headless` 入口时 VTable 也不必安装。
