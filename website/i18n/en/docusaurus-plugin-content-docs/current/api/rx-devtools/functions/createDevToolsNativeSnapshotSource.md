# createDevToolsNativeSnapshotSource()

```ts
function createDevToolsNativeSnapshotSource(ports): DevToolsSnapshotSource;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L117)

建一个原生宿主的快照物化来源。

## Parameters

| Parameter | Type                                                                                        | Description                |
| --------- | ------------------------------------------------------------------------------------------- | -------------------------- |
| `ports`   | [`DevToolsNativeSnapshotPorts`](/api/rx-devtools/interfaces/DevToolsNativeSnapshotPorts.md) | 独占锁、epoch 与两侧读取。 |

## Returns

[`DevToolsSnapshotSource`](/api/rx-devtools/interfaces/DevToolsSnapshotSource.md)

可交给 [@aiao/rx-devtools!createDevToolsSnapshotStore](/api/rx-devtools/functions/createDevToolsSnapshotStore.md) 的来源。
