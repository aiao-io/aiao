# WorkingTreeCaptureHook

Defined in: [rx/src/capture/capture-interceptor.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L125)

捕获运行时接管四个挂载点的转交口

## Remarks

每个方法都收一个 `next`——**还没被调用的**原语。于是「先判定 / 先取水位线，再执行业务写」
在类型上就是唯一写法，`gateBulkWrite` 所要求的「返回 Observable 之前同步拒绝」也才有地方
落实：[interceptBulkWrite](#interceptbulkwrite) 的返回类型是裸的 `Observable<void>`，它拿到的 `next`
可以一次都不调用。

每个方法还都收一个 `host`——本次调用的实际 `this`。挂载点装在**实例**上，而同一个实例会经
executor 门面被再次调用（`executor.mergeChanges` 就是
`adapter.mergeChanges.call(facade, …)`）；把 `host` 丢掉就等于把事务内的调用改写成事务外的
调用，后果是自锁而不是报错。

## Methods

### assertWritePreconditions() \{#assertwritepreconditions\}

```ts
assertWritePreconditions(executor, check): Promise<void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:220](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L220)

转交门 3：一次带前置条件的普通写入（US-333）

#### Parameters

| Parameter  | Type                                                                                           | Description                                              |
| ---------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)                             | 业务写所在的那个事务；核对在业务写之前、同一个事务里发生 |
| `check`    | [`WorkingTreeWritePreconditionCheck`](/api/rx/interfaces/WorkingTreeWritePreconditionCheck.md) | 预期分支与这次要写的行（含各自的基线）                   |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

预期分支对不上、或某条记录的基线之后被改过时抛出；抛出即整笔回滚，业务写一次都没发生

#### Remarks

核心只负责「在哪个事务里、什么时候调」：判据（激活行怎么读、字段怎么比）与错误类型都在能力插件。
不带前置条件的写根本不会走到这里，没有这扇门之前的写路径因此原样不变。

---

### bindMountTarget() \{#bindmounttarget\}

```ts
bindMountTarget(target, raw): void;
```

Defined in: [rx/src/capture/capture-interceptor.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L138)

认领安装宿主与它那份未拦截原语；[installWorkingTreeCapture](/api/rx/functions/installWorkingTreeCapture.md) 之后立刻调用一次

#### Parameters

| Parameter | Type                                                                                     | Description                                                  |
| --------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `target`  | [`WorkingTreeCaptureMountTarget`](/api/rx/type-aliases/WorkingTreeCaptureMountTarget.md) | 被装上挂载点的适配器实例；同时是适配器级写意图声明的作用域键 |
| `raw`     | [`RawWritePrimitives`](/api/rx/interfaces/RawWritePrimitives.md)                         | 未经拦截的五个原语                                           |

#### Returns

`void`

#### Remarks

两样东西都只有安装方知道，而两样运行时都要：`target` 是
[declareTrustedWrite](/api/rx/functions/declareTrustedWrite.md) 用的作用域身份——挂载点 2 / 3 的调用方把意图声明在适配器上，
运行时得拿同一个对象才查得到；`raw` 则是捕获自己发写的唯一安全入口，
走被拦截的那份会立刻递归回挂载点自己。

---

### gateExternalNotify() \{#gateexternalnotify\}

```ts
gateExternalNotify<T>(
   entityName,
   namespace,
   notify
): T;
```

Defined in: [rx/src/capture/capture-interceptor.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L207)

转交门 2：一次 `notifyExternalUpdate()`（写入口语义矩阵行 11）

#### Type Parameters

| Type Parameter                    | Description                      |
| --------------------------------- | -------------------------------- |
| <a id="type-parameter-t"></a> `T` | 通知体的返回类型；放行时原样透传 |

#### Parameters

| Parameter    | Type                    | Description                 |
| ------------ | ----------------------- | --------------------------- |
| `entityName` | `string`                | 被通知的实体名              |
| `namespace`  | `string` \| `undefined` | 已知时直接用；`rx` 即系统表 |
| `notify`     | () => `T`               | **还没被调用的**通知体      |

#### Returns

`T`

`notify()` 的返回值本身

#### Throws

目标是版本化业务实体时抛出；此时一条事件都不会派发

#### Remarks

与 [gateRawWrite](#gaterawwrite) 同一个理由挂在这张契约上：核心的 `notifyExternalUpdate()` 拦得住
自己，却回答不了「这个实体归哪一类」——那要问域，而域是捕获的。核心因此只交出实体身份，
把「归哪类、这一类在行 11 上是放是拒」整段留给运行时。

**门包着通知体，不是通知之后补的一句断言**：拿到的是还没被调用的回调，「先判定」于是在
类型上就是唯一写法；写成先派发再检查的话，拒绝也阻止不了事件已经发出去。

---

### gateRawWrite() \{#gaterawwrite\}

```ts
gateRawWrite<T>(sql, execute): Promise<T>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L187)

