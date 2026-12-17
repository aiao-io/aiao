# WorktreeTableSetHooks

Defined in: [rx/src/rx-plugin.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L14)

插件对可写检出位那套表的贡献（US-314 B2.5）。

## Remarks

插件在业务表上建了附属对象（全文索引这类）时，每套可写检出位的影子表也要有一份，否则挂上检出位就查不到。
由建表集的一方经 [AiaoRx.notifyWorktreeTableSetCreated](/api/rx/classes/AiaoRx.md#notifyworktreetablesetcreated) 在同一笔事务里调。

## Methods

### created() \{#created\}

```ts
created(executor, tableSet): Promise<void>;
```

Defined in: [rx/src/rx-plugin.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L21)

一套可写检出位的表刚建好、播完种，还在建它的那笔事务里。

#### Parameters

| Parameter  | Type                                                               | Description                                                                          |
| ---------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 建表的那笔事务；在它上面建附属对象，抛错整笔回滚                                     |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)          | 刚建好的那套表。执行器的 `tableSet` 是发起事务的实例挂的那套（通常是主表集），不是它 |

#### Returns

`Promise`&lt;`void`&gt;

---

### fingerprint() \{#fingerprint\}

```ts
fingerprint(tableSet): string;
```

Defined in: [rx/src/rx-plugin.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L32)

本插件在这套表上建的附属对象长什么样（US-314 B2.6），并进检出位的指纹。

#### Parameters

| Parameter  | Type                                                      | Description                    |
| ---------- | --------------------------------------------------------- | ------------------------------ |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md) | 那套表；只看它的成员，不看后缀 |

#### Returns

`string`

任意字符串：附属对象的形状变了它就得变（全文索引的分词版本、建了索引的实体与字段这类）

#### Remarks

检出位挂上时指纹不符就整套重建，[WorktreeTableSetHooks.created](#created) 随之重跑。只依赖配置，不依赖库里的状态。
