# TrustedCallsite

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L135)

登记表的一行

## Remarks

刻意**不带**「产生工作树单元」字段：那一列是矩阵的结论，抄在这里就成了第二份真相，而两份真相
里迟早有一份是旧的。要这个答案就调插件侧的 `producesWorkingTreeEntry()`。

## Properties

### entrance \{#entrance\}

```ts
readonly entrance:
  | "unknown"
  | "crud"
  | "domain_recompute"
  | "remote_entity_apply"
  | "cleanup_expired"
  | "projection_rewrite"
  | "metadata_only_prefetch"
  | "query_cache_maintenance"
  | "raw_write"
  | "bulk_write"
  | "notify_external_update";
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L157)

该意图在写入口语义矩阵里的行

---

### file \{#file\}

```ts
readonly file: string;
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L145)

文件**基名**，不带目录也不带包名

#### Remarks

刻意只存基名：#1~#6 在 `@aiao/rx-plugin-history/src/`、#7~#9 在 `@aiao/rx-plugin-sync/src/`，
而 US-025 的抽包正是把它们从核心 `version/` 挪过去的那一次——存了目录，这张表就会在那一次
全面失配，而失配的九行里没有一行是真的漂了。基名与符号名一起唯一定位一处调用点，
重名由 T066 在全仓扫描时兜住（同名文件里出现同键声明会被报成重复登记）。

---

### intent \{#intent\}

```ts
readonly intent: TrustedWriteIntent;
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L154)

调用点自报的意图

---

### symbol \{#symbol\}

```ts
readonly symbol: string;
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L148)

实际发起该次批量重写的最内层具名函数

---

### verifiedAtLine \{#verifiedatline\}

```ts
readonly verifiedAtLine: number;
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L160)

本次核对时的行号；**仅供存档**，不参与登记键

---

### writePrimitive \{#writeprimitive\}

```ts
readonly writePrimitive: TrustedWritePrimitive;
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L151)

这一行调的是哪个写原语
