# AiaoRxMigration

Defined in: [rx/src/system/migration.ts:380](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L380)

数据库迁移记录

用于记录数据库迁移脚本的执行历史。这个类捕获每次数据库迁移的关键信息，
包括迁移名称和执行时间，确保迁移脚本不会被重复执行，
并提供迁移历史的追踪能力。

## Constructors

### Constructor

```ts
new AiaoRxMigration(): AiaoRxMigration;
```

#### Returns

`AiaoRxMigration`

## Properties

### executedAt \{#executedat\}

```ts
executedAt: Date;
```

Defined in: [rx/src/system/migration.ts:391](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L391)

执行时间

#### Default

```ts
new Date();
```

---

### id \{#id\}

```ts
id: number;
```

Defined in: [rx/src/system/migration.ts:386](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L386)

id

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx/src/system/migration.ts:395](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L395)

名称

---

### remove \{#remove\}

```ts
remove: () => Promise<AiaoRxMigration>;
```

Defined in: [rx/src/system/migration.ts:452](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L452)

删除

#### Returns

`Promise`&lt;`AiaoRxMigration`&gt;

---

### reset \{#reset\}

```ts
reset: () => void;
```

Defined in: [rx/src/system/migration.ts:456](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L456)

重置数据

#### Returns

`void`

---

### save \{#save\}

```ts
save: () => Promise<AiaoRxMigration>;
```

Defined in: [rx/src/system/migration.ts:460](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L460)

保存

#### Returns

`Promise`&lt;`AiaoRxMigration`&gt;

---

### \[ENTITY\_STATIC\_TYPES\] \{#entity_static_types\}

```ts
static [ENTITY_STATIC_TYPES]: AiaoRxMigrationStaticTypes;
```

Defined in: [rx/src/system/migration.ts:381](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L381)

---

### count \{#count\}

```ts
static count: (options) => Observable<number>;
```

Defined in: [rx/src/system/migration.ts:401](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L401)

count 查询

#### Parameters

| Parameter | Type                                                                                                                                                                   | Description |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`CountOptions`](/api/rx/interfaces/CountOptions.md)&lt;_typeof_ `AiaoRxMigration`, [`AiaoRxMigrationRuleGroup`](/api/rx/type-aliases/AiaoRxMigrationRuleGroup.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`number`&gt;

---

### find \{#find\}

```ts
static find: (options) => Observable<AiaoRxMigration[]>;
```

Defined in: [rx/src/system/migration.ts:407](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L407)

find 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                       | Description |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindOptions`](/api/rx/interfaces/FindOptions.md)&lt;_typeof_ `AiaoRxMigration`, [`AiaoRxMigrationRuleGroup`](/api/rx/type-aliases/AiaoRxMigrationRuleGroup.md), [`AiaoRxMigrationOrderByField`](/api/rx/type-aliases/AiaoRxMigrationOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxMigration`[]&gt;

---

### findAll \{#findall\}

```ts
static findAll: (options) => Observable<AiaoRxMigration[]>;
```

Defined in: [rx/src/system/migration.ts:415](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L415)

findAll 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                             | Description |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindAllOptions`](/api/rx/interfaces/FindAllOptions.md)&lt;_typeof_ `AiaoRxMigration`, [`AiaoRxMigrationRuleGroup`](/api/rx/type-aliases/AiaoRxMigrationRuleGroup.md), [`AiaoRxMigrationOrderByField`](/api/rx/type-aliases/AiaoRxMigrationOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxMigration`[]&gt;

---

### findByCursor \{#findbycursor\}

```ts
static findByCursor: (options) => Observable<AiaoRxMigration[]>;
```

Defined in: [rx/src/system/migration.ts:423](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L423)

findByCursor 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                                       | Description |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindByCursorOptions`](/api/rx/interfaces/FindByCursorOptions.md)&lt;_typeof_ `AiaoRxMigration`, [`AiaoRxMigrationRuleGroup`](/api/rx/type-aliases/AiaoRxMigrationRuleGroup.md), [`AiaoRxMigrationOrderByField`](/api/rx/type-aliases/AiaoRxMigrationOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxMigration`[]&gt;

---

### findOne \{#findone\}

```ts
static findOne: (options) => Observable<AiaoRxMigration | null>;
```

Defined in: [rx/src/system/migration.ts:431](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L431)

findOne 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                             | Description |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindOneOptions`](/api/rx/interfaces/FindOneOptions.md)&lt;_typeof_ `AiaoRxMigration`, [`AiaoRxMigrationRuleGroup`](/api/rx/type-aliases/AiaoRxMigrationRuleGroup.md), [`AiaoRxMigrationOrderByField`](/api/rx/type-aliases/AiaoRxMigrationOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxMigration` \| `null`&gt;

---

### findOneOrFail \{#findoneorfail\}

```ts
static findOneOrFail: (options) => Observable<AiaoRxMigration>;
```

Defined in: [rx/src/system/migration.ts:439](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L439)

findOneOrFail 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                                         | Description |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindOneOrFailOptions`](/api/rx/interfaces/FindOneOrFailOptions.md)&lt;_typeof_ `AiaoRxMigration`, [`AiaoRxMigrationRuleGroup`](/api/rx/type-aliases/AiaoRxMigrationRuleGroup.md), [`AiaoRxMigrationOrderByField`](/api/rx/type-aliases/AiaoRxMigrationOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxMigration`&gt;

---

### get \{#get\}

```ts
static get: (options) => Observable<AiaoRxMigration>;
```

Defined in: [rx/src/system/migration.ts:447](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L447)

get 查询

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `options` | `number` | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxMigration`&gt;
