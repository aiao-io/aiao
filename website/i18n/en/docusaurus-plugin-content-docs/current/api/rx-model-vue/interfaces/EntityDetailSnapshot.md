# EntityDetailSnapshot

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:4

详情页模式、Tab、表单草稿和保存生命周期快照。

## Properties

### activeTab \{#activetab\}

```ts
readonly activeTab: string;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:6

---

### error \{#error\}

```ts
readonly error: unknown;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:11

---

### form \{#form\}

```ts
readonly form: EntityFormSnapshot;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:9

同一详情草稿的表单快照。

---

### mode \{#mode\}

```ts
readonly mode: "view" | "edit" | "create";
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:5

---

### open \{#open\}

```ts
readonly open: boolean;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:12

---

### saving \{#saving\}

```ts
readonly saving: boolean;
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:10

---

### tabs \{#tabs\}

```ts
readonly tabs: readonly DetailTab[];
```

Defined in: packages/rx-model/dist/entity-detail/headless.d.ts:7
