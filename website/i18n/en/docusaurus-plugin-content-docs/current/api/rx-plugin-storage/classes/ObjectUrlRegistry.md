# ObjectUrlRegistry

Defined in: [rx-plugin-storage/src/object-url.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/object-url.ts#L23)

统一管理对象 URL 的创建与回收。

注册表持有自己创建的 URL；调用方可逐个 revoke，或在宿主销毁时一次 clear。

## Constructors

### Constructor

```ts
new ObjectUrlRegistry(createImpl?, revokeImpl?): ObjectUrlRegistry;
```

Defined in: [rx-plugin-storage/src/object-url.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/object-url.ts#L37)

创建注册表。

#### Parameters

| Parameter     | Type                 | Description                                         |
| ------------- | -------------------- | --------------------------------------------------- |
| `createImpl?` | (`blob`) => `string` | 对象 URL 创建函数，默认使用 `URL.createObjectURL`。 |
| `revokeImpl?` | (`url`) => `void`    | 对象 URL 回收函数，默认使用 `URL.revokeObjectURL`。 |

#### Returns

`ObjectUrlRegistry`

## Accessors

### size \{#size\}

#### Get Signature

```ts
get size(): number;
```

Defined in: [rx-plugin-storage/src/object-url.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/object-url.ts#L27)

尚未回收的对象 URL 数量。

##### Returns

`number`

## Methods

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-plugin-storage/src/object-url.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/object-url.ts#L67)

回收注册表仍持有的全部对象 URL。

#### Returns

`void`

---

### create() \{#create\}

```ts
create(blob): string;
```

Defined in: [rx-plugin-storage/src/object-url.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/object-url.ts#L43)

创建并登记一个对象 URL。

#### Parameters

| Parameter | Type   |
| --------- | ------ |
| `blob`    | `Blob` |

#### Returns

`string`

---

### createPreview() \{#createpreview\}

```ts
createPreview(blob, type?): StoragePreviewResult;
```

Defined in: [rx-plugin-storage/src/object-url.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/object-url.ts#L50)

创建带一次性 dispose 回调的预览结果。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `blob`    | `Blob`   |
| `type?`   | `string` |

#### Returns

[`StoragePreviewResult`](/api/rx-plugin-storage/interfaces/StoragePreviewResult.md)

---

### revoke() \{#revoke\}

```ts
revoke(url): void;
```

Defined in: [rx-plugin-storage/src/object-url.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/object-url.ts#L61)

回收已登记的 URL；未知或已回收的 URL 是空操作。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `url`     | `string` |

#### Returns

`void`
