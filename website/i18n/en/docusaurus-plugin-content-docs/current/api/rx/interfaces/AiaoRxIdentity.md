# AiaoRxIdentity

Defined in: [rx/src/system/identity-binding.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L31)

本地库所属的身份

## Remarks

两个字段都只在内存里使用：库里记的、库名里用的都是它们的不可逆摘要。

## Properties

### scope \{#scope\}

```ts
readonly scope: string;
```

Defined in: [rx/src/system/identity-binding.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L42)

后端标识：同一个身份在不同后端是不同的库

#### Remarks

必须与远端适配器的 `callerIdentity()` 报告的值逐字相同：核对是严格相等，不做归一化，
库名与库里的绑定也都按原文取摘要。Supabase 适配器报告的是项目 URL 的 origin（`new URL(supabaseUrl).origin`），
尾斜杠、路径段、大小写不同都算另一个后端。

#### Example

```ts
'https://project-a.supabase.co';
```

---

### subject \{#subject\}

```ts
readonly subject: string;
```

Defined in: [rx/src/system/identity-binding.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L50)

身份：未登录用 [RX\_ANONYMOUS\_SUBJECT](/api/rx/variables/RX_ANONYMOUS_SUBJECT.md)，登录用用户 id

#### Remarks

必须与远端适配器的 `callerIdentity()` 报告的值同口径。
