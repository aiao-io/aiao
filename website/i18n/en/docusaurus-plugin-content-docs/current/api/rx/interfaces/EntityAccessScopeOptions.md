# EntityAccessScopeOptions

Defined in: [rx/src/entity/entity-options.interface.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L91)

行所属的作用域：作用域键 = `prefix` + 属性值（US-029）

## Remarks

`property` 必须是实体（含继承）上已声明的普通属性：`string` 或 `uuid` 类型、不可空、不加密、不是计算属性，
也不是关系生成的外键列。不满足就在 `AiaoRx.init()` 报错，引擎不自动补列。

审计字段（`createdBy` / `updatedBy`）不能当作用域：它们可空，推送时还会被推送那一刻的身份覆盖。
「仅所有者」就是作用域的特例：作用域取所有者属性、前缀 `user:`。

## Properties

### prefix? \{#prefix\}

```ts
readonly prefix?: string;
```

Defined in: [rx/src/entity/entity-options.interface.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L99)

作用域键前缀，如 `'tenant:'`

#### Default

```ts
'';
```

---

### property \{#property\}

```ts
readonly property: string;
```

Defined in: [rx/src/entity/entity-options.interface.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L93)

作用域属性名，如 `'tenantId'`
