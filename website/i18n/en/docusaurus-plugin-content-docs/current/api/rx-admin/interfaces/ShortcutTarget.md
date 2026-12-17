# ShortcutTarget

Defined in: [rx-admin/src/shortcuts/registry.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L32)

可挂载键盘监听的目标，`window` / `document` 天然满足。

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener(
   type,
   listener,
   capture
): void;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L34)

注册监听。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `type`     | `"keydown"`         |
| `listener` | (`event`) => `void` |
| `capture`  | `boolean`           |

#### Returns

`void`

---

### removeEventListener() \{#removeeventlistener\}

```ts
removeEventListener(
   type,
   listener,
   capture
): void;
```

Defined in: [rx-admin/src/shortcuts/registry.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/registry.ts#L36)

移除监听。

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `type`     | `"keydown"`         |
| `listener` | (`event`) => `void` |
| `capture`  | `boolean`           |

#### Returns

`void`
