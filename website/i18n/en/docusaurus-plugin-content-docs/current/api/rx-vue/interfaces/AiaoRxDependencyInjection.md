---
sidebar_label: 'AiaoRxDependencyInjection⟨T⟩'
---

# AiaoRxDependencyInjection`<T>`

Defined in: [rx-vue/src/rx-vue.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L43)

[makeAiaoRxDependencyInjector](/api/rx-vue/functions/makeAiaoRxDependencyInjector.md) 产出的一组互相隔离的 provider / injector。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Properties

### injectAiaoRx \{#injectaiaorx\}

```ts
injectAiaoRx: () => T | undefined;
```

Defined in: [rx-vue/src/rx-vue.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L47)

注入当前已就绪的数据库实例；无 provider 或未就绪时返回 `undefined`。

#### Returns

`T` \| `undefined`

---

### injectAiaoRxRef \{#injectaiaorxref\}

```ts
injectAiaoRxRef: (quiet?) =>
  | Readonly<Ref<T | undefined, T | undefined>>
  | undefined;
```

Defined in: [rx-vue/src/rx-vue.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L49)

注入数据库的响应式引用；无 provider 时返回 `undefined`，`quiet` 为真时不告警。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `quiet?`  | `boolean` |

#### Returns

\| `Readonly`&lt;`Ref`&lt;`T` \| `undefined`, `T` \| `undefined`&gt;&gt;
\| `undefined`

---

### provideAiaoRx \{#provideaiaorx\}

```ts
provideAiaoRx: (db) => void;
```

Defined in: [rx-vue/src/rx-vue.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L45)

在当前组件上提供数据库，供其后代注入。

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `db`      | [`AiaoRxInput`](/api/rx-vue/type-aliases/AiaoRxInput.md)&lt;`T`&gt; |

#### Returns

`void`
