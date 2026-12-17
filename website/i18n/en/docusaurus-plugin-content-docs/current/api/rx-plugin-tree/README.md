# rx-plugin-tree

> Implements: [US-025 核心插件化拆分](https://github.com/aiao-io/aiao/blob/main/requirements/stories/core/US-025-core-plugin-extraction.md)

AiaoRX 树形结构插件：邻接表模型的实体基类、装饰器、`TreeRepository`，以及四个树查询的**真增量 merge**。

这套能力曾经内置在 `@aiao/rx`。核心里躺着 4 个树 task 类型、3 个 merge switch 的树分支和约 1100 行树专属合并逻辑——它们从永远加载的 switch 里可达，tree-shaking 甩不掉，不用树的应用照样付这份体积。外移之后，装插件才有树。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-adapter-wa-sqlite @aiao/rx-plugin-tree
```

## 使用

```typescript
import { PropertyType, AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { TreeAdjacencyListEntityBase, TreeEntity, aiaoRxPluginTree } from '@aiao/rx-plugin-tree';

@TreeEntity({
  name: 'Category',
  properties: [{ name: 'name', type: PropertyType.string }],
  features: `{ tree: { hasChildren: true } }`
})
class Category extends TreeAdjacencyListEntityBase {
  name!: string;
}

const rx = new AiaoRx({
  dbName: 'catalog',
  entities: [Category],
  sync: `{ type: SyncType.None, local: { adapter: 'wa-sqlite' } }`
});

// 必须在 init() 之前 use()：仓储注册发生在 init() 内部，早于实体元数据校验。
rx.use(aiaoRxPluginTree).adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db, { vfs: 'MemoryAsyncVFS' }));

await rx.connect('wa-sqlite');
rx.init();

