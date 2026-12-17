# EntityDetailSnapshot

Defined in: [rx-model/src/entity-detail/headless.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L11)

详情页模式、Tab、表单草稿和保存生命周期快照。

## Properties

### activeTab \{#activetab\}

```ts
readonly activeTab: string;
```

Defined in: [rx-model/src/entity-detail/headless.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L13)

---

### error \{#error\}

```ts
readonly error: unknown;
```

Defined in: [rx-model/src/entity-detail/headless.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L18)

---

### form \{#form\}

```ts
readonly form: EntityFormSnapshot;
```

Defined in: [rx-model/src/entity-detail/headless.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L16)

同一详情草稿的表单快照。

---

### mode \{#mode\}

```ts
readonly mode: "create" | "view" | "edit";
```

Defined in: [rx-model/src/entity-detail/headless.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L12)

---

### open \{#open\}

```ts
readonly open: boolean;
```

Defined in: [rx-model/src/entity-detail/headless.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L19)

---

### saving \{#saving\}

```ts
readonly saving: boolean;
```

Defined in: [rx-model/src/entity-detail/headless.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L17)

---

### tabs \{#tabs\}

```ts
readonly tabs: readonly DetailTab[];
```

Defined in: [rx-model/src/entity-detail/headless.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/headless.ts#L14)
