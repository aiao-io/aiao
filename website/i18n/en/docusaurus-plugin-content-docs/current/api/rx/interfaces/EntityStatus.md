---
sidebar_label: 'EntityStatus⟨T⟩'
---

# EntityStatus`<T>`

Defined in: [rx/src/entity/entity-status.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L47)

实体状态管理器

职责：

1. 状态跟踪：local/remote/modified/removed 标记实体的生命周期状态
2. 变更记录：记录实体的所有变更历史（patches），支持撤销/重做
3. 关系管理：维护实体间的关系缓存，处理级联操作
4. 变更通知：通过 RxJS Subject 发布实体变更事件

架构设计：

- 使用 Proxy 拦截属性修改，自动记录变更
- 关系缓存由 EntityRelationCache 子模块管理（含多对多 Junction 延迟删除）
- 懒加载缓存（patch/fingerprint），按需计算避免性能浪费

## Type Parameters

| Type Parameter                                                                                 | Description |
| ---------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

## Implements

- `IEntityStatus`&lt;`T`&gt;

## Properties

### \_fingerprint? \{#_fingerprint\}

```ts
protected _fingerprint?: string;
```

Defined in: [rx/src/entity/entity-status.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L145)

实体指纹
用于唯一标识实体的版本

---

### \_local \{#_local\}

```ts
protected _local: boolean;
```

Defined in: [rx/src/entity/entity-status.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L113)

标识实体是否存在于本地数据库

---

### \_modified \{#_modified\}

```ts
protected _modified: boolean;
```

Defined in: [rx/src/entity/entity-status.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L118)

标识实体是否已被修改

---

### \_origin \{#_origin\}

```ts
protected _origin: InstanceType<T>;
```

Defined in: [rx/src/entity/entity-status.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L139)

实体原始数据
用于比较变更和恢复

---

### \_patch\_cache? \{#_patch_cache\}

```ts
protected _patch_cache?: Partial<InstanceType<T>>;
```

Defined in: [rx/src/entity/entity-status.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L133)

实体变更缓存

---

### \_patches \{#_patches\}

```ts
protected _patches: EntityPatch<T>[];
```

Defined in: [rx/src/entity/entity-status.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L128)

实体变更记录数组

---

### \_remote \{#_remote\}

```ts
protected _remote: boolean;
```

Defined in: [rx/src/entity/entity-status.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L108)

标识实体是否存在于远程数据库

---

### \_removed \{#_removed\}

```ts
protected _removed: boolean = false;
```

Defined in: [rx/src/entity/entity-status.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L123)

标识实体是否已被删除

---

### patches$ \{#patches\}

```ts
readonly patches$: Observable<EntityPatch<T>[]>;
```

Defined in: [rx/src/entity/entity-status.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L170)

实体变更记录的可观察流
用于订阅实体变更

---

### proxyTarget \{#proxytarget\}

```ts
readonly proxyTarget: InstanceType<T>;
```

Defined in: [rx/src/entity/entity-status.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L164)

实体代理对象
用于拦截并记录对象的属性访问和修改

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx/src/entity/entity-status.ts:335](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L335)

AiaoRx 实例

---

### tableSet \{#tableset\}

```ts
readonly tableSet: WorktreeTableSet;
```

Defined in: [rx/src/entity/entity-status.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L158)

建出或读出这个实体时本实例挂的那套表（US-314 B2.4）。

#### Remarks

写之前与实例此刻挂的那套表核对：换挂之后旧的实体对象写不进另一套表（见 `WorktreeTableSetMismatchError`）。

---

### target \{#target\}

```ts
readonly target: InstanceType<T>;
```

Defined in: [rx/src/entity/entity-status.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L150)

实体原始对象

#### Implementation of

`IEntityStatus.target`

## Accessors

### fingerprint \{#fingerprint\}

#### Get Signature

```ts
get fingerprint(): string;
```

Defined in: [rx/src/entity/entity-status.ts:317](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L317)

