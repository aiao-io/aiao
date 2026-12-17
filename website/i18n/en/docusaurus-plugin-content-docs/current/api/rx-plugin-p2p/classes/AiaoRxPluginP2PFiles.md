# AiaoRxPluginP2PFiles

Defined in: [rx-plugin-p2p/src/plugin.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/plugin.ts#L15)

P2P 插件壳：在 `use()` 时把清单实体登记进本实例配置。

## Remarks

实体只在 `init()`（`connect()` 的第一步）时绑定、建表，所以登记必须早于它，也不能放进 `install()`：
`init()` 失败后立刻重试时，安装会推迟到上一纪元释放完成之后，那时实体已经绑定完毕。
实体留在本实例配置里跨连接纪元复用，断连时由实体管理器按绑定记录解绑。

## Extends

- [`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md)

## Implements

- [`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md)

## Constructors

### Constructor

```ts
new AiaoRxPluginP2PFiles(rx): AiaoRxPluginP2PFiles;
```

Defined in: [rx-plugin-p2p/src/plugin.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/plugin.ts#L25)

#### Parameters

| Parameter | Type                                  | Description                |
| --------- | ------------------------------------- | -------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 要登记清单实体的数据库实例 |

#### Returns

`AiaoRxPluginP2PFiles`

#### Throws

Error 实例已经 `init()`（已调用过 `connect()`）

#### Overrides

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`constructor`](/api/rx/classes/AiaoRxPluginBase.md#constructor)

## Properties

### lifecycle \{#lifecycle\}

```ts
readonly lifecycle: "scoped";
```

Defined in: [rx-plugin-p2p/src/plugin.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/plugin.ts#L17)

作用域式生命周期：不需要 `destroy()`。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`lifecycle`](/api/rx/interfaces/IAiaoRxPlugin.md#lifecycle)

---

### name \{#name\}

```ts
name: Uncapitalize<string> = 'p2pFiles';
```

Defined in: [rx-plugin-p2p/src/plugin.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/plugin.ts#L19)

插件名。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`name`](/api/rx/interfaces/IAiaoRxPlugin.md#name)

---

### rx \{#rx\}

```ts
protected readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/rx-plugin.d.ts:183

#### Inherited from

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`rx`](/api/rx/classes/AiaoRxPluginBase.md#rx)

## Methods

### install() \{#install\}

```ts
install(): void;
```

Defined in: [rx-plugin-p2p/src/plugin.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/plugin.ts#L35)

清单实体已在 `use()` 时登记；连接期间不创建任何资源。

#### Returns

`void`

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`install`](/api/rx/interfaces/IAiaoRxPlugin.md#install)
