# Worktree

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L65)

检出位的登记行。

## Remarks

不声明任何关系：分支或提交被删时，只读检出位仍是一份建立时刻的快照，不该被外键级联带走；
可写检出位丢了持有的分支就挂不上了，由 `prune()` 回收，也不靠外键。

## Constructors

### Constructor

```ts
new Worktree(): Worktree;
```

#### Returns

`Worktree`

## Properties

### branchId \{#branchid\}

```ts
branchId: string;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L76)

分支视图是目标分支；提交视图是提交所在的分支

---

### commitId \{#commitid\}

```ts
commitId: string | null;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L79)

提交视图的提交 id；分支视图为 `null`

---

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L109)

登记时间

---

### dbName \{#dbname\}

```ts
dbName: string | null;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L91)

快照库的逻辑库名（交给快照实例的 `dbName`），回收时按它找库；可写检出位没有快照库，为 `null`

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L67)

检出位 id

---

### kind \{#kind\}

```ts
kind: WorktreeKind;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L73)

HEAD 的种类

---

### lastAccessedAt \{#lastaccessedat\}

```ts
lastAccessedAt: Date;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L112)

最后一次打开或刷新的时间

---

### mode \{#mode\}

```ts
mode: WorktreeMode;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L70)

只读还是可写

---

### name \{#name\}

```ts
name: string | null;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L97)

名字（GitHub Desktop 的 Worktree name）；只读检出位为 `null`

---

### owner \{#owner\}

```ts
owner: WorktreeOwner;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L100)

归属

---

### schemaFingerprint \{#schemafingerprint\}

```ts
schemaFingerprint: string;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L106)

复制的实体（可写检出位是那套表的成员）的结构指纹；应用的实体结构变了，持久的检出位就不能再直接打开

---

### sourceBranchId \{#sourcebranchid\}

```ts
sourceBranchId: string | null;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L82)

建快照（可写检出位是播种）时主库的 active 分支；建完之前为 `null`

---

### sourceChangeId \{#sourcechangeid\}

```ts
sourceChangeId: number | null;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L85)

建快照（播种）时 active 分支停在哪条变更上；没有自有变更或建完之前为 `null`

---

### state \{#state\}

```ts
state: WorktreeState;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L103)

是否已建完

---

### tableSetSuffix \{#tablesetsuffix\}

```ts
tableSetSuffix: string | null;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L94)

可写检出位那套影子表的后缀（持有键由它推出）；只读检出位为 `null`

---

### targetChangeId \{#targetchangeid\}

```ts
targetChangeId: number | null;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree.entity.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree.entity.ts#L88)

快照（播种）停在目标分支的哪条变更上；没有自有变更或建完之前为 `null`
