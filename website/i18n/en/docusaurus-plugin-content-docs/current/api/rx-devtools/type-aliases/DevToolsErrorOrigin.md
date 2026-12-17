# DevToolsErrorOrigin

```ts
type DevToolsErrorOrigin = 'dom' | 'node' | 'rust';
```

Defined in: [rx-devtools/src/v2/error-mapping.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/error-mapping.ts#L36)

错误的来源平台。

## Remarks

由调用方显式给出，**不做运行时嗅探**：Node 错误的 `name` 完全可能恰好等于某个
DOMException 名，嗅探会在那种情况下给出错误的分类，而调用方本来就确知自己跑在哪一端。
