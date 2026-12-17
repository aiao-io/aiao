# AiaoRxReplayRecordOptions

```ts
type AiaoRxReplayRecordOptions = Pick<
  recordOptions<eventWithTime>,
  | 'maskAllInputs'
  | 'maskInputOptions'
  | 'maskTextSelector'
  | 'maskTextClass'
  | 'blockSelector'
  | 'blockClass'
  | 'ignoreSelector'
>;
```

Defined in: [rx-plugin-replay/src/options.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/options.ts#L12)

透传给 rrweb `record()` 的脱敏 / 屏蔽选项子集；含义照 rrweb 文档。
