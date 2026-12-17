# AiaoRxSyncInitData

Defined in: [rx/src/system/types.ts:507](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L507)

初始化数据

## Properties

### createdAt? \{#createdat\}

```ts
createdAt?: Date | null;
```

Defined in: [rx/src/system/types.ts:549](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L549)

创建时间

#### Default

```ts
new Date();
```

---

### enabled? \{#enabled\}

```ts
enabled?: boolean;
```

Defined in: [rx/src/system/types.ts:544](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L544)

是否启用

---

### entity? \{#entity\}

```ts
entity?: string;
```

Defined in: [rx/src/system/types.ts:519](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L519)

实体

---

### id? \{#id\}

```ts
id?: string;
```

Defined in: [rx/src/system/types.ts:511](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L511)

id

---

### lastPulledAt? \{#lastpulledat\}

```ts
lastPulledAt?: Date | null;
```

Defined in: [rx/src/system/types.ts:536](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L536)

最后拉取时间

---

### lastPullRemoteChangeId? \{#lastpullremotechangeid\}

```ts
lastPullRemoteChangeId?: number | null;
```

Defined in: [rx/src/system/types.ts:540](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L540)

最后拉取的远程变更 ID

---

### lastPushedAt? \{#lastpushedat\}

```ts
lastPushedAt?: Date | null;
```

Defined in: [rx/src/system/types.ts:532](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L532)

最后推送时间

---

### lastPushedChangeId? \{#lastpushedchangeid\}

```ts
lastPushedChangeId?: number | null;
```

Defined in: [rx/src/system/types.ts:528](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L528)

最后推送的变更 ID

---

### namespace? \{#namespace\}

```ts
namespace?: string;
```

Defined in: [rx/src/system/types.ts:515](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L515)

命名空间

---

### syncType? \{#synctype\}

```ts
syncType?: "local" | "remote" | "filter" | "full" | "querycache" | "none";
```

Defined in: [rx/src/system/types.ts:524](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L524)

同步类型

#### Default

```ts
'none';
```

---

### updatedAt? \{#updatedat\}

```ts
updatedAt?: Date | null;
```

Defined in: [rx/src/system/types.ts:554](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/types.ts#L554)

更新时间

#### Default

```ts
new Date();
```
