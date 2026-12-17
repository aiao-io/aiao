---
sidebar_label: 'SqliteRepositoryBase⟨T⟩'
---

# SqliteRepositoryBase`<T>`

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L18)

操作实体仓库

## Extends

- [`RepositoryBase`](/api/rx/classes/RepositoryBase.md)&lt;`T`&gt;

## Extended by

- [`SqliteRepository`](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md)
- [`SqliteRepository`](/api/rx-adapter-wa-sqlite/classes/SqliteRepository.md)
- [`SqliteRepository`](/api/rx-adapter-sqlite/classes/SqliteRepository.md)
- [`SqliteRepository`](/api/rx-adapter-sqlite-wasm/classes/SqliteRepository.md)
- [`SqliteRepository`](/api/rx-adapter-sqliteai/classes/SqliteRepository.md)

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Constructors

### Constructor

```ts
new SqliteRepositoryBase<T>(adapter, EntityType): SqliteRepositoryBase<T>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L21)

#### Parameters

| Parameter    | Type                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------- |
| `adapter`    | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `EntityType` | `T`                                                                                         |

#### Returns

`SqliteRepositoryBase`&lt;`T`&gt;

#### Overrides

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`constructor`](/api/rx/classes/RepositoryBase.md#constructor)

## Properties

### adapter \{#adapter\}

```ts
protected adapter: AiaoRxAdapterSqliteBase;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L22)

---

### EntityType \{#entitytype\}

```ts
readonly EntityType: T;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:20

#### Inherited from

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`EntityType`](/api/rx/classes/RepositoryBase.md#entitytype)

---

### metadata \{#metadata\}

```ts
readonly metadata: EntityMetadata;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L19)

---

### rx \{#rx\}

```ts
protected readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:19

#### Inherited from

[`SqliteTreeRepository`](/api/rx-adapter-sqlite-core/classes/SqliteTreeRepository.md).[`rx`](/api/rx-adapter-sqlite-core/classes/SqliteTreeRepository.md#rx)

---

### \_STATIC\_METHODS \{#_static_methods\}

```ts
protected static _STATIC_METHODS: string[];
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:29

子类声明的"静态方法名"清单，用于把 `User.findOne(...)` 这样的方法
注入到实体类上（[EntityManager.init](/api/rx/interfaces/EntityManager.md#init) 时挂）。

#### Remarks

用类字段 `static` 而非构造器里赋值 —— 字段初始化在 `extends` 链上是**自底向上**
合并的，所以子类定义的 `_STATIC_METHODS` 不会丢；运行时反射取的是当前类的字段。

#### Inherited from

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`_STATIC_METHODS`](/api/rx/classes/RepositoryBase.md#_static_methods)

## Accessors

### staticMethods \{#staticmethods\}

#### Get Signature

```ts
get static staticMethods(): string[];
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:37

当前类（含继承链上各层）声明的全部静态方法名

##### Remarks

**没有**沿原型链累加：每个子类自己写一份 `_STATIC_METHODS`，避免运行时
反射出祖先的 `get` / `findOne` 这类名字后，再被后代意外覆盖一次。

##### Returns

`string`[]

#### Inherited from

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`staticMethods`](/api/rx/classes/RepositoryBase.md#staticmethods)

## Methods

### addQueryCache() \{#addquerycache\}

```ts
addQueryCache(
   sqliteSuccessResult,
   forcedUpdate?,
   submissions?
): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L70)

添加缓存

#### Parameters

