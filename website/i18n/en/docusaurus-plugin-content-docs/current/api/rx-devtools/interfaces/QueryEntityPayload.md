# QueryEntityPayload

Defined in: [rx-devtools/src/types.ts:298](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L298)

实体查询命令参数。

## Properties

### entityName \{#entityname\}

```ts
entityName: string;
```

Defined in: [rx-devtools/src/types.ts:299](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L299)

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx-devtools/src/types.ts:312](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L312)

---

### namespace? \{#namespace\}

```ts
namespace?: string;
```

Defined in: [rx-devtools/src/types.ts:311](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L311)

实体所属 namespace。

#### Remarks

上游用 `namespace:name` 作实体身份，不同 namespace 下允许重名
（见 `SchemaManager`）。省略时若名称在全库唯一则按该实体处理；
存在同名实体时返回结构化错误，**不会**随意挑一个 —— 挑错会查到别的库、
并套用另一个 namespace 的加密字段集。

现阶段为可选字段以兼容旧扩展；后续破坏性版本再改为必填。
