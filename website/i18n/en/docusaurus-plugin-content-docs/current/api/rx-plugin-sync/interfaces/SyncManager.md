# SyncManager

Defined in: [rx-plugin-sync/src/SyncManager.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L70)

同步管理器

负责整库与单仓库两个粒度的推拉同步：

- `pull` / `push` / `sync`：整库
- `pullRepository` / `pushRepository` / `syncRepository` / `bulkSync`：按仓库
- `getRepositorySyncStatus` / `checkRepositoryUpdates` / `cleanupExpired`：状态与清理
- `getRepositoryDependencyGraph` / `getRepositorySyncOrder`：依赖图与同步顺序

## Remarks

US-025 阶段 D 之前这些入口挂在 `@aiao/rx-plugin-history` 的 `VersionManager` 上。
切开的理由是两件事的生命周期本就不同：撤销重做要在第一条 `rx_change` 之前就位，
推拉同步则只在配了远端时才有意义。

切开之后仍有一条**单向**耦合：一次同步往返结束时 undo 边界要作废、待拉计数要结算，
而那些状态的主人是历史侧。它经 [SyncHistoryBridge](/api/rx-plugin-history/interfaces/SyncHistoryBridge.md) 这一张窄接口相遇 ——
本插件 `inject: ['plugin:history']`，历史插件则对本包一无所知。

多检出位下只有主检出位同步（US-314，owner 2026-10-21 定）：实例挂在可写检出位上时，会和远端交换数据、
或替同步收拾本地副本的入口一进门就抛错，只读的状态查询照常；写业务表的同步事务里还会再核对一次
本事务落在的那套表，挡住同步跑到一半时换挂，见 assertSyncOnMainCheckout。

## Properties

### history \{#history\}

```ts
readonly history: SyncHistoryBridge;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L130)

历史侧借来的那一小块面，由 `rx.versionManager.syncBridge` 提供

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L129)

宿主实例

## Accessors

### branchSwitchGeneration \{#branchswitchgeneration\}

#### Get Signature

```ts
get branchSwitchGeneration(): number;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L108)

**`Internal`**

本地分支激活代际：每次分支切换开始与提交各加一。

##### Remarks

推送在规划时记下它，回执提交事务里再比一次。只比分支 id 不够：远端往返期间
main→feature→main 之后 id 又对上了，但 main 的业务投影已经被切走又切回重建过。
开始与提交都加一，是为了让「规划时恰好撞上一次进行中的切换」也被识别出来。

只覆盖本实例内的切换；跨标签页的切换由提交事务里读到的持久化 active 分支兜住
（A→B→A 在跨标签页时不可见，属已知限制）。

##### Returns

`number`

---

### pushInFlight \{#pushinflight\}

#### Get Signature

```ts
get pushInFlight(): PushInFlightRegistry;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L91)

**`Internal`**

「哪些变更此刻正在飞往远端」的登记处。

##### Remarks

push 与 undo 唯一的会合点，实例的主人在历史侧（`rx.versionManager.pushInFlight`）。
两边读的必须是同一个，见 `PushInFlightRegistry`：push 在远端往返之前认领区间，
undo 把认领区间当成已推 —— 各持一份，往返窗口内的一次撤销就会造成永久分叉。

##### Returns

[`PushInFlightRegistry`](/api/rx-plugin-history/classes/PushInFlightRegistry.md)

---

### remoteBackendId \{#remotebackendid\}

#### Get Signature

```ts
get remoteBackendId(): string | null;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L120)

**`Internal`**

本实例最近一次核实的远端身份；还没核实过时为 `null`

##### Remarks

新建的同步记录盖上它，游标从诞生起就带着所属的远端，见 `instantiateSyncRecord`。

##### Returns

`string` \| `null`

## Methods

### bulkSync() \{#bulksync\}

