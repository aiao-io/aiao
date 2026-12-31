# Entity relations

A relation definition determines two things:

1. How the metadata layer understands the connection between two entities.
2. Which foreign key fields and `name$` relation accessors are injected into instances at runtime.

The current code supports four relation kinds:

- `RelationKind.ONE_TO_ONE`
- `RelationKind.ONE_TO_MANY`
- `RelationKind.MANY_TO_ONE`
- `RelationKind.MANY_TO_MANY`

## Three rules to remember first

### 1. `mappedProperty` is not optional

In the current implementation, all four relation kinds require `mappedProperty`. It names the relation on the other entity that pairs with this one.

### 2. Only the foreign key side generates `nameId`

In the current code, foreign key fields are generated only for:

- `ONE_TO_ONE`
- `MANY_TO_ONE`

The default foreign key name is `nameId`, and the database column name defaults to the same; use `columnName` to change the database column name.

### 3. Relation changes are not persisted automatically

Calls like `owner$.set(user)` and `categories$.add(category)` only record the relation change on the current entity's state. You still have to persist with `save()` or through `entityManager.save()`.

## One-to-one

A simplified version of a real example from the repository:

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
      // Deleting the ID card only clears the user's reference. The one-to-one default is CASCADE, which would delete the user too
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

Each one-to-one side automatically gets:

- `idCardId` / `ownerId`
- `idCard$` / `owner$`

Common options:

- `mappedEntity`
- `mappedProperty`
- `mappedNamespace`
- `nullable`
- `unique`
- `columnName`
- `onDelete` / `onUpdate` (one-to-one defaults to `onDelete: CASCADE`, even when the relation is nullable)

### Bidirectional one-to-one

Both sides above declare `ONE_TO_ONE`, so each side has its own foreign key column: `User.idCardId` points to the ID card, `IdCard.ownerId` points to the user, and the two tables reference each other.

- **Local writes**: whether the row a foreign key points to exists is checked only when the transaction commits. Creating the pair in one transaction (`entityManager.saveMany([user, card])`) works in either order.
- **Sync**: at least one of the two sides must be nullable, here `User.idCard`. The sync layer breaks the cycle at the nullable side: a push first writes that column as null and fills it in later within the same request. When neither side is nullable there is no valid write order, and the push fails with `unbreakable`, see <a href="/docs/collaboration/sync#外键成环">foreign-key cycles</a> (in Chinese).
- **Deletes**: `onDelete` must match the remote foreign key. The shop remote uses `ON DELETE SET NULL` (delete the ID card, keep the user) and `ON DELETE CASCADE` (delete the user together with the ID card), so `User.idCard` has to declare `SET_NULL` explicitly. Without it, deleting an ID card locally falls back to the default `CASCADE` and deletes the user as well, which no longer matches the remote.

## One-to-many / many-to-one

These two kinds usually appear together. The structure below matches the `User`, `Order`, and `OrderItem` examples in the repository:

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

In this pair of relations:

- The `ONE_TO_MANY` side only gets `orders$` / `items$`
- The `MANY_TO_ONE` side gets both `ownerId` / `orderId` and `owner$` / `order$`

Additional common options for `MANY_TO_ONE`:

- `nullable`
- `columnName`
- `unique`
- `mappedNamespace`

## Many-to-many

See `OrderItem.categories` and `Category.orderItems` in the repository for real examples.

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

The framework generates a junction entity automatically during `SchemaManager.init()`:

- Name: the two entity names joined in alphabetical order, for example `Category_OrderItem`
- Namespace: the two namespaces joined in alphabetical order after deduplication

The junction entity is always generated by the framework and cannot be replaced with your own:

- When the link itself needs fields (a join date, a role and so on), do not use many-to-many. Declare a regular entity with two `MANY_TO_ONE` relations, one to each end.
- Within one namespace, do not give an entity of your own the same name as a junction entity, and declare at most one many-to-many relation between the same two entities. Breaking either rule fails initialization with a junction table naming conflict (`中间表命名冲突`).

### Junction row ids

The id of a junction row created by `add()` is derived deterministically from the ids of both ends (uuid v5, US-228). It does not depend on which end or which client makes the call:

```ts
import { junctionEntityId } from '@aiao/rx';

// Same id as the row created by orderItem.categories$.add(category)
junctionEntityId({ namespace: 'shop', name: 'Category_OrderItem' }, [
  { foreignKey: 'categoriesId', id: category.id, uuid: true },
  { foreignKey: 'orderItemsId', id: orderItem.id, uuid: true }
]);
```

- The name is `rxdb-junction:v1:<namespace>.<junction entity name>|<foreign key>=<primary key>|<foreign key>=<primary key>`, with the foreign keys sorted by property name and uuid primary keys in lowercase. The namespace is a fixed protocol constant, `JUNCTION_ID_NAMESPACE`.
- `%` and `|` inside a primary key are first escaped to `%25` and `%7C`. Without escaping, `('a|orderItemsId=b', 'c')` and `('a', 'b|orderItemsId=c')` would produce the same name, and two different pairs would get the same id. Uuid and numeric primary keys contain neither character, so their names are unaffected.
- Unlinking a pair and linking it again gives the same id, and there is only one local row.
- When the link is already in the database but not loaded into memory (for example, it was just pulled from the remote), calling `add()` again and saving does not raise a primary key conflict. The local adapter keeps the existing row, and after the save this instance takes it over and can unlink it as usual.
- When the junction instance for the pair is already in memory, `add()` reuses it instead of creating another instance with the same id.
- `add()` throws right away when either end has no id: set the primary keys of both ends before linking them.

When two clients link the same pair concurrently, the remote ends up with a single row; see [Junction tables](/adapters/supabase.md#junction-tables) in the Supabase adapter.

## Relation access API

### Single-value relations: `RelationEntityObservable`

For `ONE_TO_ONE` and `MANY_TO_ONE`:

```ts
import { firstValueFrom } from 'rxjs';

order.owner$.set(user);
await order.save();

const owner = await firstValueFrom(order.owner$);

// Only relations declared with nullable: true can be cleared: a non-nullable foreign key column is NOT NULL and the save fails
user.idCard$.remove();
await user.save();
```

### Collection relations: `RelationEntitiesObservable`

For `ONE_TO_MANY` and `MANY_TO_MANY`:

```ts
import { firstValueFrom } from 'rxjs';

orderItem.categories$.add(category);
await orderItem.save();

const categories = await firstValueFrom(orderItem.categories$);
const count = await firstValueFrom(orderItem.categories$.count$);

orderItem.categories$.remove(category);
await orderItem.save();
```

On a many-to-many relation, `remove()` only unlinks pairs that are already loaded into memory: either you have read `categories$` as above, or this instance added the link itself. Otherwise the call raises no error and the link stays in the database.

## Cross-namespace relations

Use `mappedNamespace` to reference an entity in another namespace explicitly:

```ts
{
  name: 'customer',
  kind: RelationKind.MANY_TO_ONE,
  mappedEntity: 'Customer',
  mappedNamespace: 'crm',
  mappedProperty: 'orders'
}
```

## Recommendations

- Declare both ends of every relation explicitly; do not declare only one side.
- Use `columnName` when a foreign key column name in the local database must stay compatible with an existing one; it does not change the column names on a Supabase remote, see [Declare the bucket on the business table](/adapters/supabase.md#declare-the-bucket-on-the-business-table).
- A many-to-many relation only connects entities; deleting one end does not delete the entity at the other end.
- Check cascade delete semantics separately; see [Cascades](/model-definition/cascade.md) in the next page.
