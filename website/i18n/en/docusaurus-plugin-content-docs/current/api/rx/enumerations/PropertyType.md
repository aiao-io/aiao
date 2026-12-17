# PropertyType

Defined in: [rx/src/entity/property-types.interface.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L116)

实体属性类型枚举
定义实体属性支持的数据类型

## Enumeration Members

### bigint \{#bigint\}

```ts
bigint: 'bigint';
```

Defined in: [rx/src/entity/property-types.interface.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L149)

有符号 64 位整数

#### Remarks

运行时只接受 `bigint`；详见 [BigIntProperty](/api/rx/interfaces/BigIntProperty.md)。

---

### binary \{#binary\}

```ts
binary: 'binary';
```

Defined in: [rx/src/entity/property-types.interface.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L167)

字节序列（`Uint8Array`）

#### Remarks

运行时值类型为 `Uint8Array`；详见 [BinaryProperty](/api/rx/interfaces/BinaryProperty.md)。

---

### boolean \{#boolean\}

```ts
boolean: 'boolean';
```

Defined in: [rx/src/entity/property-types.interface.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L154)

布尔值

---

### date \{#date\}

```ts
date: 'date';
```

Defined in: [rx/src/entity/property-types.interface.ts:159](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L159)

日期时间

---

### enum \{#enum\}

```ts
enum: "enum";
```

Defined in: [rx/src/entity/property-types.interface.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L131)

枚举

---

### integer \{#integer\}

```ts
integer: 'integer';
```

Defined in: [rx/src/entity/property-types.interface.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L141)

整数

---

### json \{#json\}

```ts
json: 'json';
```

Defined in: [rx/src/entity/property-types.interface.ts:189](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L189)

JSON 对象

---

### keyValue \{#keyvalue\}

```ts
keyValue: 'keyValue';
```

Defined in: [rx/src/entity/property-types.interface.ts:184](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L184)

键值对对象

---

### number \{#number\}

```ts
number: 'number';
```

Defined in: [rx/src/entity/property-types.interface.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L136)

数字

---

### numberArray \{#numberarray\}

```ts
numberArray: 'numberArray';
```

Defined in: [rx/src/entity/property-types.interface.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L178)

数字数组

---

### string \{#string\}

```ts
string: 'string';
```

Defined in: [rx/src/entity/property-types.interface.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L126)

字符串

---

### stringArray \{#stringarray\}

```ts
stringArray: 'stringArray';
```

Defined in: [rx/src/entity/property-types.interface.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L173)

字符串数组

---

### uuid \{#uuid\}

```ts
uuid: 'uuid';
```

Defined in: [rx/src/entity/property-types.interface.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L121)

uuid