| Parameter             | Type                                                                                   | Default value | Description                                                                      |
| --------------------- | -------------------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------- |
| `sqliteSuccessResult` | [`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md) | `undefined`   | -                                                                                |
| `forcedUpdate?`       | `boolean`                                                                              | `false`       | 强制刷新，在数据有的情况下也会更新数据，在修改数据的情况下需要                   |
| `submissions?`        | `SqliteWriteSubmissions`&lt;`T`&gt;                                                    | `undefined`   | 写入回执专用：本次写入的提交记录（按被写的实体索引），回填时保留提交之后的新编辑 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

---

### createEntityRef() \{#createentityref\}

```ts
createEntityRef(data): EntityInstanceType<T>;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:50

创建（或复用）一个实体引用

#### Parameters

| Parameter | Type                                                                      | Description                            |
| --------- | ------------------------------------------------------------------------- | -------------------------------------- |
| `data`    | [`EntityUpdateData`](/api/rx/type-aliases/EntityUpdateData.md)&lt;`T`&gt; | 字段初始值；其中 `id` 缺省时会自动生成 |

#### Returns

[`EntityInstanceType`](/api/rx/type-aliases/EntityInstanceType.md)&lt;`T`&gt;

已挂到 [EntityManager](/api/rx/interfaces/EntityManager.md) 缓存里的实体实例

#### Remarks

不管入参 `id` 是否已存在于缓存，都会**优先**返回缓存里的实例（覆盖式刷新）；
走 `rx.entityManager.createEntityRef` 是为了复用同一份引用语义，避免
不同调用栈里拿到的是两个状态不同步的克隆。

#### Inherited from

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`createEntityRef`](/api/rx/classes/RepositoryBase.md#createentityref)

---

### findByRowIds() \{#findbyrowids\}

```ts
findByRowIds(rowIds, forceRefresh?): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L29)

#### Parameters

| Parameter       | Type       | Default value |
| --------------- | ---------- | ------------- |
| `rowIds`        | `bigint`[] | `undefined`   |
| `forceRefresh?` | `boolean`  | `false`       |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

---

### getEntityRef() \{#getentityref\}

```ts
getEntityRef(id):
  | EntityInstanceType<T>
  | undefined;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:57

按 ID 在当前进程的实体缓存中查找实体

#### Parameters

| Parameter | Type                                                                                  | Description |
| --------- | ------------------------------------------------------------------------------------- | ----------- |
| `id`      | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体主键    |

#### Returns

\| [`EntityInstanceType`](/api/rx/type-aliases/EntityInstanceType.md)&lt;`T`&gt;
\| `undefined`

缓存命中则返回实例，未命中返回 `undefined`（**不**触发数据库查询）

#### Inherited from

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`getEntityRef`](/api/rx/classes/RepositoryBase.md#getentityref)

---

### hasEntityRef() \{#hasentityref\}

```ts
hasEntityRef(id): boolean;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:68

判定当前进程的实体缓存里是否有指定 ID

#### Parameters

| Parameter | Type                                                                                  | Description |
| --------- | ------------------------------------------------------------------------------------- | ----------- |
| `id`      | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体主键    |

#### Returns

`boolean`

缓存命中返回 `true`，否则 `false`

#### Remarks

等价于 `getEntityRef(id) !== undefined`，单独提供是为了让"批量预热"和
"差异同步"等热点路径省掉一次引用创建 / 取状态的开销。

#### Inherited from

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`hasEntityRef`](/api/rx/classes/RepositoryBase.md#hasentityref)

---

### mergeQueryCache() \{#mergequerycache\}

```ts
protected mergeQueryCache(sqliteSuccessResult, applySaved?): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/repository/SqliteRepositoryBase.ts#L96)

把结果行合进身份映射：干净实体整行刷新，脏实体逐字段避让未保存的编辑。

#### Parameters

| Parameter             | Type                                                                                   | Description          |
| --------------------- | -------------------------------------------------------------------------------------- | -------------------- |
| `sqliteSuccessResult` | [`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md) | 查询或更新后的结果集 |
| `applySaved?`         | (`data`) => `void`                                                                     | -                    |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

结果行对应的实体（命中缓存的返回同一引用）

#### Remarks

查询与更新都可能在等待数据库期间收到新编辑；结果行推进基线后，已保存字段自然
收敛为空差异，新编辑继续保留为下一次保存的 patch。

---

### updateEntity() \{#updateentity\}

```ts
updateEntity(entity, update): void;
```

Defined in: packages/rx/dist/repository/RepositoryBase.d.ts:80

用 `update` 覆盖实体字段

#### Parameters

| Parameter | Type                      | Description                                             |
| --------- | ------------------------- | ------------------------------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 目标实体                                                |
| `update`  | `InstanceType`&lt;`T`&gt; | 待写入的字段；主键 `id` 也会被赋值（用于 hydrate 场景） |

#### Returns

`void`

#### Remarks

走 [EntityStatus.applyExternal](/api/rx/interfaces/EntityStatus.md#applyexternal)，保证 dirty tracking 与 patch 生成走的是同一条路径，
且实体有未保存编辑时逐字段避让而不是整行覆盖 —— 活查询整批回填会命中已被用户改过的实体，
无条件 `replace` 会静默吃掉那些编辑。

#### Inherited from

[`RepositoryBase`](/api/rx/classes/RepositoryBase.md).[`updateEntity`](/api/rx/classes/RepositoryBase.md#updateentity)
