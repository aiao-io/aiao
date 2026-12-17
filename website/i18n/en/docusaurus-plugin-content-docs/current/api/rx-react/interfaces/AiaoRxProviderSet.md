---
sidebar_label: 'AiaoRxProviderSet⟨T⟩'
---

# AiaoRxProviderSet`<T>`

Defined in: [rx-react/src/rx-react.tsx:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L58)

一组相互隔离的 AiaoRx Provider 与读取 hook。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Properties

### AiaoRxProvider \{#aiaorxprovider\}

```ts
AiaoRxProvider: AiaoRxProviderType<T>;
```

Defined in: [rx-react/src/rx-react.tsx:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L60)

与 `useAiaoRx` 共享 context 的 Provider 组件。

---

### useAiaoRx \{#useaiaorx\}

```ts
useAiaoRx: UseAiaoRx<T>;
```

Defined in: [rx-react/src/rx-react.tsx:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L62)

读取显式传入或 context 中的数据库实例；未就绪时抛错。

---

### useAiaoRxOptional \{#useaiaorxoptional\}

```ts
useAiaoRxOptional: UseAiaoRxOptional<T>;
```

Defined in: [rx-react/src/rx-react.tsx:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L64)

读取显式传入或 context 中的数据库实例；未就绪时返回 `undefined`。

---

### useHasAiaoRxProvider \{#usehasaiaorxprovider\}

```ts
useHasAiaoRxProvider: () => boolean;
```

Defined in: [rx-react/src/rx-react.tsx:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L66)

组件树中有没有本套的 Provider；与数据库是否就绪、是否创建失败无关。

#### Returns

`boolean`
