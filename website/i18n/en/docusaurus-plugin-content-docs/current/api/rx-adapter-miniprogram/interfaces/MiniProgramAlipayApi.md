# MiniProgramAlipayApi

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L33)

支付宝宿主需要的全局 `my` 成员。

## Properties

### env? \{#env\}

```ts
readonly env?: object;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L34)

#### USER\_DATA\_PATH?

```ts
readonly USER_DATA_PATH?: string;
```

## Methods

### arrayBufferToBase64() \{#arraybuffertobase64\}

```ts
arrayBufferToBase64(buffer): string;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L36)

#### Parameters

| Parameter | Type          |
| --------- | ------------- |
| `buffer`  | `ArrayBuffer` |

#### Returns

`string`

---

### base64ToArrayBuffer() \{#base64toarraybuffer\}

```ts
base64ToArrayBuffer(base64): ArrayBuffer;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L37)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `base64`  | `string` |

#### Returns

`ArrayBuffer`

---

### getFileSystemManager() \{#getfilesystemmanager\}

```ts
getFileSystemManager(): MiniProgramAlipayRawFileSystem;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-api.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-api.ts#L35)

#### Returns

[`MiniProgramAlipayRawFileSystem`](/api/rx-adapter-miniprogram/interfaces/MiniProgramAlipayRawFileSystem.md)
