# 树结构 (Tree)

树结构由插件包 `@aiao/rx-plugin-tree` 提供，基于邻接表模型：每个节点只有一个可空 `parentId`，父子关系靠自引用维护。

```bash npm2yarn
npm install @aiao/rx-plugin-tree
```

库侧必须在 `init()` / `connect()` 之前 `rx.use(aiaoRxPluginTree)`，否则声明了 `@TreeEntity` 的实体在初始化时会因为找不到 `TreeRepository` 报错。从核心包迁移见[树结构拆包](../migration/tree-split.md)。

## 区分两个角色

- `@TreeEntity()`：仅负责将仓库类型默认设为 `TreeRepository`，并补充树特性元数据
- `TreeAdjacencyListEntityBase`：真正提供 `parentId`、`parent$`、`children$`、`hasChildren` 和树查询静态方法

最常见且最稳妥的写法如下：

```ts
import { PropertyType } from '@aiao/rx';
import { TreeAdjacencyListEntityBase, TreeEntity } from '@aiao/rx-plugin-tree';

@TreeEntity({
  name: 'Menu',
  tableName: 'menu',
  properties: [{ name: 'title', type: PropertyType.string }]
})
export class Menu extends TreeAdjacencyListEntityBase {}
```

## 基类自动带来的内容

`TreeAdjacencyListEntityBase` 已经内置：

- 计算属性 `hasChildren`
- `children`：`ONE_TO_MANY`
- `parent`：`MANY_TO_ONE`
- `parentId`
- 树查询静态方法

其中 `parent` 关系是可空的，并且显式设置了：

```ts
onDelete: OnDeleteAction.CASCADE;
```

这意味着树结构默认就是“删父带子”。

```mermaid
erDiagram
    Menu }o--o{ Menu : parent
    Menu {
      UUID id
      string title
      UUID parentId
      boolean hasChildren
    }
```

## 关系访问

```ts
import { firstValueFrom } from 'rxjs';

const root = new Menu({ title: '根节点' });
const child = new Menu({ title: '子节点' });

child.parent$.set(root);
await child.save();

const parent = await firstValueFrom(child.parent$);
const children = await firstValueFrom(root.children$);
const count = await firstValueFrom(root.children$.count$);
```

你也可以直接改外键：

```ts
child.parentId = root.id;
await child.save();
```

## 树查询 API

树实体的静态方法返回 `Observable`：

```ts
import { firstValueFrom } from 'rxjs';

const descendants = await firstValueFrom(
  Menu.findDescendants({
    entityId: root.id,
    level: 2
  })
);

const ancestors = await firstValueFrom(
  Menu.findAncestors({
    entityId: child.id,
    level: 3
  })
);

const descendantCount = await firstValueFrom(
  Menu.countDescendants({
    entityId: root.id,
    level: 2
  })
);
```

### `FindTreeOptions` 的真实含义

- `entityId?: string | null`
- `where?`: 普通查询条件
- `level?: number`

当前实现的 `level` 规则：

- **不传即不限制深度**：整棵子树 / 整条祖先链
- 从当前节点算起：当前节点为 `0`、直接子节点（或父节点）为 `1`
- 必须是非负安全整数，**不设上界**；越界值同步抛 `AiaoRxError`，不裁剪

### 返回语义

- `findDescendants`：指定 `entityId` 时，返回“当前节点 + 后代节点”
- `countDescendants`：指定 `entityId` 时，不包含当前节点，只统计后代数量
- `findAncestors`：指定 `entityId` 时，返回“当前节点 + 祖先节点”
- `countAncestors`：指定 `entityId` 时，不包含当前节点，只统计祖先数量

### 根节点查询

`entityId` 不传时，树查询以根节点集合为起点；框架内部会把 `entityId` 归一化为 `null`。

## 构建一棵简单树

```ts
const root = new Menu({ title: '根' });
await root.save();

const a = new Menu({ title: 'A' });
a.parent$.set(root);
await a.save();

const b = new Menu({ title: 'B' });
b.parentId = root.id;
await b.save();
```

## 可排序树实体

树的兄弟域在结构上就是「以 `parentId` 为分组字段、根节点为 NULL 组」的排序域。给树实体声明 `manualOrder: { groupBy: ['parentId'] }` 并自带非空 `sortOrder` 字段，就获得手动排序能力：

```ts
import { ISortableEntity, PropertyType, SortOrderKey } from '@aiao/rx';
import { TreeAdjacencyListEntityBase, TreeEntity } from '@aiao/rx-plugin-tree';

@TreeEntity({
  name: 'SortableMenu',
  tableName: 'sortable_menu',
  manualOrder: { groupBy: ['parentId'] },
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'sortOrder', type: PropertyType.string }
  ]
})
export class SortableMenu extends TreeAdjacencyListEntityBase implements ISortableEntity {
  title!: string;
  sortOrder!: SortOrderKey;
}
```

要点：

- `parentId` 是多对一关系 `parent` 的外键列，可以作分组字段；根节点（`parentId` 为 NULL）是独立的 NULL 组
- 默认查询顺序：不带 `orderBy` 的查询按 `[parentId asc, sortOrder asc, id asc]` 返回（NULL 组在前）——建树时直接按查询返回顺序渲染，兄弟顺序就是手动顺序
- 新建不传 `sortOrder` 时自动追加到同父节点末尾；只改 `parentId` 的写入在同一事务内追加到新父节点末尾（删除并提升子节点正是这种写入）
- `TreeRepository` 继承 `Repository`，天然获得 `reorder()`；跨父拖放即 `reorder(id, { group: { parentId: target.id } })`

排序能力的完整说明见[手动排序（manualOrder 与 reorder）](../model-mutation/reorder.md)。

## 建议

- 想要完整树能力，优先继承 `TreeAdjacencyListEntityBase`
- `@TreeEntity()` 本身不生成父子关系，不要误认为单独使用它就会自动出现 `parentId`
- 祖先/后代查询用静态方法，普通列表过滤仍然走常规 `find`
