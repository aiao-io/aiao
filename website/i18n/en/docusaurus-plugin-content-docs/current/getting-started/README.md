# Getting Started

This guide takes you through the smallest local AiaoRX data path.

Start with **model definition → local database → query → write → UI binding**. Once that path matches your application, continue with synchronization, branches, and collaboration.

## What you will verify

- A relational database running in the browser
- Reactive query and write flows
- A type-safe entity model
- Equivalent Angular, React, and Vue integration styles

## Run an example

The repository includes runnable applications for all three frameworks.

```bash
pnpm nx serve dev-rx-angular
pnpm nx serve dev-rx-react
pnpm nx serve dev-rx-vue
```

See [capabilities and examples](/getting-started/capabilities.md) for the complete local entry points.

## Install the core packages

```bash npm2yarn
npm install @aiao/rx @aiao/rx-adapter-wa-sqlite rxjs
```

Add a framework binding when needed.

```bash npm2yarn
# React
npm install @aiao/rx-react

# Vue 3
npm install @aiao/rx-vue

# Angular
npm install @aiao/rx-angular
```

The full WASM and Vite setup is documented in [installation and initialization](/getting-started/install.md).

## Define an entity

```typescript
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

Queries, writes, and type inference use this model as their shared boundary.

## Initialize a database

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo],
  sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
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
```

The example uses the supported `IDBBatchAtomicVFS` with IndexedDB persistence. Follow [installation and initialization](/getting-started/install.md) to place the matching WASM file.

## Read and write data

```typescript
import { firstValueFrom } from 'rxjs';

const todo = new Todo();
todo.title = 'Finish the AiaoRX guide';
await todo.save();

const todos = await firstValueFrom(
  Todo.find({
    where: {
      combinator: 'and',
      rules: [{ field: 'completed', operator: '=', value: false }]
    },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  })
);
console.log(todos.map(row => row.title));

todo.completed = true;
await todo.save();
await todo.remove();
```

The browser console should list `Finish the AiaoRX guide`. The final two writes mark the Todo complete and remove it. `Todo.find()` returns a reactive `Observable` that can also deliver later changes. [Reactive queries](/model-query/query-realtime.md)
