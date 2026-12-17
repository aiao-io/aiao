# INVALID_QUERY_ERROR_CODE

```ts
const INVALID_QUERY_ERROR_CODE: 'INVALID_QUERY';
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L141)

查询编译失败的错误码：`where` / `orderBy` 无法被翻译成 SQL。

## Remarks

成因**只在调用方给的查询本身**——未知字段、非法算子、值形状不对、非法排序方向等。
上层（如把适配器架在 HTTP 后面的服务端）据此把这一类判成 4xx，其余
[AiaoRxAdapterPGliteError](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGliteError.md) 一律按服务端故障处理：没有这个码，内部失败
（`Unsupported repository type`、`DURABILITY_LOST` 等）会被整类误判成客户端错误。

不覆盖 bigint / binary 的查询值转换——那条路抛的是 `TypeError`，不是本类。
