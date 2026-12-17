# StorageFileMeta

Defined in: [rx-plugin-storage/src/file-meta.entity.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/file-meta.entity.ts#L58)

OPFS 文件对应的持久化 metadata 实体。

## Extends

- [`EntityBase`](/api/rx/classes/EntityBase.md)

## Constructors

### Constructor

```ts
new StorageFileMeta(initData?): StorageFileMeta;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:117

实体基类构造函数
子类会通过 Entity 装饰器增强此构造函数

#### Parameters

| Parameter   | Type      |
| ----------- | --------- |
| `initData?` | `unknown` |

#### Returns

`StorageFileMeta`

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`constructor`](/api/rx/classes/EntityBase.md#constructor)

## Properties

### contentVersion \{#contentversion\}

```ts
contentVersion: number;
```

Defined in: [rx-plugin-storage/src/file-meta.entity.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/file-meta.entity.ts#L68)

同一路径内容每次成功覆盖后递增的版本号。

---

### createdAt \{#createdat\}

```ts
readonly createdAt: Date;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:36

创建时间
实体创建时自动设置为当前时间

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`createdAt`](/api/rx/classes/EntityBase.md#createdat)

---

### createdBy? \{#createdby\}

```ts
readonly createdBy?: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:46

创建者ID
记录创建此实体的用户ID

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`createdBy`](/api/rx/classes/EntityBase.md#createdby)

---

### id \{#id\}

```ts
readonly id: `${string}-${string}-${string}-${string}-${string}`;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:31

实体唯一标识符
自动生成的UUID，作为主键

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`id`](/api/rx/classes/EntityBase.md#id)

---

### mimeType \{#mimetype\}

```ts
mimeType: string;
```

Defined in: [rx-plugin-storage/src/file-meta.entity.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/file-meta.entity.ts#L62)

文件内容的 MIME 类型。

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx-plugin-storage/src/file-meta.entity.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/file-meta.entity.ts#L60)

用户可见文件名。

---

### opfsPath \{#opfspath\}

```ts
opfsPath: string;
```

Defined in: [rx-plugin-storage/src/file-meta.entity.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/file-meta.entity.ts#L66)

相对于插件 OPFS 根目录的唯一路径。

---

### remove \{#remove\}

```ts
remove: () => Promise<StorageFileMeta>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:97

删除

#### Returns

`Promise`&lt;`StorageFileMeta`&gt;

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`remove`](/api/rx/classes/EntityBase.md#remove)

---

### reset \{#reset\}

```ts
reset: () => void;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:101

重置数据

#### Returns

`void`

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`reset`](/api/rx/classes/EntityBase.md#reset)

---

### save \{#save\}

```ts
save: () => Promise<StorageFileMeta>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:110

保存实体。

#### Returns

`Promise`&lt;`StorageFileMeta`&gt;

#### Remarks

本入口不持有事务执行器，会重新进入适配器队列。
事务回调中等待本方法会等待当前事务结束；请改用 [TransactionExecutor.getRepository](/api/rx/interfaces/TransactionExecutor.md#getrepository)。
完整正反例见 [AiaoRxAdapterLocalBase.transaction](/api/rx/classes/AiaoRxAdapterLocalBase.md#transaction)。

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`save`](/api/rx/classes/EntityBase.md#save)

---

### size \{#size\}

```ts
size: number;
```

Defined in: [rx-plugin-storage/src/file-meta.entity.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/file-meta.entity.ts#L64)

文件大小，单位为字节。

---

### updatedAt \{#updatedat\}

```ts
readonly updatedAt: Date;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:41

更新时间
实体创建或更新时自动设置为当前时间

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`updatedAt`](/api/rx/classes/EntityBase.md#updatedat)

---

### updatedBy? \{#updatedby\}

```ts
readonly updatedBy?: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:51

更新者ID
记录最后更新此实体的用户ID

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`updatedBy`](/api/rx/classes/EntityBase.md#updatedby)

---

### count \{#count\}

```ts
static count: <T>(this, options) => Observable<number>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:93

查询实体数量

#### Type Parameters

| Type Parameter                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- |
| `T` _extends_ [`EntityBase`](/api/rx/classes/EntityBase.md)&lt;[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)&gt; |

#### Parameters

| Parameter | Type                                                                      | Description               |
| --------- | ------------------------------------------------------------------------- | ------------------------- |
| `this`    | new () => `T`                                                             | -                         |
| `options` | [`CountOptions`](/api/rx/interfaces/CountOptions.md)&lt;new () => `T`&gt; | 查询选项，包含 where 条件 |

#### Returns

`Observable`&lt;`number`&gt;

Observable 包装的数量

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`count`](/api/rx/classes/EntityBase.md#count)

---

### find \{#find\}

```ts
static find: <T>(this, options) => Observable<T[]>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:75

查询多个实体

#### Type Parameters

| Type Parameter                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- |
| `T` _extends_ [`EntityBase`](/api/rx/classes/EntityBase.md)&lt;[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)&gt; |

#### Parameters

| Parameter | Type                                                                    | Description                                 |
| --------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| `this`    | new () => `T`                                                           | -                                           |
| `options` | [`FindOptions`](/api/rx/interfaces/FindOptions.md)&lt;new () => `T`&gt; | 查询选项，包含 where 条件、limit、offset 等 |

#### Returns

`Observable`&lt;`T`[]&gt;

Observable 包装的实体实例数组

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`find`](/api/rx/classes/EntityBase.md#find)

---

### findAll \{#findall\}

```ts
static findAll: <T>(this, options) => Observable<T[]>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:81

查询所有实体

#### Type Parameters

| Type Parameter                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- |
| `T` _extends_ [`EntityBase`](/api/rx/classes/EntityBase.md)&lt;[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)&gt; |

#### Parameters

| Parameter | Type                                                                          | Description                                   |
| --------- | ----------------------------------------------------------------------------- | --------------------------------------------- |
| `this`    | new () => `T`                                                                 | -                                             |
| `options` | [`FindAllOptions`](/api/rx/interfaces/FindAllOptions.md)&lt;new () => `T`&gt; | 查询选项，包含 where 条件和排序（不限制数量） |

#### Returns

`Observable`&lt;`T`[]&gt;

Observable 包装的实体实例数组

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`findAll`](/api/rx/classes/EntityBase.md#findall)

---

### findByCursor \{#findbycursor\}

```ts
static findByCursor: <T>(this, options) => Observable<T[]>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:87

通过游标进行分页查询

#### Type Parameters

| Type Parameter                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- |
| `T` _extends_ [`EntityBase`](/api/rx/classes/EntityBase.md)&lt;[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)&gt; |

#### Parameters

| Parameter | Type                                                                                    | Description                                   |
| --------- | --------------------------------------------------------------------------------------- | --------------------------------------------- |
| `this`    | new () => `T`                                                                           | -                                             |
| `options` | [`FindByCursorOptions`](/api/rx/interfaces/FindByCursorOptions.md)&lt;new () => `T`&gt; | 游标分页选项，包含 orderBy、before/after 游标 |

#### Returns

`Observable`&lt;`T`[]&gt;

Observable 包装的实体实例数组

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`findByCursor`](/api/rx/classes/EntityBase.md#findbycursor)

---

### findOne \{#findone\}

```ts
static findOne: <T>(this, options) => Observable<T | null>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:63

查找一个实体

#### Type Parameters

| Type Parameter                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- |
| `T` _extends_ [`EntityBase`](/api/rx/classes/EntityBase.md)&lt;[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)&gt; |

#### Parameters

| Parameter | Type                                                                          | Description               |
| --------- | ----------------------------------------------------------------------------- | ------------------------- |
| `this`    | new () => `T`                                                                 | -                         |
| `options` | [`FindOneOptions`](/api/rx/interfaces/FindOneOptions.md)&lt;new () => `T`&gt; | 查询选项，包含 where 条件 |

#### Returns

`Observable`&lt;`T` \| `null`&gt;

Observable 包装的实体实例或 null

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`findOne`](/api/rx/classes/EntityBase.md#findone)

---

### findOneOrFail \{#findoneorfail\}

```ts
static findOneOrFail: <T>(this, options) => Observable<T>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:69

查找一个实体，查不到就抛出错误

#### Type Parameters

| Type Parameter                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- |
| `T` _extends_ [`EntityBase`](/api/rx/classes/EntityBase.md)&lt;[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)&gt; |

#### Parameters

| Parameter | Type                                                                                      | Description               |
| --------- | ----------------------------------------------------------------------------------------- | ------------------------- |
| `this`    | new () => `T`                                                                             | -                         |
| `options` | [`FindOneOrFailOptions`](/api/rx/interfaces/FindOneOrFailOptions.md)&lt;new () => `T`&gt; | 查询选项，包含 where 条件 |

#### Returns

`Observable`&lt;`T`&gt;

Observable 包装的实体实例

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`findOneOrFail`](/api/rx/classes/EntityBase.md#findoneorfail)

---

### get \{#get\}

```ts
static get: <T>(this, id) => Observable<T>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:57

根据 id 获取实体

#### Type Parameters

| Type Parameter                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- |
| `T` _extends_ [`EntityBase`](/api/rx/classes/EntityBase.md)&lt;[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)&gt; |

#### Parameters

| Parameter | Type          | Description      |
| --------- | ------------- | ---------------- |
| `this`    | new () => `T` | -                |
| `id`      | `T`\[`"id"`\] | 实体的唯一标识符 |

#### Returns

`Observable`&lt;`T`&gt;

Observable 包装的实体实例

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`get`](/api/rx/classes/EntityBase.md#get)
