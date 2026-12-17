# RawWritePrimitives

Defined in: [rx/src/capture/capture-interceptor.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L75)

未经拦截的五个写原语

## Remarks

安装时原样留存，供两类调用方使用：**引导期**（`bootstrapTransaction` —— 建表与迁移不属于
任何用户变更，捕获它们会在工作树里凭空长出整库的行），以及**捕获运行时自己**
（钩子要在原语外面加一层，必须能拿到不含自己的那一层，否则递归）。

这里的五个函数都**绑死在安装宿主上**。需要按调用宿主重新绑定的那一个（`mergeChanges`）由
[MergeChangesNext](/api/rx/type-aliases/MergeChangesNext.md) 单独提供，不走这里。

## Methods

### deleteByIds() \{#deletebyids\}

```ts
deleteByIds(entityName, ids): Observable<void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L93)

未拦截的 `deleteByIds`

#### Parameters

| Parameter    | Type       |
| ------------ | ---------- |
| `entityName` | `string`   |
| `ids`        | `string`[] |

#### Returns

`Observable`&lt;`void`&gt;

---

### mergeChanges() \{#mergechanges\}

```ts
mergeChanges(
   actions,
   localChanges?,
   disableTriggers?
): Promise<number | void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L80)

未拦截的本地 `mergeChanges` 重载

#### Parameters

| Parameter          | Type                                                                      |
| ------------------ | ------------------------------------------------------------------------- |
| `actions`          | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)      |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[] |
| `disableTriggers?` | `boolean`                                                                 |

#### Returns

`Promise`&lt;`number` \| `void`&gt;

---

### switchBranch() \{#switchbranch\}

```ts
switchBranch(options): Promise<void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L87)

未拦截的 `switchBranch`

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `options` | [`SwitchBranchOptions`](/api/rx/interfaces/SwitchBranchOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### transaction() \{#transaction\}

```ts
transaction(fun, transactionLog?): Promise<unknown>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L77)

未拦截的 [AiaoRxAdapterLocalBase.transaction](/api/rx/classes/AiaoRxAdapterLocalBase.md#transaction)

#### Parameters

| Parameter         | Type                                                       |
| ----------------- | ---------------------------------------------------------- |
| `fun`             | [`TransactionFun`](/api/rx/type-aliases/TransactionFun.md) |
| `transactionLog?` | `boolean`                                                  |

#### Returns

`Promise`&lt;`unknown`&gt;

---

### upsertMany() \{#upsertmany\}

```ts
upsertMany<T>(entityName, data): Observable<void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L90)

未拦截的 `upsertMany`

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `entityName` | `string` |
| `data`       | `T`[]    |

#### Returns

`Observable`&lt;`void`&gt;
