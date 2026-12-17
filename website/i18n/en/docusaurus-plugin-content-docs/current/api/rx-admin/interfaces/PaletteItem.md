# PaletteItem

Defined in: [rx-admin/src/palette/controller.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L8)

命令面板里的一条可执行项。

## Properties

### icon? \{#icon\}

```ts
readonly icon?: unknown;
```

Defined in: [rx-admin/src/palette/controller.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L18)

图标，类型由三端绑定决定。

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-admin/src/palette/controller.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L10)

唯一标识，用于记录最近使用。

---

### keywords? \{#keywords\}

```ts
readonly keywords?: readonly string[];
```

Defined in: [rx-admin/src/palette/controller.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L16)

额外检索词。

---

### label \{#label\}

```ts
readonly label: string;
```

Defined in: [rx-admin/src/palette/controller.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L12)

主文本。

---

### run \{#run\}

```ts
readonly run: () => void | Promise<void>;
```

Defined in: [rx-admin/src/palette/controller.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L20)

选中后执行。

#### Returns

`void` \| `Promise`&lt;`void`&gt;

---

### sublabel? \{#sublabel\}

```ts
readonly sublabel?: string;
```

Defined in: [rx-admin/src/palette/controller.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L14)

次要文本（所属分组、路径）。
