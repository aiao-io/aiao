# ShellCommand

Defined in: [rx-admin/src/shell/types.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L79)

注册到命令面板的命令。

## Properties

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-admin/src/shell/types.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L81)

唯一标识。

---

### keywords? \{#keywords\}

```ts
readonly keywords?: readonly string[];
```

Defined in: [rx-admin/src/shell/types.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L85)

额外检索词。

---

### label \{#label\}

```ts
readonly label: string;
```

Defined in: [rx-admin/src/shell/types.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L83)

显示文本。

---

### run \{#run\}

```ts
readonly run: () => void | Promise<void>;
```

Defined in: [rx-admin/src/shell/types.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L87)

执行。

#### Returns

`void` \| `Promise`&lt;`void`&gt;