```ts
bulkSync(options?): Promise<BulkSyncResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:701](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L701)

批量同步多个 Repository

在单次操作中同步多个 Repository，支持顺序或并发执行。

#### Parameters

| Parameter  | Type                                                                   | Description  |
| ---------- | ---------------------------------------------------------------------- | ------------ |
| `options?` | [`BulkSyncOptions`](/api/rx-plugin-sync/interfaces/BulkSyncOptions.md) | 批量同步选项 |

#### Returns

`Promise`&lt;[`BulkSyncResult`](/api/rx-plugin-sync/interfaces/BulkSyncResult.md)&gt;

批量同步结果（包含成功/失败计数）

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
// 顺序同步所有已启用的 Repository
const result = await rx.syncManager.bulkSync();
console.log(`成功: ${result.succeeded}，失败: ${result.failed}`);

// 同步指定 Repository
const result = await rx.syncManager.bulkSync({
  repositories: [{ namespace: 'public', entity: 'Todo' }, `{ namespace: 'public', entity: 'User' }`]
});

// 并发模式仅 pull：方向由 operation 选，push 只是推送选项对象
const result = await rx.syncManager.bulkSync({
  concurrent: true,
  concurrency: 3,
  operation: 'pull'
});

// 检查每项结果
for (const item of result.results) {
  if (item.success) {
    console.log(`${item.repository.entity}: 已拉取 ${item.result?.pullResult.pulled ?? 0} 条`);
  } else {
    console.error(`${item.repository.entity}: ${item.error.message}`);
  }
}
```

---

### bulkSyncInSession() \{#bulksyncinsession\}

```ts
bulkSyncInSession(options?): Promise<BulkSyncResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:721](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L721)

**`Internal`**

[SyncManager.bulkSync](#bulksync) 的本体，不排队

#### Parameters

| Parameter  | Type                                                                   | Description                          |
| ---------- | ---------------------------------------------------------------------- | ------------------------------------ |
| `options?` | [`BulkSyncOptions`](/api/rx-plugin-sync/interfaces/BulkSyncOptions.md) | 同 [SyncManager.bulkSync](#bulksync) |

#### Returns

`Promise`&lt;[`BulkSyncResult`](/api/rx-plugin-sync/interfaces/BulkSyncResult.md)&gt;

同 [SyncManager.bulkSync](#bulksync)

#### Remarks

只给已经排上队的同步入口内部用：`push()` 与带 `repositoryFilter` 的 `pull()` 逐仓库时走它。
那时队列由外层入口占着，再经公开的 [SyncManager.bulkSync](#bulksync) 排一次就是等自己。

---

### checkRepositoryUpdates() \{#checkrepositoryupdates\}

```ts
checkRepositoryUpdates(namespace, entity): Promise<CheckRepositoryUpdatesResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:580](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L580)

检查远程是否有更新，不下载数据

仅查询远程有多少新变更，不实际拉取数据。
适用于显示「有 N 条远程更新」提示，节省带宽和时间。

#### Parameters

| Parameter   | Type     | Description                 |
| ----------- | -------- | --------------------------- |
| `namespace` | `string` | 实体命名空间（如 "public"） |
| `entity`    | `string` | 实体名称（如 "Todo"）       |

#### Returns

`Promise`&lt;[`CheckRepositoryUpdatesResult`](/api/rx-plugin-sync/interfaces/CheckRepositoryUpdatesResult.md)&gt;

更新检查结果

#### Example

```typescript
// 检查 Todo 是否有远程更新
const result = await rx.syncManager.checkRepositoryUpdates('public', 'Todo');
if (result.hasUpdates) {
  console.log(`有 ${result.pendingCount} 条更新可拉取`);
  // 用户点击「更新」按钮后再调用 pullRepository()
}
```

---

### cleanupExpired() \{#cleanupexpired\}

```ts
cleanupExpired(
   namespace,
   entity,
   options?
): Promise<CleanupExpiredResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:549](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L549)

清理不再满足过滤条件的本地过期数据

用于 SyncType.Filter 场景，删除不满足 filter 条件的本地数据
例如：清理超过 30 天的订单数据

#### Parameters

| Parameter   | Type                                                                               | Description  |
| ----------- | ---------------------------------------------------------------------------------- | ------------ |
| `namespace` | `string`                                                                           | 实体命名空间 |
| `entity`    | `string`                                                                           | 实体名称     |
| `options?`  | [`CleanupExpiredOptions`](/api/rx-plugin-sync/interfaces/CleanupExpiredOptions.md) | 清理选项     |

#### Returns

`Promise`&lt;[`CleanupExpiredResult`](/api/rx-plugin-sync/interfaces/CleanupExpiredResult.md)&gt;

清理结果

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```ts
const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
const { removed } = await rx.syncManager.cleanupExpired('public', 'Order', {
  filter: {
    combinator: 'and',
    rules: [{ field: 'updatedAt', operator: '>=', value: thirtyDaysAgo }]
  }
});
console.log(`Removed ${removed} expired records`);
```

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L155)

拆掉 [init](#init) 装上的全部监听与订阅，并结束本纪元

#### Returns

`void`

#### Remarks

断连或销毁实例时由插件调用。之后还在等适配器的在途操作（例如响应晚到的拉取）以 AiaoRxError 结束：
本实例不会再有属于它的连接，一直等只会让调用方的 Promise 永远悬着。

---

### getAllRepositorySyncStatus() \{#getallrepositorysyncstatus\}

```ts
getAllRepositorySyncStatus(filter?): Promise<RepositorySyncStatus[]>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:633](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L633)

