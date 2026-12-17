# get_cached_regexp()

```ts
function get_cached_regexp(pattern, flags?): RegExp;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-client.utils.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-client.utils.ts#L123)

带 LRU-ish 缓存的 RegExp 工厂，供 SQLite `regexp` / `regexp_replace` 自定义函数复用。

缓存容量超过 128 时整体清空（简单防内存暴涨），pattern 超 1000 字符直接抛错防 ReDoS。

## Parameters

| Parameter | Type     | Default value | Description        |
| --------- | -------- | ------------- | ------------------ |
| `pattern` | `string` | `undefined`   | 正则表达式源串     |
| `flags?`  | `string` | `''`          | 正则标志，默认空串 |

## Returns

`RegExp`

缓存的 RegExp 实例

## Throws

当 pattern 长度超过 1000
