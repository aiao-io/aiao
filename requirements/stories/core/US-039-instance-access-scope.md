---
id: US-039
title: 整库一个作用域：库里每一行都属于同一个团队时，实体不带作用域列也能按授权快照判定写入、三端按权限显隐
status: Done
priority: Medium
epic: epic-015-identity-scoped-sync
created: 2026-11-28
updated: 2026-11-29
tags: [core, permission, rxdb-model, identity]
---

<!--
INVEST 检查清单:
- [x] Independent: 建在已交付的 US-029 上，只多一种作用域来源；判定点、快照、fail-closed 与界面派生都沿用
- [x] Negotiable: 声明的键名（实体侧怎么写「取库级作用域」、实例侧怎么给值）可协商；「一个库一个作用域键、不读前像、与行作用域同一套判定」已定
- [x] Valuable: Admin 团队库按「用户 × 团队 × 应用」分库，业务实体没有团队列，今天声明不了作用域，三端 EntityList 用不上授权快照，见「现状」
- [x] Estimable: US-029 的判定（`permission-rules.ts`）与界面派生（`entity-capabilities.ts`）各加一个分支
- [x] Small: 一个声明形式、一个实例选项、两处判定分支
- [x] Testable: 沿用 US-029 的契约套件，PGlite 与六个 SQLite 系后端同一组断言
-->

# 用户故事：整库一个作用域

## 作为/我想要/以便

**作为** 按团队、租户或项目分库的 local-first 应用开发者
**我想要** 在打开库时声明「这个库属于作用域 `team:<teamId>`」，实体只写增删改各要求哪项权限
**以便** 没有 `edit` 的成员在本地写入口当场被拒、三端实体列表按同一份授权快照隐藏新增、编辑与删除，而不必给每个业务实体加一列只为承载作用域的团队 id

## 立项

[US-029](US-029-rbac-owner-role-permission.md) 把「全局作用域（不随行变化的固定作用域）」放在范围外，写明「出现具名使用方时追加」。2026-11-28 具名使用方出现：Admin 团队库。owner 同日定方向，Admin 连 Supabase 走平台标准逻辑，平台缺的补成可复用能力；Admin 接入由 [ADMIN-US-224](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-224-team-database-standard-grants.md) 承接。

## 现状

1. **作用域只能来自行属性。** US-029 的声明要求 `access.scope.property` 指向实体上已声明、`string` / `uuid`、不可空的普通属性，行的作用域键 = `prefix` + 属性值；不满足在配置期报错，引擎不自动补列。
2. **Admin 团队库整库属于一个团队。** 团队库按 [`teamDatabaseName()`](../../../rxdb-admin-template/packages/collaboration/src/client/team-database.ts) 的「用户 × 团队 × 应用」分库，实体是应用业务实体的克隆（资产分类、资产、维护记录），没有团队列；给它们加列会进入协作的 schema 清单与三端默认表格。
3. **于是 Admin 手写了权限显隐。** 团队任务编辑用的三端 `EntityList` 只收命名空间、实体名与未保存回调，资产实体没有声明 `permissions` / `access`，每一行都可编辑；真正的拦截是「打开任务要求是作者且有 `edit`」与服务端上传时的校验，协作界面另按内存里的成员列表判 `hasPermission()`（旧的 `workspace-view.ts`，已随共享工作台改版下线），离线没有可用的权限记录。

## 范围边界

### In Scope

- **实例侧**：打开库时可以给出库级作用域键（非空字符串，如 `team:<teamId>`），存进实例配置，不随运行时改变；换作用域就是换库。
- **实体侧**：声明「作用域取库级」的形式，配合 US-029 的规则 `{ requires }`；与按属性的作用域互斥，同一实例里不同实体可以各用一种。
- **判定**：create / update / delete 都按库级作用域查授权快照，不读前像（作用域不随行变化）；快照未取到时 fail-closed；批量任一行被拒整次拒绝；违规清单的形状与 US-029 一致。
- **校验**：实体声明了库级作用域而实例没给作用域键、作用域键为空、同一实体两种作用域都写，均在配置期报错。
- **界面**：`deriveRowCapabilities` / `deriveCreateCapability` / `deriveWriteBlockedReason` 与 `buildEditableColumns({ grants })` 支持库级作用域；Angular / React / Vue 的 `EntityList` 随 `snapshot$` 即时重算，三端跑同一组 e2e。
- **授权来源不变**：远端 `callerGrants()`（Supabase 的 `rxdb_caller_grants()` 返回 `team:<id>` 这一行即可）或无远端时 `rxdb.grants.set()`。

### Out of Scope

- 一库多作用域、作用域键在运行时切换。
- 按作用域隐藏读：读授权仍由服务端裁决（US-033），本地只管写。
- 字段级权限、角色注册表（同 US-029）。

## 验收标准

