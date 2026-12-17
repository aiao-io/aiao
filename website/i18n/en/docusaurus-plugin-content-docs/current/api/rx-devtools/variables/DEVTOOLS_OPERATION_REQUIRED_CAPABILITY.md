# DEVTOOLS_OPERATION_REQUIRED_CAPABILITY

```ts
const DEVTOOLS_OPERATION_REQUIRED_CAPABILITY: object;
```

Defined in: [rx-devtools/src/v2/authorization.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L70)

每个操作所需的最低档位。

## Type Declaration

### database \{#database\}

```ts
readonly database: object;
```

#### database.create-branch

```ts
readonly "create-branch": "full" = 'full';
```

#### database.delete-branch

```ts
readonly "delete-branch": "full" = 'full';
```

#### database.events

```ts
readonly events: "readonly" = 'readonly';
```

#### database.get-branches

```ts
readonly "get-branches": "readonly" = 'readonly';
```

#### database.inspect

```ts
readonly inspect: "readonly" = 'readonly';
```

#### database.query

```ts
readonly query: "readonly" = 'readonly';
```

#### database.switch-branch

```ts
readonly "switch-branch": "full" = 'full';
```

### files \{#files\}

```ts
readonly files: object;
```

#### files.create-directory

```ts
readonly "create-directory": "full" = 'full';
```

#### files.delete

```ts
readonly delete: "full" = 'full';
```

#### files.download

```ts
readonly download: "readonly" = 'readonly';
```

#### files.list

```ts
readonly list: "readonly" = 'readonly';
```

#### files.upload

```ts
readonly upload: "full" = 'full';
```

### settings \{#settings\}

```ts
readonly settings: object;
```

#### settings.clear

```ts
readonly clear: "full" = 'full';
```

#### settings.export

```ts
readonly export: "readonly" = 'readonly';
```

## Remarks

`full` 档恰好等于「会改变持久状态」的那一组，因此 [isMutatingOperation](/api/rx-devtools/functions/isMutatingOperation.md) 直接由本表
推导，而不是另立一张写操作清单——两张必须保持一致的清单迟早会漂移，且漂移的表现是某个写
操作悄悄绕过 `mutationPolicy`。

`settings.export` 留在 `readonly`：它不触碰任何状态，且当前恒返回 `export_unsupported`。
