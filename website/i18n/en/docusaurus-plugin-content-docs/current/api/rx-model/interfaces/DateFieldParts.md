# DateFieldParts

Defined in: [rx-model/src/entity-date.utils.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-date.utils.ts#L30)

日期控件的两段值。

- `date`：ISO 日历日 `YYYY-MM-DD`，与 ui-sdk DatePicker 的值同形；
- `time`：本地 24 小时制时刻 `HH:mm`，与 ui-sdk TimeInput 的值同形。

不适用于当前显示方式的一段为 `null`（如纯日期的 `time`）。

## Properties

### date \{#date\}

```ts
date: string | null;
```

Defined in: [rx-model/src/entity-date.utils.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-date.utils.ts#L32)

ISO 日历日 `YYYY-MM-DD`；没有时为 `null`。

---

### time \{#time\}

```ts
time: string | null;
```

Defined in: [rx-model/src/entity-date.utils.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-date.utils.ts#L34)

本地时刻 `HH:mm`；没有时为 `null`。
