---
sidebar_label: 'Plugin⟨Options⟩'
---

# Plugin`<Options>`

```ts
type Plugin<Options> = (aiaoRx, options?) => IAiaoRxPlugin;
```

Defined in: [rx/src/rx-plugin.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L201)

AiaoRx 插件

## Type Parameters

| Type Parameter                                | Default type |
| --------------------------------------------- | ------------ |
| <a id="type-parameter-options"></a> `Options` | `never`      |

## Parameters

| Parameter  | Type                                  |
| ---------- | ------------------------------------- |
| `aiaoRx`   | [`AiaoRx`](/api/rx/classes/AiaoRx.md) |
| `options?` | `Options`                             |

## Returns

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md)
