# RootBinding

Defined in: [rx-admin/src/shell/root-binding.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/root-binding.ts#L34)

增量写入根节点属性与样式的绑定。

## Methods

### apply() \{#apply\}

```ts
apply(attributes, style): void;
```

Defined in: [rx-admin/src/shell/root-binding.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/root-binding.ts#L40)

写入属性与样式；上一次写过而这次没有的会被移除。

#### Parameters

| Parameter    | Type                                                 | Description                           |
| ------------ | ---------------------------------------------------- | ------------------------------------- |
| `attributes` | `Readonly`&lt;`Record`&lt;`string`, `string`&gt;&gt; | 属性。                                |
| `style`      | `Readonly`&lt;`Record`&lt;`string`, `string`&gt;&gt; | 样式（自定义属性或普通 CSS 属性名）。 |

#### Returns

`void`

---

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-admin/src/shell/root-binding.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/root-binding.ts#L42)

移除写入过的全部属性与样式。

#### Returns

`void`
