# 实体关系

关系定义决定两件事：

1. 元数据层如何理解两个实体之间的连接。
2. 运行时要给实例注入哪些外键字段和 `name$` 关系访问器。

当前代码支持四种关系：

- `RelationKind.ONE_TO_ONE`
- `RelationKind.ONE_TO_MANY`
- `RelationKind.MANY_TO_ONE`
- `RelationKind.MANY_TO_MANY`

## 先记住三个规则

### 1. `mappedProperty` 不是可选装饰

当前实现里，四种关系都要求写 `mappedProperty`。它表示“对方实体里与我配对的那个关系名”。

### 2. 只有拥有外键的一侧才会生成 `nameId`

当前代码里，自动生成外键字段的只有：

- `ONE_TO_ONE`
- `MANY_TO_ONE`

默认外键名是 `nameId`，数据库列名默认也一样；如果要改数据库列名，用 `columnName`。

### 3. 关系改动不是自动落库

`owner$.set(user)`、`categories$.add(category)` 这些调用只是在当前实体状态上记录关系变更。最终仍然要 `save()` 或通过 `entityManager.save()` 持久化。

## 一对一

来自当前仓库真实示例的简化版：

```ts
import { Entity, EntityBase, OnDeleteAction, PropertyType, RelationKind } from '@aiao/rx';

@Entity({
  name: 'User',
  namespace: 'shop',
  tableName: 'user',
  properties: [{ name: 'name', type: PropertyType.string }],
  relations: [
    {
      name: 'idCard',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'IdCard',
      mappedProperty: 'owner',
      nullable: true,
      // 删掉身份证只把用户的引用置空；一对一默认是 CASCADE，会连用户一起删
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
export class User extends EntityBase {}

@Entity({
  name: 'IdCard',
  namespace: 'shop',
  tableName: 'id_card',
  properties: [{ name: 'code', type: PropertyType.string, unique: true }],
  relations: [
    {
      name: 'owner',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'User',
      mappedProperty: 'idCard',
      nullable: false
    }
  ]
})
export class IdCard extends EntityBase {}
```

一对一这一侧会自动得到：

- `idCardId` / `ownerId`
- `idCard$` / `owner$`

常用选项：

- `mappedEntity`
- `mappedProperty`
- `mappedNamespace`
- `nullable`
- `unique`
- `columnName`
- `onDelete` / `onUpdate`（一对一默认 `onDelete: CASCADE`，可空也一样）

### 双向一对一

上面两侧都声明了 `ONE_TO_ONE`，所以两侧各有一列外键：`User.idCardId` 指向身份证，`IdCard.ownerId` 指向用户，两张表互相引用。

