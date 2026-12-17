# VersionManager

Defined in: [rx-plugin-history/src/VersionManager.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L81)

版本管理器

负责管理数据库的分支、撤销/重做与版本历史：

- 分支管理（创建、删除、切换、合并），以及不切换就对比两条分支、预览一次合并
- 撤销/重做操作（数据库级别）
- Redo 栈的自动失效（当有新操作时）

## Remarks

推拉同步**不在**这里。US-025 阶段 D 之后它住在 `@aiao/rx-plugin-sync` 的
`SyncManager` 上，两边只经 [VersionManager.syncBridge](#syncbridge) 这一张窄接口相遇。

## Properties

### pushInFlight \{#pushinflight\}

```ts
readonly pushInFlight: PushInFlightRegistry;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L106)

**`Internal`**

「哪些变更此刻正在飞往远端」的登记处。

#### Remarks

push 与 undo 唯一的会合点。push 在远端往返之前认领区间，undo 把认领区间当成已推 ——
没有它，往返窗口内的一次撤销会造成本地与远端永久分叉，见 [PushInFlightRegistry](/api/rx-plugin-history/classes/PushInFlightRegistry.md)。

挂在 `VersionManager` 上是因为两边都只经它相遇：`pushRepository(vm, …)` 直接拿到它，
`HistoryManager` 经 `rx.versionManager` 拿到它。生命周期跟随实例，不跨实例共享。

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L178)

宿主实例

---

### syncBridge \{#syncbridge\}

```ts
readonly syncBridge: SyncHistoryBridge;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L117)

**`Internal`**

交给同步插件的那一小块历史能力。

#### Remarks

传闭包而不是 `this.historyManager`：`init()` 会在断连重连后重建管理器，
桥必须每次现取，见 createSyncHistoryBridge。

## Accessors

### pullableCount$ \{#pullablecount\}

#### Get Signature

```ts
get pullableCount$(): Observable<number>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L166)

远程待 pull 的变更数量流

通过监听远程事件（INSERT/UPDATE/DELETE）累计：

- 收到远程变更事件时计数+1
- pull 完成后计数重置为 0

用于 UI 显示"有 N 条远程更新可拉取"

##### Returns

`Observable`&lt;`number`&gt;

---

### pushableCount$ \{#pushablecount\}

#### Get Signature

```ts
get pushableCount$(): Observable<number>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L127)

可 push 的记录数量流

实时追踪本地未推送的有效变更，按记录数计：同一事务的变更算一条（一次 `saveMany()` 批量添加 10 条是 1），
不在事务里的变更各算一条，与操作历史的条数一致：

- 排除已撤销的变更（revertChangeId != null）
- 排除从远程 pull 来的变更（remoteId != null）

##### Returns

`Observable`&lt;`number`&gt;

---

### pushableHistories$ \{#pushablehistories\}

#### Get Signature

```ts
get pushableHistories$(): Observable<HistoryItem[]>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L153)

待推送清单流（US-317）

推送会推的本机修改，按 [VersionManager.pushableCount$](#pushablecount) 同一口径成项：一个事务一项、不在事务里的变更各一项，
最新在前；每项的 `changes` 带着各自的 `patch` / `inversePatch`，可以直接画出改之前与改之后。
每次写入、撤销、重做、推送或拉取稳定之后，清单长度等于待推数。

##### Remarks

与会话内的 `history().histories$` 不同：上次打开时没推的修改也在这里，只存本地（没有推送资格）的实体不在这里。
只在有人订阅时查询。

每次重查都是全量、不分页：清单长度要等于待推数，截断就对不上。代价随待推积压增长——离线攒了大量修改时，
每次写入之后都要把全部待推变更连同 `patch` / `inversePatch` 读一遍。只在真要展示清单时订阅，只要数字用
[VersionManager.pushableCount$](#pushablecount)。

##### Example

```ts
rx.versionManager.pushableHistories$.subscribe(items => {
  outgoing.textContent = `推送会带上 ${items.length} 项修改`;
});
```

##### Returns

`Observable`&lt;[`HistoryItem`](/api/rx/interfaces/HistoryItem.md)[]&gt;

## Methods

### compareBranches() \{#comparebranches\}

```ts
compareBranches(fromBranchId, toBranchId): Promise<BranchComparison>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:526](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L526)

对比两条分支当前状态的实体差异，不切换 active 分支、不写库。

#### Parameters

| Parameter      | Type     | Description |
| -------------- | -------- | ----------- |
| `fromBranchId` | `string` | 起点分支    |
| `toBranchId`   | `string` | 终点分支    |

