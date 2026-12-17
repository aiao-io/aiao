# RemoteMessageEntry

Defined in: [rx-i18n/src/entities.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L85)

远端目录缓存，和 MessageEntry 分表以隔离 QueryCache orphan 清理。

## Implements

- [`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md)

## Constructors

### Constructor

```ts
new RemoteMessageEntry(): RemoteMessageEntry;
```

#### Returns

`RemoteMessageEntry`

## Properties

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-i18n/src/entities.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L87)

locale、namespace、key 的确定性 JSON 编码。

#### Implementation of

[`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md).[`id`](/api/rx-i18n/classes/MessageEntry.md#id)

---

### key \{#key\}

```ts
key: string;
```

Defined in: [rx-i18n/src/entities.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L93)

文案键。

#### Implementation of

[`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md).[`key`](/api/rx-i18n/classes/MessageEntry.md#key)

---

### locale \{#locale\}

```ts
locale: string;
```

Defined in: [rx-i18n/src/entities.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L89)

规范化语言。

#### Implementation of

[`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md).[`locale`](/api/rx-i18n/classes/MessageEntry.md#locale)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-i18n/src/entities.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L91)

命名空间。

#### Implementation of

[`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md).[`namespace`](/api/rx-i18n/classes/MessageEntry.md#namespace)

---

### source \{#source\}

```ts
source: MessageSource;
```

Defined in: [rx-i18n/src/entities.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L97)

远端缓存的来源标记。

#### Implementation of

[`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md).[`source`](/api/rx-i18n/classes/MessageEntry.md#source)

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx-i18n/src/entities.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L99)

最近更新时间。

#### Implementation of

[`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md).[`updatedAt`](/api/rx-i18n/classes/MessageEntry.md#updatedat)

---

### value \{#value\}

```ts
value: string;
```

Defined in: [rx-i18n/src/entities.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L95)

ICU 源文案。

#### Implementation of

[`MessageEntry`](/api/rx-i18n/classes/MessageEntry.md).[`value`](/api/rx-i18n/classes/MessageEntry.md#value)
