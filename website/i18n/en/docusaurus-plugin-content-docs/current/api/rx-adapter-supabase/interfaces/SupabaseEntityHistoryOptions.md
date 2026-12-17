# SupabaseEntityHistoryOptions

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L82)

读变更历史的分页选项（US-229）

## Properties

### afterId? \{#afterid\}

```ts
afterId?: number;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L84)

只返回 id 大于它的历史，传上一页最后一条的 `id`；不传从头读

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L87)

一页最多几条，1～1000；不传时服务端取 100
