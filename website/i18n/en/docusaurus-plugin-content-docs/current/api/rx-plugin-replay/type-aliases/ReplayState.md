# ReplayState

```ts
type ReplayState =
  | {
      kind: 'idle';
    }
  | {
      kind: 'recording';
      sessionId: string;
    }
  | {
      code: ReplayTruncatedCode;
      kind: 'truncated';
      sessionId: string;
    }
  | {
      error: Error;
      kind: 'error';
      sessionId: string | null;
    };
```

Defined in: [rx-plugin-replay/src/types.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L42)

`rx.replay.state$` 的值。

## Remarks

初始 `idle`；作用域释放后不再发值（流完成）。转移表见 `git show 2e820521:specs/005-us-909-session-replay/data-model.md` §3.2。
