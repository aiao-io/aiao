# UseBoardStorage

Defined in: [rx-plugin-board-angular/src/use-board.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L62)

本地记录存储：记住上次打开的板（默认 localStorage，测试注入内存表）。

## Methods

### get() \{#get\}

```ts
get(key): string | null;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L63)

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

Defined in: [rx-plugin-board-angular/src/use-board.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L64)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |
| `value`   | `string` |

#### Returns

`void`