#### Returns

`Promise`&lt;[`BranchComparison`](/api/rx-plugin-history/interfaces/BranchComparison.md)&gt;

有差异的实体；两侧一样（含同一条分支）时 `entries` 为空数组

#### Throws

AiaoRxError 任一分支不存在时

#### Remarks

条目的 `patch` 是终点上的值、`inversePatch` 是起点上的值，与工作树 `diff()` 同一个语义。
取值原样来自变更日志，不解码；`remoteId` 与审计时间这类簿记字段（`ENTITY_BOOKKEEPING_FIELDS`）不算差异。

挂在可写检出位上只对比这套表的成员，与 [previewMerge](#previewmerge) 同一口径：不进影子表集的实体（QueryCache 同步的实体）
在检出位里切分支时不动，列出它们就与切过去读到的对不上。

#### Example

```ts
// feature 相对当前分支 main 改了什么
const { entries } = await rx.versionManager.compareBranches('main', 'feature');
for (const entry of entries) console.log(entry.operation, entry.entity, entry.entityId, entry.patch);
```

---

### createBranch() \{#createbranch\}

```ts
createBranch(branchId, fromChangeId?): Promise<AiaoRxBranch>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:314](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L314)

创建新分支

#### Parameters

| Parameter       | Type     | Description                |
| --------------- | -------- | -------------------------- |
| `branchId`      | `string` | 分支 id                    |
| `fromChangeId?` | `number` | 从哪个 changeId 创建新分支 |

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:283](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L283)

摘掉全部事件监听与订阅，并销毁 HistoryManager。

#### Returns

`void`

#### Remarks

幂等。事务深度与代次一并清零：拆卸可能发生在事务中途，留着计数会让下一个纪元
以为自己开局就在一笔未结的事务里。

---

### getCurrentBranch() \{#getcurrentbranch\}

```ts
getCurrentBranch(): Promise<AiaoRxBranch>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:653](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L653)

取当前分支；没有激活分支时激活（或新建）`main`。

#### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

#### Remarks

分两段是有意的：

- **热路径**（已有激活分支）不开事务。同步插件的远端事件链路里每条事件都要调它
  （`sync-listeners` 的 `filterByBranch`），把整段包进事务能修好并发，
  但会让每次读都去抢并发度 1 的写队列槽位。
- **冷路径**（查不到激活分支）才开事务，并在事务内**重做一遍检查**（双重检查）。
  否则两个并发调用会双双走到 `create`，第二个撞主键报错。

---

### getLocalRepositories() \{#getlocalrepositories\}

```ts
getLocalRepositories(): Promise<{
  adapter: LocalAiaoRxAdapter;
  branchRepository: LocalAiaoRxBranchRepository;
  changeRepository: LocalAiaoRxChangeRepository;
}>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:624](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L624)

取本地适配器上的系统表仓库。

#### Returns

`Promise`&lt;\{
`adapter`: [`LocalAiaoRxAdapter`](/api/rx/type-aliases/LocalAiaoRxAdapter.md);
`branchRepository`: [`LocalAiaoRxBranchRepository`](/api/rx/interfaces/LocalAiaoRxBranchRepository.md);
`changeRepository`: [`LocalAiaoRxChangeRepository`](/api/rx/interfaces/LocalAiaoRxChangeRepository.md);
\}&gt;

`branchRepository` / `changeRepository` 与它们所属的本地适配器

#### Remarks

每次都经 `localAdapter$` 重新解析，不缓存：适配器随连接纪元换，缓下来的那一份
会在重连之后指向已拆的旧实例。

---

### getRemoteRepositories() \{#getremoterepositories\}

```ts
getRemoteRepositories(): Promise<{
  adapter: RemoteAiaoRxAdapter;
  branchRepository: RemoteAiaoRxBranchRepository;
  changeRepository: RemoteAiaoRxChangeRepository;
}>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:637](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L637)

取远端适配器上的系统表仓库。

#### Returns

`Promise`&lt;\{
`adapter`: [`RemoteAiaoRxAdapter`](/api/rx/type-aliases/RemoteAiaoRxAdapter.md);
`branchRepository`: [`RemoteAiaoRxBranchRepository`](/api/rx/interfaces/RemoteAiaoRxBranchRepository.md);
`changeRepository`: [`RemoteAiaoRxChangeRepository`](/api/rx/interfaces/RemoteAiaoRxChangeRepository.md);
\}&gt;

