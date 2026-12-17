# @aiao/rx-plugin-graph

`@aiao/rx-plugin-graph` adds graph modeling, edge storage, and neighbor and path queries to AiaoRX.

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

## Further reading

- [GraphEntity and graph modeling](/plugins/rx-plugin-graph/graph-entity.md)
- [Neighbor queries](/model-query/findNeighbors.md)
- [Path queries](/model-query/findPaths.md)
- [API reference](/api/README.md)
