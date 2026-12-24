# Angular integration

`@aiao/rx-angular` exposes Angular services, Signals, and directives for Aiao.

## Install

```bash npm2yarn
npm install @aiao/rx @aiao/rx-angular @aiao/rx-adapter-wa-sqlite rxjs
```

## Smallest working app

These five steps take you from an empty app to saved, queried data: register an adapter, connect the database, save, and query. The code in steps 1–3 is the same in Angular, React, and Vue; only the build configuration and file locations differ. Steps 4 and 5 are specific to each framework.

### 1. Prepare the WASM file and compiler options

- Follow [installation and initialization](/getting-started/install.md#sqlite) to copy `wa-sqlite-async.wasm` into `public/wa-sqlite/`.
- The model uses decorators, so make sure `experimentalDecorators` is enabled under `compilerOptions` in `tsconfig.json`.

### 2. Define an entity

```typescript title="src/app/entities/Todo.ts"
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

```typescript title="src/app/rx.ts"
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

### 4. Connect, then bootstrap

```typescript title="src/app/app.config.ts"
import type { ApplicationConfig } from '@angular/core';
import { provideAiaoRx } from '@aiao/rx-angular';
import { setupRx } from './rx';

export const appConfig: ApplicationConfig = {
  providers: [provideAiaoRx(setupRx)]
};
```

`provideAiaoRx` waits for `setupRx()` before Angular renders the first component. Keep `bootstrapApplication(App, appConfig)` in `main.ts`.

### 5. Save and query

```typescript title="src/app/todo-list.ts"
import { Component } from '@angular/core';
import { useFind } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-list',
  template: `
    <button (click)="add()">Add</button>
    @if (todos.error(); as error) {
      <p>Query failed: {{ error.message }}</p>
    }
    <ul>
      @for (todo of todos.value(); track todo.id) {
        <li>{{ todo.title }}</li>
      }
    </ul>
  `
})
export class TodoListComponent {
  readonly todos = useFind(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  async add() {
    const todo = new Todo();
    todo.title = `Todo ${this.todos.value().length + 1}`;
    await todo.save();
  }
}
```

Add `TodoListComponent` to the `imports` of your root component and write `<app-todo-list />` in its template. Click **Add** and the list grows by one. Reload the page and the data is still there.

## Provide the database

`provideAiaoRx` accepts an instance, a Promise, or a factory returning either value. The factory runs in the Angular injection context. `provideAiaoRx` does not register adapters or connect: `setupRx()` does both.

## Filter a query

Inject `AiaoRx` for imperative operations and use the query helpers for Signals-backed component state. The result follows Aiao changes, the query runs again when a signal it reads changes, and the subscription ends with the component.

```typescript
import { Component, input } from '@angular/core';
import { useFind } from '@aiao/rx-angular';

@Component({
  selector: 'app-todo-search',
  template: `@for (todo of todos.value(); track todo.id) {
    <p>{{ todo.title }}</p>
  }`
})
export class TodoSearchComponent {
  readonly keyword = input.required<string>();

  readonly todos = useFind(Todo, () => ({
    where: {
      combinator: 'and',
      rules: [{ field: 'title', operator: 'contains', value: this.keyword() }]
    }
  }));
}
```

The result type comes from the entity class. Field names and operators in a query are only checked when you use entity types produced by [client generation](/client-generator.md). With a handwritten entity class, a mistake there fails when the query runs.

See the [Angular API reference](/api/rx-angular/README.md) for providers, query helpers, and lifecycle behavior.