| #   | 前置条件                                                                | 操作                                 | 预期结果                                                                     | 状态 |
| --- | ----------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------- | ---- |
| 1   | 库级作用域 `team:t1`，实体增删改要求 `edit`；快照有 `team:t1` 的 `edit` | 经公开写入口增删改                   | 全部放行；判定不读前像                                                       | ✅   |
| 2   | 同上，快照只有 `team:t1` 的 `read`                                      | 新建、修改、删除，及含一条违规的批量 | 都抛 `PermissionDeniedError`，违规带作用域、所需权限与原因；批量一条都不写   | ✅   |
| 3   | 快照未取到                                                              | 写入                                 | fail-closed，原因是「授权未知」                                              | ✅   |
| 4   | 实体声明库级作用域而实例没给作用域键；或同一实体两种作用域都写          | 打开库                               | 配置期报错，写明实体与缺的配置                                               | ✅   |
| 5   | 三端 `EntityList` 绑定库级作用域的实体                                  | 快照从 `edit` 降为 `read`，再升回    | 不刷新页面：新增入口隐藏、所有行只读、删除入口消失；升回后恢复；三端结果一致 | ✅   |
| 6   | 远端是 Supabase，`rxdb_caller_grants()` 返回 `team:t1`                  | 连接、离线重开                       | 快照来源 `remote`，离线重开沿用上次快照，判定与界面同 AC#1、#5               | ✅   |
| 7   | 按属性作用域的实体（US-029 的 `CatalogItem`、`TenantNote`）             | 跑 US-029 的契约套件                 | 结果不变                                                                     | ✅   |
| 8   | PGlite 与六个 SQLite 系后端                                             | 跑同一组库级作用域契约用例           | 结果一致                                                                     | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～#3：核心 [`entity-database-scope.spec.ts`](../../../packages/rxdb/src/__tests__/entity/entity-database-scope.spec.ts)（替身适配器，断言写有没有发出去、前像读没读）。「AC#1 快照有 team:t1 的 edit」：门面 `Repository`、`EntityManager` 与实体实例的增删改全部写出，仓储的 `find` 一次都没调（不读前像），批量也不读；「AC#2 只有 team:t1 的 read」：每个入口都报 `PermissionDeniedError`，违规项是 `{ entity, operation, id, scope: 'team:t1', requires: 'edit', reason: 'missing-permission' }`，含一条违规的 `saveMany()` 连合规的按属性作用域那一行也没写；「AC#3 快照未取到」：原因是 `grants-unknown`。重排按 update 判、作用域取本库的。
- AC#4：同一份 spec 的「US-039 AC#4 配置期报错」：实体取库级作用域而实例没给作用域键时 `validateEntityMetadata()` 报 `access.scope` 的 `invalidAccess`、`RxDB.init()` 的消息点名实体与 `RxDBOptions.access.scope`；实例的 `access` 为空串、不是字符串、不是 `{ scope }` 或多了键，构造时抛 `RxDBError`；`scope` 写成别的字符串、或按属性的声明里混进 `database` 键，`invalidAccess` 说明只有两种写法。「两种作用域都写」在类型上写不出来（`access.scope` 只有一个键）。
- AC#5：三端真实组件用例（真 `EntityList`、真 RxDB、内存适配器）各一组「US-039 库级作用域：每一行都按本库的作用域判」：[React](../../../packages/rxdb-model-react/src/__tests__/entity-list/entity-list.real.spec.tsx)、[Angular](../../../packages/rxdb-model-angular/src/__tests__/entity-list/entity-list.real.spec.ts)、[Vue](../../../packages/rxdb-model-vue/src/__tests__/entity-list/entity-list.real.spec.ts)。快照从 `edit` 降为 `read`（别的团队有 `edit` 也不算数）再升回，不重新挂载：新增入口隐藏、两行都只读、删除入口消失，升回后恢复，三端断言相同。派生口径在 [`entity-capabilities.database-scope.spec.ts`](../../../packages/rxdb-model/src/__tests__/entity-capabilities.database-scope.spec.ts) 与 `build-editable-columns.spec.ts` 的库级作用域用例。应用层的三端 e2e 由 Admin 的 ADMIN-US-224 承接，原因见技术笔记。
- AC#6：[`identity-grants-only-stack.spec.ts`](../../../packages/rxdb-adapter-supabase/src/__tests__/identity-grants-only-stack.spec.ts) 的两条「US-039 AC#6」：本库的作用域取调用者自己的 `user:<id>`（两种栈上 `rxdb_caller_grants()` 都给它 `edit`），连接后快照来源 `remote`、库级作用域实体的写放行；IndexedDB 持久化的库离线重开（同一地址、请求发不出去），沿用读回的快照照样放行；本库的作用域取别人的 user 区时写被拒，违规点名本库的作用域。共享栈与只装最小安装集的一次性栈（`test-identity-grants-only-stack`）上都通过。界面一侧同 AC#5。
- AC#7：US-029 的契约用例不改断言、全部通过：核心 `entity-access-enforcement.spec.ts`、`entity-access-declaration.spec.ts`（读出的作用域多了 `kind: 'property'`，断言随之补上这一键），PGlite 与六个 SQLite 系后端的「规则形式的写权限（US-029）」。
- AC#8：同一组库级作用域契约用例在 PGlite（[`entity-access-rules.spec.ts`](../../../packages/rxdb-adapter-pglite/src/__tests__/entity-access-rules.spec.ts) 文末）与 SQLite 系共享套件（[`shared-entity-access-rules.suite.ts`](../../../packages/rxdb-adapter-sqlite-core/src/__tests__/shared-entity-access-rules.suite.ts) 的「库级作用域的写权限（US-039）」）上通过：wa-sqlite、sqlite-wasm、sqlite（Node）、sqliteai、electron、tauri（Rust 宿主）。断言库里的行原样、没有新的变更日志；PGlite 另有重排。

