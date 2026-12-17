# GeneratorContext

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L20)

Generator 上下文
包含生成属性和方法所需的所有上下文信息

## Properties

### classMethods \{#classmethods\}

```ts
classMethods: MethodDeclarationStructure[];
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L26)

类方法声明数组

---

### classProperties \{#classproperties\}

```ts
classProperties: PropertyDeclarationStructure[];
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L24)

类属性声明数组

---

### file \{#file\}

```ts
file: SourceFile;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L42)

源文件

---

### generator \{#generator\}

```ts
generator: AiaoRxClientGenerator;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L40)

生成器实例

---

### metadata \{#metadata\}

```ts
metadata: EntityMetadata;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L22)

实体元数据

---

### namedImportsByModule \{#namedimportsbymodule\}

```ts
namedImportsByModule: Map<string, Set<string>>;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L30)

Repository 插件按模块登记的额外命名导入。

---

### rxNamedImports \{#rxnamedimports\}

```ts
rxNamedImports: Set<string>;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L28)

rx 命名导入集合

---

### siblingNamedImports \{#siblingnamedimports\}

```ts
siblingNamedImports: Map<string, Set<string>>;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L38)

关系递归中引用到的对端实体类型名，按对端实体名分组。

#### Remarks

split 模式下每个实体独占一个 `.d.ts`，这些名字必须从 `./<对端实体>.js` 导入，
否则生成的规则类型引用未声明标识符（TS2304）。单文件模式下同处一处，不需要导入。

---

### staticTypesInterface \{#statictypesinterface\}

```ts
staticTypesInterface: AddedInterface;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L44)

静态类型接口
