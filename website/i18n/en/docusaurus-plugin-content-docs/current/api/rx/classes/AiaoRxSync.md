# AiaoRxSync

Defined in: [rx/src/system/sync.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L126)

Repository 同步元数据表

追踪每个 repository 在每个分支上的同步状态，包括：

- 同步类型（full/remote/local/none）
- 最后推送/拉取时间
- 最后推送/拉取的 changeId
- 游标所属的远端身份
- 是否启用同步

## Constructors

### Constructor

```ts
new AiaoRxSync(): AiaoRxSync;
```

#### Returns

`AiaoRxSync`

## Properties

### branch? \{#branch\}

```ts
branch?: AiaoRxBranch;
```

Defined in: [rx/src/system/sync.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L210)

关联分支

---

### branchId \{#branchid\}

```ts
branchId: string;
```

Defined in: [rx/src/system/sync.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L149)

所属分支ID

---

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx/src/system/sync.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L200)

创建时间

---

### enabled \{#enabled\}

```ts
enabled: boolean;
```

Defined in: [rx/src/system/sync.ts:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L195)

是否启用同步（手动禁用开关）

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/system/sync.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L144)

实体名称

#### Example

```ts
'Todo';
```

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx/src/system/sync.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L132)

主键ID
格式: \{namespace\}:\{entity\}:\{branchId\}

#### Example

```ts
'public:Todo:main';
```

---

### lastPulledAt \{#lastpulledat\}

```ts
lastPulledAt: Date | null;
```

Defined in: [rx/src/system/sync.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L175)

最后拉取时间

---

### lastPullRemoteChangeId \{#lastpullremotechangeid\}

```ts
lastPullRemoteChangeId: number | null;
```

Defined in: [rx/src/system/sync.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L180)

最后拉取的远程 changeId

---

### lastPushedAt \{#lastpushedat\}

```ts
lastPushedAt: Date | null;
```

Defined in: [rx/src/system/sync.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L170)

最后推送时间

---

### lastPushedChangeId \{#lastpushedchangeid\}

```ts
lastPushedChangeId: number | null;
```

Defined in: [rx/src/system/sync.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L165)

最后推送的本地 changeId

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/system/sync.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L138)

实体命名空间

#### Example

```ts
'public';
```

---

### remoteBackendId \{#remotebackendid\}

```ts
remoteBackendId: string | null;
```

Defined in: [rx/src/system/sync.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L190)

本行游标所属的远端身份（`AiaoRxAdapterRemoteBase.backendId()` 的返回值）

#### Remarks

远端 change id 只在同一个远端库里单调：远端重建后 id 从头计数，旧游标会越过新库的全部 id，
拉取静默拉空。游标只在本列记下的远端上有效，同步入口发现远端身份变了就拒绝继续。
`null` 表示还没绑定（系统 schema 9 之前写下的行，或从未与远端交换过数据），首次同步时绑定。

---

### remove \{#remove\}

```ts
remove: () => Promise<AiaoRxSync>;
```

Defined in: [rx/src/system/sync.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L238)

删除

#### Returns

`Promise`&lt;`AiaoRxSync`&gt;

---

### reset \{#reset\}

```ts
reset: () => void;
```

Defined in: [rx/src/system/sync.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L242)

重置数据

#### Returns

`void`

---

### save \{#save\}

```ts
save: () => Promise<AiaoRxSync>;
```

Defined in: [rx/src/system/sync.ts:246](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L246)

保存

#### Returns

`Promise`&lt;`AiaoRxSync`&gt;

---

### syncType \{#synctype\}

```ts
syncType: 'local' | 'remote' | 'filter' | 'full' | 'querycache' | 'none';
```

Defined in: [rx/src/system/sync.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L160)

同步类型

- full: 本地 ↔ 远程完全同步
- filter: 本地 ↔ 远程条件同步（只同步满足条件的数据）
- querycache: 查询缓存同步（根据查询结果集进行本地缓存与远程数据的一致性维护）
- remote: 只读远程数据（只 pull，不 push）
- local: 只在本地（只 push，不 pull）
- none: 不同步（系统表或临时数据）

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx/src/system/sync.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L205)

