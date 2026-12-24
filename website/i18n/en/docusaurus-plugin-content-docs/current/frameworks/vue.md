# Vue integration

`@aiao/rx-vue` provides Vue 3 Composables backed by Vue provide/inject and reactive subscriptions.

## Install

```bash npm2yarn
npm install @aiao/rx @aiao/rx-vue @aiao/rx-adapter-wa-sqlite rxjs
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

### 4. Connect, then mount

```typescript title="src/main.ts"
import { createApp } from 'vue';
import App from './App.vue';
import { setupRx } from './rx';

const rx = await setupRx();

createApp(App, { rx }).mount('#app');
```

```vue title="src/App.vue"
<script lang="ts" setup>
import type { AiaoRx } from '@aiao/rx';
import { provideAiaoRx } from '@aiao/rx-vue';
import TodoList from './TodoList.vue';

const props = defineProps<{ rx: AiaoRx }>();

provideAiaoRx(props.rx);
</script>

<template>
  <TodoList />
</template>
```

### 5. Save and query

```vue title="src/TodoList.vue"
<script lang="ts" setup>
import { useFind } from '@aiao/rx-vue';
import { Todo } from './entities/Todo';

const todos = useFind(Todo, {
  where: { combinator: 'and', rules: [] },
  orderBy: [{ field: 'createdAt', sort: 'desc' }]
});

const add = async () => {
  const todo = new Todo();
  todo.title = `Todo ${todos.value.length + 1}`;
  await todo.save();
};
</script>

<template>
  <button @click="add">Add</button>
  <p v-if="todos.error">Query failed: {{ todos.error.message }}</p>
  <ul>
    <li v-for="todo in todos.value" :key="todo.id">{{ todo.title }}</li>
  </ul>
</template>
```

Click **Add** and the list grows by one. Reload the page and the data is still there.

## Provide the database

Call `provideAiaoRx` from a component setup function that is an ancestor of the consuming components, as `App.vue` does in step 4. It passes the instance down. It does not register adapters or connect. Pass it the instance returned by `setupRx()`.

## Filter a query

The result follows Aiao changes, the query runs again when its options change, and the subscription ends with the component. The returned resource is a `reactive` object: keep it whole, or use `toRefs()` before destructuring it.

```vue
<script lang="ts" setup>
import { useFind } from '@aiao/rx-vue';

const props = defineProps<{ keyword: string }>();

const todos = useFind(Todo, () => ({
  where: {
    combinator: 'and',
    rules: [{ field: 'title', operator: 'contains', value: props.keyword }]
  }
}));
</script>

<template>
  <ul>
    <li v-for="todo in todos.value" :key="todo.id">{{ todo.title }}</li>
  </ul>
</template>
```

The result type comes from the entity class. Field names and operators in a query are only checked when you use entity types produced by [client generation](/client-generator.md). With a handwritten entity class, a mistake there fails when the query runs.

See the [Vue API reference](/api/rx-vue/README.md) and the runnable Vue example for lifecycle and query details.
