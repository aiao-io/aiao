# ReplayMarker

```ts
type ReplayMarker = { [Tag in ReplayMarkerTag]: { payload: ReplayMarkerPayloads[Tag]; tag: Tag } }[ReplayMarkerTag];
```

Defined in: [rx-plugin-replay/src/markers.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/markers.ts#L37)

[parseReplayMarker](/api/rx-plugin-replay/functions/parseReplayMarker.md) 的结果。
