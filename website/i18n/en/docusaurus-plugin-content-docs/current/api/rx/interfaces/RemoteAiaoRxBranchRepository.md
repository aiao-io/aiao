# RemoteAiaoRxBranchRepository

Defined in: [rx/src/system/types.remote.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.remote.ts#L23)

AiaoRxBranch 远程仓库接口

## Methods

### count() \{#count\}

```ts
count(options): Promise<number>;
```

Defined in: [rx/src/system/types.remote.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.remote.ts#L37)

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

Defined in: [rx/src/system/types.remote.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.remote.ts#L44)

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

Defined in: [rx/src/system/types.remote.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.remote.ts#L29)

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

Defined in: [rx/src/system/types.remote.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.remote.ts#L62)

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

Defined in: [rx/src/system/types.remote.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.remote.ts#L52)

更新实体

#### Parameters

| Parameter | Type                                                                                              | Description  |
| --------- | ------------------------------------------------------------------------------------------------- | ------------ |
| `entity`  | [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)                                                 | 要更新的实体 |
| `patch`   | `Partial`&lt;`InstanceType`&lt;_typeof_ [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;&gt; | 更新数据     |

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

返回更新后的实体
