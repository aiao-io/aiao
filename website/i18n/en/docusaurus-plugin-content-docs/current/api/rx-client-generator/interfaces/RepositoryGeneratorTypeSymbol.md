# RepositoryGeneratorTypeSymbol

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L50)

生成器自报的一个顶层类型名。

## Properties

### exported? \{#exported\}

```ts
readonly exported?: boolean;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L54)

是否被 `index.d.ts` 再导出；split 模式下导出名另占一个作用域。

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-client-generator/src/generators/RepositoryGenerator.interface.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGenerator.interface.ts#L52)

类型名，例如 `FolderTreeRuleGroup`。
