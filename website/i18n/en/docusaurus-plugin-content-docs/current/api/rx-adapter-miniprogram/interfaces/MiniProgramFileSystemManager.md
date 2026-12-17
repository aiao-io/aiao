# MiniProgramFileSystemManager

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:5](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L5)

微信小程序同步文件系统的最小契约。

## Methods

### accessSync() \{#accesssync\}

```ts
accessSync(path): void;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L6)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `path`    | `string` |

#### Returns

`void`

---

### mkdirSync() \{#mkdirsync\}

```ts
mkdirSync(path, recursive?): void;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L7)

#### Parameters

| Parameter    | Type      |
| ------------ | --------- |
| `path`       | `string`  |
| `recursive?` | `boolean` |

#### Returns

`void`

---

### readFileSync() \{#readfilesync\}

```ts
readFileSync(path, encoding): string;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L8)

#### Parameters

| Parameter  | Type       |
| ---------- | ---------- |
| `path`     | `string`   |
| `encoding` | `"base64"` |

#### Returns

`string`

---

### unlinkSync() \{#unlinksync\}

```ts
unlinkSync(path): void;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L9)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `path`    | `string` |

#### Returns

`void`

---

### writeFileSync() \{#writefilesync\}

```ts
writeFileSync(path, data): void;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L10)

#### Parameters

| Parameter | Type          |
| --------- | ------------- |
| `path`    | `string`      |
| `data`    | `ArrayBuffer` |

#### Returns

`void`
