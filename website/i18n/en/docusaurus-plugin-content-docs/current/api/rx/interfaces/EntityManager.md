# EntityManager

Defined in: [rx/src/entity/entity-manager.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L99)

实体管理器

负责管理实体的整个生命周期，包括：

1. 实体的创建、更新和删除
2. 实体缓存管理
3. 实体关系处理
4. 实体仓库访问
5. 实体代理和变更跟踪

实体管理器是连接实体、仓库和数据库的桥梁，
它确保实体状态的一致性，并处理实体间的关系。

## Properties

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx/src/entity/entity-manager.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L136)

AiaoRx实例，提供数据库访问和事件分发

## Methods

### addEntityCache() \{#addentitycache\}

```ts
addEntityCache<T>(entity): void;
```

Defined in: [rx/src/entity/entity-manager.ts:401](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L401)

添加实体到缓存
将实体实例添加到对应类型的缓存映射中

#### Type Parameters

| Type Parameter                                                                                 | Description |
| ---------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter | Type                      | Description      |
| --------- | ------------------------- | ---------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 要缓存的实体实例 |

#### Returns

`void`

#### Remarks

主键还没有值的实体**不入缓存**：身份缓存是按 id 索引的，此刻它没有身份可索引。
从前照写不误，结果所有 id 缺失的实体共用 `undefined` 这一个槽，
`getEntityRef(T, undefined)` 会返回其中随机一个 —— 稀疏水合据此更新，改的是另一条记录。
主键随后被赋值时由 [reindexEntityCache](#reindexentitycache) 补登记（Proxy set 拦截触发），不会漏。

---

### cleanAllCache() \{#cleanallcache\}

```ts
cleanAllCache(): void;
```

Defined in: [rx/src/entity/entity-manager.ts:275](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L275)

清理所有缓存

#### Returns

`void`

#### Remarks

逐个仓储隔离销毁：某个仓储 `destroy()` 抛错不能让后续仓储漏销毁，也不能让
缓存清空本身被跳过。保留首个异常，清空收尾后统一抛出，调用方仍能看到原始错误。

---

### create() \{#create\}

```ts
create<T>(data, preconditions?): Promise<InstanceType<T>>;
```

Defined in: [rx/src/entity/entity-manager.ts:629](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L629)

创建实体
在数据库中创建新实体，并分发相关事件

#### Type Parameters

| Type Parameter                                                                                   | Description |
| ------------------------------------------------------------------------------------------------ | ----------- |
| <a id="type-parameter-t-1"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter        | Type                                                                                   | Description                                    |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `data`           | `InstanceType`&lt;`T`&gt;                                                              | 要创建的实体实例                               |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）；不给时与今天逐字节一致 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

创建后的实体实例

#### Throws

如果创建失败，抛出错误

---

### createEntityRef() \{#createentityref\}

```ts
createEntityRef<T>(
   EntityType,
   data,
   status?
): EntityInstanceType<T>;
```

Defined in: [rx/src/entity/entity-manager.ts:338](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L338)

创建实体引用
根据提供的数据创建或获取实体实例，并设置其状态
如果实体已存在于缓存中，则返回缓存的实例

#### Type Parameters

| Type Parameter                                                                                   | Description |
| ------------------------------------------------------------------------------------------------ | ----------- |
| <a id="type-parameter-t-2"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter    | Type                                                                      | Description          |
| ------------ | ------------------------------------------------------------------------- | -------------------- |
| `EntityType` | `T`                                                                       | 实体类型             |
| `data`       | [`EntityUpdateData`](/api/rx/type-aliases/EntityUpdateData.md)&lt;`T`&gt; | 实体数据，必须包含id |
| `status?`    | `EntityStatusOptions`&lt;`T`&gt;                                          | 可选的实体状态配置   |

#### Returns

[`EntityInstanceType`](/api/rx/type-aliases/EntityInstanceType.md)&lt;`T`&gt;

创建或获取的实体实例

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx/src/entity/entity-manager.ts:302](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L302)