Category.findDescendants({ entityId: root.id, level: 2 }).subscribe(nodes => {
  console.log(nodes.length);
});
```

不装插件而实体声明了 `repository: 'TreeRepository'`（`@TreeEntity` 会自动写上），`init()` 直接抛错并列出当前已注册的仓储名。

## 公开面

| 分类 | 符号                                                                                         |
| ---- | -------------------------------------------------------------------------------------------- |
| 插件 | `AiaoRxPluginTree`、`aiaoRxPluginTree`                                                       |
| 实体 | `TreeAdjacencyListEntityBase`、`TREE_ADJACENCY_LIST_ENTITY_BASE_OPTIONS`、`@TreeEntity`      |
| 类型 | `ITreeEntity`、`ISortableTreeEntity`、`TreeEntityType`、`EntityMetadataTreeFeatures`         |
| 仓储 | `TreeRepository`、`ITreeRepository`、`FindTreeOptions`                                       |
| 查询 | `FindDescendantsQuery`、`FindAncestorsQuery`、`CountDescendantsQuery`、`CountAncestorsQuery` |

四个查询 task 类型经 `RepositoryQueryExtensions` 模块增强挂进核心的 `QueryOptions` 联合——这是插件给核心闭合联合加分支的唯一缝。

## 查询语义

`level` 包含当前节点本身：`level: 0` 只有当前节点，`level: 1` 是当前节点 + 直接子节点。数字以外的值（字符串、小数、NaN）在适配器层直接抛 `AiaoRxError`，没有兜底。

- `findDescendants`：指定 `entityId` 时是当前节点及其后代；不指定时覆盖所有根节点及其后代。
- `findAncestors`：指定 `entityId` 时是当前节点及其祖先链；不指定时是所有根节点（根往上没有祖先）。
- `countDescendants` / `countAncestors`：与对应的 `find*` 同范围；指定 `entityId` 时**不计**当前节点自己。
- `where` 只筛递归展开出来的节点：起点（指定 `entityId` 时的当前节点、不指定时的所有根节点）不过 `where`，也不受 `level` 限制；某一级不匹配就截断在那里，它名下的后代（`findAncestors` 是它上方的祖先）即便自身匹配也不返回。实时查询的增量 merge 与 SQL 重查同口径。

## 增量 merge

树查询与图查询不同：图查询一律回 SQL `refresh()`，树查询走真增量。`TreeRepository` 构造时按 task 类型注册 `merge_create` / `merge_update` / `merge_remove`，三道前置守卫之后才进增量路径：

1. `task.result === undefined` → refresh；
2. 事件里有过期实体（`isStaleEntityEvent`）→ refresh；
3. `findAncestors` 且 `parentId` 变过 → refresh（祖先链已被改写，增量无从谈起）。

`find*` 走 recalculate，`count*` 走 refresh。起点不过 `where`（见上文「查询语义」），所以判定刷新时起点另算：新建或删除起点会让 `count*` 回 SQL；`findAncestors` 的当前节点新建、而祖先链接到本批事件与旧结果之外的节点时回 SQL；不指定 `entityId` 且带 `where` 或 `level` 时，节点改父跨进或跨出根层同样回 SQL；带 `level` 的 `findDescendants` 里，结果中的节点改父也回 SQL —— 它名下子树的深度跟着平移，上移会让原先被截掉的子孙落进范围，下移会让结果里的子孙越界。用到的 merge 原语（`prepareIncrementalUpdate` / `applyExternalEntityUpdate` / `getEntityId` 等）由 `@aiao/rx` 公开导出，进基线后受兼容承诺约束；`classifyUpdates` 与 `invalidateEntityFingerprint` 是核心内部装配细节，不在公开面上。

## 连接纪元

插件声明 `lifecycle: 'scoped'`，唯一的宿主改动——注册 `TreeRepository`——登记在 `install(scope)` 收到的作用域上，`disconnectAll()` 时随作用域一起撤销。重新 `connect()` 会重新注册。

## 框架绑定

四个树查询 hook 在各自的框架包里，三端同名同形：

- Angular：[`@aiao/rx-plugin-tree-angular`](/api/rx-plugin-tree-angular/README.md)
- React：[`@aiao/rx-plugin-tree-react`](/api/rx-plugin-tree-react/README.md)
- Vue：[`@aiao/rx-plugin-tree-vue`](/api/rx-plugin-tree-vue/README.md)

## 适配器

`TreeRepository` 的名字没变，适配器仍按字符串 `'TreeRepository'` 分发，公开 API 一字未动。PGlite / SQLite / Supabase 三家的 `*TreeRepository` 只把类型来源改到了本包。

## 迁移

从内置树升级见 [tree-split 迁移说明](https://github.com/aiao-io/aiao/blob/main/website/docs/migration/tree-split.md)。

## 开发命令

```bash
pnpm  nx test rx-plugin-tree              # node 环境，只跑构建期生成器 spec
pnpm  nx run rx-plugin-tree:test-browser  # 先跑 node 趟（依赖 coverage target），再在真实 chromium 里跑运行时 spec
```

`vite.config.mts` 按 `VITEST_BROWSER` 环境变量把测试拆成两趟：不设该变量时（`nx test` 走的路径）排除全部 `*.browser.spec.ts`，只剩 `src/__tests__/generator/` 下的构建期生成器 spec；查询 / 合并 / 仓储等运行时 spec 都以 `.browser.spec.ts` 结尾，只有 `VITEST_BROWSER=true`（即 `test-browser`）才会执行。

所以 `pnpm  nx test rx-plugin-tree --watch` 做 TDD 会**静默**跳过全部运行时 spec——改了查询 / 合并 / 仓储代码，红没红只有 `test-browser` 看得到。

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

AiaoRx Tree 插件
树形结构插件，提供邻接表模型的实体基类、装饰器、仓储与增量查询合并

主要功能：

- 树形实体基类与装饰器（`TreeAdjacencyListEntityBase` / `@TreeEntity`）
- 四个树查询（`findDescendants` / `countDescendants` / `findAncestors` / `countAncestors`）
- 树查询的真增量 merge（不像图查询一律回 SQL 刷新）

## Classes

| Class                                                                                     | Description                                     |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------- |
| [AiaoRxPluginTree](/api/rx-plugin-tree/classes/AiaoRxPluginTree.md)                       | 树形结构插件。                                  |
| [TreeAdjacencyListEntityBase](/api/rx-plugin-tree/classes/TreeAdjacencyListEntityBase.md) | 树形实体装饰器配置 定义了树形结构所需的父子关系 |
| [TreeRepository](/api/rx-plugin-tree/classes/TreeRepository.md)                           | 树结构实体仓库 根据配置决策实体的具体操作       |

## Interfaces

| Interface                                                                                  | Description                                                                                      |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| [CountAncestorsQuery](/api/rx-plugin-tree/interfaces/CountAncestorsQuery.md)               | CountAncestors 查询任务 统计指定实体的祖先节点数量                                               |
| [CountDescendantsQuery](/api/rx-plugin-tree/interfaces/CountDescendantsQuery.md)           | CountDescendants 查询任务 统计指定实体的后代节点数量                                             |
| [EntityMetadataTreeFeatures](/api/rx-plugin-tree/interfaces/EntityMetadataTreeFeatures.md) | 实体元数据树形结构特性接口                                                                       |
| [FindAncestorsQuery](/api/rx-plugin-tree/interfaces/FindAncestorsQuery.md)                 | FindAncestors 查询任务 查找指定实体的所有祖先节点                                                |
| [FindDescendantsQuery](/api/rx-plugin-tree/interfaces/FindDescendantsQuery.md)             | FindDescendants 查询任务 查找指定实体的所有后代节点                                              |
| [FindTreeOptions](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)                       | 树结构查询配置                                                                                   |
| [ISortableTreeEntity](/api/rx-plugin-tree/interfaces/ISortableTreeEntity.md)               | 支持手动排序的树形实体接口。                                                                     |
| [ITreeEntity](/api/rx-plugin-tree/interfaces/ITreeEntity.md)                               | 实体基础接口 定义所有实体共有的基本属性，为了能更好地与远程数据同步 所有实体类都应该实现这个接口 |
| [ITreeRepository](/api/rx-plugin-tree/interfaces/ITreeRepository.md)                       | 树结构仓库接口                                                                                   |

## Type Aliases

| Type Alias                                                           | Description                                                                                                      |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [TreeEntityType](/api/rx-plugin-tree/type-aliases/TreeEntityType.md) | 树形实体类型                                                                                                     |
| [TreeQuery](/api/rx-plugin-tree/type-aliases/TreeQuery.md)           | 四支树查询任务的联合。                                                                                           |
| [TreeQueryType](/api/rx-plugin-tree/type-aliases/TreeQueryType.md)   | 树查询任务类型的联合，由 [TREE\_QUERY\_TYPE\_LIST](/api/rx-plugin-tree/variables/TREE_QUERY_TYPE_LIST.md) 派生。 |

## Variables

| Variable                                                                                                                 | Description                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| [aiaoRxPluginTree](/api/rx-plugin-tree/variables/aiaoRxPluginTree.md)                                                    | [AiaoRxPluginTree](/api/rx-plugin-tree/classes/AiaoRxPluginTree.md) 的工厂，交给 `AiaoRx.use()`。 |
| [TREE\_ADJACENCY\_LIST\_ENTITY\_BASE\_OPTIONS](/api/rx-plugin-tree/variables/TREE_ADJACENCY_LIST_ENTITY_BASE_OPTIONS.md) | `TreeAdjacencyListEntityBase` 的 `@Entity` 元数据。                                               |
| [TREE\_QUERY\_TYPE\_LIST](/api/rx-plugin-tree/variables/TREE_QUERY_TYPE_LIST.md)                                         | 树查询任务类型的**单一来源**。                                                                    |
| [TREE\_QUERY\_TYPES](/api/rx-plugin-tree/variables/TREE_QUERY_TYPES.md)                                                  | 树查询任务类型集合                                                                                |
| [TreeEntity](/api/rx-plugin-tree/variables/TreeEntity.md)                                                                | 树形实体装饰器 用于将类标记为树形结构实体，并处理树形特定的元数据                                 |

## Functions

| Function                                                            | Description                                  |
| ------------------------------------------------------------------- | -------------------------------------------- |
| [assertTreeLevel](/api/rx-plugin-tree/functions/assertTreeLevel.md) | 校验树查询深度，未提供时保留不限深度的语义。 |
