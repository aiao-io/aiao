# RowCapabilities

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:47

一行能不能编辑、能不能删除，不能时的原因

## Properties

### canDelete \{#candelete\}

```ts
readonly canDelete: boolean;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:51

这一行可删除

---

### canEdit \{#canedit\}

```ts
readonly canEdit: boolean;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:49

这一行可编辑；否则行只读、详情以查看模式打开

---

### deleteReason? \{#deletereason\}

```ts
readonly deleteReason?: CapabilityDeniedReason;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:55

不可删除的原因；可删除时没有

---

### editReason? \{#editreason\}

```ts
readonly editReason?: CapabilityDeniedReason;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:53

不可编辑的原因；可编辑时没有
