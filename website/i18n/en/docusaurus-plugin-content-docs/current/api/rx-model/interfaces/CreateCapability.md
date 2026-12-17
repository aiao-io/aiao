# CreateCapability

Defined in: [rx-model/src/entity-capabilities.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L85)

一条待建的行能不能新建，不能时的原因

## Properties

### canCreate \{#cancreate\}

```ts
readonly canCreate: boolean;
```

Defined in: [rx-model/src/entity-capabilities.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L87)

这一行可新建

---

### createReason? \{#createreason\}

```ts
readonly createReason?: CapabilityDeniedReason;
```

Defined in: [rx-model/src/entity-capabilities.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L89)

不可新建的原因；可新建时没有
