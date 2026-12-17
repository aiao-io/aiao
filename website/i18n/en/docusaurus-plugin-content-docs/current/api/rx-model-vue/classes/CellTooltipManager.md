# CellTooltipManager

Defined in: packages/rx-model/dist/entity-table/vtable/table-tooltip.d.ts:14

单元格错误 tooltip 生命周期管理

## Constructors

### Constructor

```ts
new CellTooltipManager(): CellTooltipManager;
```

#### Returns

`CellTooltipManager`

## Methods

### cleanup() \{#cleanup\}

```ts
cleanup(): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-tooltip.d.ts:25

销毁时清理定时器

#### Returns

`void`

---

### hide() \{#hide\}

```ts
hide(setTooltip): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-tooltip.d.ts:23

隐藏 tooltip

#### Parameters

| Parameter    | Type              |
| ------------ | ----------------- |
| `setTooltip` | (`tip`) => `void` |

#### Returns

`void`

---

### showError() \{#showerror\}

```ts
showError(
   table,
   col,
   row,
   content,
   setTooltip,
   delay?
): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-tooltip.d.ts:17

延迟显示错误 tooltip

#### Parameters

| Parameter    | Type              |
| ------------ | ----------------- |
| `table`      | `ListTableAll`    |
| `col`        | `number`          |
| `row`        | `number`          |
| `content`    | `string`          |
| `setTooltip` | (`tip`) => `void` |
| `delay?`     | `number`          |

#### Returns

`void`
