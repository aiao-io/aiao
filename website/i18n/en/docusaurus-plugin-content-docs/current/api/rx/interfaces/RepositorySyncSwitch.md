# RepositorySyncSwitch

Defined in: [rx/src/sync-contract/sync-type-utils.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L213)

仓库同步开关：`AiaoRxSync` 中与资格判定相关的那一个字段

## Remarks

刻意只声明 `enabled`，让判定谓词不必依赖完整的 `AiaoRxSync` 实例 —— 状态展示、
批量枚举、单仓入口拿到的记录形态各不相同，共享的只有这一个字段。

## Properties

### enabled? \{#enabled\}

```ts
enabled?: boolean | null;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L215)

该仓库在当前分支上的同步开关
