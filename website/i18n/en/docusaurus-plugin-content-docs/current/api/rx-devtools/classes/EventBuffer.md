# EventBuffer

Defined in: [rx-devtools/src/buffer.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L12)

事件缓冲区
在 DevTools 断开连接时缓存事件，重连后 flush

FIFO 策略：当缓冲区满时，移除最旧的事件

## Constructors

### Constructor

```ts
new EventBuffer(maxSize?): EventBuffer;
```

Defined in: [rx-devtools/src/buffer.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L36)

#### Parameters

| Parameter  | Type     | Default value      |
| ---------- | -------- | ------------------ |
| `maxSize?` | `number` | `DEFAULT_MAX_SIZE` |

#### Returns

`EventBuffer`

## Accessors

### isEmpty \{#isempty\}

#### Get Signature

```ts
get isEmpty(): boolean;
```

Defined in: [rx-devtools/src/buffer.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L27)

缓冲区是否为空

##### Returns

`boolean`

---

### isFull \{#isfull\}

#### Get Signature

```ts
get isFull(): boolean;
```

Defined in: [rx-devtools/src/buffer.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L32)

缓冲区是否已满

##### Returns

`boolean`

---

### length \{#length\}

#### Get Signature

```ts
get length(): number;
```

Defined in: [rx-devtools/src/buffer.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L17)

当前缓冲区大小

##### Returns

`number`

---

### maxSize \{#maxsize\}

#### Get Signature

```ts
get maxSize(): number;
```

Defined in: [rx-devtools/src/buffer.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L22)

最大缓冲区大小

##### Returns

`number`

## Methods

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-devtools/src/buffer.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L59)

清空缓冲区

#### Returns

`void`

---

### flush() \{#flush\}

```ts
flush(): SerializedEvent[];
```

Defined in: [rx-devtools/src/buffer.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L52)

清空并返回所有缓冲的事件

#### Returns

[`SerializedEvent`](/api/rx-devtools/interfaces/SerializedEvent.md)[]

---

### push() \{#push\}

```ts
push(event): void;
```

Defined in: [rx-devtools/src/buffer.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/buffer.ts#L44)

添加事件到缓冲区

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `event`   | [`SerializedEvent`](/api/rx-devtools/interfaces/SerializedEvent.md) |

#### Returns

`void`
