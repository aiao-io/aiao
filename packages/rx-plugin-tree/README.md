# @aiao/rx-plugin-tree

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

- Angular：[`@aiao/rx-plugin-tree-angular`](../rx-plugin-tree-angular)
- React：[`@aiao/rx-plugin-tree-react`](../rx-plugin-tree-react)
- Vue：[`@aiao/rx-plugin-tree-vue`](../rx-plugin-tree-vue)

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
