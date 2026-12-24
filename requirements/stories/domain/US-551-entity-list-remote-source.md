---
id: US-551
title: 三端 EntityList 的数据源支持服务端查询与分页
status: In Review
priority: High
epic: epic-010-model-driven-admin-framework
created: 2026-12-24
updated: 2026-12-24
tags: [domain, rx-model, entity-list, query-builder, tri-framework]
---

# 用户故事：三端 EntityList 的数据源支持服务端查询与分页

## 作为/我想要/以便

**作为** 数据只在服务端、按游标分页的后台应用开发者
**我想要** 把服务端查询接进 `EntityList`，筛选、续取、失败重试与计数都用标准列表的
**以便** 这类页面与其他列表页是同一套界面，不用另写工具栏、筛选栏和底栏

## 使用方踩到的症状

[US-550](US-550-entity-list-data-source.md) 的数据源要求一次给出完整投影，远端分页写明不在范围内。aiao-enterprise 管理后台的用户与登录记录由服务端按游标分页，
不能把全部用户或登录记录取到浏览器里。它只能直接用 `rx-query-table`，自己写了三套筛选栏、一个「已加载 N 条」底栏和失败重试，与标准列表的操作方式不一致。

接标准列表时还缺四处，逐条对应现状：

1. **筛选在内存里做。** `projectEntityList()` 对 `records` 逐行匹配条件，只有部分行时结果是错的。
2. **给得出服务端表达不了的条件。** 查询构造器按字段类型给操作符，允许 OR 与嵌套分组；服务端只收具名参数。
3. **枚举值照原样显示。** `FieldMetadata.enum` 只有值，组织、应用这类标识在下拉框里是一串 ID。
4. **`view` 必填，关闭详情后焦点回不去。** 登录记录没有详情；用户详情是列表旁的面板，列表不知道它什么时候关闭。

## 范围边界

### In Scope

- `EntityListDataSource.remote`：条件交给宿主取数，触底、键盘与「加载更多」按钮续取，已加载与总数的计数。
- 数据源的 `error` 与 `refresh`：取数失败的说明、重试与刷新，完整投影同样可用。
- 数据源的 `filterFields` 与 `flatFilter`，`QueryBuilder` 的 `flat`；`FieldMetadata` 的 `operators` 与 `enumLabels`。
- 数据源的 `view` 可省略，返回值不限；只有返回 Promise 时，在它完成后把焦点放回原行。
- Angular / React / Vue 同名同语义，同一组用例。

### Out of Scope

- 服务端排序与分组：有 `remote` 时工具栏不给这两项，列头也不能排序。使用方目前没有需要排序的服务端列表。
- 取数控制器：续取、乱序丢弃与错误文案由宿主负责，列表只约定何时调用。
- `remote` 与 `fixedQuery` 一起用：两者同时给出时抛错，数据的固定范围由宿主写进自己的 `load`。
- 按表格高度自动补取：首页没撑满表格时由「加载更多」续取。
- 日期条件精确到分钟：查询构造器的日期控件只到天（[US-548](US-548-model-inputs-ui-sdk.md)），登录记录按时刻排查时仍要翻页。
- 不提供 AiaoRx 实例也能渲染：宿主给一个没有实体、没有连接的空实例即可。

## 验收标准

| #   | Given                              | When                               | Then                                                                                                                                                                                                                                                                                                                | 状态 |
| --- | ---------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 数据源带 `remote`                  | 列表显示、换条件、清除筛选、点刷新 | 每次以当前条件调用一次 `load`；初始条件只取一次；换实体时重新载入当前的初始条件，也只取一次，同时换初始条件时用新的；交给宿主的条件是普通对象，可以用 `structuredClone` 复制；宿主发布新快照不触发取数，字段晚到时除外（见第 5 条）；同时给了非空的 `fixedQuery` 时抛错，一次都不取                                 | ✅   |
| 2   | 已取到一部分行，或首页是空的       | 滚动到底、键盘到底或点「加载更多」 | `hasMore` 为真且 `loading`、`loadingMore` 都为假时调用 `loadMore`；计数写「已加载」，旁边有「加载更多」，取数中停用、出错时不显示；取完写总数，之前不显示「暂无数据」；取完时焦点在按钮上就交给表格的当前行，没有行时交给列表本身，不在按钮上就不动；列定义不重建                                                   | ✅   |
| 3   | 取数失败                           | 查看列表并点重试                   | 顶部显示宿主给的说明，焦点在「加载更多」上时交给「重试」；服务端查询重发最近一次发出的那种请求：续取失败续取，刷新或换条件失败按当前条件从头取，旧行还在或已经取完也一样，取到之前触底不续取；完整投影由宿主重取；一行都没有时不显示成「暂无数据」                                                                  | ✅   |
| 4   | 数据源带 `remote`                  | 打开视图设置与列头                 | 没有排序与分组，字段顺序与显隐照常；不带 `remote` 的数据源保持 US-550 的行为                                                                                                                                                                                                                                        | ✅   |
| 5   | 数据源带 `filterFields`、平铺条件  | 打开筛选，或传入初始条件           | 只列出这些字段；没有且 / 或切换与分组；两项以上用「或」、带分组、同一字段的同一操作符重复时不能确定，并说明原因，切换语言时说明跟着换；服务端查询收到这样的初始条件，或条件里有这些字段之外的字段、字段不允许的操作符时不取数，在顶部说明原因，清除或改好筛选后取数；条件用到的字段晚到时，到了以后按当前条件取一次 | ✅   |
| 6   | 字段限定了操作符、给了枚举显示名   | 新增条件、选值、看单元格           | 只有限定的操作符，从第一个起步；下拉框与单元格显示名称，交出去的仍是原值                                                                                                                                                                                                                                            | ✅   |
| 7   | 数据源没有 `view`，或返回 Promise  | 看操作列；用键盘打开并关闭详情     | 没有查看与删除时不出操作列，运行时出现或消失时右侧冻结列数跟着变；只有返回 Promise 时，它完成后焦点回到原行                                                                                                                                                                                                         | ✅   |
| 8   | aiao-enterprise 的后台换用标准列表 | 用发布的包在真实浏览器里走一遍     | 三个列表页都用 `rx-entity-list`，续取后滚动位置保留，筛选、重试、键盘与焦点行为符合上面各条                                                                                                                                                                                                                         | ⚠️   |

