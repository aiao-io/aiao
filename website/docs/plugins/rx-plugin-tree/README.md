# @aiao/rx-plugin-tree

`@aiao/rx-plugin-tree` 为 AiaoRX 提供邻接表模型的树形结构：实体基类、装饰器、`TreeRepository`，以及四个树查询的**真增量 merge**。

这套能力曾经内置在 `@aiao/rx`。核心里躺着 4 个树查询 task 类型、3 个 merge switch 的树分支和约 1100 行树专属合并逻辑——它们从永远加载的 switch 里可达，tree-shaking 甩不掉，不用树的应用照样付这份体积。外移之后，装插件才有树。

它适合这些场景：

- 菜单树、目录树、文件树
- 组织架构、分类体系
- 任意「一个可空父节点 + 查祖先/后代」的模型

## 提供什么

- `@TreeEntity()`：声明树实体（把仓储类型默认设为 `TreeRepository`）
- `TreeAdjacencyListEntityBase`：提供 `parentId`、`parent$`、`children$`、`hasChildren` 与四个树查询静态方法
- `findDescendants()` / `countDescendants()` / `findAncestors()` / `countAncestors()`：树查询接口
- `TreeRepository`：树查询的默认仓储实现与增量 merge 注册

## 手动排序在核心

拖拽手动排序（`manualOrder` / `Repository.reorder()`）在核心包 `@aiao/rx`，不是本插件的能力，也不依赖本插件：排序模块在引擎写路径上，依赖方向是树插件 → 排序模块。树实体声明 `manualOrder: { groupBy: ['parentId'] }`（`sortOrder` 非空）后，同一父节点下的兄弟就是一个排序域；`TreeRepository` 继承 `Repository`，天然获得 `reorder()`。

跨父拖放的推荐写法是追加到目标节点的子节点末尾，不读目标的子节点，目标未展开时同样正确：

```ts
await repository.reorder(draggedId, { group: { parentId: target.id } });
```

完整说明见[手动排序（manualOrder 与 reorder）](/model-mutation/reorder.md)。

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-tree
```

## 使用

```typescript
import { PropertyType, AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { TreeAdjacencyListEntityBase, TreeEntity, aiaoRxPluginTree } from '@aiao/rx-plugin-tree';

@TreeEntity({
  name: 'Category',
  properties: [{ name: 'name', type: PropertyType.string }],
  features: { tree: { hasChildren: true } }
})
class Category extends TreeAdjacencyListEntityBase {
  name!: string;
}

const rx = new AiaoRx({
  dbName: 'catalog',
  entities: [Category],
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' } }
});

// 必须在 init() 之前 use()：仓储注册发生在 init() 内部，早于实体元数据校验。
rx.use(aiaoRxPluginTree).adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db, { vfs: 'MemoryAsyncVFS' }));

await rx.connect('wa-sqlite');
rx.init();

Category.findDescendants({ entityId: rootId, level: 2 }).subscribe(nodes => {
  console.log(nodes.length);
});
```

不装插件而实体声明了 `repository: 'TreeRepository'`（`@TreeEntity` 会自动写上），`init()` 直接抛错并列出当前已注册的仓储名。

## 查询语义

`level` 包含当前节点本身：`level: 0` 只有当前节点，`level: 1` 是当前节点 + 直接子节点。数字以外的值（字符串、小数、NaN）在适配器层直接抛 `AiaoRxError`，没有兜底。

- `findDescendants` / `findAncestors`：指定 `entityId` 时返回“当前节点 + 后代 / 祖先节点”。
- `countDescendants` / `countAncestors`：指定 `entityId` 时**不含**当前节点，只统计后代 / 祖先数量。
- 不指定 `entityId` 时，以所有根节点为起点。
- `where` 只筛递归展开出来的节点：起点（指定 `entityId` 时的当前节点、不指定时的所有根节点）不过 `where`，也不受 `level` 限制；某一级不匹配就截断在那里，它名下的后代（`findAncestors` 是它上方的祖先）即便自身匹配也不返回。实时查询的增量 merge 与 SQL 重查同口径。

## 增量 merge

树查询与图查询不同：图查询一律回 SQL `refresh()`，树查询走真增量。`TreeRepository` 构造时按 task 类型注册 `merge_create` / `merge_update` / `merge_remove`，三道前置守卫之后才进增量路径：

1. `task.result === undefined` → refresh；
2. 事件里有过期实体（`isStaleEntityEvent`）→ refresh；
3. `findAncestors` 且 `parentId` 变过 → refresh（祖先链已被改写，增量无从谈起）。

`find*` 走 recalculate，`count*` 走 refresh。起点不过 `where`（见上文「查询语义」），所以判定刷新时起点另算：新建或删除起点会让 `count*` 回 SQL；`findAncestors` 的当前节点新建、而祖先链接到本批事件与旧结果之外的节点时回 SQL；不指定 `entityId` 且带 `where` 或 `level` 时，节点改父跨进或跨出根层同样回 SQL；带 `level` 的 `findDescendants` 里，结果中的节点改父也回 SQL —— 它名下子树的深度跟着平移，上移会让原先被截掉的子孙落进范围，下移会让结果里的子孙越界。用到的 merge 原语（`prepareIncrementalUpdate` / `UpdateDataCache` / `applyExternalEntityUpdate` / `getEntityId` / `isStaleEntityEvent` / `isStaleEntityRemoveEvent` 等）由 `@aiao/rx` 公开导出，进基线后受兼容承诺约束；`classifyUpdates` / `invalidateEntityFingerprint` 是核心内部装配细节，不在公开面上。

## 连接纪元

插件声明 `lifecycle: 'scoped'`，唯一的宿主改动——注册 `TreeRepository`——登记在 `install(scope)` 收到的作用域上，`disconnectAll()` 时随作用域一起撤销。重新 `connect()` 会重新注册。

## 框架绑定

四个树查询 hook 在各自的框架包里，三端同名同形：

| 框架    | 包                             | 入口                                                                                    |
| :------ | :----------------------------- | :-------------------------------------------------------------------------------------- |
| Angular | `@aiao/rx-plugin-tree-angular` | `useFindDescendants` / `useCountDescendants` / `useFindAncestors` / `useCountAncestors` |
| React   | `@aiao/rx-plugin-tree-react`   | 同上                                                                                    |
| Vue     | `@aiao/rx-plugin-tree-vue`     | 同上                                                                                    |

装插件仍在库侧完成（`rx.use(aiaoRxPluginTree)`），绑定包只负责订阅与状态容器。

## 适配器

`TreeRepository` 的名字没变，适配器仍按字符串 `'TreeRepository'` 分发，公开 API 一字未动。PGlite / SQLite / Supabase 三家的 `*TreeRepository` 只把类型来源改到了本包。

## 推荐阅读

- [树结构建模](/model-definition/structure-tree.md)
- [findDescendants](/model-query/findDescendants.md) / [findAncestors](/model-query/findAncestors.md)
- [树结构拆包迁移](/migration/tree-split.md)
- [API 文档](/api/README.md)
