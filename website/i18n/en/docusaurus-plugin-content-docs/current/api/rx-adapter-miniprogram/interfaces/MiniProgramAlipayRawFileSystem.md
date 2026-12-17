# MiniProgramAlipayRawFileSystem

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L22)

支付宝同步文件系统的原始形态：每个方法都返回结果对象，失败不抛。

没有 `openSync` / `readSync` / `writeSync` / `truncateSync`，只能整文件读写（两端实测）。

## Methods

### accessSync() \{#accesssync\}

```ts
accessSync(path): unknown;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L23)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `path`    | `string` |

#### Returns

`unknown`

---

### mkdirSync() \{#mkdirsync\}

```ts
mkdirSync(path, recursive?): unknown;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L24)

#### Parameters

| Parameter    | Type      |
| ------------ | --------- |
| `path`       | `string`  |
| `recursive?` | `boolean` |

#### Returns

`unknown`

---

### readFileSync() \{#readfilesync\}

```ts
readFileSync(path, encoding?): unknown;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L26)

不传 `encoding` 读二进制，成功时 `data` 是 `ArrayBuffer`（可能来自别的 realm）；`'utf8'` 时是字符串。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `path`      | `string` |
| `encoding?` | `string` |

#### Returns

`unknown`

---

### unlinkSync() \{#unlinksync\}

```ts
unlinkSync(path): unknown;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L29)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `path`    | `string` |

#### Returns

`unknown`

---

### writeFileSync() \{#writefilesync\}

```ts
writeFileSync(
   path,
   data,
   encoding
): unknown;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L28)

只有「base64 串 + `'base64'`」两端字节一致；`ArrayBuffer` 模拟器存成 base64 文本，`Uint8Array` iOS 静默写 0 字节。

#### Parameters

| Parameter  | Type       |
| ---------- | ---------- |
| `path`     | `string`   |
| `data`     | `string`   |
| `encoding` | `"base64"` |

#### Returns

`unknown`