销毁管理器并解除实体类绑定

#### Returns

`void`

#### Remarks

解绑放在 finally：即便 [EntityManager.cleanAllCache](#cleanallcache) 因某个仓储销毁失败而抛错，
实体类也必须解除与本管理器的绑定，否则下一个复用同一实体类的数据库会被
「registered with multiple AiaoRx instances」误挡。原始错误在解绑完成后原样重新抛出。

解绑对象是 `init()` 时实际绑定的实体类，而不是此刻的 `config.entities`：
插件在作用域释放时摘掉的实体同样要解绑，否则实体类会永久绑在已拆掉的实例上。

---

### getEntityRef() \{#getentityref\}

```ts
getEntityRef<T>(EntityType, id):
  | EntityInstanceType<T>
  | undefined;
```

Defined in: [rx/src/entity/entity-manager.ts:368](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L368)

获取实体引用
从缓存中获取指定ID的实体实例

#### Type Parameters

| Type Parameter                                                                                   | Description |
| ------------------------------------------------------------------------------------------------ | ----------- |
| <a id="type-parameter-t-3"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter    | Type                                                                                  | Description |
| ------------ | ------------------------------------------------------------------------------------- | ----------- |
| `EntityType` | `T`                                                                                   | 实体类型    |
| `id`         | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体ID      |

#### Returns

\| [`EntityInstanceType`](/api/rx/type-aliases/EntityInstanceType.md)&lt;`T`&gt;
\| `undefined`

实体实例，如果不存在则返回 undefined

---

### getRepository() \{#getrepository\}

```ts
getRepository<T, RT>(EntityType): RT;
```

Defined in: [rx/src/entity/entity-manager.ts:739](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L739)

获取实体仓库
获取指定实体类型的仓库实例

#### Type Parameters

| Type Parameter                                                                                                                                                        | Description |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t-4"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md)                                                                      | 实体类型    |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`Repository`](/api/rx/classes/Repository.md)&lt;`T`, [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt;&gt; | -           |

#### Parameters

| Parameter    | Type | Description |
| ------------ | ---- | ----------- |
| `EntityType` | `T`  | 实体类型    |

#### Returns

`RT`

实体仓库实例

---

### hasEntityRef() \{#hasentityref\}

```ts
hasEntityRef<T>(EntityType, id): boolean;
```

Defined in: [rx/src/entity/entity-manager.ts:384](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L384)

检查实体是否在缓存中
判断指定ID的实体是否已在缓存中初始化

#### Type Parameters

| Type Parameter                                                                                   | Description |
| ------------------------------------------------------------------------------------------------ | ----------- |
| <a id="type-parameter-t-5"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter    | Type                                                                                  | Description |
| ------------ | ------------------------------------------------------------------------------------- | ----------- |
| `EntityType` | `T`                                                                                   | 实体类型    |
| `id`         | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体ID      |

#### Returns

`boolean`

如果实体在缓存中存在则返回 true

---

### init() \{#init\}

```ts
init(): void;
```

Defined in: [rx/src/entity/entity-manager.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L140)

#### Returns

`void`

---

### instantiate() \{#instantiate\}

```ts
instantiate<T>(EntityType, initData?): InstanceType<T>;
```

Defined in: [rx/src/entity/entity-manager.ts:320](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L320)

在当前数据库上下文中构造实体。
多个数据库共用一个 Entity class 时，直接 `new Entity()` 无法判断目标数据库，
应使用该方法保留实体构造函数的默认值和自定义初始化逻辑。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-6"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter    | Type                                       |
| ------------ | ------------------------------------------ |
| `EntityType` | `T`                                        |
| `initData?`  | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; |

#### Returns

`InstanceType`&lt;`T`&gt;

---

### mutations() \{#mutations\}

```ts
mutations<T>(options, preconditions?): Promise<InstanceType<T>[]>;
```

Defined in: [rx/src/entity/entity-manager.ts:535](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L535)

批量修改实体（创建/更新/删除）

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-7"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter        | Type                                                                                   | Description                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `options`        | [`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`T`&gt;            | 批量修改选项                                                                                                          |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）；不给时写路径与今天逐字节一致。给了就在本地主适配器的一个事务里 先核对、再判定规则、再整批写入 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Throws

[AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md) 只读实例；一条都不写

#### Throws

[PermissionDeniedError](/api/rx/classes/PermissionDeniedError.md) 批内有只许系统写的操作；或批内有规则形式的写、某一行的作用域上没有所需权限
（US-029，前像与判定在写入的同一个事务里）；清单列出全部违规，一条都不写

#### Throws

[SortOrderError](/api/rx/classes/SortOrderError.md) 手动排序键不合法，或缺键创建 / 改分组字段落在 remote-only / QueryCache 主端；一条都不写

#### Throws

[WorktreeTableSetMismatchError](/api/rx/classes/WorktreeTableSetMismatchError.md) 批内有实体不是在本实例此刻挂的那套表上建出、读出的；一条都不写

#### Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 带了前置条件而批次的主端不是本地版本化存储，或这个库没有启用提交能力；一条都不写

#### Throws

带了前置条件时：预期分支不符，或批内有记录的基线已变（错误列出全部不符的条目），由能力插件抛出；一条都不写

---

### notifyExternalUpdate() \{#notifyexternalupdate\}

```ts
notifyExternalUpdate<T>(
   EntityType,
   id,
   patch
): void;
```

Defined in: [rx/src/entity/entity-manager.ts:702](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L702)

通知外部更新
当通过 rawQuery 等方式绕过 ORM 直接修改数据库后，
调用此方法触发标准事件流（QueryCache 更新 + 跨 tab 广播）

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-8"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter    | Type                                                                                  | Description                                                               |
| ------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `EntityType` | `T`                                                                                   | 实体类型                                                                  |
| `id`         | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt; | 实体 ID                                                                   |
| `patch`      | `Readonly`&lt;`Partial`&lt;`InstanceType`&lt;`T`&gt;&gt;&gt;                          | 变更的字段；跨 tab 广播只带其中的普通字段（见 remarks 的「跨 tab 契约」） |

#### Returns

`void`

#### Throws

[AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md) 只读实例（同步抛出，一个事件都不派发）

#### Throws

已启用提交能力的库上、目标是版本化业务实体时，由捕获钩子抛出写拒绝错误；
此时一条事件都不会派发

#### Remarks

写入口语义矩阵行 11：库外的那次改动不经任何捕获挂载点，业务表变了而工作树不会多出单元。
让它照常派发，下游 QueryCache 会照着 patch 改内存实体，于是工作树、业务表、内存三方各说各话。

**核心一次都不做归类，整段判定转交钩子的
`WorkingTreeCaptureHook.gateExternalNotify()`。** 从前这里要自己问一次「这张表算哪类」
再把结果送进门禁，等于核心侧留着半句捕获语义；捕获规则随插件走之后，那半句就成了第二份真相。
现在交出去的只有实体身份与还没被调用的派发体。

取钩子走 [AiaoRx.workingTreeCaptureHook](/api/rx/classes/AiaoRx.md#workingtreecapturehook) 而不是 `localAdapterSync`：后者在「没配本地
适配器」与「还没连上」两种情形下抛错，而本方法今天在这两种库上都能调（它只派发事件）。
给它们凭空加一个「未连接」异常，就违反了 FR-046 的零行为差异。

**跨 tab 契约。** 这条事件也会经 `AiaoRxTabsGateway` 广播给别的 tab。广播前 `patch` 被拷成
只含普通字段的快照（本 tab 里的订阅者收到的仍是原 `patch`）：

- 值是实体实例（或装着实体实例的数组）的关系属性**不随事件跨 tab** —— 实体实例是 Proxy，
  结构化克隆不了，到了另一个 tab 也只会是个冒充实体的普通对象。关系变化请**同时给出外键列**
  （如 `authorId`），对端靠外键列还原关系；`patch` 里只有关系对象、没有外键列时，
  广播出去的是 `{}`，对端看不到这次变化，也不会有任何报错；
- 只过滤顶层键：嵌在 json 值里的实体实例不支持，`postMessage` 会因结构化克隆不了而抛
  `DataCloneError`。

---

### reindexEntityCache() \{#reindexentitycache\}

```ts
reindexEntityCache<T>(entity, previousId): void;
```

Defined in: [rx/src/entity/entity-manager.ts:423](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L423)

主键写入后重建身份缓存索引

#### Type Parameters

| Type Parameter                                                                                   | Description |
| ------------------------------------------------------------------------------------------------ | ----------- |
| <a id="type-parameter-t-9"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter    | Type                                                                      | Description                                                        |
| ------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `entity`     | `InstanceType`&lt;`T`&gt;                                                 | 主键已经是新值的实体实例（须为代理实例，与缓存里存的是同一个引用） |
| `previousId` | [`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md) \| `undefined` | 写入前的主键值；构造后首次赋值时为 `undefined`                     |

#### Returns

`void`

#### Remarks

由 `createEntityProxy` 的 `set` 拦截调用，覆盖两种情形：

- **构造后才有身份**（主键无默认值，如 `AiaoRxBranch.id`）：此时旧槽不存在，只需登记新槽。
  不补这一步，调用方手上的实例永远进不了身份缓存，后续 hydrate 会另造一个实例去更新，
  两个对象各持一份状态（RXD-070）。
- **主键改名**：旧槽必须清掉，否则按旧 id 查出来的实体 `id` 已经是新值，
  身份缓存「`cache.get(id).id === id`」的不变式当场破掉。

旧槽只在确实存着**这一个**实例时才删：同 id 的其他引用不该被本次改名波及。

---

### remove() \{#remove\}

```ts
remove<T>(data, preconditions?): Promise<InstanceType<T>>;
```

Defined in: [rx/src/entity/entity-manager.ts:586](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L586)

删除实体
从数据库中删除实体，并分发相关事件

#### Type Parameters

| Type Parameter                                                                                    | Description |
| ------------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t-10"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter        | Type                                                                                   | Description                                    |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `data`           | `InstanceType`&lt;`T`&gt;                                                              | 要删除的实体实例                               |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）；不给时与今天逐字节一致 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

删除后的实体实例

#### Throws

如果删除失败，抛出错误

---

### removeEntityCache() \{#removeentitycache\}

```ts
removeEntityCache<T>(entity): void;
```

Defined in: [rx/src/entity/entity-manager.ts:438](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L438)

从缓存中删除实体
将实体实例从缓存映射中移除

#### Type Parameters

| Type Parameter                                                                                    | Description |
| ------------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t-11"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter | Type                      | Description      |
| --------- | ------------------------- | ---------------- |
| `entity`  | `InstanceType`&lt;`T`&gt; | 要移除的实体实例 |

#### Returns

`void`

---

### removeMany() \{#removemany\}

```ts
removeMany<T>(entities, preconditions?): Promise<any[]>;
```

Defined in: [rx/src/entity/entity-manager.ts:513](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L513)

批量删除

#### Type Parameters

| Type Parameter                                                                                    |
| ------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-12"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter        | Type                                                                                   | Description                                                            |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `entities`       | `InstanceType`&lt;`T`&gt;[]                                                            | 要删除的实体                                                           |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）：整批一份预期分支、逐条基线；任一条不符整批不删 |

#### Returns

`Promise`&lt;`any`[]&gt;

删除的实体

---

### reset() \{#reset\}

```ts
reset<T>(data): void;
```

Defined in: [rx/src/entity/entity-manager.ts:612](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L612)

重置实体

#### Type Parameters

| Type Parameter                                                                                    |
| ------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-13"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                      |
| --------- | ------------------------- |
| `data`    | `InstanceType`&lt;`T`&gt; |

#### Returns

`void`

#### Remarks

这里此前是 `async`，而 `EntityBase.reset` 及三处系统实体都声明
`reset: () => void` —— 声明与运行时对不上（实际返回 `Promise<void>`）。
这个方法只把 `status` 回滚到 `origin`，**不碰任何 I/O**，
所以正解是让实现变同步去迎合声明，而不是把 4 处声明改成 `Promise<void>`：
后者会让所有既有的 `entity.reset()` 调用点凭空多出一个未处理的 Promise。

---

### resetForWorktreeTableSet() \{#resetforworktreetableset\}

```ts
resetForWorktreeTableSet(): void;
```

Defined in: [rx/src/entity/entity-manager.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L260)

本实例换挂表集之后（US-314 B1.4）：清掉实体身份缓存，让全部活查询重跑；仓储与订阅原样保留。

#### Returns

`void`

#### Remarks

同一个 id 在两套表里是两份数据：不清身份缓存，换挂之后读出来的行会被并进换挂之前那份实例。
不走 [EntityManager.cleanAllCache](#cleanallcache)：那会销毁仓储，活查询的观察者随之 complete，订阅方再也收不到结果。
没有 `refreshAllQueries` 的仓储（不继承核心 `Repository` 的自定义仓储）没有交给 QueryManager 的活查询，跳过。

---

### save() \{#save\}

```ts
save<T>(entity, preconditions?): Promise<InstanceType<T>>;
```

Defined in: [rx/src/entity/entity-manager.ts:453](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L453)

保存实体
根据实体状态决定是创建新实体还是更新现有实体
如果有关联实体需要保存，会使用事务进行批量保存

#### Type Parameters

| Type Parameter                                                                                    | Description |
| ------------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t-14"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter        | Type                                                                                   | Description                                                        |
| ---------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `entity`         | `InstanceType`&lt;`T`&gt;                                                              | -                                                                  |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）：预期分支与记录基线；不给时与今天逐字节一致 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

保存后的实体实例

#### Throws

带了前置条件时：预期分支不符或记录基线已变，由能力插件抛出；一条都不写

---

### saveMany() \{#savemany\}

```ts
saveMany<T>(entities, preconditions?): Promise<InstanceType<T>[]>;
```

Defined in: [rx/src/entity/entity-manager.ts:492](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L492)

批量保存

#### Type Parameters

| Type Parameter                                                                                    |
| ------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-15"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter        | Type                                                                                   | Description                                                            |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `entities`       | `InstanceType`&lt;`T`&gt;[]                                                            | 要保存的实体                                                           |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）：整批一份预期分支、逐条基线；任一条不符整批不写 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

写入后的实体

---

### update() \{#update\}

```ts
update<T>(data, preconditions?): Promise<InstanceType<T>>;
```

Defined in: [rx/src/entity/entity-manager.ts:654](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-manager.ts#L654)

更新实体
在数据库中更新实体，只更新已修改的属性，并分发相关事件

#### Type Parameters

| Type Parameter                                                                                    | Description |
| ------------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t-16"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Parameters

| Parameter        | Type                                                                                   | Description                                                                  |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `data`           | `InstanceType`&lt;`T`&gt;                                                              | 要更新的实体实例                                                             |
| `preconditions?` | [`WorkingTreeWritePreconditions`](/api/rx/interfaces/WorkingTreeWritePreconditions.md) | 写入前置条件（US-333）；不给时与今天逐字节一致。没有真实变更时不写，也不核对 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

更新后的实体实例

#### Throws

如果更新失败，抛出错误
