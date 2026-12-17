# WorkingTreeCapturePort

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:320](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L320)

捕获所需的持久化操作

## Remarks

端口是**注入**的：捕获自己不开事务、不选适配器，它只在调用方给的那个事务上下文里按顺序发这
几笔。真实事务的原子性由适配器保证（conformance 套件在 6 个后端上核验），本模块负责的是
**顺序、条件与副作用范围**。

实现方在构造时就绑定到当前分支，所以方法签名里没有 `branch`——
[captureCrudWrite](/api/rx-plugin-working-tree/functions/captureCrudWrite.md) 会先校验 token，确认这条分支正是调用方以为的那条。

## Methods

### bumpWorkingTreeRevision() \{#bumpworkingtreerevision\}

```ts
bumpWorkingTreeRevision(entryCountDelta): Promise<number>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:354](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L354)

递增 `workingTreeRevision`，并把 `entryCount` 加上增量

#### Parameters

| Parameter         | Type     | Description              |
| ----------------- | -------- | ------------------------ |
| `entryCountDelta` | `number` | 本次折叠给出的条目数变化 |

#### Returns

`Promise`&lt;`number`&gt;

递增之后的 `workingTreeRevision`

---

### persistEntry() \{#persistentry\}

```ts
persistEntry(row, entryCountDelta): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:346](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L346)

落盘折叠结果

#### Parameters

| Parameter         | Type                                                                                                  | Description                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `row`             | [`WorkingTreeEntryRow`](/api/rx-plugin-working-tree/interfaces/WorkingTreeEntryRow.md) \| `undefined` | 折叠后的行；`undefined` 表示**删除**该实体的单元（净无变化） |
| `entryCountDelta` | `number`                                                                                              | 与 `row` 同来自一次折叠，原样转交                            |

#### Returns

`Promise`&lt;`void`&gt;

---

### readActiveBranchToken() \{#readactivebranchtoken\}

```ts
readActiveBranchToken(): Promise<ActiveBranchToken>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:330](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L330)

读取库里当前持久化的 active 分支 token

#### Returns

`Promise`&lt;[`ActiveBranchToken`](/api/rx-plugin-working-tree/interfaces/ActiveBranchToken.md)&gt;

当前的分支身份

#### Remarks

必须读**持久化**状态。`BroadcastChannel` 或内存里的副本都不跨进程重启，
而这条校验要拦的恰恰是「另一个 realm 在期间切过分支」。

---

### readEntry() \{#readentry\}

```ts
readEntry(key): Promise<WorkingTreeEntryRow | undefined>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:338](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L338)

读取该实体已有的未提交单元

#### Parameters

| Parameter | Type                                                                                   | Description    |
| --------- | -------------------------------------------------------------------------------------- | -------------- |
| `key`     | [`WorkingTreeEntryKey`](/api/rx-plugin-working-tree/interfaces/WorkingTreeEntryKey.md) | 实体身份三元组 |

#### Returns

`Promise`&lt;[`WorkingTreeEntryRow`](/api/rx-plugin-working-tree/interfaces/WorkingTreeEntryRow.md) \| `undefined`&gt;

已有单元；没有则为 `undefined`
