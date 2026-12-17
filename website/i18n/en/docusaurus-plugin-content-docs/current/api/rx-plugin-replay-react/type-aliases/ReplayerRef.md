# ReplayerRef

```ts
type ReplayerRef = Pick<ReplayerHandle, 'play' | 'pause' | 'seek'>;
```

Defined in: [rx-plugin-replay-react/src/replayer.tsx:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-react/src/replayer.tsx#L24)

经 `ref` 拿到的命令句柄；加载完成前调用是空操作（`seek` 会记下目标时刻）。
