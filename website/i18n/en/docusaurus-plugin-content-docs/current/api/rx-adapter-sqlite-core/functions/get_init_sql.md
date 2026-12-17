# get_init_sql()

```ts
function get_init_sql(cacheSize, useOpfs): string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-client.utils.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-client.utils.ts#L145)

生成数据库连接初始化 PRAGMA SQL。

OPFS 持久化场景启用 WAL + NORMAL synchronous（兼顾耐久性与性能）；
非持久化（内存 / 临时）场景用 MEMORY journal + OFF synchronous 追求吞吐。

## Parameters

| Parameter   | Type      | Description                  |
| ----------- | --------- | ---------------------------- |
| `cacheSize` | `number`  | SQLite page cache 大小（KB） |
| `useOpfs`   | `boolean` | 是否使用 OPFS 后端           |

## Returns

`string`

拼接好的多语句 PRAGMA SQL
