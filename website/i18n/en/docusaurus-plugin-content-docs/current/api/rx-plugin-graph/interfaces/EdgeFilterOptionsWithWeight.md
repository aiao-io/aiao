# EdgeFilterOptionsWithWeight

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L41)

边过滤条件（带权重）

## Extends

- [`EdgeFilterOptions`](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md)

## Extended by

- [`EdgeFilterOptionsFull`](/api/rx-plugin-graph/interfaces/EdgeFilterOptionsFull.md)

## Properties

### weight? \{#weight\}

```ts
weight?: object;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L46)

权重范围过滤

#### max?

```ts
max?: number;
```

#### min?

```ts
min?: number;
```

#### Example

```ts
{ min: 1, max: 10 }
```
