# isWorkingTreeCaptureMountPoint()

```ts
function isWorkingTreeCaptureMountPoint(signature): boolean;
```

Defined in: packages/rx/dist/capture/capture-mount-points.d.ts:72

判定一个写原语签名是否为捕获挂载点

## Parameters

| Parameter   | Type                                                                                                                 | Description        |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `signature` | [`WorkingTreeWritePrimitiveSignature`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md) | 待判定的写原语签名 |

## Returns

`boolean`

命中 [WORKING\_TREE\_CAPTURE\_MOUNT\_POINTS](/api/rx-plugin-working-tree/variables/WORKING_TREE_CAPTURE_MOUNT_POINTS.md) 时为 `true`

## Remarks

三项**全等**才算命中：宿主基类、方法名、形参名序列。少比对任何一项都会把远端 `mergeChanges`
或改名后的本地重载判成挂载点。

## Example

```ts
isWorkingTreeCaptureMountPoint({
  host: 'AiaoRxAdapterLocalBase',
  method: 'mergeChanges',
  parameters: ['actions', 'localChanges', 'disableTriggers']
}); // true —— 本地重载
```
