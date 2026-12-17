---
sidebar_label: 'QueryBuilderRule⟨T⟩'
---

# QueryBuilderRule`<T>`

```ts
type QueryBuilderRule<T> = UIRule & object;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L58)

查询规则（复用 AiaoRx Rule 类型 + UI 元数据）

## Type Parameters

| Type Parameter                    | Default type                        | Description |
| --------------------------------- | ----------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; | 实体类型    |

## Type Declaration

### field

```ts
field: string | keyof T & string;
```

字段名（类型安全的实体字段键或字符串）

### id

```ts
id: string;
```

规则唯一标识符
用于 React key, Angular trackBy, Vue :key

### operator

```ts
operator: OperatorName | string;
```

操作符（AiaoRx OperatorName 或自定义字符串）

## Template

**K**

字段键类型（自动推断）

## Example

```typescript
interface User {
  name: string;
  age: number;
  active: boolean;
}

const rule: QueryBuilderRule<User> = {
  id: 'rule-1',
  field: 'name', // ✅ 类型安全：只能是 'name' | 'age' | 'active'
  operator: 'contains',
  value: 'John' // ✅ 类型推断为 string
};
```
