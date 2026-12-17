# SupabaseAdapterOptions

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L153)

Supabase Adapter 配置选项

支持两种初始化方式：

1. 传入 URL + Key，适配器内部创建客户端
2. 传入已有的 SupabaseClient 实例，复用现有客户端

## Extends

- [`IAiaoRxAdapterOptions`](/api/rx/type-aliases/IAiaoRxAdapterOptions.md)

## Properties

### client? \{#client\}

```ts
client?: SupabaseClient<any, "public", "public", any, any>;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L161)

自定义 Supabase 客户端（优先级高于 URL + Key）

---

### rlsCheck? \{#rlscheck\}

```ts
rlsCheck?: boolean | SupabaseRlsCheckOptions;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L175)

连接时执行 RLS 自检。

- `false`: 禁用自检
- `true` / `undefined`: 使用默认 RPC `rx_check_rls`，失败时告警但不中断连接
- `object`: 自定义 RPC、失败模式或检查表列表

#### Remarks

自检只确认目标表存在且已启用 RLS。事务写 RPC 以 `SECURITY INVOKER` 执行，
因而目标表权限和 RLS policy 都按调用者身份判定，不要求 `FORCE ROW LEVEL SECURITY`。
自检不验证 policy 内容、认证 claims、tenant ownership 或表级 grants。

---

### supabaseKey? \{#supabasekey\}

```ts
supabaseKey?: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L158)

Supabase API Key（与 supabaseUrl 配合使用）

---

### supabaseUrl? \{#supabaseurl\}

```ts
supabaseUrl?: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L155)

Supabase 项目 URL（与 supabaseKey 配合使用）
