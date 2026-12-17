# SupabaseEntitySyncInfo

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L93)

实体在远端的同步登记（`rx_entity_sync_info()` 的结果，US-033）

## Properties

### bucketed \{#bucketed\}

```ts
bucketed: boolean;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L104)

业务表有 `rx_bucket` 列、按授权分区同步时为 `true`

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L98)

实体名

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L95)

实体命名空间，即业务表所在 schema

---

### tableName \{#tablename\}

```ts
tableName: string | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L101)

业务表名；实体没经 `rx_enable_sync_for_table` 登记过时为 `null`
