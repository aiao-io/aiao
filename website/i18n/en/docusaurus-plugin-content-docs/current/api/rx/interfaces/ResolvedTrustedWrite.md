# ResolvedTrustedWrite

Defined in: [rx/src/trusted-write/trusted-write-scope.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-scope.ts#L57)

已解析出入口的声明；[takeDeclaredWrite](/api/rx/functions/takeDeclaredWrite.md) 的返回形态。

## Extends

- [`TrustedWriteDeclaration`](/api/rx/interfaces/TrustedWriteDeclaration.md)

## Properties

### entrance \{#entrance\}

```ts
readonly entrance:
  | "unknown"
  | "crud"
  | "domain_recompute"
  | "remote_entity_apply"
  | "cleanup_expired"
  | "projection_rewrite"
  | "metadata_only_prefetch"
  | "query_cache_maintenance"
  | "raw_write"
  | "bulk_write"
  | "notify_external_update";
```

Defined in: [rx/src/trusted-write/trusted-write-scope.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-scope.ts#L59)

该登记行在写入口语义矩阵里的行

---

### file \{#file\}

```ts
readonly file: string;
```

Defined in: [rx/src/trusted-write/trusted-write-scope.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-scope.ts#L47)

调用点所在文件的**基名**

#### Remarks

不带包名也不带目录，与 [TRUSTED\_CALLSITE\_REGISTRY](/api/rx/variables/TRUSTED_CALLSITE_REGISTRY.md) 的 `file` 列同构。US-025 把 9 个
调用点从 `packages/rx/src/version/` 搬进了 `@aiao/rx-plugin-history` 与
`@aiao/rx-plugin-sync`，基名键正是为此：搬迁只换了目录，键一格都没动。

#### Inherited from

[`TrustedWriteDeclaration`](/api/rx/interfaces/TrustedWriteDeclaration.md).[`file`](/api/rx/interfaces/TrustedWriteDeclaration.md#file)

---

### intent \{#intent\}

```ts
readonly intent: TrustedWriteIntent;
```

Defined in: [rx/src/trusted-write/trusted-write-scope.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-scope.ts#L53)

调用点自报的意图

#### Inherited from

[`TrustedWriteDeclaration`](/api/rx/interfaces/TrustedWriteDeclaration.md).[`intent`](/api/rx/interfaces/TrustedWriteDeclaration.md#intent)

---

### symbol \{#symbol\}

```ts
readonly symbol: string;
```

Defined in: [rx/src/trusted-write/trusted-write-scope.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-scope.ts#L50)

发起这次写的最内层具名函数

#### Inherited from

[`TrustedWriteDeclaration`](/api/rx/interfaces/TrustedWriteDeclaration.md).[`symbol`](/api/rx/interfaces/TrustedWriteDeclaration.md#symbol)