实体指纹（标识**同一个引用**的内容版本）
格式：`${id}@${updatedAt.getTime()}@${内容修订号}`

用途：

- 判断同一个实体引用的内容是否已被改动（`QueryTask.#next` 据此决定要不要发射）
- 缓存键生成
- 冲突检测

##### Remarks

第三段是 EntityStatus 实例内部的**内容修订号**：可见值真的被改动过才 +1
（本地编辑、`reset` 撤销掉真实差异、`replace`/`mergeExternal` 写入了不同的值）；
纯派生缓存失效（`invalidateCache`、保存完成的 `modified = false`、写回同样的值）不推进。
加它是因为前两段不够：
外部增量回填**不保证带 `updatedAt`**（`notifyExternalUpdate` 的 patch 可以只有业务字段，
`QueryManager` 还会专门丢掉「只有 `updatedAt`」的 patch），于是「值变了但 `updatedAt` 没变」
在旧格式下算不出差异，活查询永远停在旧值上。

因此本指纹**只能沿时间轴比较同一个引用**：修订号是实例内计数，不同 `EntityStatus`
实例之间不可比 —— 两个刚水合的引用都是 0，但各自改过之后的号码没有可比性。
「两个引用是不是同一行的同一版本」请比 `id` + `updatedAt`，不要比整串指纹。

懒加载：首次访问时生成并缓存；读取本身不推进修订号。

##### Returns

`string`

---

### generation \{#generation\}

#### Get Signature

```ts
get generation(): number;
```

Defined in: [rx/src/entity/entity-status.ts:279](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L279)

当前代数，每次 reset()/replace() 递增一次。
供 proxy.ts 判断某次防抖排队的 checkChange 是否已经过期，见 #generation 声明处注释。

##### Returns

`number`

---

### inversePatch \{#inversepatch\}

#### Get Signature

```ts
get inversePatch(): Partial<InstanceType<T>>;
```

Defined in: [rx/src/entity/entity-status.ts:264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L264)

逆向变更内容（用于撤销操作）
返回 origin 中对应 patch 的属性值

例如：patch = \{ name: 'new' \} → inversePatch = \{ name: 'old' \}

注意：返回 `{}` 表示"无真实变更"，不返回 null。

##### Returns

`Partial`&lt;`InstanceType`&lt;`T`&gt;&gt;

---

### local \{#local\}

#### Get Signature

```ts
get local(): boolean;
```

Defined in: [rx/src/entity/entity-status.ts:216](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L216)

是否是本地数据

##### Returns

`boolean`

#### Set Signature

```ts
set local(value): void;
```

Defined in: [rx/src/entity/entity-status.ts:219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L219)

是否在本地

##### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `boolean` |

##### Returns

`void`

#### Implementation of

`IEntityStatus.local`

---

### modified \{#modified\}

#### Get Signature

```ts
get modified(): boolean;
```

Defined in: [rx/src/entity/entity-status.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L176)

实体是否已修改
标记实体属性是否发生过变更（与 origin 对比）

##### Returns

`boolean`

#### Set Signature

```ts
set modified(value): void;
```

Defined in: [rx/src/entity/entity-status.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L188)

设置修改状态
清理缓存确保下次访问 patch/fingerprint 时重新计算

**不推进内容修订号**：这条路看着像「本地编辑入口」，实际上适配器把查询算出来的
computed 列写回共享缓存实体走的也是它（`m[prop] = value` → proxy set → 这里）。
在这里推进会让树查询把自己的回填看成「结果变了」而再发一次 —— 自激。

##### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `boolean` |

##### Returns

`void`

#### Implementation of

`IEntityStatus.modified`

---

### origin \{#origin\}

#### Get Signature

```ts
get origin(): InstanceType<T>;
```

Defined in: [rx/src/entity/entity-status.ts:289](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L289)

##### Returns

`InstanceType`&lt;`T`&gt;

