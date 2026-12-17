# EntitySourceGetter

Defined in: [rx-client-generator/src/core/AiaoRxClientGenerator.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/AiaoRxClientGenerator.ts#L62)

从实体源码保留到生成运行时与声明文件的只读 getter。

## Properties

### docs \{#docs\}

```ts
readonly docs: string[];
```

Defined in: [rx-client-generator/src/core/AiaoRxClientGenerator.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/AiaoRxClientGenerator.ts#L70)

追加到 getter 声明上的 TSDoc 行。

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-client-generator/src/core/AiaoRxClientGenerator.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/AiaoRxClientGenerator.ts#L64)

生成到实体上的 getter 名称。

---

### returnType \{#returntype\}

```ts
readonly returnType: string;
```

Defined in: [rx-client-generator/src/core/AiaoRxClientGenerator.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/AiaoRxClientGenerator.ts#L66)

getter 的 TypeScript 返回类型文本。

---

### runtime \{#runtime\}

```ts
readonly runtime: string;
```

Defined in: [rx-client-generator/src/core/AiaoRxClientGenerator.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/core/AiaoRxClientGenerator.ts#L68)

getter 运行时实现的 JavaScript 表达式文本。
