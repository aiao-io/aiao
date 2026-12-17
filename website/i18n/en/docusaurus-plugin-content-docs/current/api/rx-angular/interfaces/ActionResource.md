---
sidebar_label: 'ActionResource⟨Options, RT⟩'
---

# ActionResource`<Options, RT>`

Defined in: [rx-angular/src/use-action.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-action.ts#L16)

[useAction](/api/rx-angular/functions/useAction.md) 的返回值。

## Type Parameters

| Type Parameter                                | Description                             |
| --------------------------------------------- | --------------------------------------- |
| <a id="type-parameter-options"></a> `Options` | `execute` 的入参类型；无入参时为 `void` |
| <a id="type-parameter-rt"></a> `RT`           | 异步函数的返回值类型                    |

## Properties

### execute \{#execute\}

```ts
readonly execute: (options) => Promise<RT>;
```

Defined in: [rx-angular/src/use-action.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-action.ts#L20)

触发一次调用；错误原样冒泡给调用方。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `options` | `Options` |

#### Returns

`Promise`&lt;`RT`&gt;

---

### isPending \{#ispending\}

```ts
readonly isPending: Signal<boolean>;
```

Defined in: [rx-angular/src/use-action.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-action.ts#L18)

是否还有在途调用；并发时按**计数**判断，最后一个 settle 后才回到 `false`。
