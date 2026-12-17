# PgliteTableColumn

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L83)

PGlite 数据库表列信息接口
包含 PostgreSQL information_schema.columns 视图的所有字段

## Properties

### character\_maximum\_length? \{#character_maximum_length\}

```ts
character_maximum_length?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L101)

字符类型的最大长度

---

### character\_octet\_length? \{#character_octet_length\}

```ts
character_octet_length?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L103)

字符类型的字节长度

---

### character\_set\_catalog? \{#character_set_catalog\}

```ts
character_set_catalog?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L117)

字符集目录

---

### character\_set\_name? \{#character_set_name\}

```ts
character_set_name?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L121)

字符集名称

---

### character\_set\_schema? \{#character_set_schema\}

```ts
character_set_schema?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L119)

字符集模式

---

### collation\_catalog? \{#collation_catalog\}

```ts
collation_catalog?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L123)

排序规则目录

---

### collation\_name? \{#collation_name\}

```ts
collation_name?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L127)

排序规则名称

---

### collation\_schema? \{#collation_schema\}

```ts
collation_schema?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L125)

排序规则模式

---

### column\_default \{#column_default\}

```ts
column_default: unknown;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L95)

列的默认值

---

### column\_name \{#column_name\}

```ts
column_name: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L91)

列名称

---

### constraint\_type \{#constraint_type\}

```ts
constraint_type: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L173)

约束类型

---

### data\_type \{#data_type\}

```ts
data_type: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L99)

数据类型

---

### datetime\_precision? \{#datetime_precision\}

```ts
datetime_precision?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L111)

日期时间类型的精度

---

### domain\_catalog? \{#domain_catalog\}

```ts
domain_catalog?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L129)

域目录

---

### domain\_name? \{#domain_name\}

```ts
domain_name?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L133)

域名称

---

### domain\_schema? \{#domain_schema\}

```ts
domain_schema?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L131)

域模式

---

### dtd\_identifier \{#dtd_identifier\}

```ts
dtd_identifier: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L149)

数据类型描述符标识符

---

### generation\_expression? \{#generation_expression\}

```ts
generation_expression?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L169)

生成列表达式

---

### identity\_cycle \{#identity_cycle\}

```ts
identity_cycle: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L165)

标识列是否循环

---

### identity\_generation? \{#identity_generation\}

```ts
identity_generation?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L155)

标识列生成方式

---

### identity\_increment? \{#identity_increment\}

```ts
identity_increment?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:159](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L159)

标识列增量

---

### identity\_maximum? \{#identity_maximum\}

```ts
identity_maximum?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L161)

标识列最大值

---

### identity\_minimum? \{#identity_minimum\}

```ts
identity_minimum?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L163)

标识列最小值

---

### identity\_start? \{#identity_start\}

```ts
identity_start?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L157)

标识列起始值

---

### interval\_precision? \{#interval_precision\}

```ts
interval_precision?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L115)

间隔精度

---

### interval\_type? \{#interval_type\}

```ts
interval_type?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L113)

间隔类型

---

### is\_generated \{#is_generated\}

```ts
is_generated: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L167)

是否为生成列

---

### is\_identity \{#is_identity\}

```ts
is_identity: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L153)

是否为标识列

---

### is\_nullable \{#is_nullable\}

```ts
is_nullable: 'YES' | 'NO';
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L97)

列是否可为 NULL

---

### is\_self\_referencing \{#is_self_referencing\}

```ts
is_self_referencing: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L151)

是否自引用

---

### is\_updatable \{#is_updatable\}

```ts
is_updatable: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L171)

是否可更新

---

### maximum\_cardinality? \{#maximum_cardinality\}

```ts
maximum_cardinality?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L147)

最大基数

---

### numeric\_precision? \{#numeric_precision\}

```ts
numeric_precision?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L105)

数值类型的精度

---

### numeric\_precision\_radix? \{#numeric_precision_radix\}

```ts
numeric_precision_radix?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L107)

数值精度的基数

---

### numeric\_scale? \{#numeric_scale\}

```ts
numeric_scale?: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L109)

数值类型的小数位数

---

### ordinal\_position \{#ordinal_position\}

```ts
ordinal_position: number;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L93)

列在表中的顺序位置

---

### scope\_catalog? \{#scope_catalog\}

```ts
scope_catalog?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L141)

作用域目录

---

### scope\_name? \{#scope_name\}

```ts
scope_name?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L145)

作用域名称

---

### scope\_schema? \{#scope_schema\}

```ts
scope_schema?: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L143)

作用域模式

---

### table\_catalog \{#table_catalog\}

```ts
table_catalog: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L85)

数据库目录名称

---

### table\_name \{#table_name\}

```ts
table_name: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L89)

表名称

---

### table\_schema \{#table_schema\}

```ts
table_schema: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L87)

数据库模式名称

---

### udt\_catalog \{#udt_catalog\}

```ts
udt_catalog: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L135)

用户定义类型目录

---

### udt\_name \{#udt_name\}

```ts
udt_name: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L139)

用户定义类型名称

---

### udt\_schema \{#udt_schema\}

```ts
udt_schema: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:137](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L137)

用户定义类型模式
