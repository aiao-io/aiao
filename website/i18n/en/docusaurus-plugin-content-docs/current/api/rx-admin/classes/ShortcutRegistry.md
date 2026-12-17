# ShortcutRegistry

Defined in: [rx-admin/src/shortcuts/registry.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L102)

快捷键注册中心：统一监听、平台差异、输入框与输入法保护、偏好开关。

## Remarks

外壳内置几条快捷键，应用通过 [ShortcutRegistry.register](#register) 追加自己的，
所有已注册项都会出现在偏好抽屉的「快捷键」页签并可单独启停。

## Constructors

### Constructor

```ts
new ShortcutRegistry(options): ShortcutRegistry;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L113)

创建注册中心。

#### Parameters

| Parameter             | Type                                                                                                                                                                             | Description      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `options`             | \{ `platform`: [`ShortcutPlatform`](/api/rx-admin/type-aliases/ShortcutPlatform.md); `preferences`: [`ShortcutPreferences`](/api/rx-admin/interfaces/ShortcutPreferences.md); \} | 偏好与运行平台。 |
| `options.platform`    | [`ShortcutPlatform`](/api/rx-admin/type-aliases/ShortcutPlatform.md)                                                                                                             | -                |
| `options.preferences` | [`ShortcutPreferences`](/api/rx-admin/interfaces/ShortcutPreferences.md)                                                                                                         | -                |

#### Returns

`ShortcutRegistry`

## Properties

### list \{#list\}

```ts
readonly list: ReadableStore<readonly ShortcutInfo[]>;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L107)

已注册快捷键的界面信息，随注册与偏好变化。

## Methods

### attach() \{#attach\}

```ts
attach(target): () => void;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L190)

在目标上以捕获阶段监听 keydown，先于业务组件处理。

#### Parameters

| Parameter | Type                                                           | Description       |
| --------- | -------------------------------------------------------------- | ----------------- |
| `target`  | [`ShortcutTarget`](/api/rx-admin/interfaces/ShortcutTarget.md) | 通常是 `window`。 |

#### Returns

取消监听函数。

() => `void`

---

### handle() \{#handle\}

```ts
handle(event): boolean;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L175)

处理一次键盘事件。

#### Parameters

| Parameter | Type                                                                         | Description |
| --------- | ---------------------------------------------------------------------------- | ----------- |
| `event`   | [`ShortcutKeyboardEvent`](/api/rx-admin/interfaces/ShortcutKeyboardEvent.md) | 键盘事件。  |

#### Returns

`boolean`

命中并已处理返回 `true`。

---

### isEnabled() \{#isenabled\}

```ts
isEnabled(id): boolean;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L155)

快捷键当前是否启用。

#### Parameters

| Parameter | Type     | Description  |
| --------- | -------- | ------------ |
| `id`      | `string` | 快捷键标识。 |

#### Returns

`boolean`

总开关开启且未被单独关闭时为 `true`。

---

### register() \{#register\}

```ts
register(definition): () => void;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L134)

注册快捷键。

#### Parameters

| Parameter    | Type                                                                   | Description |
| ------------ | ---------------------------------------------------------------------- | ----------- |
| `definition` | [`ShortcutDefinition`](/api/rx-admin/interfaces/ShortcutDefinition.md) | 声明。      |

#### Returns

注销函数。

() => `void`

#### Throws

组合键非法、id 重复，或在本实例的平台上与已注册项命中同一次按键（mac 上 `Mod` 即 `Meta`，其他平台即 `Ctrl`）时抛错。

---

### setEnabled() \{#setenabled\}

```ts
setEnabled(id, enabled): void;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L165)

单独启停一条快捷键。

#### Parameters

| Parameter | Type      | Description  |
| --------- | --------- | ------------ |
| `id`      | `string`  | 快捷键标识。 |
| `enabled` | `boolean` | 是否启用。   |

#### Returns

`void`
