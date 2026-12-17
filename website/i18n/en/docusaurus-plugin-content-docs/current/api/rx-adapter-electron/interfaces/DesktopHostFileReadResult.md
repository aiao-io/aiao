# DesktopHostFileReadResult

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:344

`file.read` 的一帧结果。

## Properties

### chunk \{#chunk\}

```ts
readonly chunk: Uint8Array<ArrayBuffer>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:346

本帧内容；`length` 覆盖到文件尾时可能短于请求长度。宿主缓冲区必为普通 `ArrayBuffer`（同上）。

---

### eof \{#eof\}

```ts
readonly eof: boolean;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:348

本帧读到文件尾时为 `true`。
