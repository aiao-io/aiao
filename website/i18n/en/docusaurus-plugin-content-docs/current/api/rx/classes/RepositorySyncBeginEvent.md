# RepositorySyncBeginEvent

Defined in: [rx/src/rx-events.ts:573](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L573)

Repository 同步开始事件

当开始执行 pullRepository(), pushRepository() 或 syncRepository() 时触发

## Constructors

### Constructor

```ts
new RepositorySyncBeginEvent(
   direction,
   namespace,
   entity,
   includeRelated
): RepositorySyncBeginEvent;
```

Defined in: [rx/src/rx-events.ts:576](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L576)

#### Parameters

| Parameter        | Type                                                                         | Description      |
| ---------------- | ---------------------------------------------------------------------------- | ---------------- |
| `direction`      | [`RepositorySyncDirection`](/api/rx/type-aliases/RepositorySyncDirection.md) | 同步方向         |
| `namespace`      | `string`                                                                     | 命名空间         |
| `entity`         | `string`                                                                     | 实体名称         |
| `includeRelated` | `boolean`                                                                    | 是否包含关联实体 |

#### Returns

`RepositorySyncBeginEvent`

## Properties

### direction \{#direction\}

```ts
readonly direction: RepositorySyncDirection;
```

Defined in: [rx/src/rx-events.ts:578](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L578)

同步方向

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/rx-events.ts:582](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L582)

实体名称

---

### includeRelated \{#includerelated\}

```ts
readonly includeRelated: boolean;
```

Defined in: [rx/src/rx-events.ts:584](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L584)

是否包含关联实体

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx/src/rx-events.ts:580](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L580)

命名空间

---

### type \{#type\}

```ts
readonly type: "REPOSITORY_SYNC_BEGIN" = REPOSITORY_SYNC_BEGIN_EVENT;
```

Defined in: [rx/src/rx-events.ts:574](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L574)
