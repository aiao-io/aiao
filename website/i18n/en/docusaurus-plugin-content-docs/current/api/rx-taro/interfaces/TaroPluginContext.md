# TaroPluginContext

Defined in: [rx-taro/src/index.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-taro/src/index.ts#L45)

**`Experimental`**

本插件用到的 Taro 插件上下文，结构上兼容 `@tarojs/service` 的 `IPluginContext`。

## Properties

### paths \{#paths\}

```ts
readonly paths: object;
```

Defined in: [rx-taro/src/index.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-taro/src/index.ts#L47)

**`Experimental`**

项目路径；`appPath` 是 app 根目录，从这里解析 adapter。

#### appPath

```ts
readonly appPath: string;
```

## Methods

### modifyRunnerOpts() \{#modifyrunneropts\}

```ts
modifyRunnerOpts(hook): void;
```

Defined in: [rx-taro/src/index.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-taro/src/index.ts#L49)

**`Experimental`**

在 runner 启动前修改项目配置；Taro 会 await 它。

#### Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `hook`    | (`args`) => `void` |

#### Returns

`void`
