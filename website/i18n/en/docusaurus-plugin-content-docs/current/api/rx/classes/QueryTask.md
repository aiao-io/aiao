---
sidebar_label: 'QueryTask⟨T, RT⟩'
---

# QueryTask`<T, RT>`

Defined in: [rx/src/repository/QueryTask.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L116)

查询任务实现

封装查询任务的创建和生命周期管理

- 管理任务的刷新和销毁信号
- 处理观察者的订阅和取消订阅
- 维护实体类型依赖关系
- 提供任务的首次运行和清理机制

## Type Parameters

| Type Parameter                                                                                 | Default type |
| ---------------------------------------------------------------------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | -            |
| <a id="type-parameter-rt"></a> `RT`                                                            | `unknown`    |

## Constructors

### Constructor

```ts
new QueryTask<T, RT>(opt): QueryTask<T, RT>;
```

Defined in: [rx/src/repository/QueryTask.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L260)

#### Parameters

| Parameter | Type                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `opt`     | [`QueryTaskOptions`](/api/rx/interfaces/QueryTaskOptions.md)&lt;`T`, `RT`&gt; |

#### Returns

`QueryTask`&lt;`T`, `RT`&gt;

## Properties

### autoCache \{#autocache\}

```ts
readonly autoCache: boolean;
```

Defined in: [rx/src/repository/QueryTask.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L186)

是否把查询结果按实体或实体数组自动缓存

---

### cacheKey \{#cachekey\}

```ts
readonly cacheKey: string;
```

Defined in: [rx/src/repository/QueryTask.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L180)

---

### destroy$ \{#destroy\}

```ts
readonly destroy$: Observable<void>;
```

Defined in: [rx/src/repository/QueryTask.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L198)

查询销毁流
当查询任务被销毁时触发

---

### entityType \{#entitytype\}

```ts
readonly entityType: T;
```

Defined in: [rx/src/repository/QueryTask.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L181)

---

### getFingerprint \{#getfingerprint\}

```ts
getFingerprint: (result) => Fingerprint[];
```

Defined in: [rx/src/repository/QueryTask.ts:252](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L252)

结果指纹计算方法

#### Parameters

| Parameter | Type |
| --------- | ---- |
| `result`  | `RT` |

#### Returns

[`Fingerprint`](/api/rx/type-aliases/Fingerprint.md)[]

---

### observerCount \{#observercount\}

```ts
observerCount: number = 0;
```

Defined in: [rx/src/repository/QueryTask.ts:237](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L237)

观察者数量
记录当前有多少个订阅者正在监听此查询结果

---

### observers \{#observers\}

```ts
readonly observers: Set<Observer<RT>>;
```

Defined in: [rx/src/repository/QueryTask.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L167)

观察者集合
存储所有订阅此查询结果的观察者

---

### options \{#options\}

```ts
readonly options:
  | EntityStaticType<T, "idType">
  | FindOneOptions<T, RuleGroup<InstanceType<T>>, string>
  | FindOneOrFailOptions<T, RuleGroup<InstanceType<T>>, string>
  | FindOptions<T, RuleGroup<InstanceType<T>>, string>
  | FindAllOptions<T, RuleGroup<InstanceType<T>>, string>
  | FindByCursorOptions<T, RuleGroup<InstanceType<T>>, string>
  | CountOptions<T, RuleGroup<InstanceType<T>>>;
```

Defined in: [rx/src/repository/QueryTask.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L231)

查询选项

---

### refresh$ \{#refresh\}

```ts
readonly refresh$: Observable<number>;
```

Defined in: [rx/src/repository/QueryTask.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L192)

刷新触发流
每次刷新时发送刷新次数，用于触发查询重新执行

---

### refreshCount \{#refreshcount\}

```ts
refreshCount: number = 0;
```

Defined in: [rx/src/repository/QueryTask.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L242)

刷新次数
记录查询被刷新执行的总次数

---

### relationEntityTypes \{#relationentitytypes\}

```ts
readonly relationEntityTypes: Set<EntityType>;
```

Defined in: [rx/src/repository/QueryTask.ts:204](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L204)

关联实体类型集合
存储查询中涉及到的所有关联实体类型

---

### result? \{#result\}

```ts
result?: RT;
```

Defined in: [rx/src/repository/QueryTask.ts:247](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L247)

查询结果
缓存的最新查询结果数据

---