获取所有 Repository 的同步状态

返回所有已注册实体的状态，支持可选过滤。

#### Parameters

| Parameter | Type                                                                                                     | Description  |
| --------- | -------------------------------------------------------------------------------------------------------- | ------------ |
| `filter?` | [`GetAllRepositorySyncStatusFilter`](/api/rx-plugin-sync/interfaces/GetAllRepositorySyncStatusFilter.md) | 可选过滤条件 |

#### Returns

`Promise`&lt;[`RepositorySyncStatus`](/api/rx-plugin-sync/interfaces/RepositorySyncStatus.md)[]&gt;

Repository 同步状态数组

#### Example

```typescript
// 获取全部状态
const statuses = await rx.syncManager.getAllRepositorySyncStatus();

// 仅获取有待处理变更的 Repository
const pending = await rx.syncManager.getAllRepositorySyncStatus({
  hasPendingChanges: true
});

// 仅获取已启用的全量同步 Repository
const fullSync = await rx.syncManager.getAllRepositorySyncStatus({
  syncType: ['full'],
  enabled: true
});
```

---

### getCurrentBranch() \{#getcurrentbranch\}

```ts
getCurrentBranch(): Promise<AiaoRxBranch>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:185](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L185)

取当前分支；没有激活分支时激活（或新建）`main`。

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

#### Remarks

同步链路里每条远端事件都要调它（`sync-listeners` 的 `filterByBranch`），
热路径不开事务，见 `getCurrentBranch`。

---

### getLocalRepositories() \{#getlocalrepositories\}

```ts
getLocalRepositories(): Promise<{
  adapter: LocalAiaoRxAdapter;
  branchRepository: LocalAiaoRxBranchRepository;
  changeRepository: LocalAiaoRxChangeRepository;
}>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L169)

取本地适配器上的系统表仓库；本纪元结束之后抛 AiaoRxError

#### Returns

`Promise`&lt;\{
`adapter`: [`LocalAiaoRxAdapter`](/api/rx/type-aliases/LocalAiaoRxAdapter.md);
`branchRepository`: [`LocalAiaoRxBranchRepository`](/api/rx/interfaces/LocalAiaoRxBranchRepository.md);
`changeRepository`: [`LocalAiaoRxChangeRepository`](/api/rx/interfaces/LocalAiaoRxChangeRepository.md);
\}&gt;

---

### getRemoteRepositories() \{#getremoterepositories\}

```ts
getRemoteRepositories(): Promise<{
  adapter: RemoteAiaoRxAdapter;
  branchRepository: RemoteAiaoRxBranchRepository;
  changeRepository: RemoteAiaoRxChangeRepository;
}>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L174)

取远端适配器上的系统表仓库；本纪元结束之后抛 AiaoRxError

#### Returns

`Promise`&lt;\{
`adapter`: [`RemoteAiaoRxAdapter`](/api/rx/type-aliases/RemoteAiaoRxAdapter.md);
`branchRepository`: [`RemoteAiaoRxBranchRepository`](/api/rx/interfaces/RemoteAiaoRxBranchRepository.md);
`changeRepository`: [`RemoteAiaoRxChangeRepository`](/api/rx/interfaces/RemoteAiaoRxChangeRepository.md);
\}&gt;

---

### getRepositoryDependencyGraph() \{#getrepositorydependencygraph\}

```ts
getRepositoryDependencyGraph(): DependencyGraph;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:819](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L819)

获取所有 Repository 的依赖图

分析实体关系（MANY_TO_ONE、ONE_TO_ONE）以构建依赖图，
展示各 Repository 之间的依赖关系。

#### Returns

[`DependencyGraph`](/api/rx-plugin-sync/type-aliases/DependencyGraph.md)

包含依赖关系的依赖图

#### Example

