# encodeWorkingTreePatch()

```ts
function encodeWorkingTreePatch(context, target, patch): Record<string, unknown> | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts#L121)

把一份 patch 编码成可落进 `patch` / `inversePatch` json 列的形态。

## Parameters

| Parameter | Type                                                                                                     | Description                                    |
| --------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `context` | [`WorkingTreePatchCodecContext`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md) | 元数据解析上下文                               |
| `target`  | [`WorkingTreePatchTarget`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchTarget.md)             | 行上的 `namespace` / `entity` 两列             |
| `patch`   | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt; \| `null` \| `undefined`                           | 字段级变更；`null` / `undefined` 归一成 `null` |

## Returns

`Record`&lt;`string`, `unknown`&gt; \| `null`

浅拷贝后的编码结果；入参不被改动

## Throws

[UnknownWorkingTreePatchEntityError](/api/rx-plugin-working-tree/classes/UnknownWorkingTreePatchEntityError.md) 目标实体未在本进程注册

## Remarks

实际编码全部由 [encodeAiaoRxChangePatch](/api/rx/functions/encodeAiaoRxChangePatch.md) 完成，包括「`encrypted: true` 的列一律跳过」
这一条——加密包自带 envelope，再包一层会让读端解出一坨字节流且不报错。
