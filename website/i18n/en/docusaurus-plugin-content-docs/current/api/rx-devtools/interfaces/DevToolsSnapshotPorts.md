# DevToolsSnapshotPorts

Defined in: [rx-devtools/src/provider/snapshot.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L80)

构造快照仓库所需的外部依赖。

## Properties

### clock \{#clock\}

```ts
readonly clock: DevToolsClock;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L82)

时间端口；15 秒端到端 deadline 与 60 秒 cursor 过期都走它。

---

### source \{#source\}

```ts
readonly source: DevToolsSnapshotSource;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L84)

物化来源，由持有 storage 全局独占锁的一方提供。
