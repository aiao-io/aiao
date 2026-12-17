# DevToolsAuthorizationInput

Defined in: [rx-devtools/src/v2/authorization.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L105)

一次操作授权的输入；三项配置全部来自本地，`domain` / `operation` 来自 wire。

## Properties

### capability \{#capability\}

```ts
readonly capability: DevToolsCapability;
```

Defined in: [rx-devtools/src/v2/authorization.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L107)

本地配置的档位。

---

### descriptors \{#descriptors\}

```ts
readonly descriptors: readonly DevToolsProviderDescriptor[];
```

Defined in: [rx-devtools/src/v2/authorization.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L111)

本 session 存在的 provider 声明。

---

### domain \{#domain\}

```ts
readonly domain: "database" | "files" | "settings";
```

Defined in: [rx-devtools/src/v2/authorization.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L113)

请求的领域。

---

### mutationPolicy \{#mutationpolicy\}

```ts
readonly mutationPolicy: DevToolsMutationPolicy;
```

Defined in: [rx-devtools/src/v2/authorization.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L109)

本地配置的写入开关。

---

### operation \{#operation\}

```ts
readonly operation: string;
```

Defined in: [rx-devtools/src/v2/authorization.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L115)

请求的操作名；wire 上可能是任意字符串。
