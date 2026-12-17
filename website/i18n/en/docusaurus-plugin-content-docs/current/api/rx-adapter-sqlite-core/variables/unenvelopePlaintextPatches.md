# unenvelopePlaintextPatches

```ts
const unenvelopePlaintextPatches: (args) => Promise<Record<string, unknown>>;
```

Defined in: packages/rx-adapter-encrypted/dist/encrypt-patch.d.ts:19

`envelopePlaintextPatches` 的逆操作：将顶层信封字符串解密回明文。
应用于 undo/redo 的 `inversePatch` 时使用。

## Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `args`    | [`PatchWalkArgs`](/api/rx-adapter-encrypted/interfaces/PatchWalkArgs.md) |

## Returns

`Promise`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;
