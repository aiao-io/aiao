# EntityWriteConflictView

Defined in: [rx-model/src/entity-detail/write-conflict.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L70)

冲突区的整体呈现

## Properties

### canSave \{#cansave\}

```ts
readonly canSave: boolean;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L84)

全部选定后才能保存

---

### fields \{#fields\}

```ts
readonly fields: readonly EntityWriteConflictField[];
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L75)

冲突字段，按库返回的顺序

---

### firstPendingField \{#firstpendingfield\}

```ts
readonly firstPendingField: string | null;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L87)

第一个待选字段；全部选定后为 `null`。冲突区出现时焦点移到这里

---

### labels \{#labels\}

```ts
readonly labels: object;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L90)

各项标签

#### current

```ts
readonly current: string;
```

#### keepCurrent

```ts
readonly keepCurrent: string;
```

#### mine

```ts
readonly mine: string;
```

#### original

```ts
readonly original: string;
```

#### useMine

```ts
readonly useMine: string;
```

---

### pendingCount \{#pendingcount\}

```ts
readonly pendingCount: number;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L78)

还没选定的字段数

---

### pendingMessage \{#pendingmessage\}

```ts
readonly pendingMessage: string;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L81)

「还有 N 个字段待选」；全部选定后为空串

---

### title \{#title\}

```ts
readonly title: string;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L72)

冲突区标题
