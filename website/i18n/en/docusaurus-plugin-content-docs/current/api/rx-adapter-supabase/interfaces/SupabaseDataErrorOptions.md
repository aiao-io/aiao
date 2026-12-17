# SupabaseDataErrorOptions

Defined in: [rx-adapter-supabase/src/errors.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/errors.ts#L68)

[SupabaseDataError](/api/rx-adapter-supabase/classes/SupabaseDataError.md) 从数据库错误体里保留下来的字段

## Properties

### code? \{#code\}

```ts
readonly code?: string;
```

Defined in: [rx-adapter-supabase/src/errors.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/errors.ts#L70)

数据库 / PostgREST 返回的错误码，例如 SQLSTATE `42501`、`RX001`，或 PostgREST 的 `PGRST202`

---

### details? \{#details\}

```ts
readonly details?: string;
```

Defined in: [rx-adapter-supabase/src/errors.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/errors.ts#L72)

数据库错误的 `DETAIL`；rx 自己抛的错误（如 `RX001`）在这里放 JSON 形式的定位信息
