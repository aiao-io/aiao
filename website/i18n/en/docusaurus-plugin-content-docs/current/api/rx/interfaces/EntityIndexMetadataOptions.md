# EntityIndexMetadataOptions

Defined in: [rx/src/entity/property-types.interface.ts:515](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L515)

实体索引元数据接口
定义实体索引的配置

## Extends

- `IEntityObject`

## Properties

### check? \{#check\}

```ts
check?: PropertyCheckRule;
```

Defined in: [rx/src/entity/property-types.interface.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L97)

属性级 CHECK 约束（语法糖）：一条省略 `field` 的 [PropertyCheckRule](/api/rx/type-aliases/PropertyCheckRule.md)，
编译成以属性名为 `name` 的实体级 CHECK，与实体级 `checks` 同按 `name` 参与继承覆盖。

#### Example

```typescript
properties: [{ name: 'qty', type: PropertyType.integer, check: { operator: '>', value: 0 } }];
```

#### Inherited from

`IEntityObject.check`

---

### columnName? \{#columnname\}

```ts
columnName?: string;
```

Defined in: [rx/src/entity/property-types.interface.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L39)

数据库中的列名称
没有填写就是 name 一样

#### Inherited from

`IEntityObject.columnName`

---

### dialects? \{#dialects\}

```ts
dialects?: readonly StorageDialect[];
```

Defined in: [rx/src/entity/property-types.interface.ts:522](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L522)

明确安装的方言范围；省略时对全部方言声明能力。

---

### displayName? \{#displayname\}

```ts
displayName?: string;
```

Defined in: [rx/src/entity/property-types.interface.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L45)

显示名称

#### Example

```ts
('用户', '订单项');
```

#### Inherited from

`IEntityObject.displayName`

---

### encrypted? \{#encrypted\}

```ts
encrypted?: boolean;
```

Defined in: [rx/src/entity/property-types.interface.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L86)

是否为加密列（透明字段级加密）

由 `@aiao/rx-adapter-encrypted` 在写入前用 AES-GCM-256 加密、
读取后透明解密。加密列不能同时是：
主键 / 外键 / 唯一 / 可排序 / 索引 / 计算属性 / FTS 列。

#### Default

```ts
false;
```

#### Inherited from

`IEntityObject.encrypted`

---

### expression? \{#expression\}

```ts
expression?: StorageExpression;
```

Defined in: [rx/src/entity/property-types.interface.ts:518](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L518)

白名单 JSON 表达式，与 properties 互斥，不接受 SQL 字符串。

---

### method? \{#method\}

```ts
method?: StorageIndexMethod;
```

Defined in: [rx/src/entity/property-types.interface.ts:520](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L520)

显式索引方法；省略时旧声明继续按原方式处理。

---

### name \{#name\}

```ts
name: Uncapitalize<string>;
```

Defined in: [rx/src/entity/property-types.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L33)

名字
非大写开头的英文单词，只能包含英文单词和下划线

#### Inherited from

`IEntityObject.name`

---

### normalized? \{#normalized\}

```ts
normalized?: boolean;
```

Defined in: [rx/src/entity/property-types.interface.ts:550](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L550)

归一化唯一索引：索引的**每一列**都以 `lower(COALESCE(CAST(列 AS TEXT), ''))` 参与比较。

#### Remarks

只对 `unique: true` 有意义，单独出现会在建元数据时抛错（不做静默降级）。

解决两件事：

1. **NULL 让唯一索引整条失效。** SQL 规定每个 NULL 互不相等，
   因此 `(parentId, name, extension)` 上的普通 UNIQUE 对「根节点」（`parentId IS NULL`）
   和「文件夹」（`extension IS NULL`）**一行都拦不住**。`COALESCE(…, '')` 把 NULL
   折成一个真实值后，元组才重新可比。
2. **大小写变体绕过重名校验。** 树形 UI 的同级重名判定普遍是
   `a.toLowerCase() === b.toLowerCase()`；数据库若区分大小写，UI 拦下的重名
   换个大小写就能从 repository 直写进去。`lower()` 让两侧同口径。

索引仍是**多列元组**，不是拼接成一个字符串 —— `('a', 'bc')` 与 `('ab', 'c')` 不冲突。

#### Example

```typescript
indexes: [`{ name: 'parent_fullname', properties: ['parentId', 'name', 'extension'], unique: true, normalized: true }`];
```

#### Default Value

`false`

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: [rx/src/entity/property-types.interface.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L66)

是否可以为 NULL

#### Default

```ts
false;
```

#### Inherited from

`IEntityObject.nullable`

---

### properties? \{#properties\}

```ts
properties?: string[];
```

Defined in: [rx/src/entity/property-types.interface.ts:516](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L516)

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: [rx/src/entity/property-types.interface.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L60)

是否为只读
如果为 true 那么这个数据只有创建的时候写一次，在更新数据时，这个列的值不会被更新
如果为 false 那么在更新数据时这个列的值会被更新

#### Default

```ts
false;
```

#### Inherited from

`IEntityObject.readonly`

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: [rx/src/entity/property-types.interface.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L75)

是否为必填
用于前端验证
如果为 true 那么在创建数据时这个列必须提供值
空字符串，空数组都不允许，数字 0 允许

#### Default

```ts
false;
```

#### Inherited from

`IEntityObject.required`

---

### unique? \{#unique\}

```ts
unique?: boolean;
```

Defined in: [rx/src/entity/property-types.interface.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L52)

是否唯一
如果为 true 那么这个数据得值不允许重复

#### Default

```ts
false;
```

#### Inherited from

`IEntityObject.unique`

---

### where? \{#where\}

```ts
where?: CheckRuleGroup;
```

Defined in: [rx/src/entity/property-types.interface.ts:574](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L574)

条件唯一：只对满足谓词的行生效的唯一约束（部分唯一索引，US-030 阶段 B）。

#### Remarks

与实体级 `checks` 同一份单行规则组、同一条字面量编译路径（操作符白名单与 `ref` 见
[CheckRuleGroup](/api/rx/interfaces/CheckRuleGroup.md)）；只对 `unique: true` 有意义，单独出现在元数据期报错。
索引名由 `uq_` + 表名 + `name` + 规范化定义哈希确定性生成（`name` 限 `[a-z][a-z0-9_]*`），
已有表上缺失或多余时 `init()` 抛 `AiaoRxConstraintDriftError`，不自动补建。
违约与普通唯一冲突同一口径（PG `23505` / SQLite `UNIQUE constraint failed`）。

#### Example

```typescript
indexes: [
  {
    name: 'released_effective_from',
    properties: ['itemId', 'effectiveFrom'],
    unique: true,
    where: `{ combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'released' }] }`
  }
];
```