更新时间

---

### count \{#count\}

```ts
static count: (options) => Observable<number>;
```

Defined in: [rx/src/system/sync.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L233)

#### Parameters

| Parameter | Type                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`CountOptions`](/api/rx/interfaces/CountOptions.md)&lt;_typeof_ `AiaoRxSync`, [`AiaoRxSyncRuleGroup`](/api/rx/type-aliases/AiaoRxSyncRuleGroup.md)&gt; |

#### Returns

`Observable`&lt;`number`&gt;

---

### find \{#find\}

```ts
static find: (options) => Observable<AiaoRxSync[]>;
```

Defined in: [rx/src/system/sync.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L213)

#### Parameters

| Parameter | Type                                                                                                                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindOptions`](/api/rx/interfaces/FindOptions.md)&lt;_typeof_ `AiaoRxSync`, [`AiaoRxSyncRuleGroup`](/api/rx/type-aliases/AiaoRxSyncRuleGroup.md), [`AiaoRxSyncOrderByField`](/api/rx/type-aliases/AiaoRxSyncOrderByField.md)&gt; |

#### Returns

`Observable`&lt;`AiaoRxSync`[]&gt;

---

### findAll \{#findall\}

```ts
static findAll: (options) => Observable<AiaoRxSync[]>;
```

Defined in: [rx/src/system/sync.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L217)

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindAllOptions`](/api/rx/interfaces/FindAllOptions.md)&lt;_typeof_ `AiaoRxSync`, [`AiaoRxSyncRuleGroup`](/api/rx/type-aliases/AiaoRxSyncRuleGroup.md), [`AiaoRxSyncOrderByField`](/api/rx/type-aliases/AiaoRxSyncOrderByField.md)&gt; |

#### Returns

`Observable`&lt;`AiaoRxSync`[]&gt;

---

### findByCursor \{#findbycursor\}

```ts
static findByCursor: (options) => Observable<AiaoRxSync[]>;
```

Defined in: [rx/src/system/sync.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L229)

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindByCursorOptions`](/api/rx/interfaces/FindByCursorOptions.md)&lt;_typeof_ `AiaoRxSync`, [`AiaoRxSyncRuleGroup`](/api/rx/type-aliases/AiaoRxSyncRuleGroup.md), [`AiaoRxSyncOrderByField`](/api/rx/type-aliases/AiaoRxSyncOrderByField.md)&gt; |

#### Returns

`Observable`&lt;`AiaoRxSync`[]&gt;

---

### findOne \{#findone\}

```ts
static findOne: (options) => Observable<AiaoRxSync | null>;
```

Defined in: [rx/src/system/sync.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L221)

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindOneOptions`](/api/rx/interfaces/FindOneOptions.md)&lt;_typeof_ `AiaoRxSync`, [`AiaoRxSyncRuleGroup`](/api/rx/type-aliases/AiaoRxSyncRuleGroup.md), [`AiaoRxSyncOrderByField`](/api/rx/type-aliases/AiaoRxSyncOrderByField.md)&gt; |

#### Returns

`Observable`&lt;`AiaoRxSync` \| `null`&gt;

---

### findOneOrFail \{#findoneorfail\}

```ts
static findOneOrFail: (options) => Observable<AiaoRxSync>;
```

Defined in: [rx/src/system/sync.ts:225](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sync.ts#L225)

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | [`FindOneOrFailOptions`](/api/rx/interfaces/FindOneOrFailOptions.md)&lt;_typeof_ `AiaoRxSync`, [`AiaoRxSyncRuleGroup`](/api/rx/type-aliases/AiaoRxSyncRuleGroup.md), [`AiaoRxSyncOrderByField`](/api/rx/type-aliases/AiaoRxSyncOrderByField.md)&gt; |

#### Returns

`Observable`&lt;`AiaoRxSync`&gt;
