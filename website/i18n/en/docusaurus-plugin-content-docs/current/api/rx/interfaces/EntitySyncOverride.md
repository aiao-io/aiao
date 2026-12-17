# EntitySyncOverride

Defined in: [rx/src/entity/sync-override.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/sync-override.ts#L26)

实例级实体同步覆盖条目。

## Remarks

`sync` 必须是一份**完整**的 `SyncOptions`：选中后整体替换实体装饰器与数据库默认配置，
不逐字段合并 —— 用 `None + local` 覆盖 `QueryCache + local + remote` 后，生效配置里没有 remote。

目标按实体**类引用**选择，不按名字：不同 namespace 的同名实体是两个目标。

## Example

```ts
new AiaoRx({
  dbName: 'server',
  entities: [Recipe],
  sync: { type: SyncType.None, local: { adapter: 'pglite' } },
  syncOverrides: [{ entity: Recipe, sync: { type: SyncType.None, local: { adapter: 'pglite' } } }]
});
```

## Properties

### entity \{#entity\}

```ts
readonly entity: EntityType;
```

Defined in: [rx/src/entity/sync-override.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/sync-override.ts#L28)

覆盖目标：`entities` 里注册的业务实体类

---

### sync \{#sync\}

```ts
readonly sync: SyncOptions;
```

Defined in: [rx/src/entity/sync-override.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/sync-override.ts#L30)

该实例对这个实体使用的完整同步配置
