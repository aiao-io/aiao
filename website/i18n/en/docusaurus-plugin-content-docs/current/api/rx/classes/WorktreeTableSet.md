# WorktreeTableSet

Defined in: [rx/src/system/worktree-table-set.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L90)

一套业务表。

## Remarks

- **主表集**（[WorktreeTableSet.MAIN](#main)）就是现有业务表：没有后缀，也没有「副本」一说，
  [WorktreeTableSet.has](#has) 对谁都答否，解析器据此给出与引入检出位之前逐字相同的物理名。
- **可写检出位的表集**（[WorktreeTableSet.of](#of)）只给登记过的实体建副本：进版本化域的业务实体。
  其余实体（系统表、QueryCache、关掉变更日志的实体）无论挂在哪一套上都读写主表集。

实例只有这两种来路，构造器私有：主表集只有一个，解析器判主表集看的是 [WorktreeTableSet.isMain](#ismain)。

## Properties

### suffix \{#suffix\}

```ts
readonly suffix: string | null;
```

Defined in: [rx/src/system/worktree-table-set.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L97)

物理名后缀；主表集为 `null`

---

### MAIN \{#main\}

```ts
readonly static MAIN: WorktreeTableSet;
```

Defined in: [rx/src/system/worktree-table-set.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L94)

主检出位的那一套：现有业务表

## Accessors

### heldBranchWhere \{#heldbranchwhere\}

#### Get Signature

```ts
get heldBranchWhere(): WorktreeHeldBranchWhere;
```

Defined in: [rx/src/system/worktree-table-set.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L126)

这套表的检出位持有的那条分支怎么查：主表集是 `activated = true`，影子表集是 `activeKey = 持有键`

##### Remarks

「本实例的当前分支」就是本实例挂的那套表持有的分支（US-314 B1.4），核心与插件凡是要读当前分支的地方都用它，
不再各写一份 `activated = true`。主表集照旧按 `activated` 查而不是按哨兵查：系统迁移补出 `activeKey` 之前的
库也得读得到当前分支，迁移完成之后两者等价（`activated ⇔ activeKey = 哨兵`）。

##### Returns

[`WorktreeHeldBranchWhere`](/api/rx/type-aliases/WorktreeHeldBranchWhere.md)

---

### holderKey \{#holderkey\}

#### Get Signature

```ts
get holderKey(): string;
```

Defined in: [rx/src/system/worktree-table-set.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L114)

这套表的检出位持有分支时写进 `rx_branch.activeKey` 的键

##### Remarks

主表集是主检出位：哨兵 [ACTIVE\_BRANCH\_KEY](/api/rx/variables/ACTIVE_BRANCH_KEY.md)；影子表集是 `*worktree:<后缀>*`（US-314 B1.3）。

由表集推出而不是另起一个 id：分支表这一行于是同时说清「谁持有」与「是哪一套表」。系统迁移跑在插件装好之前，
不靠插件的检出位登记表也能找回每一套表该挂哪条分支；也没有第二份登记会与它漂移。`*` 是分支 id 的保留字符，
持有键不会被认成分支名。

##### Returns

`string`

---

### isMain \{#ismain\}

#### Get Signature

```ts
get isMain(): boolean;
```

Defined in: [rx/src/system/worktree-table-set.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L100)

是否主检出位的那一套

##### Returns

`boolean`

## Methods

### accepts() \{#accepts\}

```ts
accepts(metadata, eventSuffix): boolean;
```

Defined in: [rx/src/system/worktree-table-set.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L240)

挂着这套表的实例收不收一条实体事件：事件那一行所在的表，是不是这套表上这个实体读的那张。

#### Parameters

| Parameter     | Type                                                                                                 | Description                                               |
| ------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `metadata`    | \| `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt; \| `undefined` | 事件里实体的元数据；查不到元数据（不认得的实体）照收      |
| `eventSuffix` | `string` \| `undefined`                                                                              | 事件的 `tableSetSuffix`：写落在哪套影子表上，缺省是主表集 |

#### Returns

`boolean`

收为 `true`

#### Remarks

没有副本的实体（系统表、QueryCache、关了变更日志的）无论挂哪套都读主表集，主表集上它们的事件对谁都照收；
有副本的实体只收自己这套表上的。主检出位上的几个标签页按表集判、不按分支判：一个标签页切了分支，
另一个标签页挂的还是同一套主表、读到的也是新分支的数据，按分支过滤会把这批事件挡在外面。

---

### eventTagOf() \{#eventtagof\}

```ts
eventTagOf(metadata): object;
```

Defined in: [rx/src/system/worktree-table-set.ts:254](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L254)

这套表上一个实体的事件要带的表集标记，展开进事件数据：写落在影子表上带 `tableSetSuffix`，落在主表集什么都不带。

#### Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |

#### Returns

`object`

`{ tableSetSuffix }` 或空对象

##### tableSetSuffix?

```ts
readonly tableSetSuffix?: string;
```

#### Remarks

落在主表集时不带一个值为 `undefined` 的键：没有检出位的库，事件形状与从前逐字相同。

---

### has() \{#has\}

```ts
has(metadata): boolean;
```

Defined in: [rx/src/system/worktree-table-set.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L210)

该实体在这套表里有没有自己的副本。

#### Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |

#### Returns

`boolean`

有副本为 `true`；主表集恒为 `false`

---

### ownerSuffixOf() \{#ownersuffixof\}

```ts
ownerSuffixOf(metadata): string | undefined;
```

Defined in: [rx/src/system/worktree-table-set.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L224)

这套表上一个实体的写落在哪套表：有副本落在本套（返回后缀），没有副本落在主表集（返回 `undefined`）。

#### Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |

#### Returns

`string` \| `undefined`

影子表集的后缀；落在主表集时为 `undefined`

#### Remarks

本地实体事件带上它（`tableSetSuffix`，US-314 B2.3）。变更行之外派事件的路径（切分支、撤销 / 重做、拉取回填、新建实体）
按发起写的那一套表打标，与 [WorktreeTableSet.accepts](#accepts) 判的是同一件事。

---

### isSuffix() \{#issuffix\}

```ts
static isSuffix(value): boolean;
```

Defined in: [rx/src/system/worktree-table-set.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L173)

是不是表集后缀的形状（`wt_` 加 1～12 位小写字母或数字）。

#### Parameters

| Parameter | Type     | Description                                 |
| --------- | -------- | ------------------------------------------- |
| `value`   | `string` | 从目录里的物理名、schema 名上截下来的那一段 |

#### Returns

`boolean`

合形状为 `true`

#### Remarks

适配器按目录列举现存的表集时用它认后缀（US-314 B2.6 的孤儿回收），与 [WorktreeTableSet.of](#of) 同一条规则。

---

### of() \{#of\}

```ts
static of(suffix, entities): WorktreeTableSet;
```

Defined in: [rx/src/system/worktree-table-set.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L145)

可写检出位的一套表。

#### Parameters

| Parameter  | Type                                                                 | Description                                 |
| ---------- | -------------------------------------------------------------------- | ------------------------------------------- |
| `suffix`   | `string`                                                             | 物理名后缀：`wt_` 加 1～12 位小写字母或数字 |
| `entities` | `Iterable`&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt; | 在这套表里有自己副本的实体                  |

#### Returns

`WorktreeTableSet`

表集

#### Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 后缀不合形状时

---

### schemaFingerprintOf() \{#schemafingerprintof\}

```ts
static schemaFingerprintOf(entities, entityStorage?): string;
```

Defined in: [rx/src/system/worktree-table-set.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L192)

一套表的结构指纹（US-314 B2.6）：成员实体的结构，在备份清单的结构指纹之外还看约束（`checks` / `exclusions`）、生成列与 `log`，
并上成员的实例级存储声明。

#### Parameters

| Parameter        | Type                                                                              | Default value | Description                                                       |
| ---------------- | --------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------- |
| `entities`       | readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[]                     | `undefined`   | 这套表的成员                                                      |
| `entityStorage?` | readonly [`EntityStorageOverride`](/api/rx/interfaces/EntityStorageOverride.md)[] | `[]`          | 实例级存储声明（`AiaoRxOptions.entityStorage`）；只看成员的那几条 |

#### Returns

`string`

64 位十六进制 SHA-256；与声明顺序无关

#### Remarks

可写检出位开的时候记下它（并上插件钩子的指纹，见 `AiaoRx.worktreeTableSetFingerprint`），挂上时不符就整套重建。

影子表与主表一样按实例生效的存储元数据建（`getEntityStorageMetadata`）：实例级声明的生成列、高级索引也在影子表上，
只改它们同样要重建。这一项并在各成员的结构里，没有声明的成员值为 `undefined`、编码时丢掉，
没有实例级存储声明时指纹与不看这一项时逐字相同，已开的检出位不会因此整套重建。

---

### suffixOfHolderKey() \{#suffixofholderkey\}

```ts
static suffixOfHolderKey(activeKey): string | null;
```

Defined in: [rx/src/system/worktree-table-set.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L160)

从持有键读回影子表集的后缀。

#### Parameters

| Parameter   | Type     | Description                  |
| ----------- | -------- | ---------------------------- |
| `activeKey` | `string` | `rx_branch.activeKey` 上的值 |

#### Returns

`string` \| `null`

后缀；主检出位的哨兵、或不是 [WorktreeTableSet.holderKey](#holderkey) 形状的值返回 `null`
