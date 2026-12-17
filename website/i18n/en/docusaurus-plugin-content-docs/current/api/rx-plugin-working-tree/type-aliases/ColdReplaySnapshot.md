# ColdReplaySnapshot

```ts
type ColdReplaySnapshot = readonly ColdReplayRow[];
```

Defined in: [rx-plugin-working-tree/src/working-tree/cold-replay.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/cold-replay.ts#L54)

一组业务数据行

## Remarks

数组顺序**不是**契约的一部分：每个身份至多一行，比对按身份进行。
