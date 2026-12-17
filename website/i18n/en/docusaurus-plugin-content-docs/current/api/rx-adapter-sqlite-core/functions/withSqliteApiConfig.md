# withSqliteApiConfig()

```ts
function withSqliteApiConfig<T>(config, run): Promise<T>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L66)

临时设置 `globalThis.sqlite3ApiConfig`，执行 `run` 后恢复原值。

`@sqlite.org/sqlite-wasm` 通过全局变量传递初始化配置；
此函数保证多个并发加载不互相覆盖配置。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                | Description                  |
| --------- | ----------------------------------- | ---------------------------- |
| `config`  | `Record`&lt;`string`, `unknown`&gt; | 要合并到现有配置中的字段     |
| `run`     | () => `Promise`&lt;`T`&gt;          | 在配置生效期间执行的异步函数 |

## Returns

`Promise`&lt;`T`&gt;

`run` 的返回值