`branchRepository` / `changeRepository` 与它们所属的远端适配器

#### Remarks

未配置远端时 `remoteAdapter$` 不发值，调用会一直挂着 —— 这是有意的：同步路径
本来就只在配了远端时才走，返回一个空壳只会把「没配远端」推迟到更深的地方才报。

---

### history() \{#history\}

```ts
history<T>(options?): HistoryScopeAPI;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:594](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L594)

获取特定作用域的历史记录 API

#### Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                                                                                                 | Description                                                                                                                                                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options?` | \| `T` \| `InstanceType`&lt;`T`&gt; \| readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[] | 作用域选项： - 不传参数 → database 作用域（整个数据库） - EntityType 类 → repository 作用域（该实体的所有记录） - EntityType 类数组 → repositories 作用域（这几个实体合起来，两端都在其中的多对多中间表一并列入，US-316） - 实体实例 → entity 作用域（该实例的历史） |

#### Returns

[`HistoryScopeAPI`](/api/rx/interfaces/HistoryScopeAPI.md)

统一的历史记录 API 接口

#### Throws

AiaoRxError 传入空数组时：空数组不是整库作用域，要整库请不带参数

#### Example

```ts
// 数据库级别
const dbHistory = versionManager.history();

// 仓库级别（所有 User 记录）
const userHistory = versionManager.history(User);

// 几个仓库合起来：跨客户与证件的事务能整条撤销，别的实体不受影响
const ordersHistory = versionManager.history([Customer, IdCard, Order]);

// 实体级别（单个用户）
const entityHistory = versionManager.history(userInstance);
```

---

### init() \{#init\}

```ts
init(): void;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:194](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L194)

挂上事务与本地写入的事件监听，开始记历史。

#### Returns

`void`

#### Remarks

与 [VersionManager.destroy](#destroy) 成对，可重入：上一轮 `destroy()` 过的
`HistoryManager` 已经拆掉了订阅，这里重建一个而不是复用 —— 复用等于把新纪元的
变更喂给一条已 complete 的流。

不发任何适配器读写，也不会把实例连起来（分支流等 `connected$` 为真才查），因此可以
（也必须）早于引导链跑：`HistoryManager` 的分支流要赶在第一条 `rx_change` 事件之前
订阅上，装晚了那一批变更就不进历史。

---

### mergeBranch() \{#mergebranch\}

```ts
mergeBranch(sourceBranchId, options?): Promise<MergeBranchResult>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:471](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L471)

合并分支

将源分支的变更合并到当前激活分支（目标分支）。

#### Parameters

| Parameter        | Type                                                             | Description |
| ---------------- | ---------------------------------------------------------------- | ----------- |
| `sourceBranchId` | `string`                                                         | 源分支 ID   |
| `options?`       | [`MergeBranchOptions`](/api/rx/interfaces/MergeBranchOptions.md) | 合并选项    |

#### Returns

`Promise`&lt;[`MergeBranchResult`](/api/rx/interfaces/MergeBranchResult.md)&gt;

合并结果

#### Remarks

支持两种策略：

- `squash`（默认）：将源分支所有变更压缩为最小操作集后一次性应用，目标分支只产生一组变更记录
- `normal`：逐条应用源分支变更，每条变更在目标分支产生独立的变更记录（保留历史细节）

合并后会清空 undo/redo 历史，因为合并操作不可逆。
可选通过 `deleteSource: true` 在合并后删除源分支。

#### Example

```typescript
// 压缩合并（默认）
const result = await rx.versionManager.mergeBranch('feature-x');
console.log(`Merged ${result.merged} changes`);

// 普通合并
const result = await rx.versionManager.mergeBranch('feature-x', {
  strategy: 'normal'
});

// 合并后删除源分支
const result = await rx.versionManager.mergeBranch('feature-x', {
  deleteSource: true
});
```

---

### previewMerge() \{#previewmerge\}

