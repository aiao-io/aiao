# DEVTOOLS_PROVIDER_ERROR_CODES

```ts
const DEVTOOLS_PROVIDER_ERROR_CODES: readonly [
  'provider_unsupported',
  'provider_unavailable',
  'invalid_path',
  'resource_not_found',
  'resource_conflict',
  'permission_denied',
  'storage_quota_exceeded',
  'payload_too_large',
  'payload_encoding_invalid',
  'transfer_sequence_invalid',
  'transfer_size_exceeded',
  'transfer_incomplete',
  'transfer_closed',
  'snapshot_expired',
  'snapshot_busy',
  'snapshot_too_large',
  'export_unsupported',
  'operation_failed'
];
```

Defined in: [rx-devtools/src/v2/errors.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/errors.ts#L46)

provider 数据面错误码（恰好 18 个）。

## Remarks

DOMException、Node/Rust 错误码与 host 私有错误必须映射到这里；无法安全归类时只用
`operation_failed`。transport 不得临时发明平台私有码——那正是三端错误分叉的起点。
