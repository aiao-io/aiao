# CreateCapability

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:58

一条待建的行能不能新建，不能时的原因

## Properties

### canCreate \{#cancreate\}

```ts
readonly canCreate: boolean;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:60

这一行可新建

---

### createReason? \{#createreason\}

```ts
readonly createReason?: CapabilityDeniedReason;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:62

不可新建的原因；可新建时没有
