# DevToolsSnapshotEntry

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L31)

快照的一条原始条目；`side` 由读取它的端口决定，不由条目自己声明。

## Properties

### contentVersion \{#contentversion\}

```ts
readonly contentVersion: string | null;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L39)

内容版本；缺失写 `null`。

---

### id \{#id\}

```ts
readonly id: string | null;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L35)

记录 ID；排序的第二键，缺失写 `null`。

---

### logicalPath \{#logicalpath\}

```ts
readonly logicalPath: string;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L33)

逻辑路径；排序的第一键。

---

### size \{#size\}

```ts
readonly size: number | null;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L37)

字节数；缺失写 `null`。
