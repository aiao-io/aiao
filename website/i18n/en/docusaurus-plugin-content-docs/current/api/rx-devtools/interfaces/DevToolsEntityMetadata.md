# DevToolsEntityMetadata

Defined in: [rx-devtools/src/connector-types.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L71)

DevTools 实际读取的实体元数据子集。

## Remarks

有意比上游 `EntityMetadata` 宽（`ReadonlyMap<string, unknown>` 而非
`Map<string, EntityPropertyMetadata>`）：连接器只取 `keys()` 当作加密字段名单，
不碰值。真实 `EntityMetadata` 可赋值给本类型，该方向由
`rx-contract.spec.ts` 的编译契约守住。

## Properties

### computedPropertyMap? \{#computedpropertymap\}

```ts
readonly computedPropertyMap?: ReadonlyMap<string, unknown>;
```

Defined in: [rx-devtools/src/connector-types.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L81)

计算属性元数据；连接器只读取名称与显示名。

---

### displayName? \{#displayname\}

```ts
readonly displayName?: string;
```

Defined in: [rx-devtools/src/connector-types.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L85)

实体显示名。

---

### encryptedPropertyMap? \{#encryptedpropertymap\}

```ts
readonly encryptedPropertyMap?: ReadonlyMap<string, unknown>;
```

Defined in: [rx-devtools/src/connector-types.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L77)

声明为加密列的字段名集合；只读取键。

---

### foreignKeyRelationMap? \{#foreignkeyrelationmap\}

```ts
readonly foreignKeyRelationMap?: ReadonlyMap<string, unknown>;
```

Defined in: [rx-devtools/src/connector-types.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L83)

外键关系元数据；连接器只读取关系类型与展示名称。

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-devtools/src/connector-types.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L73)

实体名称。

---

### namespace? \{#namespace\}

```ts
readonly namespace?: string;
```

Defined in: [rx-devtools/src/connector-types.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L75)

实体所属 namespace；省略时按 `'public'` 处理。

---

### propertyMap? \{#propertymap\}

```ts
readonly propertyMap?: ReadonlyMap<string, unknown>;
```

Defined in: [rx-devtools/src/connector-types.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L79)

普通属性元数据；连接器只读取安全字段投影。
