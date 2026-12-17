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

Defined in: packages/rx-plugin-board/dist/drop-resolution.d.ts:11

卡片落点：两邻之间（首部 `prevId=null`、尾部 `nextId=null`）或空列追加。
