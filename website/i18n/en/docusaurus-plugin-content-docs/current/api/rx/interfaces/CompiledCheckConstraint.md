# CompiledCheckConstraint

Defined in: [rx/src/entity/check-constraint.ts:456](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L456)

编译实体级 CHECK 为 `{ name, expression }`：约束名 + 规范化表达式。

## Properties

### expression \{#expression\}

```ts
expression: string;
```

Defined in: [rx/src/entity/check-constraint.ts:460](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L460)

规范化 SQL 表达式（可直接嵌入 `CONSTRAINT ... CHECK (...)`）。

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx/src/entity/check-constraint.ts:458](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L458)

确定性约束名（含 `ck_` 前缀与表达式哈希）。
