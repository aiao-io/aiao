---
sidebar_label: 'IRepositoryConfig⟨RT⟩'
---

# IRepositoryConfig`<RT>`

Defined in: [rx/src/rx.types.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.types.ts#L59)

IRepositoryConfig 统一注册配置

## Remarks

增量 merge 实现**不在这里**：它按 task 类型注册在
[QueryManager.registerMergeCreateFn](/api/rx/interfaces/QueryManager.md#registermergecreatefn) 一族上，由各 Repository 自己在构造期登记
（见 `TreeRepository` / `GraphRepository`）。这里只声明「用哪个类、要不要动态造实体、
哪些同步策略撑不住」。

## Type Parameters

| Type Parameter                                                                                                 | Default type                                                     |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md) | [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md) |

## Properties

### class \{#class\}

```ts
class: RepositoryConstructor<RT>;
```

Defined in: [rx/src/rx.types.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.types.ts#L65)

---

### entityGenerator? \{#entitygenerator\}

```ts
entityGenerator?: (metadata) =>
  | EntityType
  | EntityType[];
```

Defined in: [rx/src/rx.types.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.types.ts#L63)

根据 [EntityMetadata](/api/rx/type-aliases/EntityMetadata.md) 动态生成 Entity 类（中间表等场景）

#### Parameters

| Parameter  | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |

#### Returns

\| [`EntityType`](/api/rx/type-aliases/EntityType.md)
\| [`EntityType`](/api/rx/type-aliases/EntityType.md)[]

---

### unsupportedPermissionRules? \{#unsupportedpermissionrules\}

```ts
unsupportedPermissionRules?: string;
```

Defined in: [rx/src/rx.types.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.types.ts#L105)

本仓储撑不住规则形式的写权限（US-029）时，**不支持的理由**。

#### Remarks

注册期校验会把实体上的每条规则翻成 `invalidPermissions` 违规，理由原样拼进消息。
规则判定落在门面的公开写入口上；仓储另有绕开门面的写入口时（如图插件的 `addEdge()` 直写边表），
声明了规则也拦不住，所以由注册方声明而不是核心硬编码。

#### Example

```typescript
rx.repository('GraphRepository', {
  class: GraphRepository, // 来自 @aiao/rx-plugin-graph
  unsupportedPermissionRules: 'addEdge() 直写边表、不经门面写入口，规则判定管不到这些写。'
});
```

---

### unsupportedSyncTypes? \{#unsupportedsynctypes\}

```ts
unsupportedSyncTypes?: Partial<Record<SyncType, string>>;
```

Defined in: [rx/src/rx.types.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.types.ts#L87)

本仓储撑不住的同步策略，键是策略、值是**不支持的理由**。

#### Remarks

注册期校验会把这里的声明翻成 `unsupportedRepositorySyncType` 违规，理由原样拼进消息 ——
所以理由要写清「为什么坏」和「改用什么」，它是开发者唯一能看到的说明。

「哪种仓储在哪种策略下会坏」是仓储实现的知识，核心没有判据，因此由注册方声明而不是
核心硬编码；插件注册的仓储与核心内置仓储在这条规则上走同一条路。

#### Example

```typescript
rx.repository('TreeRepository', {
  class: TreeRepository, // 来自 @aiao/rx-plugin-tree
  unsupportedSyncTypes: {
    [SyncType.QueryCache]: '树查询依赖本地完整的祖先链，而缓存只覆盖查过的 where 命中的行。'
  }
});
```
