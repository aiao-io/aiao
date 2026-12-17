# WaSqliteEmscriptenModule

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L171)

wa-sqlite Emscripten 模块中由 adapter 与 VFS 直接使用的字段。

只声明所有目标构建都导出的最小集合：`@subframe7536/sqlite-wasm` 的 glue 只把
`HEAPU8` / `HEAP32` 挂到模块对象上（两者都会在内存增长时被重新赋值），
`HEAPU32` / `HEAPF64` 仅存在于 glue 闭包内部，只能经 `setValue` 访问。

## Properties

### HEAP32 \{#heap32\}

```ts
readonly HEAP32: Int32Array;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L172)

---

### HEAPU8 \{#heapu8\}

```ts
readonly HEAPU8: Uint8Array<ArrayBuffer>;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L173)

## Methods

### \_sqlite3\_next\_stmt() \{#_sqlite3_next_stmt\}

```ts
_sqlite3_next_stmt(database, statement): number;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L174)

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `database`  | `number` |
| `statement` | `number` |

#### Returns

`number`

---

### setValue() \{#setvalue\}

```ts
setValue(
   pointer,
   value,
   type
): void;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L177)

#### Parameters

| Parameter | Type       |
| --------- | ---------- |
| `pointer` | `number`   |
| `value`   | `number`   |
| `type`    | `"double"` |

#### Returns

`void`

---

### stringToUTF8() \{#stringtoutf8\}

```ts
stringToUTF8(
   value,
   pointer,
   maximumBytes
): void;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L176)

#### Parameters

| Parameter      | Type     |
| -------------- | -------- |
| `value`        | `string` |
| `pointer`      | `number` |
| `maximumBytes` | `number` |

#### Returns

`void`

---

### UTF8ToString() \{#utf8tostring\}

```ts
UTF8ToString(pointer): string;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L175)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `pointer` | `number` |

#### Returns

`string`
