# TaroCompilerOptions

Defined in: [rx-taro/src/index.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-taro/src/index.ts#L21)

**`Experimental`**

Taro 的编译器配置（对象写法）。

## Indexable

```ts
[key: string]: unknown
```

**`Experimental`**

## Properties

### type \{#type\}

```ts
readonly type: string;
```

Defined in: [rx-taro/src/index.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-taro/src/index.ts#L24)

**`Experimental`**

编译器类型；本插件只接受 `'vite'`。

---

### vitePlugins? \{#viteplugins\}

```ts
readonly vitePlugins?: readonly unknown[];
```

Defined in: [rx-taro/src/index.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-taro/src/index.ts#L26)

**`Experimental`**

追加给 vite 的插件；Taro 只认数组。
