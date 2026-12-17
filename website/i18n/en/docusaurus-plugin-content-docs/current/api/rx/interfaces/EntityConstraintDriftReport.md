# EntityConstraintDriftReport

Defined in: [rx/src/system/constraint-drift.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L29)

一张实体表的漂移比对输入。

## Properties

### actual \{#actual\}

```ts
actual: readonly string[];
```

Defined in: [rx/src/system/constraint-drift.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L39)

库里实际的约束名（适配器已过滤到比对范围内）

---

### changed? \{#changed\}

```ts
changed?: readonly string[];
```

Defined in: [rx/src/system/constraint-drift.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L41)

同名对象的实际定义与声明不符；目录读取方按白名单结构比对

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/system/constraint-drift.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L31)

实体名（元数据里的 `name`）

---

### expected \{#expected\}

```ts
expected: readonly string[];
```

Defined in: [rx/src/system/constraint-drift.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L37)

元数据确定性生成的约束名（`ck_` / `uq_` / `ex_`，由适配器按本方言的对象形态拼好）

---

### tableMissing \{#tablemissing\}

```ts
tableMissing: boolean;
```

Defined in: [rx/src/system/constraint-drift.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L35)

表本身在目录里不存在（缺表）。与「有表但约束不一致」分开点名（fail-fast）。

---

### tableName \{#tablename\}

```ts
tableName: string;
```

Defined in: [rx/src/system/constraint-drift.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L33)

表名（元数据里的 `tableName`）
