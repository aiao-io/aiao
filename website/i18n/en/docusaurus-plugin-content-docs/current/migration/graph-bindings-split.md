# Graph bindings split: `@aiao/rx-{angular,react,vue}` → `@aiao/rx-plugin-graph-{angular,react,vue}`

From **0.1.0**, the three graph query hooks are no longer exported by `@aiao/rx-angular`, `@aiao/rx-react`, and `@aiao/rx-vue`. Each framework has its own graph binding package instead. The three framework packages also no longer list `@aiao/rx-plugin-graph` as a peer dependency.

**No data migration is involved, and the plugin itself is unchanged.** The entities, repository, edge tables, and queries of `@aiao/rx-plugin-graph` stay as they are. Only the source of the hooks changes.

## Do you need to change anything

| Your application                                                                            | What to do                                                                                            |
| :------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------- |
| Does not use the graph plugin                                                               | No code changes. If you installed `@aiao/rx-plugin-graph` only to satisfy the peer, you can remove it |
| Uses the graph plugin through repository methods only (`findNeighbors()`, `findPaths()`, …) | No code changes. Keep `@aiao/rx-plugin-graph`                                                         |
| Uses `useGraphNeighbors`, `useCountNeighbors`, or `useGraphPaths`                           | Install the graph binding package for your framework and change the import                            |
| Imports `GraphPath`, `GraphQueryResult`, or `NeighborResult` from a framework package       | Import them from `@aiao/rx-plugin-graph`                                                              |

## Why split

The framework packages used to list the graph plugin as a required peer dependency, so every application that used the bindings had to install it, whether or not it used graphs. The hooks of the tree, search, and working tree plugins already lived in their own binding packages. Graph was the only exception.

## 1. Install

```bash npm2yarn
npm install @aiao/rx-plugin-graph
# Framework bindings (pick the one you need)
npm install @aiao/rx-plugin-graph-angular
npm install @aiao/rx-plugin-graph-react
npm install @aiao/rx-plugin-graph-vue
```

If your application does not use graphs, check that nothing imports the plugin directly, then remove it:

```bash npm2yarn
npm uninstall @aiao/rx-plugin-graph
```

## 2. Change the imports

| Symbols                                                     | Before                         | Now                                         |
| :---------------------------------------------------------- | :----------------------------- | :------------------------------------------ |
| `useGraphNeighbors` / `useCountNeighbors` / `useGraphPaths` | `@aiao/rx-{angular,react,vue}` | `@aiao/rx-plugin-graph-{angular,react,vue}` |
| `GraphPath` / `GraphQueryResult` / `NeighborResult` (types) | `@aiao/rx-{angular,react,vue}` | `@aiao/rx-plugin-graph`                     |

```diff
- import { useFind, useGraphNeighbors, type NeighborResult } from '@aiao/rx-react';
+ import { useFind } from '@aiao/rx-react';
+ import type { NeighborResult } from '@aiao/rx-plugin-graph';
+ import { useGraphNeighbors } from '@aiao/rx-plugin-graph-react';
```

The **names, parameters, and return shapes** of the three hooks are unchanged, and they stay symmetric across the three frameworks. `rx.use(aiaoRxPluginGraph)` on the database side works as before.

If you miss an import, the compiler reports that the framework package has no such export. It does not wait until runtime to fail.

## References

- [Graph plugin](../plugins/rx-plugin-graph/README.md): full usage and API
- [Tree structure split](./tree-split.md): the same kind of split
- [Versioning and API stability policy](../versioning.md)
