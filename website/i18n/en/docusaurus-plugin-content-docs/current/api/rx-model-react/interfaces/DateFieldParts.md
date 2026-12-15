# DateFieldParts

Defined in: packages/rx-model/dist/entity-date.utils.d.ts:12

日期控件的两段值。

- `date`：ISO 日历日 `YYYY-MM-DD`，与 ui-sdk DatePicker 的值同形；
- `time`：本地 24 小时制时刻 `HH:mm`，与 ui-sdk TimeInput 的值同形。

不适用于当前显示方式的一段为 `null`（如纯日期的 `time`）。

## Properties

### date \{#date\}

```ts
date: string | null;
```

Defined in: packages/rx-model/dist/entity-date.utils.d.ts:14

ISO 日历日 `YYYY-MM-DD`；没有时为 `null`。

---

### time \{#time\}

```ts
time: string | null;
```

Defined in: packages/rx-model/dist/entity-date.utils.d.ts:16

本地时刻 `HH:mm`；没有时为 `null`。
