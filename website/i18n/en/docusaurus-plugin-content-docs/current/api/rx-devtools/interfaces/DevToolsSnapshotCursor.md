# DevToolsSnapshotCursor

Defined in: [rx-devtools/src/provider/snapshot.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L48)

分页游标；三个绑定条件（session、snapshot、页边界）里的后两个由它承载。

## Properties

### offset \{#offset\}

```ts
readonly offset: number;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L52)

页起始下标；必须落在已物化的页边界上。

---

### snapshotId \{#snapshotid\}

```ts
readonly snapshotId: string;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L50)

目标快照的身份。
