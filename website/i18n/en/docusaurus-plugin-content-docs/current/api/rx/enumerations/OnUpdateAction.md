# OnUpdateAction

Defined in: [rx/src/entity/relation-types.interface.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L118)

外键更新行为枚举
定义当父表主键被更新时的级联行为

在 SQLite 中，通常不建议更新主键值
大多数情况下使用 NO_ACTION 或 RESTRICT

## Enumeration Members

### CASCADE \{#cascade\}

```ts
CASCADE: 'CASCADE';
```

Defined in: [rx/src/entity/relation-types.interface.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L139)

级联更新
更新父表主键时，自动更新所有子表中的对应外键值

#### Example

```ts
更新用户ID时，自动更新所有订单的 user_id
**警告：** 性能开销较大，不推荐频繁使用
```

---

### NO\_ACTION \{#no_action\}

```ts
NO_ACTION: 'NO ACTION';
```

Defined in: [rx/src/entity/relation-types.interface.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L125)

不执行任何操作（默认）
当父表主键被更新时，不对子表外键做任何处理
如果存在引用，更新操作会失败（违反外键约束）

#### Default

```ts

```

---

### RESTRICT \{#restrict\}

```ts
RESTRICT: 'RESTRICT';
```

Defined in: [rx/src/entity/relation-types.interface.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L131)

限制更新
如果存在子表引用，则阻止更新父表主键

---

### SET\_DEFAULT \{#set_default\}

```ts
SET_DEFAULT: 'SET DEFAULT';
```

Defined in: [rx/src/entity/relation-types.interface.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L153)

设置为默认值
更新父表主键时，将子表中的外键字段设置为其默认值
**Requires:** 外键字段必须定义 DEFAULT 值

---

### SET\_NULL \{#set_null\}

```ts
SET_NULL: 'SET NULL';
```

Defined in: [rx/src/entity/relation-types.interface.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L146)

设置为 NULL
更新父表主键时，将子表中的外键字段设置为 NULL
**Requires:** 外键字段必须允许 NULL 值
