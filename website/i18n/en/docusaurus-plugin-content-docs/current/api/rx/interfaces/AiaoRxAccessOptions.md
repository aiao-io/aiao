# AiaoRxAccessOptions

Defined in: [rx/src/rx.interface.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L90)

本库所属的作用域（US-039）

## Remarks

按团队、租户或项目分库时，库里每一行都属于同一个作用域。实体声明 `access: { scope: 'database' }`，
写判定就按这个键查授权快照（`rx.grants`），不必给每个实体加一列只为承载作用域。

## Example

```typescript
new AiaoRx({ dbName, access: { scope: `team:${teamId}` }, entities: [Asset], sync });
```

## Properties

### scope \{#scope\}

```ts
readonly scope: string;
```

Defined in: [rx/src/rx.interface.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L92)

库级作用域键，非空字符串，如 `'team:<teamId>'`；与授权快照里的作用域键逐字比对
