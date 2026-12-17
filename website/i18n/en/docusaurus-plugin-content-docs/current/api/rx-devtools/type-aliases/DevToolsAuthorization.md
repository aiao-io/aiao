# DevToolsAuthorization

```ts
type DevToolsAuthorization =
  | {
      outcome: 'allowed';
    }
  | {
      outcome: 'silent-drop';
    }
  | {
      error: DevToolsErrorPayload;
      outcome: 'rejected';
    };
```

Defined in: [rx-devtools/src/v2/authorization.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L125)

授权结论。

## Remarks

`silent-drop` 与 `rejected` 的区别是承重的：前者不得产生任何出站帧、任何 provider 调用、
任何资源分配；后者要回一条结构化错误。
