# REPLAY_ENTITIES

```ts
const REPLAY_ENTITIES: readonly EntityType[];
```

Defined in: [rx-plugin-replay/src/entities.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L96)

录制库需要的全部实体；`createRecordingDb` 工厂收到的就是这一组，原样交给 `new AiaoRx({ entities })`。
