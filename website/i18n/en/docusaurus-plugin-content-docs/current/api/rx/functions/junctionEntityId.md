# junctionEntityId()

```ts
function junctionEntityId(junction, endpoints): `${string}-${string}-${string}-${string}-${string}`;
```

Defined in: [rx/src/entity/many-to-many-entity.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/many-to-many-entity.ts#L79)

多对多关联行的确定性 id（US-228）

## Parameters

| Parameter   | Type                                                                                                                                                | Description                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `junction`  | [`JunctionName`](/api/rx/interfaces/JunctionName.md)                                                                                                | 中间表实体的命名空间与名字 |
| `endpoints` | readonly \[[`JunctionEndpointKey`](/api/rx/interfaces/JunctionEndpointKey.md), [`JunctionEndpointKey`](/api/rx/interfaces/JunctionEndpointKey.md)\] | 两端的外键与主键，顺序无关 |

## Returns

`` `${string}-${string}-${string}-${string}-${string}` ``

uuid v5：名字是 `rxdb-junction:v1:<namespace>.<中间表名>|<外键>=<主键>|<外键>=<主键>`，外键按属性名排序，
主键里的 `%` 与 `|` 先转义成 `%25`、`%7C`

## Throws

任一端没有主键，或两端的外键同名

## Remarks

同一对数据不管从哪一端关联、在哪个客户端关联、取消之后重新关联，都得到同一个 id：
两个客户端并发关联同一对只落成远端的一行，推送不会撞成对唯一约束。
uuid 主键转小写：PGlite 按 `uuid` 存、SQLite 按区分大小写的 TEXT 存，大小写不同的同一个 uuid 不能算成两对。
主键转义：分隔符原样出现在字符串主键里时，`('a|orderItemsId=b', 'c')` 与 `('a', 'b|orderItemsId=c')` 拼出同一段名字；
转义之后名字里的 `|` 只剩分隔符，不同的两对不会撞上。不含这两个字符的主键（uuid、数字）名字逐字不变。
服务端自己写关联行时用同一个公式（Postgres：`extensions.uuid_generate_v5(命名空间, 名字)`），见 Supabase 适配器文档。

## Example

```ts
junctionEntityId({ namespace: 'shop', name: 'Category_OrderItem' }, [
  { foreignKey: 'categoriesId', id: category.id, uuid: true },
  `{ foreignKey: 'orderItemsId', id: orderItem.id, uuid: true }`
]);
```