```ts
previewMerge(sourceBranchId, options?): Promise<MergePreview>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:554](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L554)

预览把一条分支合并进当前 active 分支会落什么，不写库。

#### Parameters

| Parameter        | Type                                                                              | Description                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `sourceBranchId` | `string`                                                                          | 源分支                                                                                                            |
| `options?`       | [`MergePreviewOptions`](/api/rx-plugin-history/interfaces/MergePreviewOptions.md) | 见 [MergePreviewOptions](/api/rx-plugin-history/interfaces/MergePreviewOptions.md)；按合并策略计算条目与 `merged` |

#### Returns

`Promise`&lt;[`MergePreview`](/api/rx-plugin-history/interfaces/MergePreview.md)&gt;

合并会落的实体、与随后 [mergeBranch](#mergebranch) 一致的 `merged` 计数，以及覆盖标注

#### Throws

AiaoRxError 没有 active 分支、合并进自己或源分支不存在时，与 [mergeBranch](#mergebranch) 同一句报错

#### Remarks

合并是单向覆盖：目标分支分叉以来改过的业务字段会被源分支的值盖掉，源删了的实体连同目标的修改一起没了，
目标删了的实体上的源分支更新会落空。每个条目的 `conflict` 标出这几种情形，见 [MergePreviewConflict](/api/rx-plugin-history/type-aliases/MergePreviewConflict.md)。

#### Example

```ts
const preview = await rx.versionManager.previewMerge('feature');
const overwritten = preview.entries.filter(entry => entry.conflict !== null);
if (overwritten.length === 0) await rx.versionManager.mergeBranch('feature');
```

---

### refreshChildForks() \{#refreshchildforks\}

```ts
refreshChildForks(): void;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:329](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L329)

**`Internal`**

分支拓扑变了，重查撤销 / 重做视图用的子分支分叉点（US-315）。

#### Returns

`void`

#### Remarks

本类自己的建、删、合并、切分支已经调过；给经别的路径写分支行的插件用（工作树插件的从提交建分支）。
分支表不写变更日志，活查询看不见这些写，只能显式通知。只影响视图：`undo()` / `redo()` 执行前本来就现查。

---

### removeBranch() \{#removebranch\}

```ts
removeBranch(branchId): Promise<void>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:337](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L337)

删除分支

#### Parameters

| Parameter  | Type     | Description |
| ---------- | -------- | ----------- |
| `branchId` | `string` | 分支 id     |

#### Returns

`Promise`&lt;`void`&gt;

---

### resetSessionState() \{#resetsessionstate\}

```ts
resetSessionState(): void;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:303](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L303)

作废本连接积累的历史上下文：清空全部分支的 undo 会话与待拉计数。

#### Returns

`void`

#### Remarks

供切库 / 重连这类「本地数据整体换了一份」的场景调用。清的是**全部**分支而不只是
当前分支 —— 换掉的是整个数据源，其它分支上那些 undo 条目指向的行同样已经不在了。

---

### restoreEntity() \{#restoreentity\}

```ts
restoreEntity<T>(entity, options): Promise<InstanceType<T>>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:608](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L608)

恢复被删除的实体

根据 AiaoRxChange 记录中的 inversePatch 重新插入实体，
恢复操作本身会生成新的 AiaoRxChange 记录（可被 push 到远程）。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                                                                 | Description                                                   |
| --------- | -------------------------------------------------------------------- | ------------------------------------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt;                                            | 被删除的实体实例（需要包含 metadata 信息）                    |
| `options` | [`RestoreEntityOptions`](/api/rx/interfaces/RestoreEntityOptions.md) | 恢复选项，包含 changeId（DELETE 类型的 AiaoRxChange 记录 ID） |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

恢复后的实体实例

---

### switchBranch() \{#switchbranch\}

```ts
switchBranch(branchId, preconditions?): Promise<void>;
```

Defined in: [rx-plugin-history/src/VersionManager.ts:361](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/VersionManager.ts#L361)

切换到指定分支

#### Parameters

| Parameter        | Type                                                                                         | Description                                            |
| ---------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `branchId`       | `string`                                                                                     | 目标分支 ID                                            |
| `preconditions?` | [`AiaoRxBranchSwitchPreconditions`](/api/rx/type-aliases/AiaoRxBranchSwitchPreconditions.md) | 【可选】切换前要成立的条件；不传时行为与以往逐字节一致 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

切换分支后会自动清空 redo 栈，因为 redo 历史在新分支中不再有效。
如果目标分支与当前分支相同，则直接返回，避免不必要的操作。

第二形参是**纯扩展**：既有调用点一个都不用改，不传即不表态。做成默认开启的话，
`switchBranch(id)` 会在任何有未提交改动的库上开始抛错——而历史子系统自己就在调它
（undo/redo 回放、redo 失效），那些路径上工作树恒非空，默认开启等于让 undo 在有改动时不可用。

条件由**能力插件**校验，本方法一个字段都不读：判据是
`@aiao/rx-plugin-working-tree` 贡献的那几张表，这里既不认识也不该认识它们。
反方向（本包 import 那个插件）是条依赖环，nx 的图插件会把 `run-many` 当场拒掉。
