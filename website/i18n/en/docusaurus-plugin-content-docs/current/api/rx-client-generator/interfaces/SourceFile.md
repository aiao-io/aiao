# SourceFile

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:251](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L251)

生成器使用的轻量源文件接口。

该接口只维护内存中的 TypeScript 结构和文本，不连接真实文件系统；CLI 的磁盘提交由
构建器负责。使用 [getText](#gettext) 读取内容；`save`/`saveSync` 为兼容 ts-morph 调用方保留，
但会明确抛出不支持文件系统的错误。

## Methods

### addClass() \{#addclass\}

```ts
addClass(structure): ClassDeclaration;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:252](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L252)

#### Parameters

| Parameter   | Type                        |
| ----------- | --------------------------- |
| `structure` | `ClassDeclarationStructure` |

#### Returns

`ClassDeclaration`

---

### addEnum() \{#addenum\}

```ts
addEnum(structure): EnumDeclarationStructure;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:256](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L256)

#### Parameters

| Parameter   | Type                       |
| ----------- | -------------------------- |
| `structure` | `EnumDeclarationStructure` |

#### Returns

`EnumDeclarationStructure`

---

### addExportDeclaration() \{#addexportdeclaration\}

```ts
addExportDeclaration(structure): void;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:258](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L258)

#### Parameters

| Parameter   | Type                         |
| ----------- | ---------------------------- |
| `structure` | `ExportDeclarationStructure` |

#### Returns

`void`

---

### addImportDeclaration() \{#addimportdeclaration\}

```ts
addImportDeclaration(structure): void;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:257](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L257)

#### Parameters

| Parameter   | Type                         |
| ----------- | ---------------------------- |
| `structure` | `ImportDeclarationStructure` |

#### Returns

`void`

---

### addInterface() \{#addinterface\}

```ts
addInterface(structure): AddedInterface;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:253](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L253)

#### Parameters

| Parameter   | Type                            |
| ----------- | ------------------------------- |
| `structure` | `InterfaceDeclarationStructure` |

#### Returns

`AddedInterface`

---

### addModule() \{#addmodule\}

```ts
addModule(structure): AddedModule;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:254](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L254)

#### Parameters

| Parameter   | Type                         |
| ----------- | ---------------------------- |
| `structure` | `ModuleDeclarationStructure` |

#### Returns

`AddedModule`

---

### addTypeAlias() \{#addtypealias\}

```ts
addTypeAlias(structure): TypeAliasDeclarationStructure;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:255](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L255)

#### Parameters

| Parameter   | Type                            |
| ----------- | ------------------------------- |
| `structure` | `TypeAliasDeclarationStructure` |

#### Returns

`TypeAliasDeclarationStructure`

---

### addVariableStatement() \{#addvariablestatement\}

```ts
addVariableStatement(structure): void;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:259](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L259)

#### Parameters

| Parameter   | Type                         |
| ----------- | ---------------------------- |
| `structure` | `VariableStatementStructure` |

#### Returns

`void`

---

### getClasses() \{#getclasses\}

```ts
getClasses(): ClassDeclaration[];
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L260)

#### Returns

`ClassDeclaration`[]

---

### getFilePath() \{#getfilepath\}

```ts
getFilePath(): string;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:261](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L261)

#### Returns

`string`

---

### getText() \{#gettext\}

```ts
getText(): string;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:262](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L262)

#### Returns

`string`

---

### save() \{#save\}

```ts
save(): Promise<void>;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:268](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L268)

异步兼容入口。

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

始终抛出；内存生成器不提供文件系统写入

---

### saveSync() \{#savesync\}

```ts
saveSync(): void;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:273](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L273)

同步兼容入口。

#### Returns

`void`

#### Throws

始终抛出；内存生成器不提供文件系统写入

---

### setContent() \{#setcontent\}

```ts
setContent(content): void;
```

Defined in: [rx-client-generator/src/core/ts-morph-browser.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/ts-morph-browser.ts#L263)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `content` | `string` |

#### Returns

`void`
