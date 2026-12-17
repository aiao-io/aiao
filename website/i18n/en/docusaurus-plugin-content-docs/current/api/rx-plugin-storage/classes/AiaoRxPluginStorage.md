# AiaoRxPluginStorage

Defined in: [rx-plugin-storage/src/plugin.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/plugin.ts#L24)

把 [AiaoRxFileStorage](/api/rx-plugin-storage/classes/AiaoRxFileStorage.md) 安装到单个 AiaoRx 实例的插件生命周期对象。

## Remarks

三处宿主改动各占一条作用域条目——建服务、挂 `rx.storage`、注册 metadata 实体——
断开连接时按逆序退回：先摘实体、再摘属性、最后等 storage 排空。改造前这三件事
分散在构造函数、`install()`、`destroy()` 里，靠 `#ownsStorage` / `#registeredEntity`
两个布尔量对账；现在清单在作用域里，插件不再自己记。

服务只在**连接期间**存在：`storage` 在安装前与拆卸后都是 `undefined`。

## Extends

- [`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md)

## Implements

- [`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md)

## Constructors

### Constructor

```ts
new AiaoRxPluginStorage(rx, options?): AiaoRxPluginStorage;
```

Defined in: [rx-plugin-storage/src/plugin.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/plugin.ts#L38)

创建 storage 插件生命周期对象。

#### Parameters

| Parameter  | Type                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                           |
| `options?` | [`AiaoRxStoragePluginOptions`](/api/rx-plugin-storage/interfaces/AiaoRxStoragePluginOptions.md) |

#### Returns

`AiaoRxPluginStorage`

#### Overrides

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`constructor`](/api/rx/classes/AiaoRxPluginBase.md#constructor)

## Properties

### lifecycle \{#lifecycle\}

```ts
readonly lifecycle: "scoped";
```

Defined in: [rx-plugin-storage/src/plugin.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/plugin.ts#L28)

已迁移到作用域拆卸，宿主不再调用 `destroy()`。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`lifecycle`](/api/rx/interfaces/IAiaoRxPlugin.md#lifecycle)

---

### name \{#name\}

```ts
readonly name: "storage";
```

Defined in: [rx-plugin-storage/src/plugin.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/plugin.ts#L30)

AiaoRx 插件唯一名称。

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

## Accessors

### storage \{#storage\}

#### Get Signature

```ts
get storage(): AiaoRxFileStorage | undefined;
```

Defined in: [rx-plugin-storage/src/plugin.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/plugin.ts#L33)

当前连接纪元的文件存储服务；安装前与拆卸后为 `undefined`。

##### Returns

[`AiaoRxFileStorage`](/api/rx-plugin-storage/classes/AiaoRxFileStorage.md) \| `undefined`

## Methods

### install() \{#install\}

```ts
install(scope): void;
```

Defined in: [rx-plugin-storage/src/plugin.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/plugin.ts#L44)

建服务、挂 `rx.storage`、注册 metadata 实体，三步各自登记撤销条目。

#### Parameters

| Parameter | Type                                                     |
| --------- | -------------------------------------------------------- |
| `scope`   | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md) |

#### Returns

`void`

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`install`](/api/rx/interfaces/IAiaoRxPlugin.md#install)