```typescript
const graph = rx.syncManager.getRepositoryDependencyGraph();

// 遍历依赖关系
for (const [key, dep] of graph) {
  console.log(`${key} 依赖:`, dep.dependsOn);
  console.log(`${key} 被依赖:`, dep.requiredBy);
}
```

---

### getRepositorySyncOrder() \{#getrepositorysyncorder\}

```ts
getRepositorySyncOrder(direction): RepositoryIdentifier[];
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:843](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L843)

根据依赖关系获取 Repository 的同步顺序

通过拓扑排序确定基于依赖关系的正确同步顺序。

#### Parameters

| Parameter   | Type            | Description                                           |
| ----------- | --------------- | ----------------------------------------------------- |
| `direction` | `SortDirection` | 排序方向：'pull'（父节点优先）或 'push'（子节点优先） |

#### Returns

[`RepositoryIdentifier`](/api/rx/interfaces/RepositoryIdentifier.md)[]

有序的 Repository 列表

#### Example

```typescript
// 获取 pull 顺序（父节点优先）
const pullOrder = rx.syncManager.getRepositorySyncOrder('pull');
// [User, Todo, Comment]

// 获取 push 顺序（子节点优先）
const pushOrder = rx.syncManager.getRepositorySyncOrder('push');
// [Comment, Todo, User]
```

---

### getRepositorySyncStatus() \{#getrepositorysyncstatus\}

```ts
getRepositorySyncStatus(namespace, entity): Promise<RepositorySyncStatus>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:604](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L604)

获取单个 Repository 的同步状态

返回完整的同步状态信息，包括：

- syncType（full/remote/local/disabled）
- pushableCount（待推送的本地变更数）
- pullableCount（可拉取的远程变更数）
- 最近同步时间戳

#### Parameters

| Parameter   | Type     | Description                 |
| ----------- | -------- | --------------------------- |
| `namespace` | `string` | 实体命名空间（如 "public"） |
| `entity`    | `string` | 实体名称（如 "Todo"）       |

#### Returns

`Promise`&lt;[`RepositorySyncStatus`](/api/rx-plugin-sync/interfaces/RepositorySyncStatus.md)&gt;

Repository 同步状态

#### Example

```typescript
const status = await rx.syncManager.getRepositorySyncStatus('public', 'Todo');
console.log(`同步类型: ${status.syncType}`);
console.log(`待推送: ${status.pushableCount}，可拉取: ${status.pullableCount}`);
```

---

### init() \{#init\}

```ts
init(): void;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L134)

装上 connected$ 自动回推与远端事件计数两条链路

#### Returns

`void`

---

### pull() \{#pull\}

```ts
pull(options?): Promise<PullResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:232](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L232)

从远程拉取变更并应用到本地数据库

当 autoSync=false 时，会先应用 Realtime 缓存的变更，再拉取远程变更。

#### Parameters

| Parameter  | Type                                               | Description |
| ---------- | -------------------------------------------------- | ----------- |
| `options?` | [`PullOptions`](/api/rx/interfaces/PullOptions.md) | 可选配置    |

#### Returns

`Promise`&lt;[`PullResult`](/api/rx/interfaces/PullResult.md)&gt;

拉取结果

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
// 基本用法
const result = await rx.syncManager.pull();
console.log(`Pulled ${result.pulled} changes`);

// 拉取所有数据
const result = await rx.syncManager.pull({ fetchAll: true });
```

---

### pullRepository() \{#pullrepository\}

```ts
pullRepository(
   namespace,
   entity,
   options?
): Promise<PullRepositoryResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:388](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L388)

拉取指定 Repository 的远程变更

提供实体类型级别的精细同步控制，支持级联同步以自动拉取关联实体。

#### Parameters

| Parameter   | Type                                                                   | Description                 |
| ----------- | ---------------------------------------------------------------------- | --------------------------- |
| `namespace` | `string`                                                               | 实体命名空间（如 "public"） |
| `entity`    | `string`                                                               | 实体名称（如 "Todo"）       |
| `options?`  | [`PullRepositoryOptions`](/api/rx/interfaces/PullRepositoryOptions.md) | 拉取选项                    |

#### Returns

`Promise`&lt;[`PullRepositoryResult`](/api/rx/interfaces/PullRepositoryResult.md)&gt;

