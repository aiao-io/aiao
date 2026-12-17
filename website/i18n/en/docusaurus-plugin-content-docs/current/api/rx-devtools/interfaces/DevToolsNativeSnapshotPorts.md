# DevToolsNativeSnapshotPorts

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L64)

原生快照来源的构造端口。

## Properties

### lock \{#lock\}

```ts
readonly lock: DevToolsSnapshotLock;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L66)

storage 全局独占锁。

## Methods

### epoch() \{#epoch\}

```ts
epoch(): Promise<string>;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L73)

当前 capture epoch。

#### Returns

`Promise`&lt;`string`&gt;

#### Remarks

只要求「同一时点内两次调用相等」，不要求单调或可解析——本模块只做等值比较。

---

### readCommittedFiles() \{#readcommittedfiles\}

```ts
readCommittedFiles(signal): Promise<readonly DevToolsSnapshotEntry[]>;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L77)

锁内读出全部**已提交**的逻辑文件；在途上传的临时产物不得出现。

#### Parameters

| Parameter | Type          |
| --------- | ------------- |
| `signal`  | `AbortSignal` |

#### Returns

`Promise`&lt;readonly [`DevToolsSnapshotEntry`](/api/rx-devtools/interfaces/DevToolsSnapshotEntry.md)[]&gt;

---

### readMetadata() \{#readmetadata\}

```ts
readMetadata(signal): Promise<readonly DevToolsSnapshotEntry[]>;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L75)

锁内读出全部元数据行。

#### Parameters

| Parameter | Type          |
| --------- | ------------- |
| `signal`  | `AbortSignal` |

#### Returns

`Promise`&lt;readonly [`DevToolsSnapshotEntry`](/api/rx-devtools/interfaces/DevToolsSnapshotEntry.md)[]&gt;
