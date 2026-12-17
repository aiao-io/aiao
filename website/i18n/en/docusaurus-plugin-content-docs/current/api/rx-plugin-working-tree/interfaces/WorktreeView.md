# WorktreeView

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L99)

一个打开着的只读检出位。

## Properties

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L101)

检出位 id，即登记行的主键

---

### owner \{#owner\}

```ts
readonly owner: WorktreeOwner;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L105)

归属

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L112)

只读实例。

#### Remarks

公开写入口抛 `AiaoRxReadOnlyError`。实体类是主实例的克隆：查询要用 [WorktreeView.entityOf](#entityof) 换过的类。

---

### target \{#target\}

```ts
readonly target: WorktreeTarget;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L103)

打开时给的 HEAD

## Methods

### close() \{#close\}

```ts
close(): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L128)

关闭只读实例、删快照库与登记行；重复调用无副作用

#### Returns

`Promise`&lt;`void`&gt;

---

### entityOf() \{#entityof\}

```ts
entityOf<T>(EntityClass): T;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L120)

主实例的实体类在只读实例上的对应类。

#### Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter     | Type | Description      |
| ------------- | ---- | ---------------- |
| `EntityClass` | `T`  | 主实例上的实体类 |

#### Returns

`T`

同命名空间、同名的克隆类

#### Throws

[WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md) `incomplete_entities`：快照里没有这个实体

---

### refresh() \{#refresh\}

```ts
refresh(): Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L126)

按主库现状重建，归属不变。

#### Returns

`Promise`&lt;`WorktreeView`&gt;

新的视图；本视图随之关闭

---

### release() \{#release\}

```ts
release(): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L135)

只关本处的只读实例、还锁，快照库与登记行留着。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

持久归属的检出位之后用 [WorktreeManager.attach](/api/rx-plugin-working-tree/classes/WorktreeManager.md#attach) 再打开；会话归属的留给 `prune()` 回收。
