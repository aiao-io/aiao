# LocalAiaoRxBranchRepository

Defined in: [rx/src/system/types.local.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.local.ts#L25)

AiaoRxBranch 本地仓库接口

## Methods

### count() \{#count\}

```ts
count(options): Promise<number>;
```

Defined in: [rx/src/system/types.local.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.local.ts#L39)

count 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                             | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| `options` | [`CountOptions`](/api/rx/interfaces/CountOptions.md)&lt;_typeof_ [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md), [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md)&gt; | 查询选项    |

#### Returns

`Promise`&lt;`number`&gt;

返回查询结果数量

---

### create() \{#create\}

```ts
create(entity): Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/types.local.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.local.ts#L46)

创建实体

#### Parameters

| Parameter | Type                                              | Description  |
| --------- | ------------------------------------------------- | ------------ |
| `entity`  | [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md) | 要创建的实体 |

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

返回创建后的实体

---

### find() \{#find\}

```ts
find(options): Promise<AiaoRxBranch[]>;
```

Defined in: [rx/src/system/types.local.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.local.ts#L31)

find 查询

#### Parameters

| Parameter | Type                                                                                                                                                                                                                                                                           | Description |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| `options` | [`FindOptions`](/api/rx/interfaces/FindOptions.md)&lt;_typeof_ [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md), [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md), [`AiaoRxBranchOrderByField`](/api/rx/type-aliases/AiaoRxBranchOrderByField.md)&gt; | 查询选项    |

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)[]&gt;

返回查询结果数组

---

### remove() \{#remove\}

```ts
remove(entity): Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/types.local.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.local.ts#L64)

删除实体

#### Parameters

| Parameter | Type                                              | Description  |
| --------- | ------------------------------------------------- | ------------ |
| `entity`  | [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md) | 要删除的实体 |

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

返回删除的实体

---

### update() \{#update\}

```ts
update(entity, patch): Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/types.local.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.local.ts#L54)

更新实体

#### Parameters

| Parameter | Type                                                                                              | Description  |
| --------- | ------------------------------------------------------------------------------------------------- | ------------ |
| `entity`  | [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)                                                 | 要更新的实体 |
| `patch`   | `Partial`&lt;`InstanceType`&lt;_typeof_ [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;&gt; | 更新数据     |

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

返回更新后的实体