拉取结果

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
// 拉取 Todo 并级联拉取依赖
const result = await rx.syncManager.pullRepository('public', 'Todo', {
  includeRelated: true // 默认：若 Todo 有外键则自动拉取 User
});

// 不级联拉取
const result = await rx.syncManager.pullRepository('public', 'Todo', {
  includeRelated: false // 仅拉取 Todo，可能引发外键错误
});
```

---

### push() \{#push\}

```ts
push(options?): Promise<PushResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:286](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L286)

将本地未同步的变更推送到远程数据库

推送时会自动：

1. 查询 lastPushedChangeId 之后的新变更
2. 过滤已撤销的变更（revertChangeId != null）
3. 压缩变更（INSERT→DELETE 丢弃，INSERT→UPDATE* 合并为 INSERT）
4. 批量推送到远程
5. 更新 lastPushedChangeId 和 lastPushedAt

#### Parameters

| Parameter  | Type                                               | Description |
| ---------- | -------------------------------------------------- | ----------- |
| `options?` | [`PushOptions`](/api/rx/interfaces/PushOptions.md) | 可选配置    |

#### Returns

`Promise`&lt;[`PushResult`](/api/rx/interfaces/PushResult.md)&gt;

推送结果

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
// 基本用法
const result = await rx.syncManager.push();
console.log(`Pushed ${result.pushed} changes`);

// 自定义批量大小
const result = await rx.syncManager.push({ batchSize: 500 });
```

---

### pushRepository() \{#pushrepository\}

```ts
pushRepository(
   namespace,
   entity,
   options?
): Promise<PushRepositoryResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:444](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L444)

推送指定 Repository 的本地变更

提供实体类型级别的精细同步控制。默认连同目标所在的连通分量一起推，跨仓顺序只由外键决定：
删除子先父后，新建与修改父先子后。

#### Parameters

| Parameter   | Type                    | Description                 |
| ----------- | ----------------------- | --------------------------- |
| `namespace` | `string`                | 实体命名空间（如 "public"） |
| `entity`    | `string`                | 实体名称（如 "User"）       |
| `options?`  | `PushRepositoryOptions` | 推送选项                    |

#### Returns

`Promise`&lt;[`PushRepositoryResult`](/api/rx/interfaces/PushRepositoryResult.md)&gt;

推送结果

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
// 推送 Post 及其所在的连通分量：先推它引用的 User，再推 Post
const result = await rx.syncManager.pushRepository('public', 'Post', {
  includeRelated: true // 默认
});

// 不级联推送
const result = await rx.syncManager.pushRepository('public', 'User', {
  includeRelated: false // 仅推送 User，依赖数据可能不完整
});
```

---

### rebindRemoteBackend() \{#rebindremotebackend\}

```ts
rebindRemoteBackend(): Promise<RebindRemoteBackendResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:791](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L791)

远端被重建之后，把本地同步记录改绑到远端当前的身份

同步入口抛出 `RemoteBackendMismatchError` 之后，确认新远端就是要同步的那一个，再调它。
所有不属于新远端的拉取游标被清空，下一次拉取从头全量拉；推送水位不动，
已经推到旧远端的本地变更不会重推。

#### Returns

`Promise`&lt;[`RebindRemoteBackendResult`](/api/rx-plugin-sync/interfaces/RebindRemoteBackendResult.md)&gt;

改绑到的身份、被换掉的旧身份与改绑的记录数

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Remarks

不会自动发生：远端地址配错到另一个项目时，自动改绑会把别人的数据拉进来、把本地待推变更推过去。
改绑成功后，`syncState` 里那条远端身份错误随之清掉。

#### Example

```typescript
try {
  await rx.syncManager.sync();
} catch (error) {
  if (!(error instanceof RemoteBackendMismatchError)) throw error;
  if (await confirm('远端已重建，改为从新远端重新拉取？')) {
    await rx.syncManager.rebindRemoteBackend();
    await rx.syncManager.pull({ fetchAll: true });
  }
}
```

---

### refreshPullableCount() \{#refreshpullablecount\}

```ts
refreshPullableCount(): Promise<number>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:650](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L650)

按各仓库持久化的远端水位线重新计算待拉变更数

#### Returns

`Promise`&lt;`number`&gt;

最后一次数出的远端待拉变更总数

#### Remarks

远程适配器在实时订阅恢复后调用。若刷新期间又收到实时事件，保留两者中的较大值，
避免把查询快照之后到达的通知覆盖掉。

刷新期间有一次拉取结算过（比如登录后立刻点了拉取），先数的那几个仓库用的还是拉取之前的游标，
这次结果作废、再数一遍（US-233）。连着 PULLABLE\_REFRESH\_ATTEMPTS 次都被拉取抢先就不再数：
那几次拉取已经把计数结算到位。

---

### sync() \{#sync\}

```ts
sync(options?): Promise<SyncResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:327](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L327)

