# CardDropTarget

```ts
type CardDropTarget =
  | {
      columnId: UUID;
      kind: 'between';
      nextId: UUID | null;
      prevId: UUID | null;
    }
  | {
      columnId: UUID;
      kind: 'end';
    };
```

Defined in: [rx-plugin-board/src/drop-resolution.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/drop-resolution.ts#L13)

卡片落点：两邻之间（首部 `prevId=null`、尾部 `nextId=null`）或空列追加。
