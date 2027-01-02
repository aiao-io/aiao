# @aiao/rx-plugin-graph

`@aiao/rx-plugin-graph` adds graph modeling, edge storage, and neighbor and path queries to Aiao.

It fits these scenarios:

- Social relationship graphs
- Dependency graphs
- Recommendation networks
- Any business model that needs "nodes + edges + path search"

## What it provides

- `@GraphEntity()`: declares a graph entity
- `GraphEntityBase`: the graph entity base class
- `addEdge()` / `removeEdge()`: edge write APIs
- `findNeighbors()` / `countNeighbors()` / `findPaths()`: graph query APIs

## Installation

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-graph
```

## When to use it

- Plain associations are enough: prefer the relation definitions in the core package.
- You need neighbor queries, path search, edge weights, or edge properties: add `@aiao/rx-plugin-graph`.

## Framework bindings

The three graph query hooks live in their framework packages, with the same names and shapes across all three:

| Framework | Package                         | Entry points                                                |
| :-------- | :------------------------------ | :---------------------------------------------------------- |
| Angular   | `@aiao/rx-plugin-graph-angular` | `useGraphNeighbors` / `useCountNeighbors` / `useGraphPaths` |
| React     | `@aiao/rx-plugin-graph-react`   | Same as above                                               |
| Vue       | `@aiao/rx-plugin-graph-vue`     | Same as above                                               |

Plugin installation still happens on the database side (`rx.use(aiaoRxPluginGraph)`); the binding packages only handle subscriptions and state containers. In 0.0.33 and earlier, `@aiao/rx-{angular,react,vue}` exported these hooks. See [Graph bindings split](/migration/graph-bindings-split.md).

## Further reading

- [GraphEntity and graph modeling](/plugins/rx-plugin-graph/graph-entity.md)
- [Neighbor queries](/model-query/findNeighbors.md)
- [Path queries](/model-query/findPaths.md)
- [API reference](/api/README.md)
