# BoardReadState

```ts
type BoardReadState =
  | {
      kind: 'loading';
    }
  | {
      kind: 'failed';
      message: string;
    }
  | {
      kind: 'ready';
      snapshot: BoardReadSnapshot;
    };
```

Defined in: [rx-plugin-board/src/board-read.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-read.ts#L19)

子集合全部就绪后才发布快照，失败保持可判别状态。
