# UseBoardStorage

Defined in: [rx-plugin-board-vue/src/use-board.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L58)

本地记录存储：记住上次打开的板（默认 localStorage，测试注入内存表）。

## Methods

### get() \{#get\}

```ts
get(key): string | null;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L59)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`string` \| `null`

---

### set() \{#set\}

```ts
set(key, value): void;
```

Defined in: [rx-plugin-board-vue/src/use-board.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-vue/src/use-board.ts#L60)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |
| `value`   | `string` |

#### Returns

`void`
