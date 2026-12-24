# React integration

`@aiao/rx-react` connects Aiao to React through a provider and reactive Hooks.

## Install

```bash npm2yarn
npm install @aiao/rx @aiao/rx-react @aiao/rx-adapter-wa-sqlite rxjs
```

## Smallest working app

These five steps take you from an empty app to saved, queried data: register an adapter, connect the database, save, and query. The code in steps 1–3 is the same in Angular, React, and Vue; only the build configuration and file locations differ. Steps 4 and 5 are specific to each framework.

### 1. Prepare the WASM file and compiler options

- Follow [installation and initialization](/getting-started/install.md#sqlite) to copy `wa-sqlite-async.wasm` into `public/wa-sqlite/`.
- The model uses decorators, so enable `experimentalDecorators` under `compilerOptions` (in a Vite template, edit `tsconfig.app.json`).
- Add `optimizeDeps: { exclude: ['@aiao/rx-adapter-wa-sqlite'] }` to `vite.config.ts`.

### 2. Define an entity

```typescript title="src/entities/Todo.ts"
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false }
  ]
})
export class Todo extends EntityBase {
  declare title: string;
  declare completed: boolean;
}
```

`EntityBase` provides `id`, `createdAt`, and `updatedAt`, so you do not declare them.

### 3. Register the adapter and connect

`new AiaoRx()` only records the configuration. Queries and saves work after you register an adapter with `rx.adapter()` and connect the database with `rx.connect()`:

```typescript title="src/rx.ts"
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { Todo } from './entities/Todo';

export async function setupRx() {
  const rx = new AiaoRx({
    dbName: 'myapp',
    entities: [Todo],
    sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' } }
  });

  rx.adapter(
    'wa-sqlite',
    db =>
      new AiaoRxAdapterWaSqlite(db, {
        vfs: 'IDBBatchAtomicVFS',
        async: true,
        wasmPath: '/wa-sqlite/wa-sqlite-async.wasm'
      })
  );

  await rx.connect('wa-sqlite');
  return rx;
}
```

Use the same adapter name in all three places: `sync.local.adapter`, `rx.adapter()`, and `rx.connect()` all say `'wa-sqlite'`. For other storage options, see [adapters](/adapters/README.md).

### 4. Connect, then render

```tsx title="src/main.tsx"
import { AiaoRxProvider } from '@aiao/rx-react';
import { createRoot } from 'react-dom/client';
import { setupRx } from './rx';
import { TodoList } from './TodoList';

const rx = await setupRx();

createRoot(document.getElementById('root')!).render(
  <AiaoRxProvider db={rx}>
    <TodoList />
  </AiaoRxProvider>
);
```

### 5. Save and query

```tsx title="src/TodoList.tsx"
import { useFind } from '@aiao/rx-react';
import { Todo } from './entities/Todo';

export function TodoList() {
  const todos = useFind(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  const add = async () => {
    const todo = new Todo();
    todo.title = `Todo ${todos.value.length + 1}`;
    await todo.save();
  };

  return (
    <>
      <button onClick={add}>Add</button>
      {todos.error && <p>Query failed: {todos.error.message}</p>}
      <ul>
        {todos.value.map(todo => (
          <li key={todo.id}>{todo.title}</li>
        ))}
      </ul>
    </>
  );
}
```

Click **Add** and the list grows by one. Reload the page and the data is still there.

## Provide the database

`AiaoRxProvider` passes the instance down the component tree. It does not register adapters or connect. Pass it the instance returned by `setupRx()`.

```tsx
import type { AiaoRx } from '@aiao/rx';
import { AiaoRxProvider } from '@aiao/rx-react';
import type { ReactNode } from 'react';

export function AppRoot({ rx, children }: { rx: AiaoRx; children: ReactNode }) {
  return <AiaoRxProvider db={rx}>{children}</AiaoRxProvider>;
}
```

## Filter a query

Use the query Hooks inside a component below the provider. The result follows Aiao changes, the query runs again when its options change, and the subscription ends with the component.

```tsx
import { useFind } from '@aiao/rx-react';

export function TodoSearch({ keyword }: { keyword: string }) {
  const todos = useFind(Todo, {
    where: {
      combinator: 'and',
      rules: [{ field: 'title', operator: 'contains', value: keyword }]
    }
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

The result type comes from the entity class. Field names and operators in a query are only checked when you use entity types produced by [client generation](/client-generator.md). With a handwritten entity class, a mistake there fails when the query runs.

See the [React API reference](/api/rx-react/README.md) and the runnable React example for the complete Hook set.
