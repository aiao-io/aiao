# REPLAY_MARKER_TAGS

```ts
const REPLAY_MARKER_TAGS: object;
```

Defined in: [rx-plugin-replay/src/markers.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/markers.ts#L14)

本插件写进录像的三种标记 tag。

## Type Declaration

### commit \{#commit\}

```ts
readonly commit: "rx-replay:commit" = 'rx-replay:commit';
```

录制中工作树写入了一个新 commit。

### gap \{#gap\}

```ts
readonly gap: "rx-replay:gap" = 'rx-replay:gap';
```

刷新续录时只拿到最小暂存，刷新前最后一段事件丢了。

### truncated \{#truncated\}

```ts
readonly truncated: "rx-replay:truncated" = 'rx-replay:truncated';
```

会话因超限停止；之后不再有事件。
