# CommitExchangeRecord

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L38)

一个提交的交换记录：导入的入参、导出的产物（US-319）。

## Remarks

字段与 `Commit` 实体的列一一对应，少两列：`operationId`（本地幂等键，每台设备各自派生）与 `changeSetCount`
（就是 `units.length`，单列一份只会多一处可以对不上的地方）。`id` 改叫 `commitId`、`author` 改叫 `authorId`，
与 `CommitLogEntry` 同名。

## Properties

### authorId \{#authorid\}

```ts
readonly authorId: string | null;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L62)

作者；普通与合并提交必填（trim 后非空），两种系统根节点为 `null`

---

### commitId \{#commitid\}

```ts
readonly commitId: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L40)

提交 id；导入后原样作为本地 id

---

### contentFingerprint \{#contentfingerprint\}

```ts
readonly contentFingerprint: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L74)

64 位小写 hex 的内容指纹；导入时按 [CommitExchangeRecord.units](#units) 等字段复算核对

---

### createdAt \{#createdat\}

```ts
readonly createdAt: Date;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L71)

创建时间

#### Remarks

**不进内容指纹，也不参与「同一个 id 是不是同一个提交」的判定。** 本地已有这个 id 且指纹相同时，导入保留本地那一份时间
——历史不改写；服务端应原样保存客户端上传的时间，否则同一个提交在各台设备上的时间会不一样（只是不一样，不会被判成冲突）。

---

### kind \{#kind\}

```ts
readonly kind: CommitKind;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L51)

提交种类；`merge` 只能经导入写下

---

### message \{#message\}

```ts
readonly message: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L59)

提交消息，原样保存，不 trim

#### Remarks

参与内容指纹：改一个字节指纹就对不上。普通与合并提交要求 trim 后非空；系统根节点是写下它的那台设备的固定文案。

---

### parentIds \{#parentids\}

```ts
readonly parentIds: readonly string[];
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L48)

全部父，有序：第 0 个是第一父，ChangeSet 就是相对它的增量

#### Remarks

根提交为 `[]`；`normal` 至多一个；`merge` 两个及以上且互不相同；两种系统根节点恒为 `[]`。

---

### units \{#units\}

```ts
readonly units: readonly CommitChangeUnitContent[];
```

Defined in: [rx-plugin-working-tree/src/commit/commit-exchange.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-exchange.ts#L83)

全部变更单元，按 `sequence` 升序，**落库形态**

#### Remarks

每个值都必须是 JSON 值（字符串、有限数、布尔、`null`、数组、普通对象）——把记录 `JSON.stringify` 再 `JSON.parse`
一遍得到的仍是同一条记录，指纹也不变。普通提交至少一个；合并提交可以为空；系统根节点恒为空。