复验：`pnpm nx run rxdb:test -- src/__tests__/entity/entity-database-scope.spec.ts`；`pnpm nx run rxdb-model:test`；`pnpm nx run rxdb-model-{react,angular,vue}:test -- src/__tests__/entity-list/entity-list.real.spec.*`（Angular / Vue 是 `.ts`，React 是 `.tsx`）；`pnpm nx run rxdb-adapter-pglite:test -- src/__tests__/entity-access-rules.spec.ts`；各 SQLite 系后端 `pnpm nx run rxdb-adapter-<后端>:test -- src/__tests__/setup.spec.ts -t "US-029|US-039"`，tauri 为 `pnpm nx run rxdb-adapter-tauri:test-conformance -- conformance/setup.spec.ts -t "US-029|US-039"`；Supabase 一侧 `pnpm nx run rxdb-adapter-supabase:test-identity-grants-only-stack`。

## 技术笔记

- 判定在 [`permission-rules.ts`](../../../packages/rxdb/src/entity/permission-rules.ts) 的前像读取之前分流：库级作用域的实体直接按实例作用域键判，省掉每实体一次 `WHERE id IN (…)`。
- 新增实例选项会触到公开面门禁：`pnpm audit:api-surface` 与 `corePrefixExceptions`（见核心系统表与导出的手写清单）。
- 实体级 `canCreate`：US-029 看「快照里有没有一个带该前缀的作用域满足 `create`」，库级作用域直接看那一个键，不再猜前缀。
- 落地的键名：实例 `RxDBOptions.access: { scope: 'team:<teamId>' }`，实体 `access: { scope: 'database' }`，读出时 `getEntityAccessScope()` 按 `kind` 区分（`property` / `database`，公开面上是 `EntityPropertyAccessScope` / `EntityDatabaseAccessScope`）。改成联合是故意的：读作用域的每一处都得处理两种写法，编译不过就漏不掉（CHANGELOG Breaking）。作用域键经 `rxdb.grants.databaseScope` 交给写入口的判定（`GrantSnapshotSource.databaseScope`）与界面派生（`EntityCapabilityContext.databaseScope`）。
- 实例那一侧的校验：`EntityManager.init()` 把 `rxdb.config` 作为 `validateEntityMetadataSet()` 的第五个参数传进去；不传（只校验装饰器声明）时不判实例。
- 仍只支持本地主端：库级作用域不读前像，本可以放开 remote-only 与 QueryCache，但没有使用方，按 US-029 的限制保留。
- AC#5 为什么落在组件层：dev-rxdb 三端应用的实体来自 `@aiao/rxdb-test` 的共享清单，几十个测试实例都注册它；往里加一个取库级作用域的实体，这些实例都得给 `access.scope`，否则 `init()` 报错。三端的真实组件用例覆盖了同一组可见行为；第一个真实使用方 Admin 团队库（ADMIN-US-224）在三端应用里跑 e2e：2026-11-29 已在只装 Admin 产品迁移的一次性 Supabase 栈上通过，作用域键是真实的团队应用（`team:<团队>:app:<应用>`，来自产品迁移的 `rxdb_caller_grants()`），三端 `EntityList` 按团队库的快照显隐，授权未知时写入口全关、离线重开沿用快照（见 ADMIN-US-224 的验收证据）。

## 实现文件

- `packages/rxdb/src/rxdb.interface.ts`、`rxdb.ts` — `RxDBOptions.access` 与构造时校验
- `packages/rxdb/src/entity/entity-options.interface.ts`、`entity-permissions.ts` — `access.scope: 'database'` 与按 `kind` 区分的读取
- `packages/rxdb/src/entity/metadata-validate.ts`、`entity-manager.ts` — 声明与实例作用域键的校验
- `packages/rxdb/src/entity/permission-rules.ts`、`grants/grants.ts` — 判定分支（不读前像）与 `rxdb.grants.databaseScope`
- `packages/rxdb-model/src/entity-capabilities.ts`、`entity-table/columns/build-editable-columns.ts` — `databaseScope` 派生
- `packages/rxdb-model-{angular,react,vue}/src/entity-list/` — 能力上下文传入 `rxdb.grants.databaseScope`（各一行）
- SQLite 系六个后端的测试工厂多了 `access` 选项；共享套件与 PGlite 的库级作用域用例

## References

- [US-029 按作用域的成员写权限](US-029-rbac-owner-role-permission.md)
- [US-027 实体操作权限模型](US-027-entity-permission-model.md)
- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
