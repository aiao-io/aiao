# EntityWriteConflictView

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:35

冲突区的整体呈现

## Properties

### canSave \{#cansave\}

```ts
readonly canSave: boolean;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:45

全部选定后才能保存

---

### fields \{#fields\}

```ts
readonly fields: readonly EntityWriteConflictField[];
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:39

冲突字段，按库返回的顺序

---

### firstPendingField \{#firstpendingfield\}

```ts
readonly firstPendingField: string | null;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:47

第一个待选字段；全部选定后为 `null`。冲突区出现时焦点移到这里

---

### labels \{#labels\}

```ts
readonly labels: object;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:49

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

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:41

还没选定的字段数

---

### pendingMessage \{#pendingmessage\}

```ts
readonly pendingMessage: string;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:43

「还有 N 个字段待选」；全部选定后为空串

---

### title \{#title\}

```ts
readonly title: string;
```

Defined in: packages/rx-model/dist/entity-detail/write-conflict.d.ts:37

冲突区标题
