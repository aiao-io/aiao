# SaveTaskDraftResult

```ts
type SaveTaskDraftResult =
  | {
      kind: 'saved';
      task: InstanceType<typeof Task>;
    }
  | {
      kind: 'unchanged';
    };
```

Defined in: packages/rx-plugin-board/dist/detail-service.d.ts:31

保存结果：已写入（带重查后的任务）或内容未变零写。
