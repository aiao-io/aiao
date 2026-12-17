# AiaoRxBranch

Defined in: [rx/src/system/branch.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L138)

分支表

记录当前分支的信息，包括是否激活、是否本地分支、是否远程分支等

## Remarks

下面的 `parent` / `children` 是自引用关系，**不是**树实体声明——分支刻意用 `@Entity`
而非 `@TreeEntity`。`parentId` 列由 `parent` 这条 MANY_TO_ONE 产生，与树能力无关。

不用树查询是因为用了会错：递归 CTE 碰到断链、成环只会静默截断，返回一棵少了枝干的树
而不是报错，也给不出有序路径和逐段的 `fromChangeId` 区间。分支的父链遍历一律手写
（`getPathToRoot` / `collectBranchChain` / `sync_branches` / `remove_branch`），
各自带着坏数据检测。别把 `@TreeEntity` 装回来。

**`activeKey` 记的是「这条分支被哪个检出位持有」**：`NULL` 是没人持有，哨兵 `'*active*'` 是主检出位
（与 `activated` 同进同出，口径 `activated ⇔ activeKey = '*active*'`），其余是可写检出位的持有键
（US-314 B1.2）。它存在的理由是让持有关系成为一条**唯一约束**——布尔列上没法表达「只许一个 true」，
而 `unique` + `nullable` 的列可以：一格只放得下一个值，所以一条分支至多一个持有者；同一个键至多
出现一次，所以主检出位至多停在一条分支上、每个可写检出位至多持有一条分支。

代价是这些不变量由 17 处生产写点手工维护：核心 `AiaoRx.ts` 的建库初始行、`system-repositories.ts`
与 `active-branch-guard.ts` 点亮 `main` 的各两处，历史插件 `create-branch.ts` 与同步插件
`sync-branches.ts` 建分支行，以及 pglite / sqlite-core 两个适配器的 switch（熄灭、点亮）与
migrate（清旧哨兵、回填、零 active 点亮）SQL。每一处都带着「漏写一处就绕过唯一约束」的注释，
主检出位要持有一条分支的那几处还得先过 `WorktreeBranchHeldError.throwIfHeld`——不变量靠人守，
不是机械保证的。

真正的修法是让 `activated` 那一半由 schema 表达：`activated` 改成由 `activeKey` 推出的生成列
（`GENERATED ALWAYS AS (activeKey = '*active*')`），写点只剩 `activeKey` 一列。B1.2 之前的两种
方向（`activeKey` 改生成列、或去掉它改在 `activated` 上建部分唯一索引）装不下持有键，已经不成立。
没做是因为它要动六个适配器的 system schema 迁移、并给既有库写迁移步骤；只改写点不改 schema
等于把手写换成同样多的调用，不变量仍然靠人守。顺延记录见 `requirements/roadmap.md`
的「epic-006 评审顺延的架构项」。

## Constructors

### Constructor

```ts
new AiaoRxBranch(): AiaoRxBranch;
```

#### Returns

`AiaoRxBranch`

## Properties

### activated \{#activated\}

```ts
activated: boolean;
```

Defined in: [rx/src/system/branch.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L157)

是否激活

---

### activeKey? \{#activekey\}

```ts
activeKey?: string | null;
```

Defined in: [rx/src/system/branch.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L176)

持有键：主检出位停在本分支时为 `ACTIVE_BRANCH_KEY`，被可写检出位持有时为那个检出位的持有键，
没人持有时为 `null`

#### Remarks

唯一约束 + `NULL` 不参与唯一比较 = 全库至多一条 active 分支、每个可写检出位至多持有一条分支。
这条约束只有 schema 拦得住：运行期守卫再严，也只能在两行都写进去**之后**才发现，而那时
「当前分支是谁」已经没有答案了。

它**不是**第二份 active 分支 id。主检出位那一半的真相仍然只有 `activated` 一列，本列存的是
一个与任何分支 id 都不相同的常量哨兵——存 id 会让同一个事实有两份写法，二者漂移时无法判定谁对。
因此**每一处**写 `activated` 的地方都必须同时写本列，`activated` 与哨兵必须同进同出。

持有键是 US-314 B1.2 加的第三种值，对应的那一行 `activated` 为假。主检出位要持有一条分支之前
先过 `WorktreeBranchHeldError.throwIfHeld`：点亮写的是哨兵，正好把持有键覆盖掉，唯一约束撞不上。
清旧哨兵也只能按值清，按「非空」清会连持有键一起抹掉。

---

### changes$ \{#changes\}

```ts
changes$: RelationEntitiesObservable<typeof AiaoRxChange>;
```

Defined in: [rx/src/system/branch.ts:208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L208)

变更

---

### children$ \{#children\}

```ts
children$: RelationEntitiesObservable<typeof AiaoRxBranch>;
```

Defined in: [rx/src/system/branch.ts:218](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L218)

子分支

---

### createdAt? \{#createdat\}

```ts
createdAt?: Date | null;
```

Defined in: [rx/src/system/branch.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L192)

创建时间

#### Default

```ts
new Date();
```

---

### fromChangeId? \{#fromchangeid\}

