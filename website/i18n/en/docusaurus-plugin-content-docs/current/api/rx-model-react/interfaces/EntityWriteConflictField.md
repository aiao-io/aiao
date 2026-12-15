# EntityWriteConflictField

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:16

冲突区里一个字段的呈现

## Properties

### choice \{#choice\}

```ts
readonly choice:
  | EntityWriteConflictChoice
  | null;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:28

已选定的一项；还没选为 `null`

---

### current \{#current\}

```ts
readonly current: string;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:24

库里此刻的值，已格式化

---

### displayName \{#displayname\}

```ts
readonly displayName: string;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:20

字段显示名；表单里没有这个字段时为字段名

---

### field \{#field\}

```ts
readonly field: string;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:18

字段名，与表单字段配置的 `field` 相同

---

### mine \{#mine\}

```ts
readonly mine: string;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:26

我的修改，已格式化

---

### original \{#original\}

```ts
readonly original: string;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:22

打开表单（或上次选定）时读出的值，已按字段类型格式化