- **本地写入**：外键指向的行在不在，到事务提交时才检查。在同一个事务里新建这一对（`entityManager.saveMany([user, card])`）没有先后之分。
- **同步**：两侧至少要有一侧可空，这里是 `User.idCard`。同步层在可空的一侧断环：推送时这一列先写空，在同一个请求里再补写。两侧都非空时排不出写入顺序，推送会以 `unbreakable` 失败，见[外键成环](../collaboration/sync.md#外键成环)。
- **删除**：`onDelete` 要与远端外键一致。shop 的远端是 `ON DELETE SET NULL`（删身份证、留用户）和 `ON DELETE CASCADE`（删用户、连身份证一起删），所以 `User.idCard` 要显式写 `SET_NULL`。不写的话，本地删身份证会按默认的 `CASCADE` 把用户也删掉，与远端对不上。

## 一对多 / 多对一

这组关系通常一起出现。下面的结构直接对应当前仓库里的 `User`、`Order`、`OrderItem` 示例：

```ts
import { Entity, EntityBase, PropertyType, RelationKind } from '@aiao/rx';

@Entity({
  name: 'User',
  namespace: 'shop',
  tableName: 'user',
  properties: [{ name: 'name', type: PropertyType.string }],
  relations: [
    {
      name: 'orders',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'Order',
      mappedProperty: 'owner'
    }
  ]
})
export class User extends EntityBase {}

@Entity({
  name: 'Order',
  namespace: 'shop',
  tableName: 'order',
  properties: [
    { name: 'number', type: PropertyType.string, unique: true },
    { name: 'amount', type: PropertyType.number }
  ],
  relations: [
    {
      name: 'owner',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'User',
      mappedProperty: 'orders'
    },
    {
      name: 'items',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'OrderItem',
      mappedProperty: 'order'
    }
  ]
})
export class Order extends EntityBase {}
```

这组关系里：

- `ONE_TO_MANY` 这一侧只有 `orders$` / `items$`
- `MANY_TO_ONE` 这一侧同时有 `ownerId` / `orderId` 和 `owner$` / `order$`

`MANY_TO_ONE` 额外常用选项：

- `nullable`
- `columnName`
- `unique`
- `mappedNamespace`

## 多对多

真实示例可以看仓库里的 `OrderItem.categories` 和 `Category.orderItems`。

```ts
import { Entity, EntityBase, RelationKind } from '@aiao/rx';

@Entity({
  name: 'OrderItem',
  namespace: 'shop',
  relations: [
    {
      name: 'categories',
      kind: RelationKind.MANY_TO_MANY,
      mappedEntity: 'Category',
      mappedProperty: 'orderItems'
    }
  ]
})
export class OrderItem extends EntityBase {}

@Entity({
  name: 'Category',
  namespace: 'shop',
  relations: [
    {
      name: 'orderItems',
      kind: RelationKind.MANY_TO_MANY,
      mappedEntity: 'OrderItem',
      mappedProperty: 'categories'
    }
  ]
})
export class Category extends EntityBase {}
```

框架会在 `SchemaManager.init()` 阶段自动生成连接实体：

- 名称：两个实体名按字母序拼接，例如 `Category_OrderItem`
- 命名空间：两个命名空间去重后按字母序拼接

连接实体总是由框架生成，不能换成自己的：

- 关联上要带自己的字段（加入时间、角色等）时，不用多对多。声明一个普通实体，用两条 `MANY_TO_ONE` 分别指向两端。
- 同一个命名空间里，自己的实体不要与连接实体同名；同一对实体之间也只能声明一条多对多。违反任何一条，初始化时都报「中间表命名冲突」。

### 关联行的 id

`add()` 新建的连接行 id 由两端 id 确定性派生（uuid v5，US-228），与从哪一端调用、在哪个客户端调用无关：

```ts
import { junctionEntityId } from '@aiao/rx';

// 与 orderItem.categories$.add(category) 新建的那一行同 id
junctionEntityId({ namespace: 'shop', name: 'Category_OrderItem' }, [
  { foreignKey: 'categoriesId', id: category.id, uuid: true },
  { foreignKey: 'orderItemsId', id: orderItem.id, uuid: true }
]);
```

- 名字是 `rxdb-junction:v1:<namespace>.<连接实体名>|<外键>=<主键>|<外键>=<主键>`，外键按属性名排序，uuid 主键转小写；命名空间是固定的协议常量 `JUNCTION_ID_NAMESPACE`。
- 主键里的 `%` 与 `|` 先转义成 `%25`、`%7C`：不转义时 `('a|orderItemsId=b', 'c')` 与 `('a', 'b|orderItemsId=c')` 拼出同一段名字，两对不同的数据会得到同一个 id。uuid、数字主键不含这两个字符，名字不受影响。
- 取消关联之后重新关联，还是同一个 id，本地只有一行。
- 关联已经在库里、只是没有加载进内存（例如刚从远端拉到）时，再 `add()` 并保存不报主键冲突：本地适配器保留库里那一行，保存之后由这个实例接管，之后照常能取消关联。
- 内存里已经有这一对的连接实例时，`add()` 复用它，不另造一个同 id 的实例。
- 缺任一端的 id 时 `add()` 直接抛错：先给两端定好主键再关联。

两个客户端并发关联同一对数据，推到远端只落成一行，见 [Supabase 适配器的多对多中间表](../adapters/supabase.md#多对多中间表)。

## 关系访问 API

### 单值关系：`RelationEntityObservable`

适用于 `ONE_TO_ONE`、`MANY_TO_ONE`：

```ts
import { firstValueFrom } from 'rxjs';

order.owner$.set(user);
await order.save();

const owner = await firstValueFrom(order.owner$);

// 只有声明了 nullable: true 的关系能解除：不可空的外键列是 NOT NULL，保存会失败
user.idCard$.remove();
await user.save();
```

### 集合关系：`RelationEntitiesObservable`

适用于 `ONE_TO_MANY`、`MANY_TO_MANY`：

```ts
import { firstValueFrom } from 'rxjs';

orderItem.categories$.add(category);
await orderItem.save();

const categories = await firstValueFrom(orderItem.categories$);
const count = await firstValueFrom(orderItem.categories$.count$);

orderItem.categories$.remove(category);
await orderItem.save();
```

多对多的 `remove()` 只解除已经加载进内存的关联：要么像上面那样先读过 `categories$`，要么是这个实例自己 `add()` 的。都不是的话，调用不报错，库里的关联也还在。

## 跨命名空间关系

代码支持通过 `mappedNamespace` 显式引用其他命名空间里的实体：

```ts
{
  name: 'customer',
  kind: RelationKind.MANY_TO_ONE,
  mappedEntity: 'Customer',
  mappedNamespace: 'crm',
  mappedProperty: 'orders'
}
```

## 建议

- 关系两端都显式写出来，不要只写一边
- 本地库的外键列名要兼容旧库时，用 `columnName`；它不改 Supabase 远端的列名，见[声明业务表分区](../adapters/supabase.md#声明业务表分区)
- 多对多只负责连接，不代表删除一端时要删除另一端实体
- 级联删除语义要单独检查，见下一篇 [级联操作](./cascade.md)