AC#8 目前用本仓库构建的包以 `file:` 方式安装验证，发版后换成正式版本复验。

验收证据：

- AC#1～5、7：三端 `src/__tests__/entity-list/entity-list-remote.real.spec.*`，普通列表换实体在同目录的 `entity-list.real.spec.*`，`pnpm nx run-many -t test -p rx-model-angular rx-model-react rx-model-vue`；取数命令与状态在 `packages/rx-model/src/__tests__/entity-list/source-fetch.spec.ts`，投影、排序开关、操作列与抛错在同目录的 `data-source.spec.ts`，交还焦点在 `packages/rx-model/src/__tests__/entity-table/vtable/row-navigator.spec.ts`；Angular 的服务端渲染在 `entity-list-ssr.spec.ts`。
- AC#2 的「列定义不重建」：`packages/rx-model/src/__tests__/readme.spec.ts` 用 README 的示例连续生成两份快照，比较两份的列。
- AC#7 的冻结列数：`packages/rx-model/src/__tests__/entity-table/vtable/table-operations.spec.ts`。
- AC#5、6：`packages/rx-model` 的 `operator-registry.service.spec.ts`、`rule-linkage.spec.ts`、`services/headless.spec.ts`，三端 `query-builder.real.spec.*` 与 `value-input.real.spec.*`。

## 技术笔记

- 列表仍是展示层：`remote` 只有状态（`hasMore`、`loadingMore`）和两个动作（`load`、`loadMore`），不引入第二套控制器。
- 三端共用 `source-fetch.ts`：`createEntityListSourceFetcher()` 决定一次取数发不发、重试发哪一种，`deriveEntityListSourceState()` 给出错误说明、计数、「加载更多」与空态，端内只接线。
- 数据源经 `resolveEntityListSource()` 进列表，与 `fixedQuery` 的冲突在这里抛错，先于第一次取数。固定条件是给完整投影在内存里筛的；静默忽略会让宿主以为限定了范围，实际多显示数据。
- 初始条件常来自网址，所以平铺数据源表达不了它时不抛错，在列表里说明原因，用户清除筛选就能继续。不到两项条件时用「且」还是「或」结果一样，不算不平铺。
- 初始条件的字段与操作符也要检查：查询构造器给不出 `filterFields` 之外的条件，服务端若忽略不认识的参数，返回的行看起来像筛过、其实没筛。条件的值不检查，由服务端判断。
- 字段可能比初始条件晚到，这时第一次取数会被拦下。所以三端按条件与 `canLoad`（条件能不能交给服务端）决定何时取数，从不能变成能时取一次；它是布尔值，宿主发布普通的新快照不会重取。
- 「加载更多」取完或出错就从页面移除，焦点在它上面会掉到 `body`。移除之后看不出焦点原来在哪，所以三端都在更新页面之前判断，更新之后再交给 `loadMoreFallback` 指定的位置；表格一侧用 `restoreRowFocus({ current: true })`，不滚动表格。Angular 的 `effect` 在服务端渲染时也执行，那里没有焦点可交，直接跳过。
- 换实体时重新载入初始条件对普通列表同样成立：新列表第一次查询就用它，不会先不带条件查一次。
- 每取一页宿主都会发布新快照。`sameSourceColumns()` 按引用比较列用到的成员，没变就沿用原来的列定义，表格不重建列，手动调过的列宽与滚动位置都保留。所以宿主要让 `fields` 与各个回调保持同一引用。
- VTable 换列、换行时都按自己的 `options.rightFrozenColCount` 重设冻结列数，只改表格上的同名属性会在下一次换行时变回去；`updateTableRecords()` 在换列之前改选项。
- 不分组时不给 VTable `groupBy`：它把空数组也当成在分组，行序号会全部变成 0，这在既有的实体列表上同样发生。右侧只冻结操作列，没有操作列时不冻结。
- `packages/rx-model/vite.config.mts` 不改短顶层名字。Angular 的开发构建不压缩，esbuild 为 `@ui-sdk/core` 顶层的对象剩余语法生成 `_a` 时不查重名，`rx-model` 产物里若也有顶层的 `_a`，用到 `EntityList` 的页面就报「已声明」而白屏。`rx-plugin-sync` 与 `rx-plugin-team` 的产物里也有这个名字，和它们一起用的 Angular 应用在开发构建里会碰到同一个问题。
- `flatFilter` 与 `remote` 分开：服务端能接收完整 `RuleGroup` 时只用 `remote`。

## 实现文件

- `packages/rx-model/src/entity-list/data-source.ts`、`source-fetch.ts`、`list-view.ts`
- `packages/rx-model/src/entity-table/vtable/table-operations.ts`
- `packages/rx-model/src/query-builder/`（字段元数据、操作符注册表、规则起步、平铺校验）
- `packages/rx-model-{angular,react,vue}/src/entity-list/` 与 `src/query-builder/`
- `packages/rx-model/vite.config.mts`

## References

- [US-550 独立数据库的模型数据源](US-550-entity-list-data-source.md)
- [US-529 实体列表视图配置](US-529-entity-list-view-settings.md)
