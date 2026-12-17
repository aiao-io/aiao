# BulkSyncOptions

Defined in: [rx-plugin-sync/src/bulk-sync.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/bulk-sync.ts#L39)

批量同步选项

## Properties

### concurrency? \{#concurrency\}

```ts
concurrency?: number;
```

Defined in: [rx-plugin-sync/src/bulk-sync.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/bulk-sync.ts#L76)

并发限制（只有 concurrent=true 时生效）

#### Default

```ts
3;
```

---

### concurrent? \{#concurrent\}

```ts
concurrent?: boolean;
```

Defined in: [rx-plugin-sync/src/bulk-sync.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/bulk-sync.ts#L70)

是否并发执行

#### Remarks

只作用于逐仓执行的 `'pull'` 与 `'sync'`。`'push'` 把全部仓库合成一次级联、按外键顺序推完，不分批并发。

#### Default

```ts
false;
```

---

### operation? \{#operation\}

```ts
operation?: "push" | "sync" | "pull";
```

Defined in: [rx-plugin-sync/src/bulk-sync.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/bulk-sync.ts#L44)

同步操作类型

#### Default

```ts
'sync';
```

---

### pull? \{#pull\}

```ts
pull?: PullRepositoryOptions;
```

Defined in: [rx-plugin-sync/src/bulk-sync.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/bulk-sync.ts#L55)

拉取选项（应用于所有仓库）

---

### push? \{#push\}

```ts
push?: PushRepositoryOptions;
```

Defined in: [rx-plugin-sync/src/bulk-sync.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/bulk-sync.ts#L60)

推送选项（应用于所有仓库）

---

### repositories? \{#repositories\}

```ts
repositories?: RepositoryIdentifier[];
```

Defined in: [rx-plugin-sync/src/bulk-sync.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/bulk-sync.ts#L50)

目标仓库列表
如果为空，则同步所有启用的仓库
