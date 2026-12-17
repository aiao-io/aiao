# envelopePlaintextPatches

```ts
const envelopePlaintextPatches: (args) => Promise<Record<string, unknown>>;
```

Defined in: packages/rx-adapter-encrypted/dist/encrypt-patch.d.ts:14

遍历明文补丁的顶层键；对于 `entity.encryptedPropertyMap` 中存在的键，
将值替换为 `keyring.encrypt` 生成的信封字符串。未加密的键直接复制。

## Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `args`    | [`PatchWalkArgs`](/api/rx-adapter-encrypted/interfaces/PatchWalkArgs.md) |

## Returns

`Promise`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;