#### Set Signature

```ts
set origin(value): void;
```

Defined in: [rx/src/entity/entity-status.ts:286](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L286)

设置原始值

##### Parameters

| Parameter | Type                      |
| --------- | ------------------------- |
| `value`   | `InstanceType`&lt;`T`&gt; |

##### Returns

`void`

---

### patch \{#patch\}

#### Get Signature

```ts
get patch(): Partial<InstanceType<T>>;
```

Defined in: [rx/src/entity/entity-status.ts:241](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L241)

当前变更内容（相对于 origin）
返回与 origin 不同的属性集合，用于生成数据库更新语句

优化：只比较被修改过的属性键，避免全量遍历

比较用 `isEqual` 深比较，与 Proxy set 拦截（proxy.ts）保持同一套相等语义。
必须深比较：适配器保存成功后会用 `structuredClone` 回填 origin，
引用比较会让 Date / json / 数组列永久残留假 diff，导致每次 UPDATE 重复写回。

边界（继承自 `isEqual`）：自定义了 `toString()` 的值按 `toString()` 结果判等，
不看字段。若某列存的是这类对象（URL / Error / 领域值对象），两个 `toString()`
相同但字段不同的实例会被判为「没变」→ 该键不进 patch → 静默丢写。
这类列请存可序列化的普通对象，或自行在赋值前 normalize。

注意：返回 `{}` 表示"无真实变更"（与 origin 相等），不返回 null。
类型签名取消 `| null`，与运行时行为对齐。

##### Returns

`Partial`&lt;`InstanceType`&lt;`T`&gt;&gt;

---

### patches \{#patches-1\}

#### Get Signature

```ts
get patches(): EntityPatch<T>[];
```

Defined in: [rx/src/entity/entity-status.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L271)

获取变化

##### Returns

`EntityPatch`&lt;`T`&gt;[]

#### Implementation of

`IEntityStatus.patches`

---

### remote \{#remote\}

#### Get Signature

```ts
get remote(): boolean;
```

Defined in: [rx/src/entity/entity-status.ts:206](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L206)

是否是远程数据

##### Returns

`boolean`

#### Set Signature

```ts
set remote(value): void;
```

Defined in: [rx/src/entity/entity-status.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L209)

是否在远程

##### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `boolean` |

##### Returns

`void`

#### Implementation of

`IEntityStatus.remote`

---

### removed \{#removed\}

#### Get Signature

```ts
get removed(): boolean;
```

Defined in: [rx/src/entity/entity-status.ts:196](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L196)

是否已删除

##### Returns

`boolean`

#### Set Signature

```ts
set removed(value): void;
```

Defined in: [rx/src/entity/entity-status.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L199)

##### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `boolean` |

##### Returns

`void`

## Methods

### addRelationEntity() \{#addrelationentity\}

```ts
addRelationEntity(relation, entity): void;
```

Defined in: [rx/src/entity/entity-status.ts:726](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L726)

委托给 EntityRelationCache.add — 见 relation-cache.ts

#### Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `relation` | [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |
| `entity`   | `any`                                                                      |

#### Returns

`void`

---

### applyExternal() \{#applyexternal\}

```ts
applyExternal(data): void;
```

Defined in: [rx/src/entity/entity-status.ts:558](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L558)

应用一份外部数据，并按实体当前是否有未保存编辑自动选择合并策略。

#### Parameters

| Parameter | Type                                       | Description                           |
| --------- | ------------------------------------------ | ------------------------------------- |
| `data`    | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; | 外部数据（整行回填或增量 patch 均可） |

#### Returns

`void`

#### Remarks

这是「外部数据落到已缓存实体」的**唯一**策略入口：

