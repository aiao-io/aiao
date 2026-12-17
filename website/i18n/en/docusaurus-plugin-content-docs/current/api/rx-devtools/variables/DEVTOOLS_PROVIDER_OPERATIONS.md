# DEVTOOLS_PROVIDER_OPERATIONS

```ts
const DEVTOOLS_PROVIDER_OPERATIONS: object;
```

Defined in: [rx-devtools/src/provider/descriptor.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L50)

每个领域可声明的操作，**顺序即协议定义顺序**。

## Type Declaration

### database \{#database\}

```ts
readonly database: readonly ["inspect", "query", "events", "get-branches", "switch-branch", "create-branch", "delete-branch"];
```

### files \{#files\}

```ts
readonly files: readonly ["list", "download", "upload", "create-directory", "delete"];
```

### settings \{#settings\}

```ts
readonly settings: readonly ["clear", "export"];
```

## Remarks

descriptor 里的 `operations` 必须是本列表的有序子集。要求有序而不是「集合相等即可」，
是为了让 descriptor 有唯一的规范形式：否则同一份能力有 N! 种合法写法，
跨端 fixture 对比与快照测试都会因书写顺序而假红。