```ts
fromChangeId?: number | null;
```

Defined in: [rx/src/system/branch.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L186)

来源变更 ID

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx/src/system/branch.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L143)

id

---

### local \{#local\}

```ts
local: boolean;
```

Defined in: [rx/src/system/branch.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L147)

本地分支

---

### parent$ \{#parent\}

```ts
parent$: RelationEntityObservable<typeof AiaoRxBranch>;
```

Defined in: [rx/src/system/branch.ts:203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L203)

父分支

---

### parentId? \{#parentid\}

```ts
parentId?: string | null;
```

Defined in: [rx/src/system/branch.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L181)

父分支 ID

---

### remote \{#remote\}

```ts
remote: boolean;
```

Defined in: [rx/src/system/branch.ts:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L152)

线上已有分支

---

### remove \{#remove\}

```ts
remove: () => Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/branch.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L269)

删除

#### Returns

`Promise`&lt;`AiaoRxBranch`&gt;

---

### reset \{#reset\}

```ts
reset: () => void;
```

Defined in: [rx/src/system/branch.ts:273](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L273)

重置数据

#### Returns

`void`

---

### save \{#save\}

```ts
save: () => Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/branch.ts:277](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L277)

保存

#### Returns

`Promise`&lt;`AiaoRxBranch`&gt;

---

### syncs$ \{#syncs\}

```ts
syncs$: RelationEntitiesObservable<typeof AiaoRxSync>;
```

Defined in: [rx/src/system/branch.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L213)

syncs - 此分支的 Repository 同步记录

---

### updatedAt? \{#updatedat\}

```ts
updatedAt?: Date | null;
```

Defined in: [rx/src/system/branch.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L198)

更新时间

#### Default

```ts
new Date();
```

---

### \[ENTITY\_STATIC\_TYPES\] \{#entity_static_types\}

```ts
static [ENTITY_STATIC_TYPES]: AiaoRxBranchStaticTypes;
```

Defined in: [rx/src/system/branch.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L139)

---

### count \{#count\}

```ts
static count: (options) => Observable<number>;
```

Defined in: [rx/src/system/branch.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L224)

count 查询

#### Parameters

| Parameter | Type                                                                                                                                                          | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`CountOptions`](/api/rx/interfaces/CountOptions.md)&lt;_typeof_ `AiaoRxBranch`, [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`number`&gt;

---

### find \{#find\}

```ts
static find: (options) => Observable<AiaoRxBranch[]>;
```

Defined in: [rx/src/system/branch.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L229)

find 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                        | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindOptions`](/api/rx/interfaces/FindOptions.md)&lt;_typeof_ `AiaoRxBranch`, [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md), [`AiaoRxBranchOrderByField`](/api/rx/type-aliases/AiaoRxBranchOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxBranch`[]&gt;

---

### findAll \{#findall\}

```ts
static findAll: (options) => Observable<AiaoRxBranch[]>;
```

Defined in: [rx/src/system/branch.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L236)

findAll 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                              | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindAllOptions`](/api/rx/interfaces/FindAllOptions.md)&lt;_typeof_ `AiaoRxBranch`, [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md), [`AiaoRxBranchOrderByField`](/api/rx/type-aliases/AiaoRxBranchOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxBranch`[]&gt;

---

### findByCursor \{#findbycursor\}

```ts
static findByCursor: (options) => Observable<AiaoRxBranch[]>;
```

Defined in: [rx/src/system/branch.ts:243](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L243)

findByCursor 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                        | Description |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindByCursorOptions`](/api/rx/interfaces/FindByCursorOptions.md)&lt;_typeof_ `AiaoRxBranch`, [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md), [`AiaoRxBranchOrderByField`](/api/rx/type-aliases/AiaoRxBranchOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxBranch`[]&gt;

---

### findOne \{#findone\}

```ts
static findOne: (options) => Observable<AiaoRxBranch | null>;
```

Defined in: [rx/src/system/branch.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L250)

findOne 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                              | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindOneOptions`](/api/rx/interfaces/FindOneOptions.md)&lt;_typeof_ `AiaoRxBranch`, [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md), [`AiaoRxBranchOrderByField`](/api/rx/type-aliases/AiaoRxBranchOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxBranch` \| `null`&gt;

---

### findOneOrFail \{#findoneorfail\}

```ts
static findOneOrFail: (options) => Observable<AiaoRxBranch>;
```

Defined in: [rx/src/system/branch.ts:257](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L257)

findOneOrFail 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                          | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindOneOrFailOptions`](/api/rx/interfaces/FindOneOrFailOptions.md)&lt;_typeof_ `AiaoRxBranch`, [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md), [`AiaoRxBranchOrderByField`](/api/rx/type-aliases/AiaoRxBranchOrderByField.md)&gt; | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxBranch`&gt;

---

### get \{#get\}

```ts
static get: (options) => Observable<AiaoRxBranch>;
```

Defined in: [rx/src/system/branch.ts:264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/branch.ts#L264)

get 查询

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `options` | `string` | 查询选项    |

#### Returns

`Observable`&lt;`AiaoRxBranch`&gt;
