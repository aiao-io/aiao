# @aiao/rx-react

React 19 integration for AiaoRX. The package provides the database provider, reactive query hooks, cursor infinite scrolling, async actions, persisted state, entity-change rendering, and sync state.

## Install

```bash
pnpm add @aiao/rx @aiao/rx-react rxjs react react-dom
```

## Provide a database

```tsx
import { AiaoRxProvider } from '@aiao/rx-react';

export function App() {
  return (
    <AiaoRxProvider db={database}>
      <TodoList />
    </AiaoRxProvider>
  );
}
```

A provider can receive an instance, Promise, or factory through the package's `AiaoRxSource` contract. Provider-created instances are destroyed with the provider. Application-owned instances remain application-owned.

## Query data

- `useGet` reads a single ID.
- `useFindOne` and `useFindOneOrFail` read the first match.
- `useFind` and `useFindAll` read matching rows.
- `useFindByCursor` reads a page.
- `useCount` counts matching rows.

Graph queries (`useGraphNeighbors`, `useCountNeighbors`, `useGraphPaths`) are not part of this package; [`@aiao/rx-plugin-graph-react`](../rx-plugin-graph-react/README.md) provides them. Tree queries come from [`@aiao/rx-plugin-tree-react`](../rx-plugin-tree-react/README.md).

```tsx
import { useCount, useFind, useGet } from '@aiao/rx-react';

export function TodoList() {
  const todos = useFind(Todo, { where: { combinator: 'and', rules: [] } });
  const todo = useGet(Todo, '00000000-0000-4000-8000-000000000001');
  const count = useCount(Todo, { where: { combinator: 'and', rules: [] } });

  return <div>{count.value} todos</div>;
}
```

Query resources expose a current `value`, `isLoading`, `error`, `hasValue`, and `isEmpty` state. Read these properties during render. `useAction`, `useInfiniteScroll`, `usePersistedState`, `useEntityChange`, and `useSyncState` use the same lifecycle semantics as the Angular and Vue bindings.

Run package tests with:

```bash
pnpm  nx test rx-react --run
```

Read the [English React guide](https://docs.aiao.io/en/docs/frameworks/react) and the [Chinese mirror](https://github.com/aiao-io/aiao/blob/main/packages/rx-react/README.zh-CN.md) for the complete API.
