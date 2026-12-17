# InsertsSqlOptions

Defined in: [rx-adapter-sqlite-core/src/entity/inserts\_sql.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/entity/inserts_sql.ts#L22)

批量新建的选项

## Properties

### ignoreExisting? \{#ignoreexisting\}

```ts
readonly ignoreExisting?: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/entity/inserts\_sql.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/entity/inserts_sql.ts#L30)

主键已经存在时保留库里那一行、什么都不改（`ON CONFLICT DO NOTHING`），默认照常报主键冲突

#### Remarks

给多对多中间表用：行 id 由两端确定性派生（US-228），同 id 就是同一对，库里已有这一对时新建退化成空操作，
不报错、也不多记一条变更。
