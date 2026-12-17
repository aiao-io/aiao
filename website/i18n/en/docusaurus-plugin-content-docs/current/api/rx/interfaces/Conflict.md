# Conflict

Defined in: [rx/src/sync-contract/conflict.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/conflict.ts#L8)

冲突信息

当本地未同步的变更与远程变更针对同一实体时产生冲突

## Properties

### base? \{#base\}

```ts
base?: Record<string, unknown>;
```

Defined in: [rx/src/sync-contract/conflict.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/conflict.ts#L27)

共同祖先数据（用于三方合并，可选）

---

### entityKey \{#entitykey\}

```ts
entityKey: string;
```

Defined in: [rx/src/sync-contract/conflict.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/conflict.ts#L12)

实体键：`${namespace}:${entity}:${entityId}`

---

### local \{#local\}

```ts
local: IAiaoRxChange;
```

Defined in: [rx/src/sync-contract/conflict.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/conflict.ts#L17)

本地变更

---

### remote \{#remote\}

```ts
remote: IAiaoRxChange;
```

Defined in: [rx/src/sync-contract/conflict.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/conflict.ts#L22)

远程变更
