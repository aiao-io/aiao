# DESKTOP_HOST_MAX_FILE_CHUNK_BYTES

```ts
const DESKTOP_HOST_MAX_FILE_CHUNK_BYTES: number;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:44

单帧文件读写的字节上限。

## Remarks

刻意远小于 [DESKTOP\_HOST\_MAX\_BLOB\_BYTES](/api/rx-adapter-electron/variables/DESKTOP_HOST_MAX_BLOB_BYTES.md)：文件内容按帧搬运，一帧就是一次
结构化克隆的峰值内存。取 4 MiB 让 GB 级文件也只在 renderer 堆上留下一帧的驻留，
完整内容落在 Blob backing store 里（US-504 AC#5）。
