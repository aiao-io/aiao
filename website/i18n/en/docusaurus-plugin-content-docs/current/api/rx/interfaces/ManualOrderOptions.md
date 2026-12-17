# ManualOrderOptions

Defined in: [rx/src/sortable/sortable.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.interface.ts#L31)

分组手动排序的声明

## Remarks

分组字段取值相同的行构成一条独立序列（排序域），各域的键互不相干、允许重复；
`groupBy` 为空数组等同 `manualOrder: true`（整表一条序列）。
分组字段只能是实体自身的标量列（含多对一外键列，如 `categoryId`），非计算、可写、非加密；
NULL 是一个独立的组，默认排序里排在最前。

## Example

```typescript
@Entity({ name: 'Todo', manualOrder: { groupBy: ['completed'] }, properties: [...] })
class Todo extends EntityBase implements ISortableEntity {}
```

## Properties

### groupBy \{#groupby\}

```ts
readonly groupBy: readonly string[];
```

Defined in: [rx/src/sortable/sortable.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.interface.ts#L33)

分组字段，按声明顺序参与默认排序
