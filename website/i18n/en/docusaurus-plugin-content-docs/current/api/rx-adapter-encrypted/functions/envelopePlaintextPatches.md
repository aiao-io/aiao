# envelopePlaintextPatches()

```ts
function envelopePlaintextPatches(args): Promise<Record<string, unknown>>;
```

Defined in: [rx-adapter-encrypted/src/encrypt-patch.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/encrypt-patch.ts#L23)

遍历明文补丁的顶层键；对于 `entity.encryptedPropertyMap` 中存在的键，
将值替换为 `keyring.encrypt` 生成的信封字符串。未加密的键直接复制。

## Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `args`    | [`PatchWalkArgs`](/api/rx-adapter-encrypted/interfaces/PatchWalkArgs.md) |

## Returns

`Promise`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;
