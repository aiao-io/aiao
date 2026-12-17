# MiniProgramDouyinApi

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L39)

adapter 需要的抖音运行时能力（全局 `tt`）。

用户目录取自 `tt.getEnvInfoSync()`（基础库 2.21.0 起），不读 `tt.env`：抖音已把 `tt.env` 标为即将弃用，
开发者工具每读一次 `tt.env.USER_DATA_PATH` 就打一条弃用警告。单独命名是为了不让「形状像 `wx`」的对象冒充别的平台。

## Methods

### getEnvInfoSync() \{#getenvinfosync\}

```ts
getEnvInfoSync(): object;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L41)

同步取环境信息；只用到 `common.USER_DATA_PATH`（默认 `ttfile://user`）。平台原生异常原样抛出。

#### Returns

`object`

##### common

```ts
readonly common: object;
```

###### common.USER\_DATA\_PATH

```ts
readonly USER_DATA_PATH: string;
```

---

### getFileSystemManager() \{#getfilesystemmanager\}

```ts
getFileSystemManager(): MiniProgramFileSystemManager;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L42)

#### Returns

[`MiniProgramFileSystemManager`](/api/rx-adapter-miniprogram/interfaces/MiniProgramFileSystemManager.md)

---

### getRandomValues()? \{#getrandomvalues\}

```ts
getRandomValues ? options : unknown;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L43)

#### Parameters

| Parameter | Type                             |
| --------- | -------------------------------- |
| `options` | `MiniProgramRandomValuesOptions` |

#### Returns

`unknown`
