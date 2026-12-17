# LWWConflictResolver

Defined in: [rx/src/sync-contract/LWWConflictResolver.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/LWWConflictResolver.ts#L27)

Last-Write-Wins 冲突解决器

比较两侧变更的 `createdAt`（编辑时刻），更晚的变更胜出。
这是默认的冲突解决策略

## Remarks

两侧必须是同一种时间：本地一侧是本机待推变更的编辑时刻，远端一侧是推送方写入时的编辑时刻，
远端适配器推送时要原样保留 `createdAt`（Supabase 把推送时刻另记在 `updatedAt`）。
改写成推送时刻的话，离线很久才推送的一方会凭推送时刻压过别人更晚的编辑。
两侧时刻来自不同设备的时钟，时钟偏快的设备在冲突中占优，这是 LWW 本身的限制。

## Example

```typescript
const resolver = new LWWConflictResolver();
const resolution = await resolver.resolve(conflict);

if (resolution.type === 'KEEP_LOCAL') {
  // 使用本地变更
} else {
  // 使用远程变更
}
```

## Implements

- [`ConflictResolver`](/api/rx/interfaces/ConflictResolver.md)

## Constructors

### Constructor

```ts
new LWWConflictResolver(): LWWConflictResolver;
```

#### Returns

`LWWConflictResolver`

## Methods

### resolve() \{#resolve\}

```ts
resolve(conflict): Promise<ConflictResolution>;
```

Defined in: [rx/src/sync-contract/LWWConflictResolver.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/LWWConflictResolver.ts#L41)

解决单个冲突

比较本地和远程变更的 createdAt 时间戳，更晚的胜出。

时间戳相同时按 `clientId` 字典序决胜 —— 这是**全局确定**的：两个副本从各自视角
拿到的是同一对 clientId，因此独立解决后会收敛到同一份数据。
若固定「本地优先」，A 和 B 都会保留自己，永久分叉且每次同步都再冲突一次。
`clientId` 缺失或两侧相同时无从判别，退回本地优先。

#### Parameters

| Parameter  | Type                                         | Description |
| ---------- | -------------------------------------------- | ----------- |
| `conflict` | [`Conflict`](/api/rx/interfaces/Conflict.md) | 冲突信息    |

#### Returns

`Promise`&lt;[`ConflictResolution`](/api/rx/type-aliases/ConflictResolution.md)&gt;

冲突解决结果

#### Implementation of

[`ConflictResolver`](/api/rx/interfaces/ConflictResolver.md).[`resolve`](/api/rx/interfaces/ConflictResolver.md#resolve)

---

### resolveAll() \{#resolveall\}

```ts
resolveAll(conflicts): Promise<ConflictResolution[]>;
```

Defined in: [rx/src/sync-contract/LWWConflictResolver.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/LWWConflictResolver.ts#L73)

批量解决冲突

逐个调用 resolve() 方法

#### Parameters

| Parameter   | Type                                           | Description |
| ----------- | ---------------------------------------------- | ----------- |
| `conflicts` | [`Conflict`](/api/rx/interfaces/Conflict.md)[] | 冲突列表    |

#### Returns

`Promise`&lt;[`ConflictResolution`](/api/rx/type-aliases/ConflictResolution.md)[]&gt;

解决结果列表

#### Implementation of

[`ConflictResolver`](/api/rx/interfaces/ConflictResolver.md).[`resolveAll`](/api/rx/interfaces/ConflictResolver.md#resolveall)
