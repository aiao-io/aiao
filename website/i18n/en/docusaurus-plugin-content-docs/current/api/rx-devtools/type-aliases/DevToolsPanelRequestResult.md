# DevToolsPanelRequestResult

```ts
type DevToolsPanelRequestResult =
  | {
      outcome: 'ok';
      result: unknown;
    }
  | {
      error: DevToolsErrorPayload;
      outcome: 'failed';
    };
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L61)

一次请求的结果；**永不 reject**——错误是值，调用方不需要 try/catch。