- `modified === false`：走 [replace](#replace)，整行覆盖并重设基线；
- `modified === true`：走 [mergeExternal](#mergeexternal)，基线前移但逐字段避让本地编辑。

拆出这个方法而不是让各调用点自己判，是因为漏判的后果是静默的：直接 `replace` 一个脏实体
会把用户尚未保存的编辑写进 `_origin` 并把 `_modified` 归零，`patch` 随之清空 —— UI 看起来
没变，下一次 `save()` 却是 no-op，编辑永久丢失且全程无报错。查询结果回填、跨 tab 事件、
远端活查询整批回填三条路径都会命中缓存实体，任一处漏判都会复现同一个 bug。

本方法**不做时效性判断**。调用方若可能收到迟到的事件，需先用 `isStaleEventPayload` 拦截。

---

### applyWriteResult() \{#applywriteresult\}

```ts
applyWriteResult(
   row,
   submitted,
   mark
): void;
```

Defined in: [rx/src/entity/entity-status.ts:601](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L601)

写入成功后的收尾：以数据库返回的行推进基线，提交之后才产生的本地编辑保留为未保存改动。

#### Parameters

| Parameter   | Type                                       | Description                                                              |
| ----------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| `row`       | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; | 数据库返回的行（新基线）                                                 |
| `submitted` | `object`                                   | 本次写入提交的字段值：更新是提交的 patch，创建是生成 INSERT 那一刻的整行 |
| `mark`      | `number`                                   | 提交时的编辑序号，取自 [writeMark](#writemark)                           |

#### Returns

`void`

#### Remarks

写入是异步的，等待期间用户可能继续编辑。保留的是两类本地编辑，其余字段一律取数据库返回的值：

- 提交之后（编辑序号大于 `mark`）才改的字段；
- 不在本次提交里、仍与旧基线不同的字段（只提交了部分字段时，其余未保存编辑留到下一次保存）。
  保留的字段按新基线重算 patch / `modified`，下一次 `save()` 会把它们写出去。

判据是「提交之后有没有改过」而不是「当前值是否等于提交值」：调用方可以提交实例上从未写过的值
（例如按增量算出新计数直接交给仓储），那时实例上的旧值不是新编辑，不能盖回数据库刚写下的值。

与 [replace](#replace) 的区别：`replace` 整行覆盖并归零 `modified`，等待期间的新输入随之消失，
下一次 `save()` 还是空操作。与 [mergeExternal](#mergeexternal) 的区别：后者对仍在 patch 里的键一律保留本地值，
刚提交的值若被数据库改写（触发器、类型归一）会一直残留成假差异；这里以数据库为准。

---

### checkChange() \{#checkchange\}

```ts
checkChange(recordAt?): void;
```

Defined in: [rx/src/entity/entity-status.ts:629](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L629)

记录实体变更

机制：

1. 计算当前 patch 和 inversePatch
2. 将变更记录追加到 patches 数组
3. 通过 Subject 发布变更事件

时间戳说明：

- recordAt: 业务时间（Date），用于显示和排序
- timeStamp: 性能时间（performance.now），用于高精度计时和排序

#### Parameters

| Parameter   | Type   | Description                |
| ----------- | ------ | -------------------------- |
| `recordAt?` | `Date` | 变更记录时间，默认当前时间 |

#### Returns

`void`

---

### checkpoint() \{#checkpoint\}

```ts
checkpoint(): (committed) => void;
```

Defined in: [rx/src/entity/entity-status.ts:384](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L384)

**`Internal`**

保存事务写入前的状态，回滚时恢复基线并保留等待期间的本地编辑。

#### Returns

接收提交结果的收尾函数；重复调用无副作用

(`committed`) => `void`

---

### cleanRelationEntity() \{#cleanrelationentity\}

```ts
cleanRelationEntity(relation): void;
```

Defined in: [rx/src/entity/entity-status.ts:736](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L736)

委托给 EntityRelationCache.clean — 见 relation-cache.ts

#### Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `relation` | [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |

#### Returns

`void`

---

### forgetRemovedJunctions() \{#forgetremovedjunctions\}

```ts
forgetRemovedJunctions(junctions): void;
```

Defined in: [rx/src/entity/entity-status.ts:707](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L707)

保存删掉的 Junction 不再待删；委托给 EntityRelationCache.forgetRemovedJunctions。

#### Parameters

| Parameter   | Type                       | Description             |
| ----------- | -------------------------- | ----------------------- |
| `junctions` | `Iterable`&lt;`object`&gt; | 这次保存删掉的 Junction |

#### Returns

`void`

---

### getNeedRemoveEntities() \{#getneedremoveentities\}

```ts
getNeedRemoveEntities(): object[];
```

Defined in: [rx/src/entity/entity-status.ts:692](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L692)

获取需要删除的实体列表

删除策略：

- 多对多关系：删除 Junction 实体（中间表记录）
- 其他关系：不自动删除关联实体（由业务层决定）

Junction 实体处理：

1. removeRelationEntity 时加入 #remove_junction_set
2. 保存时统一删除（保证事务一致性）
3. 只删除 local=true 的（未保存的无需删除）

设计理由：

- ONE_TO_MANY/MANY_TO_ONE 的级联删除由数据库外键约束处理
- MANY_TO_MANY 没有直接的外键，需要应用层删除 Junction

#### Returns

`object`[]

待删除的 Junction 实体数组

---

### getNeedSaveEntities() \{#getneedsaveentities\}

```ts
getNeedSaveEntities(): InstanceType<T>[];
```

Defined in: [rx/src/entity/entity-status.ts:661](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L661)

获取需要保存的实体列表

逻辑：

1. 始终包含当前实体（this.proxyTarget）
2. 遍历所有关系类型的缓存
3. 筛选出 modified=true 的关联实体
4. 加上一对多集合 `remove()` 解绑、外键置空还没落库的子实体

注意：

- 此方法只查找直接关联的实体，不递归
- 递归查找由 entity.utils.ts 的 getNeedSaveEntities 处理
- 返回的实体需要进一步过滤（根据依赖顺序排序）

#### Returns

`InstanceType`&lt;`T`&gt;[]

需要保存的实体数组（包含自身和修改过的关联实体）

---

### getRelationCache() \{#getrelationcache\}

```ts
getRelationCache(relation): Set<any>;
```

Defined in: [rx/src/entity/entity-status.ts:741](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L741)

委托给 EntityRelationCache.get — 见 relation-cache.ts

#### Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `relation` | [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |

#### Returns

`Set`&lt;`any`&gt;

---

### getRelationObservableEntry() \{#getrelationobservableentry\}

```ts
getRelationObservableEntry(relation): RelationObservableEntry | undefined;
```

Defined in: [rx/src/entity/entity-status.ts:746](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L746)

委托给 EntityRelationCache.getObservableEntry — 见 relation-cache.ts

#### Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `relation` | [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |

#### Returns

`RelationObservableEntry` \| `undefined`

---

### invalidateCache() \{#invalidatecache\}

```ts
invalidateCache(): void;
```

Defined in: [rx/src/entity/entity-status.ts:755](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L755)

#### Returns

`void`

---

### markChanged() \{#markchanged\}

```ts
markChanged(key, value?): void;
```

Defined in: [rx/src/entity/entity-status.ts:372](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L372)

记录属性变更
在 Proxy set 拦截时调用，同步记录哪些属性被修改

#### Parameters

| Parameter | Type                            | Description                            |
| --------- | ------------------------------- | -------------------------------------- |
| `key`     | keyof `InstanceType`&lt;`T`&gt; | 被修改的属性键                         |
| `value?`  | `unknown`                       | 本次编辑值；在数据库回填覆盖字段前保留 |

#### Returns

`void`

---

### markContentChanged() \{#markcontentchanged\}

```ts
markContentChanged(): void;
```

Defined in: [rx/src/entity/entity-status.ts:772](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L772)

声明「实体的可见内容刚被**外部事件**改动过」，推进内容修订号（[fingerprint](#fingerprint) 第三段）。

这是**唯一**推进修订号的入口，且刻意只有一个调用方：`QueryManager` 把外部事件负载
物化进缓存实体的那一步。所有改值的方法（[replace](#replace)、[mergeExternal](#mergeexternal)、
proxy set → `modified = true`）都不推进，因为它们同时是**查询自己回填结果**的路径：
适配器把 SQL 算出来的 computed 列（`hasChildren`/`level`/…）写回共享缓存实体走的正是
这几条，在它们内部推进会让查询把自己的回填看成「结果变了」而再发一次 —— 自激。

「这次写入来自外部事件」这个信息只有调用方知道，所以判断留给调用方；
调用方同样有责任先确认可见值真的变了 —— 无条件调用会导致多余发射。

#### Returns

`void`

---

### mergeExternal() \{#mergeexternal\}

```ts
mergeExternal(data): void;
```

Defined in: [rx/src/entity/entity-status.ts:493](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L493)

应用外部更新，但**逐字段避让**本地未保存的编辑。

#### Parameters

| Parameter | Type                                       | Description              |
| --------- | ------------------------------------------ | ------------------------ |
| `data`    | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; | 外部事件负载（增量字段） |

#### Returns

`void`

#### Remarks

与 [replace](#replace) 的区别在于「脏实体」的处理：`replace` 会 `Object.assign` 到 target
并重设 `_origin`、把 `_modified` 归零 —— 用户尚未保存的编辑被一并写进基线后 patch 清空，
UI 看起来没变，下一次 `save()` 却静默 no-op，编辑永久丢失。

这里的语义是：

- `_origin` 基线**一律前移**到外部值（撤销应回到外部推进后的状态，而非更早的陈旧值）；
- 当前 patch 中仍有真实差异的键**保留本地值**，不被外部值覆盖；
- 其余键同步为外部值。

`patch` 随后按「当前值 vs 新基线」重算，因此外部值恰好等于本地编辑时会自然收敛为空
（确实无需再写）；`_modified` 也据此重算，而不是被无条件归零。

---

### prepareUpdate() \{#prepareupdate\}

```ts
prepareUpdate(patch): object;
```

Defined in: [rx/src/entity/entity-status.ts:523](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L523)

捕获一次更新的编辑起点，供仓储门面、验证层与适配器写回共享。

#### Parameters

| Parameter | Type                                       | Description                      |
| --------- | ------------------------------------------ | -------------------------------- |
| `patch`   | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; | 同一轮更新沿仓储链传递的补丁对象 |

#### Returns

`object`

`apply` 合入本次 UPDATE 的回填行；`release` 结束本轮，结束后可用同一补丁重新尝试

##### apply

```ts
apply: (data) => void;
```

###### Parameters

| Parameter | Type                                       |
| --------- | ------------------------------------------ |
| `data`    | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; |

###### Returns

`void`

##### release

```ts
release: () => void;
```

###### Returns

`void`

#### Remarks

**补丁按引用识别**：快照以 `patch` 对象为键，门面、验证层（如 BOM 仓储）与适配器各自调用本方法，
靠同一个引用取到同一份快照。中间层不得克隆或重建 `patch`——换了引用，适配器那一层会另起快照，
门面之后、写入之前的编辑（含改回原值）在回填时不再受保护，被回填行静默盖掉。

快照的两部分取自不同时刻：编辑版本取**补丁捕获点**（手工补丁取首次 prepare），之后的编辑都要保护；写入各键的基线取
**最近一次** prepare，即适配器紧挨着计算写入时间戳的那一刻，此前合入的外部值都早于本次写入。

`apply` 的合并规则：

- 回填行不早于当前基线：整行推进基线，仍有差异或写入期间编辑过的键保留本地值；
- 回填行早于当前基线（与外部事件同一判据 `isStaleEventPayload`）：UPDATE 提交后又有更晚的来源先合入，
  整行合入会连同 `updatedAt` 把那次外部写回退——缓存与库分叉、之后 `save()` 静默 no-op。此时只认
  本次写入的键：基线自 prepare 起没动过的照常推进；已被更晚来源改写的基线不回退，本地值若只是这次
  写入的值（写入期间没再编辑）就随新基线收敛。其余键（含 `updatedAt`）一律不动。

**只有本地 SQL 仓储消费 `apply`**（sqlite-core / PGlite 适配器的 `update`）。远端主端不调用它：
Supabase 成功路径返回新建实例，调用方实体的基线不前移、`patch` 不清空；QueryCache 主端远端写成功时只把
返回字段 `Object.assign` 回实体，基线靠本地落地回刷推进，不受这里的写入期编辑保护（离线降级转给本地
SQL 仓储，仍走 `apply`；均为既有行为）。

---

### removeRelationEntity() \{#removerelationentity\}

```ts
removeRelationEntity(relation, entity): void;
```

Defined in: [rx/src/entity/entity-status.ts:731](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L731)

委托给 EntityRelationCache.remove — 见 relation-cache.ts

#### Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `relation` | [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |
| `entity`   | `any`                                                                      |

#### Returns

`void`

---

### replace() \{#replace\}

```ts
replace(data): void;
```

Defined in: [rx/src/entity/entity-status.ts:456](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L456)

使用外部数据重新同步当前实体引用
用于查询缓存命中后的安全回填，避免通过 Proxy 误记用户修改。

注意：本地 _removed 标志不被清除，避免缓存回填"复活"已标记删除的实体。
用户主动标记删除的状态不应被远端缓存回填覆盖。

#### Parameters

| Parameter | Type                                       |
| --------- | ------------------------------------------ |
| `data`    | `Partial`&lt;`InstanceType`&lt;`T`&gt;&gt; |

#### Returns

`void`

---

### reset() \{#reset\}

```ts
reset(): void;
```

Defined in: [rx/src/entity/entity-status.ts:429](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L429)

重置实体状态到初始状态（origin）

操作：

1. 删除 proxyTarget 上 origin 没有的 key（ ：`createEntityRef` 稀疏水合场景下
   构造后才新增的属性在 origin 里从未存在过，仅 Object.assign 无法把它们清除）
2. 恢复 proxyTarget 的所有属性到 origin 的值
3. 清除 modified 标记
4. 清空变更历史（patches）
5. 递增 generation，作废此前排队但尚未触发的防抖 checkChange（见 #generation 注释）
6. 发布空的变更事件

使用场景：撤销所有未保存的修改

#### Returns

`void`

---

### setRelationObservableEntry() \{#setrelationobservableentry\}

```ts
setRelationObservableEntry(relation, entry): void;
```

Defined in: [rx/src/entity/entity-status.ts:751](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L751)

委托给 EntityRelationCache.setObservableEntry — 见 relation-cache.ts

#### Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `relation` | [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |
| `entry`    | `RelationObservableEntry`                                                  |

#### Returns

`void`

---

### writeMark() \{#writemark\}

```ts
writeMark(submitted): number;
```

Defined in: [rx/src/entity/entity-status.ts:577](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-status.ts#L577)

写入提交那一刻的编辑序号，写入成功后连同提交值交给 [applyWriteResult](#applywriteresult)。

#### Parameters

| Parameter   | Type     | Description      |
| ----------- | -------- | ---------------- |
| `submitted` | `object` | 本次提交的字段值 |

#### Returns

`number`

`submitted` 正是之前从 [patch](#patch) 取到的对象时，返回算出它那一刻的序号；否则返回当前序号

#### Remarks

`EntityManager.update` 在调用仓储之前就取走了 patch，写入可能还要在事务队列里排一阵；
认出这份 patch 算出的时刻，排队期间的编辑同样算「提交之后」，不会被回填盖掉。
调用方自己拼的提交值（不是 `patch` 取出的对象）按调用这一刻算。
