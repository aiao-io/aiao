# DevToolsProviderDescriptor

Defined in: [rx-devtools/src/provider/descriptor.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L84)

provider descriptor；每个领域最多一份。

## Properties

### domain \{#domain\}

```ts
readonly domain: "database" | "files" | "settings";
```

Defined in: [rx-devtools/src/provider/descriptor.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L85)

---

### kind \{#kind\}

```ts
readonly kind: "rx" | "unavailable" | "opfs" | "native-files" | "idb" | "sqlite";
```

Defined in: [rx-devtools/src/provider/descriptor.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L88)

---

### limits \{#limits\}

```ts
readonly limits: DevToolsProviderLimits;
```

Defined in: [rx-devtools/src/provider/descriptor.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L92)

---

### operations \{#operations\}

```ts
readonly operations: readonly (
  | "inspect"
  | "query"
  | "events"
  | "get-branches"
  | "switch-branch"
  | "create-branch"
  | "delete-branch"
  | "list"
  | "download"
  | "upload"
  | "create-directory"
  | "delete"
  | "clear"
  | "export")[];
```

Defined in: [rx-devtools/src/provider/descriptor.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L90)

协议定义顺序的有序子集；`unavailable` 时必须为空。

---

### reason? \{#reason\}

```ts
readonly reason?:
  | "not_configured"
  | "permission_denied"
  | "runtime_unsupported"
  | "initialization_failed";
```

Defined in: [rx-devtools/src/provider/descriptor.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L94)

仅当 `kind === 'unavailable'` 时存在且必填。

---

### runtime \{#runtime\}

```ts
readonly runtime: "browser" | "electron" | "tauri";
```

Defined in: [rx-devtools/src/provider/descriptor.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L91)

---

### version \{#version\}

```ts
readonly version: 1;
```

Defined in: [rx-devtools/src/provider/descriptor.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L87)

descriptor schema 版本，固定为 1。
