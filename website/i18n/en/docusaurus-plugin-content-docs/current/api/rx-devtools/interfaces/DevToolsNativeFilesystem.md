# DevToolsNativeFilesystem

Defined in: [rx-devtools/src/native/native-files-provider.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L66)

provider 需要宿主提供的最小文件能力。

## Remarks

刻意**不复用** `@aiao/rx-plugin-storage` 的 `StorageFilesystem`：那个接口是按
`AiaoRxFileStorage` 的调用点反推出来的（移动、锁后端、Blob 整读），devtools 一条都不需要，
却少一件它必须有的东西——目录项的大小与时间。让 devtools 依赖那个包还会把桌面传输层
拖进一个要能打进浏览器 bundle 的包里。装配层负责把两者对接（见 US-504 的
`@aiao/rx-plugin-storage/desktop`）。

**入参是已校验的段序列，不是路径字符串**：字符串会诱导实现方再解析一次，而再解析一次
就是再给一次 `..` 生效的机会。

## Methods

### createDirectory() \{#createdirectory\}

```ts
createDirectory(segments): Promise<void>;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L72)

建目录；父目录一并创建。已存在时由 provider 先探测并拒绝，实现方不必处理冲突。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `segments` | readonly `string`[] |

#### Returns

`Promise`&lt;`void`&gt;

---

### list() \{#list\}

```ts
list(segments): Promise<readonly DevToolsNativeEntry[]>;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L68)

列出目录的直属条目；空段序列表示插件专用根。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `segments` | readonly `string`[] |

#### Returns

`Promise`&lt;readonly [`DevToolsNativeEntry`](/api/rx-devtools/interfaces/DevToolsNativeEntry.md)[]&gt;

---

### openRead() \{#openread\}

```ts
openRead(segments): Promise<DevToolsChunkSource>;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L76)

打开按需读取的字节源。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `segments` | readonly `string`[] |

#### Returns

`Promise`&lt;[`DevToolsChunkSource`](/api/rx-devtools/interfaces/DevToolsChunkSource.md)&gt;

---

### openWrite() \{#openwrite\}

```ts
openWrite(segments): Promise<DevToolsChunkSink>;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L84)

打开一次写入。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `segments` | readonly `string`[] |

#### Returns

`Promise`&lt;[`DevToolsChunkSink`](/api/rx-devtools/interfaces/DevToolsChunkSink.md)&gt;

#### Remarks

契约与 [DevToolsChunkSink](/api/rx-devtools/interfaces/DevToolsChunkSink.md) 一致：`commit()` 之前目标文件不得对其他读者可见，
`discard()` 必须清干净临时产物。AC#47 的「失败/取消/超时无半写文件」就落在这一条上。

---

### remove() \{#remove\}

```ts
remove(segments): Promise<void>;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L74)

递归删除文件或目录。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `segments` | readonly `string`[] |

#### Returns

`Promise`&lt;`void`&gt;

---

### stat() \{#stat\}

```ts
stat(segments): Promise<DevToolsNativeEntry | undefined>;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L70)

取单个条目；不存在时为 `undefined`。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `segments` | readonly `string`[] |

#### Returns

`Promise`&lt;[`DevToolsNativeEntry`](/api/rx-devtools/interfaces/DevToolsNativeEntry.md) \| `undefined`&gt;
