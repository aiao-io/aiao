# BulkWriteGateRequest

Defined in: [rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts#L43)

一次批量写的判定输入

## Remarks

**没有批量大小。** 一旦判定开始看行数，「先发一条空批探路」就成了合法用法；而六个后端对空批在
哪一步短路并不一致，同一段调用代码会因后端而异地被拦或被放过。

也**没有列集**：这两个方法的入参是整行，对版本化实体一律落第 4 步。

## Properties

### capabilityEnabled \{#capabilityenabled\}

```ts
readonly capabilityEnabled: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts#L54)

这个数据库启用提交能力了吗

---

### entityName \{#entityname\}

```ts
readonly entityName: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts#L45)

被写的实体名；出现在拒绝信息里

---

### operation \{#operation\}

```ts
readonly operation: InterceptedBulkWrite;
```

Defined in: [rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts#L48)

调的是哪个方法

---

### targetClass \{#targetclass\}

```ts
readonly targetClass: "system" | "versioned" | "untracked";
```

Defined in: [rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts#L51)

该实体所属的表类别
