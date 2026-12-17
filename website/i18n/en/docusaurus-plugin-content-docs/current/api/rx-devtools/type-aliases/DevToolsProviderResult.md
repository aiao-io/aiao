# DevToolsProviderResult

```ts
type DevToolsProviderResult =
  | {
      outcome: 'ok';
      result: unknown;
    }
  | {
      error: DevToolsErrorPayload;
      outcome: 'failed';
    };
```

Defined in: [rx-devtools/src/provider/types.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/types.ts#L167)

一次 provider 调用的结果。

## Remarks

失败分支携带的是**已映射、已脱敏**的错误；平台原生异常不得穿透到这里。
