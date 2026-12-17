# React integration

`@aiao/rx-react` connects AiaoRX to React through a provider and reactive Hooks.

## Install

```bash npm2yarn
npm install @aiao/rx @aiao/rx-react
```

## Provide the database

```tsx
import type { AiaoRx } from '@aiao/rx';
import { AiaoRxProvider } from '@aiao/rx-react';

export function AppRoot({ rx }: { rx: AiaoRx }) {
  return (
    <AiaoRxProvider db={rx}>
      <App />
    </AiaoRxProvider>
  );
}
```

## Subscribe to an entity query

Use the query Hooks from the package inside a component below the provider. The query result follows AiaoRX changes and is cleaned up with the component lifecycle.

```tsx
import { useFind } from '@aiao/rx-react';

export function TodoList() {
  const todos = useFind(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  return (
    <ul>
      {todos.value.map(todo => (
        <li key={todo.id}>{todo.title}</li>
      ))}
    </ul>
  );
}
```

See the [React API reference](/api/rx-react/README.md) and the runnable React example for the complete Hook set.