执行完整的同步操作（先 pull 再 push）

推荐在重连后使用此方法，确保：

1. 先获取远程最新变更（避免覆盖他人数据）
2. 再推送本地变更

#### Parameters

| Parameter       | Type                                                                                                                            | Description |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options?`      | \{ `pull?`: [`PullOptions`](/api/rx/interfaces/PullOptions.md); `push?`: [`PushOptions`](/api/rx/interfaces/PushOptions.md); \} | 可选配置    |
| `options.pull?` | [`PullOptions`](/api/rx/interfaces/PullOptions.md)                                                                              | -           |
| `options.push?` | [`PushOptions`](/api/rx/interfaces/PushOptions.md)                                                                              | -           |

#### Returns

`Promise`&lt;[`SyncResult`](/api/rx/interfaces/SyncResult.md)&gt;

同步结果（包含 pull 和 push 结果）

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
// 基本用法
const result = await rx.syncManager.sync();
console.log(`Pulled ${result.pullResult.pulled}, Pushed ${result.pushResult.pushed}`);
```

---

### syncBranches() \{#syncbranches\}

```ts
syncBranches(): Promise<SyncBranchesResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L205)

从远程同步所有分支信息到本地

远程新分支 → 在本地创建（local: false, remote: true）
本地已有的远程分支 → 更新 remote 标记为 true
纯本地分支 → 不受影响

#### Returns

`Promise`&lt;[`SyncBranchesResult`](/api/rx-plugin-sync/interfaces/SyncBranchesResult.md)&gt;

同步结果

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
const result = await rx.syncManager.syncBranches();
console.log(`新增 ${result.created}，更新 ${result.updated}`);
```

---

### syncRepository() \{#syncrepository\}

```ts
syncRepository(
   namespace,
   entity,
   options?
): Promise<SyncRepositoryResult>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:495](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L495)

同步指定 Repository（先 pull 再 push）

将单个 Repository 的 pull 和 push 合并为一次操作，保证正确的执行顺序。
推荐在需要确保特定实体类型数据一致性时使用。

#### Parameters

| Parameter   | Type                    | Description                       |
| ----------- | ----------------------- | --------------------------------- |
| `namespace` | `string`                | 实体命名空间（如 "public"）       |
| `entity`    | `string`                | 实体名称（如 "Todo"）             |
| `options?`  | `SyncRepositoryOptions` | 同步选项（分别配置 pull 和 push） |

#### Returns

`Promise`&lt;`SyncRepositoryResult`&gt;

同步结果（包含 pull 和 push 结果）

#### Throws

AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）

#### Example

```typescript
// 基本用法
const result = await rx.syncManager.syncRepository('public', 'Todo');
console.log(`Pulled ${result.pullResult.pulled}, Pushed ${result.pushResult.pushed}`);

// 自定义 pull 和 push 选项
const result = await rx.syncManager.syncRepository('public', 'Todo', {
  pull: { limit: 500, fetchAll: true },
  push: `{ batchSize: 100 }`
});
```

---

### verifyRemoteBackend() \{#verifyremotebackend\}

```ts
verifyRemoteBackend(): Promise<void>;
```

Defined in: [rx-plugin-sync/src/SyncManager.ts:758](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/SyncManager.ts#L758)

**`Internal`**

核对远端身份，并把还没绑定的同步记录绑到它上面

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

`RemoteBackendMismatchError` 有同步记录绑在别的远端身份上：远端被重建、
变更日志被清空或远端地址换了库。错误同时写进 `rx.syncState` 的 `lastError`，一行都不写

#### Remarks

每个与远端交换数据的入口一进门就调，物化来源也在碰远端之前调。没配远端时没有可核对的，直接返回。

进门核对一次不够：一次同步可能跑很久，远端在途中被重建，后面的往返就打在新库上。
所以拉回的每一轮（有变更时）、推送的回执在落库之前再调一次——进门那次与这一次夹住的往返
才算这个远端上的进度，对不上就停，游标与水位都不推进。
