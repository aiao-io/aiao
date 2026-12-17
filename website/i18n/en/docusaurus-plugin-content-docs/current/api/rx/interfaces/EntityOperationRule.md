# EntityOperationRule

Defined in: [rx/src/entity/entity-options.interface.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L62)

规则形式的写权限：调用者在**这一行所属的作用域**上要有 `requires` 这项成员权限（US-029）

## Remarks

作用域由实体的 [EntityAccessOptions.scope](/api/rx/interfaces/EntityAccessOptions.md#scope) 声明，调用者在各作用域上的权限来自授权快照
（`rx.grants`）。权限名只校验结构（非空字符串），不建注册表，语义归应用：Supabase 参考实现用
epic-015 的六项（`read` / `edit` / `comment` / `review` / `merge` / `manage`）。

判定点与 `'system'` 相同，是门面的公开写入口；适配器 / 执行器层的系统写（同步合并、撤销重做回放、
外键级联、迁移）不判定。它是**快速失败**，不是安全边界：越权的写在本机当场被拒，不留一条注定被
远端 RLS 拒绝的待推修改。

## Example

```typescript
permissions: `{ update: { requires: 'edit' } }`;
```

## Properties

### requires \{#requires\}

```ts
readonly requires: string;
```

Defined in: [rx/src/entity/entity-options.interface.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L64)

所需的成员权限名，非空字符串
