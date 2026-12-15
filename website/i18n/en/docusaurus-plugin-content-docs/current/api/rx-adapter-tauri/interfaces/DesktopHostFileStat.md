# DesktopHostFileStat

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:336

单个路径的元信息；目标不存在时以 `null` 表达，而不是错误。

## Properties

### kind \{#kind\}

```ts
readonly kind: "file" | "directory";
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:337

---

### lastModified \{#lastmodified\}

```ts
readonly lastModified: number;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:341

最后修改时间（epoch 毫秒）。

---

### size \{#size\}

```ts
readonly size: number;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:339

文件字节数；目录恒为 0。
