# DEVTOOLS_PROVIDER_ERROR_RETRYABLE

```ts
const DEVTOOLS_PROVIDER_ERROR_RETRYABLE: object;
```

Defined in: [rx-devtools/src/v2/error-mapping.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/error-mapping.ts#L48)

每个 provider 错误码是否值得对端重试。

## Type Declaration

### export\_unsupported \{#export_unsupported\}

```ts
readonly export_unsupported: false = false;
```

### invalid\_path \{#invalid_path\}

```ts
readonly invalid_path: false = false;
```

### operation\_failed \{#operation_failed\}

```ts
readonly operation_failed: false = false;
```

### payload\_encoding\_invalid \{#payload_encoding_invalid\}

```ts
readonly payload_encoding_invalid: false = false;
```

### payload\_too\_large \{#payload_too_large\}

```ts
readonly payload_too_large: false = false;
```

### permission\_denied \{#permission_denied\}

```ts
readonly permission_denied: false = false;
```

### provider\_unavailable \{#provider_unavailable\}

```ts
readonly provider_unavailable: true = true;
```

### provider\_unsupported \{#provider_unsupported\}

```ts
readonly provider_unsupported: false = false;
```

### resource\_conflict \{#resource_conflict\}

```ts
readonly resource_conflict: false = false;
```

### resource\_not\_found \{#resource_not_found\}

```ts
readonly resource_not_found: false = false;
```

### snapshot\_busy \{#snapshot_busy\}

```ts
readonly snapshot_busy: true = true;
```

### snapshot\_expired \{#snapshot_expired\}

```ts
readonly snapshot_expired: false = false;
```

### snapshot\_too\_large \{#snapshot_too_large\}

```ts
readonly snapshot_too_large: false = false;
```

### storage\_quota\_exceeded \{#storage_quota_exceeded\}

```ts
readonly storage_quota_exceeded: false = false;
```

### transfer\_closed \{#transfer_closed\}

```ts
readonly transfer_closed: false = false;
```

### transfer\_incomplete \{#transfer_incomplete\}

```ts
readonly transfer_incomplete: false = false;
```

### transfer\_sequence\_invalid \{#transfer_sequence_invalid\}

```ts
readonly transfer_sequence_invalid: false = false;
```

### transfer\_size\_exceeded \{#transfer_size_exceeded\}

```ts
readonly transfer_size_exceeded: false = false;
```

## Remarks

只有「等一会儿真的可能变好」的码为 `true`。配额耗尽、路径非法、资源冲突都需要人或上层
改变输入，标成可重试会诱导 panel 空转。

写成 `satisfies Record<DevToolsProviderErrorCode, boolean>`：新增错误码却忘记表态，
直接编译失败。