### result$ \{#result-1\}

```ts
result$: Observable<RT>;
```

Defined in: [rx/src/repository/QueryTask.ts:258](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L258)

查询结果流
通过 Observable 发送查询结果的响应式流

---

### resultEntityIds \{#resultentityids\}

```ts
readonly resultEntityIds: Set<EntityStaticType<T, "idType">>;
```

Defined in: [rx/src/repository/QueryTask.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L209)

查询的实体 ID 集合

---

### resultEntitySet \{#resultentityset\}

```ts
readonly resultEntitySet: Set<InstanceType<T>>;
```

Defined in: [rx/src/repository/QueryTask.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L215)

查询的实体集合
存储查询结果中包含的所有实体实例

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx/src/repository/QueryTask.ts:182](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L182)

---

### serialize \{#serialize\}

```ts
readonly serialize: (data) => InstanceType<T>;
```

Defined in: [rx/src/repository/QueryTask.ts:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L179)

把一条本地实体事件的载荷还原成实体实例

#### Parameters

| Parameter | Type                                                                                          |
| --------- | --------------------------------------------------------------------------------------------- |
| `data`    | [`AiaoRxEntityLocalEventData`](/api/rx/type-aliases/AiaoRxEntityLocalEventData.md)&lt;`T`&gt; |

#### Returns

`InstanceType`&lt;`T`&gt;

#### Remarks

公开是因为自带合并管线的插件要用：`@aiao/rx-plugin-tree` 的 `merge_create` 直接调它
把命中的事件数据转成实体（`query/merge_create.ts`）。各插件自己写一份的代价不是重复，
是**两套还原语义**——本函数走的是 `createEntityRef`，认实体缓存，同一 id 还是同一个对象；
手搓一份 `Object.assign` 出来的实例绕过缓存，于是同一行在不同查询里成了两个对象。

---

### type \{#type\}

```ts
readonly type:
  | "find"
  | "get"
  | "findOne"
  | "findOneOrFail"
  | "findAll"
  | "findByCursor"
  | "count";
```

Defined in: [rx/src/repository/QueryTask.ts:226](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L226)

查询类型

#### Remarks

从 [QueryOptions](/api/rx/type-aliases/QueryOptions.md) 取，而不是另抄一份字面量联合。原先那份字面量里躺着
`findDescendants` / `findNeighbors` 这类插件任务类型——核心因此「认识」自己
并不实现的查询，插件新增一种任务还得回来改核心。改成索引取值后，
插件经 `RepositoryQueryExtensions` 的模块扩展并支，这里自动跟着变宽。

## Methods

### clean() \{#clean\}

```ts
clean(): void;
```

Defined in: [rx/src/repository/QueryTask.ts:288](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L288)

清理任务资源

#### Returns

`void`

#### Remarks

先完成观察者再拆管道：正常退订路径走到这里时 `observers` 已经空了，但
`QueryManager.destroy()` 会在仍有订阅者时清理任务 —— 不 `complete()` 的话
这些订阅者既收不到新数据也永远不会结束，`toArray()` / `lastValueFrom()` 之类
等终止信号的算子会永久挂起。

---

### error() \{#error\}

```ts
error(err): void;
```

Defined in: [rx/src/repository/QueryTask.ts:387](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L387)

发送错误给所有观察者

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `err`     | `unknown` |

#### Returns

`void`

#### Remarks

先经 `onError` 让宿主停止复用本任务，再按快照分发：错误回调里同步重订阅的观察者
属于下一代，不收这一轮的错误。

---

### next() \{#next\}

```ts
next(result, autoCache?): void;
```

Defined in: [rx/src/repository/QueryTask.ts:375](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L375)

发送结果给所有观察者

#### Parameters

| Parameter    | Type      | Default value | Description          |
| ------------ | --------- | ------------- | -------------------- |
| `result`     | `RT`      | `undefined`   | 查询结果             |
| `autoCache?` | `boolean` | `true`        | 是否自动缓存结果实体 |

#### Returns

`void`

---

### refresh() \{#refresh-1\}

```ts
refresh(): void;
```

Defined in: [rx/src/repository/QueryTask.ts:395](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L395)

手动刷新查询

#### Returns

`void`

---

### run() \{#run\}

```ts
run(): void;
```

Defined in: [rx/src/repository/QueryTask.ts:318](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L318)

首次运行查询任务

#### Returns

`void`
