# StorageBackendErrorCode

```ts
type StorageBackendErrorCode =
  | 'backend_unavailable'
  | 'invalid_physical_name'
  | 'name_too_long'
  | 'permission_denied'
  | 'disk_full'
  | 'write_aborted'
  | 'adapter_mismatch'
  | 'backend_internal_error';
```

Defined in: [rx-plugin-storage/src/errors.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/errors.ts#L170)

后端（含桌面 host）失败的稳定判别码。

## Remarks

单独立一套码而不复用错误类名：这些失败要跨 IPC 传递，
结构化克隆不保留原型链，接收侧只能靠字符串码判别。
