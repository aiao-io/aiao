# CommitChangeUnitContent

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L96)

进摘要的那部分单元内容——恰好是 `CommitChangeSet` 持久化的九列。

## Remarks

单列成型是为了让 computeChangeUnitFingerprint 的形参说清楚「哪些字段进摘要」。
往这个接口上加字段 = 改变全库已有指纹的口径，**必须**同时换 `UNIT_DOMAIN` 的版本号。

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L104)

实体名

---

### entityId \{#entityid\}

```ts
readonly entityId: string;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L106)

实体主键

---

### inversePatch \{#inversepatch\}

```ts
readonly inversePatch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L112)

反向字段变更包，用于恢复；NEW 无反向内容时为 `null`

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L102)

实体命名空间

---

### operation \{#operation\}

```ts
readonly operation: CommitChangeUnitOperation;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L108)

操作类型

---

### origin \{#origin\}

```ts
readonly origin: CommitChangeUnitOrigin;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L114)

变更来源；远端同步产生的未提交变化是 `remote_sync`

---

### patch \{#patch\}

```ts
readonly patch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L110)

正向字段变更包；DELETE 无正向内容时为 `null`

---

### transactionId \{#transactionid\}

```ts
readonly transactionId: string | null;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L100)

所属事务 id；非事务写入为 `null`

---

### unitId \{#unitid\}

```ts
readonly unitId: string;
```

Defined in: [rx-plugin-working-tree/src/commit/change-unit.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/change-unit.ts#L98)

单元 id；完整事务的多行共享同一个值——拆散它等于把原子写入拆成多笔独立变更
