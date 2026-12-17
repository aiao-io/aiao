# AdapterFactory

```ts
type AdapterFactory = (aiaoRx) => Promise<IAiaoRxAdapter> | IAiaoRxAdapter;
```

Defined in: [rx/src/rx-adapter.ts:1238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1238)

适配器工厂：`AiaoRx.adapter()` 登记的就是它，而不是已经建好的适配器实例

## Parameters

| Parameter | Type                                  |
| --------- | ------------------------------------- |
| `aiaoRx`  | [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Returns

\| `Promise`&lt;[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)&gt;
\| [`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)

## Remarks

登记工厂而非实例，是为了让适配器的构造推迟到 `AiaoRx.connect()`——建实例往往要打开文件、
申请 OPFS 句柄、加载 WASM，这些都不该在模块求值期发生。

返回值允许同步也允许 `Promise`，于是需要 `await import()` 懒加载 WASM 的适配器
和纯同步构造的适配器共用一条登记路径。
