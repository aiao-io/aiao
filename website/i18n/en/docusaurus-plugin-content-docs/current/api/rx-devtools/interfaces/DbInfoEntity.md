# DbInfoEntity

Defined in: [rx-devtools/src/types.ts:204](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L204)

`DB_INFO` 中单个实体的摘要。

## Properties

### encryptedFields \{#encryptedfields\}

```ts
encryptedFields: string[];
```

Defined in: [rx-devtools/src/types.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L210)

该实体被 metadata 标记为加密的顶层字段名；查询结果里这些字段已被遮罩。

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx-devtools/src/types.ts:206](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L206)

实体名（不含 namespace）。

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-devtools/src/types.ts:208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L208)

实体所属 namespace；未声明时为 `'public'`。