转交门 1：一条 raw 写语句（adapter-contract.md §2 的 4 步判定）

#### Type Parameters

| Type Parameter                      | Description                          |
| ----------------------------------- | ------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` | 语句执行体的返回类型；放行时原样透传 |

#### Parameters

| Parameter | Type                              | Description            |
| --------- | --------------------------------- | ---------------------- |
| `sql`     | `string`                          | 待判定的语句原文       |
| `execute` | () => `T` \| `Promise`&lt;`T`&gt; | **还没被调用的**执行体 |

#### Returns

`Promise`&lt;`T`&gt;

`execute()` 的返回值本身

#### Throws

目标落在版本化业务表且不满足任何放行条件时抛出；此时 `execute` 一次都不会被调用

#### Remarks

`rawQuery?()` 是适配器接口上的**可选方法**，核心包没法像四个挂载点那样替适配器包住它，
判定只能由各适配器自己的实现调用 [gateRawWrite](#gaterawwrite)。而那个函数在核心里只剩一句分派：
能力位为假直接放行，为真转交到这里。**判定实现一个字都不在核心**——它认的是语句词法、
表名的六种物理形态与受信意图，三样都随捕获规则变。

---

### interceptBulkWrite() \{#interceptbulkwrite\}

```ts
interceptBulkWrite(
   host,
   next,
   entityName,
   operation
): Observable<void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L165)

挂载点 4：`upsertMany` / `deleteByIds` 的门禁

#### Parameters

| Parameter    | Type                                                                   |
| ------------ | ---------------------------------------------------------------------- |
| `host`       | [`WorkingTreeWriteHost`](/api/rx/interfaces/WorkingTreeWriteHost.md)   |
| `next`       | () => `Observable`&lt;`void`&gt;                                       |
| `entityName` | `string`                                                               |
| `operation`  | [`InterceptedBulkWrite`](/api/rx/type-aliases/InterceptedBulkWrite.md) |

#### Returns

`Observable`&lt;`void`&gt;

---

### interceptMergeChanges() \{#interceptmergechanges\}

```ts
interceptMergeChanges(
   host,
   next,
   actions,
   localChanges?,
   disableTriggers?
): Promise<number | void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L149)

挂载点 2：本地 `mergeChanges`（远端同名重载不在此列，它在 `AiaoRxAdapterRemoteBase` 上）

#### Parameters

| Parameter          | Type                                                                      |
| ------------------ | ------------------------------------------------------------------------- |
| `host`             | [`WorkingTreeWriteHost`](/api/rx/interfaces/WorkingTreeWriteHost.md)      |
| `next`             | [`MergeChangesNext`](/api/rx/type-aliases/MergeChangesNext.md)            |
| `actions`          | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)      |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[] |
| `disableTriggers?` | `boolean`                                                                 |

#### Returns

`Promise`&lt;`number` \| `void`&gt;

---

### interceptSwitchBranch() \{#interceptswitchbranch\}

```ts
interceptSwitchBranch(
   host,
   next,
   options
): Promise<void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L158)

挂载点 3：分支物化 / redo 失效 / undo-redo 应用

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `host`    | [`WorkingTreeWriteHost`](/api/rx/interfaces/WorkingTreeWriteHost.md) |
| `next`    | (`options`) => `Promise`&lt;`void`&gt;                               |
| `options` | [`SwitchBranchOptions`](/api/rx/interfaces/SwitchBranchOptions.md)   |

#### Returns

`Promise`&lt;`void`&gt;

---

### interceptTransaction() \{#intercepttransaction\}

```ts
interceptTransaction(
   host,
   next,
   fun,
   transactionLog?
): Promise<unknown>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L141)

挂载点 1：整事务共享一个 `unitId` 的原子边界

#### Parameters

| Parameter         | Type                                                                 |
| ----------------- | -------------------------------------------------------------------- |
| `host`            | [`WorkingTreeWriteHost`](/api/rx/interfaces/WorkingTreeWriteHost.md) |
| `next`            | (`fun`, `transactionLog?`) => `Promise`&lt;`unknown`&gt;             |
| `fun`             | [`TransactionFun`](/api/rx/type-aliases/TransactionFun.md)           |
| `transactionLog?` | `boolean`                                                            |

#### Returns

`Promise`&lt;`unknown`&gt;
