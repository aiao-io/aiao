# SYSTEM_ENTITY_PERMISSIONS

```ts
const SYSTEM_ENTITY_PERMISSIONS: object;
```

Defined in: [rx/src/entity/entity-permissions.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L33)

系统表的权限声明：三操作都只许系统写

## Type Declaration

### create \{#create\}

```ts
readonly create: "system" = 'system';
```

### delete \{#delete\}

```ts
readonly delete: "system" = 'system';
```

### update \{#update\}

```ts
readonly update: "system" = 'system';
```

## Remarks

核心与插件贡献的系统表都必须显式写上它（或逐键等价的字面量），`AiaoRx.init()` 会逐表核对，
见 [assertSystemEntityPermissions](/api/rx/functions/assertSystemEntityPermissions.md)。
