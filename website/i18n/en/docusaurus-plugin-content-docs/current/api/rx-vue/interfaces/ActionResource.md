---
sidebar_label: 'ActionResource⟨Options, RT⟩'
---

# ActionResource`<Options, RT>`

Defined in: [rx-vue/src/use-action.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-action.ts#L11)

被包装后的异步操作。

## Type Parameters

| Type Parameter                                | Description                   |
| --------------------------------------------- | ----------------------------- |
| <a id="type-parameter-options"></a> `Options` | 调用参数类型；`void` 表示无参 |
| <a id="type-parameter-rt"></a> `RT`           | 异步函数的返回类型            |

## Properties

### execute \{#execute\}

```ts
readonly execute: (options) => Promise<RT>;
```

Defined in: [rx-vue/src/use-action.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-action.ts#L21)

调用被包装的异步函数。

#### Parameters

| Parameter | Type      | Description          |
| --------- | --------- | -------------------- |
| `options` | `Options` | 原样透传给被包装函数 |

#### Returns

`Promise`&lt;`RT`&gt;

被包装函数的返回值，原样透传

#### Throws

被包装函数抛出的任何错误，原样冒泡（不吞、不归一化）

---

### isPending \{#ispending\}

```ts
readonly isPending: ComputedRef<boolean>;
```

Defined in: [rx-vue/src/use-action.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-action.ts#L13)

是否**还有**调用在途；按未完成调用计数，不是布尔标志。
