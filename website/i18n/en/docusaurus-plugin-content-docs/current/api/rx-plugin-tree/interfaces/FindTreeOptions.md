---
sidebar_label: 'FindTreeOptions⟨T, WhereType⟩'
---

# FindTreeOptions`<T, WhereType>`

Defined in: [rx-plugin-tree/src/repository/tree-repository.interface.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/repository/tree-repository.interface.ts#L6)

树结构查询配置

## Type Parameters

| Type Parameter                                                                                 | Default type                                                                      |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                |
| <a id="type-parameter-wheretype"></a> `WhereType`                                              | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`InstanceType`&lt;`T`&gt;&gt; |

## Properties

### entityId? \{#entityid\}

```ts
entityId?:
  | EntityStaticType<T, "idType">
  | null;
```

Defined in: [rx-plugin-tree/src/repository/tree-repository.interface.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/repository/tree-repository.interface.ts#L10)

查询的根实体 ID

---

### level? \{#level\}

```ts
level?: number;
```

Defined in: [rx-plugin-tree/src/repository/tree-repository.interface.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/repository/tree-repository.interface.ts#L41)

查询深度（层级数包含当前节点本身）

- 不传：**不限深度** —— `findDescendants` 返回整棵子树、`findAncestors` 返回整条祖先链
- `0`：仅当前节点（`entityId` 为空时即所有根节点）
- `1`：当前节点 + 直接子节点
- `n`：查询到第 n 层深度

#### Default Value

`undefined`（不限深度）

#### Remarks

不裁剪、不兜底：非负整数以外的值（负数、小数、`NaN`、字符串）一律抛 `AiaoRxError`。
`level` 是树查询里唯一被直接插值进递归 CTE 比较式的选项，悄悄改写它等于把注入
变成一次静默的错误查询。插件的 `assertTreeLevel` 与各适配器复用核心的通用数值校验，
绕过 Repository 直接调适配器时同样抛错。

不传时递归深度由各 SQL 适配器内部的失控保护常量兜底（防脏数据把 `parentId` 连成环），
那是实现细节而非查询语义：正常树不会触到。

---

### where? \{#where\}

```ts
where?: WhereType;
```

Defined in: [rx-plugin-tree/src/repository/tree-repository.interface.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/repository/tree-repository.interface.ts#L20)

查询条件

#### Remarks

只筛递归展开出来的节点：起点（指定 `entityId` 时的当前节点、不指定时的所有根节点）不过 where，
也不受 `level` 限制。某一级不匹配就截断在那里，它名下的后代（`findAncestors` 是它上方的祖先）
即便自身匹配也不返回。实时查询的增量合并与 SQL 重查同口径。
