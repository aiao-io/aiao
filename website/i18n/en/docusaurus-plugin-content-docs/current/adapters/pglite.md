# PGlite adapter

`@aiao/rx-adapter-pglite` lets you run a PostgreSQL database in the browser, based on [PGlite](https://github.com/electric-sql/pglite), giving you full PostgreSQL capabilities in the browser.

## Installation

```bash npm2yarn
npm install @aiao/rx @aiao/rx-adapter-pglite @electric-sql/pglite@0.5.12
```

Install `@electric-sql/pglite` 0.5.12 and do not upgrade it: from 0.5.15 on it uses a different internal file system implementation, and the adapter’s restore and cleanup stop working. Adapter versions up to 0.0.31 declare `^0.5.12`, so installing only the adapter gets a newer version. That is why the command above names the exact version.

After installing, run `npm ls @electric-sql/pglite`; it should list only 0.5.12. If another version shows up, pin 0.5.12 with your package manager’s `overrides` (`resolutions` in Yarn).

## Core concepts

### What PGlite is

PGlite is a lightweight PostgreSQL implementation compiled to WebAssembly that runs in the browser. It provides:

- full PostgreSQL SQL syntax support
- ACID transactions
- complex queries and joins
- JSON/JSONB support
- full-text search
- extension support

### Storage options

PGlite supports several storage options:

- **IndexedDB**: persistent storage, data survives page refreshes
- **Memory**: in-memory storage, for temporary data or tests only
- **OPFS**: Origin Private File System, better performance (experimental)

### Open a database in only one tab

With IndexedDB, each tab reads the whole database into memory when it opens it. After that it does not see what other tabs write, and when it writes to storage, it writes its own copy. **If two tabs have the same database open, the tab that writes to storage last overwrites what the other tab has already saved.** There is no error, and the data cannot be recovered. A tab that only reads and never saves does this too, when it runs a query or disconnects. 0.0.31 and earlier behave the same way.

The adapter does not stop a second tab yet, so your app has to. For example, hold a Web Lock on the database name, and if you cannot get it, ask the user to go back to the first tab:

```typescript
/** Returns false if another tab has this database open; do not connect in that case */
const openInOneTab = (dbName: string, connect: () => Promise<unknown>): Promise<boolean> =>
  new Promise((resolve, reject) => {
    navigator.locks
      .request(`my-app:${dbName}`, { ifAvailable: true }, async lock => {
        if (!lock) return resolve(false);
        await connect();
        resolve(true);
        await new Promise(() => undefined); // keep holding it; the browser releases it when the tab closes or reloads
      })
      .catch(reject);
  });
```

If your app needs several tabs at once, use a [SQLite adapter](./sqlite.md). OPFS mode is also limited to one tab, see [below](#opfs-mode-experimental).

### When writes reach storage

> This section describes the behavior from 0.0.32 on. In 0.0.31 and earlier, the data is not in IndexedDB yet when `save()` or a transaction returns: it is usually written within about 0.1 seconds, and entities with the change log turned off (`log: false`) wait for the next read or write on the same database, or for disconnecting. With those versions, wait for `rx.disconnect('pglite')` before leaving the page, otherwise you can lose what was just saved.

With IndexedDB, the data is already in IndexedDB when `save()` or a transaction returns. Reloading or closing the page after that does not lose it, and `inspectStorage()` in another tab sees it. Every write therefore waits for one flush to storage; reads are not affected.

If writing to IndexedDB fails (for example, when the quota is used up), `save()` or the transaction throws an `AiaoRxAdapterPGliteError` whose `code` is `DURABILITY_LOST` and whose `cause` is the original browser error:

```typescript
try {
  await todo.save();
} catch (error) {
  if (error instanceof AiaoRxAdapterPGliteError && error.code === 'DURABILITY_LOST') {
    // committed, but not in IndexedDB yet: ask the user to free up space and keep the page open
  }
}
```

The transaction is committed at that point, but it is not in IndexedDB yet, so a reload loses it. Do not save again: once there is space, the next read or write on the same database, or disconnecting, writes it to IndexedDB.

The same applies when switching branches, merging, undoing or redoing throws this error: the operation has taken effect, so do not repeat it. To check only for this case, use `isDurabilityLostError(error)` exported by `@aiao/rx`.

Until there is space, reads on this database still work. They include the commit that is not in IndexedDB yet, and live queries and the undo list keep updating. Writes do not run. They throw an `AiaoRxAdapterPGliteError` whose `code` is `STORAGE_NOT_WRITABLE`. A save that fails this way is not in the database, so repeat it after freeing up space.

Sync can report both codes too, either thrown or listed in the result’s `failures`. `DURABILITY_LOST` means the batch is committed locally: sync again after freeing up space, and it continues from there. `STORAGE_NOT_WRITABLE` means this step was not written locally. If storage was already full before a push, nothing is sent to the remote. If it filled up during the push, the remote may already have the batch, and syncing again sends it again.

If write speed matters more and you can accept losing the last few writes, turn on `relaxedDurability` explicitly:

```typescript
rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'idb', relaxedDurability: true }));
```

Writes then reach storage in the background. `save()`, transactions, and disconnecting do not wait for that, and a failed write to storage is not reported to the caller.

## Basic usage

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo],
  sync: { local: { adapter: 'pglite' }, type: SyncType.None }
});

rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));

await rx.connect('pglite');
```

The second argument is the options, not a PGlite instance: the adapter creates PGlite itself from these options. Take the database name from `db.config.dbName`. It is `dbName` plus the suffix `@0_1`, so databases with different names are stored in different IndexedDB databases.

> The `dataDir` prefix is chosen by your application; the library neither reads nor changes it. **An existing app keeps its current value** (for example one that starts with `idb://rxdb-`): changing `dataDir` points the app at an empty database.
>
> Earlier examples on this page used `db.dbName`. That property does not exist and evaluates to `undefined`, so the data is stored in `idb://rx-undefined` whatever the database is called. An app that shipped with that example must set `dataDir` to `'idb://rx-undefined'` to keep reading its existing data. If it used the `idb://rxdb-` prefix (`idb://rxdb-${db.dbName}`), its data is in `idb://rxdb-undefined`, so set `'idb://rxdb-undefined'`. If you are not sure, check the IndexedDB list in the browser developer tools: the database name is `/pglite/` followed by the part after `idb://`.

### In-memory mode

```typescript
rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
```

### OPFS mode (experimental)

```typescript
rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `opfs-ahp://rx-${db.config.dbName}` }));
```

The prefix is `opfs-ahp://`. PGlite then runs in a Worker. This mode does not support [backup and restore](./backup.md) or `dropStorage()`.

Your bundler has to include the Worker in its output; the next two sections show how. They apply from 0.0.32 on. If you copied `pglite.browser.worker-*.js` to the `/assets/` directory of your site for an earlier version, you can delete it after upgrading.

If the Worker cannot start or cannot open the database, `connect()` throws an `AiaoRxAdapterPGliteError` with code `WORKER_START_FAILED`. Its `message` gives the reason: the Worker file could not be fetched, the Worker reported an error, or the database could not be opened, for example because a PGlite `.wasm` or data file could not be fetched. Once the cause is fixed, call `connect()` again.

**Open a database in only one tab.** When several tabs open the same database, the Worker of one tab opens it and the other tabs read and write through that Worker. This currently has two problems:

- After any tab disconnects, or the tab that opened the database is closed, the remaining tabs no longer receive data changes and their live queries stop updating until they reconnect.
- When the tab that opened the database disconnects or is closed, another tab takes over, and it may fail to open the database. Reads, writes and `connect()` in every tab then report `PGlite could not open the database` with the reason, until the tab that took over disconnects and reconnects.

#### Vite

The adapter ships its own Worker. You only need this configuration:

```typescript
// vite.config.ts
import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: { exclude: ['@aiao/rx-adapter-pglite'] },
  worker: { format: 'es' }
});
```

- `optimizeDeps.exclude`: without it, dependency pre-bundling in development moves the adapter’s files, and the Worker may not be found.
- `worker.format`: without it, Vite 6 fails to build, **even if you only use IndexedDB or in-memory mode**. Vite 8 does not need it.

#### Angular

Angular CLI does not process Workers created inside `node_modules`, so your application has to create the Worker.

1. Add a Worker file with a single line. If your application has no Worker yet, run `ng generate web-worker` first to get `tsconfig.worker.json` and the `webWorkerTsConfig` setting.

   ```typescript
   // src/app/pglite.worker.ts
   import '@aiao/rx-adapter-pglite/worker';
   ```

2. Pass it to the adapter with the `worker` option:

   ```typescript
   rx.adapter(
     'pglite',
     db =>
       new AiaoRxAdapterPGlite(db, {
         dataDir: `opfs-ahp://rx-${db.config.dbName}`,
         worker: () => new Worker(new URL('./pglite.worker', import.meta.url), { type: 'module' })
       })
   );
   ```

3. PGlite loads its WASM and data files from the directory of the Worker file. Copy them to the output root in the `assets` of `angular.json`:

   ```json
   {
     "glob": "{pglite.wasm,initdb.wasm,pglite.data}",
     "input": "node_modules/@electric-sql/pglite/dist",
     "output": "/"
   }
   ```

   If an entity declares `exclusions`, or an index sets `method: 'gist'`, add `btree_gist.tar.gz` to the `glob`. Without it, `connect()` fails while creating tables with `extension "btree_gist" is not available`. PGlite loads this file from the **parent** of the directory that contains the Worker file. For a Worker at the site root that is the root itself; if your application is deployed under a subpath, put the file one level up.

`worker` is a function because a PGlite Worker cannot be used again after disconnecting. It is called once per connection and must return a new Worker each time. The adapter terminates the Worker when you disconnect or when connecting fails, so do not call `terminate()` yourself. Use the same approach with any other bundler that does not process Workers inside `node_modules`.

## Configuration

```typescript
interface PGliteClientOptions extends PGliteOptions {
  store?: 'memory' | 'idb'; // where to store data when dataDir is not set; defaults to IndexedDB at idb://<db.config.dbName>
  dataDir?: string; // 'idb://xxx' | 'opfs-ahp://xxx' | 'memory://'; when set, it decides where data is stored, so do not set store as well
  relaxedDurability?: boolean; // see "When writes reach storage"
  restoredDatabase?: PGliteRestoredDatabase; // for restoring into a memory database, see "Backup and restore"
  worker?: () => Worker; // lets your application create the Worker for OPFS mode, see the Angular section under "OPFS mode"
  repositories?: Record<string, AdapterRepositoryConstructor<AiaoRxAdapterPGlite>>; // custom repositories
}
```

All other `PGliteOptions` (such as `extensions` and `debug`) are passed to PGlite unchanged. In OPFS mode, extensions that must be installed into the database do not take effect.

## PostgreSQL features

### 1. Full SQL support

PGlite supports standard PostgreSQL SQL syntax:

```typescript
@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false },
    { name: 'createdAt', type: PropertyType.date }
  ],
  indexes: [{ properties: ['title'] }, { properties: ['completed', 'createdAt'] }]
})
export class Todo extends EntityBase {}
```

### 2. JSON/JSONB support

Store and query JSON data:

```typescript
@Entity({
  name: 'Settings',
  properties: [
    {
      name: 'config',
      type: PropertyType.json,
      default: () => ({ theme: 'light', language: 'en-US', notifications: true })
    }
  ]
})
export class Settings extends EntityBase {}

// Query a JSON field
const settings = await firstValueFrom(
  Settings.find({
    where: {
      combinator: 'and',
      rules: [{ field: 'config->theme', operator: '=', value: 'dark' }]
    }
  })
);
```

### 3. Full-text search

PGlite natively supports PostgreSQL's `tsvector` / GIN indexes; the current Aiao metadata API does not directly expose these extension fields yet, so create the indexes yourself through raw SQL. For full-text search on structured fields, prefer [`@aiao/rx-plugin-search`](/plugins/rx-plugin-search/README.md): this adapter supports it (pg-tsvector backend); in the SQLite family, sqlite-wasm / sqlite / sqliteai are compatible (FTS5 backend), while wa-sqlite and the mini-program adapter are not yet allowlisted.

### 4. Array types

```typescript
@Entity({
  name: 'Post',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'tags', type: PropertyType.stringArray, default: () => [] }
  ]
})
export class Post extends EntityBase {}

// Query posts containing a specific tag
const posts = await firstValueFrom(
  Post.find({
    where: {
      combinator: 'and',
      rules: [{ field: 'tags', operator: '@>', value: ['typescript'] }]
    }
  })
);
```

## Advanced features

### Transactions

PGlite supports full ACID transactions (the correct entry point is the adapter's `transaction()`, see [Transactions](/model-mutation/transaction.md)):

```typescript
import type { TransactionExecutor } from '@aiao/rx';

const adapter = await rx.getAdapter('pglite');

await adapter.transaction(async (executor: TransactionExecutor) => {
  // Hold the executor to be "inside the transaction"
  const todoRepo = executor.getRepository(Todo);
  // Repositories accept entity instances only, not plain objects
  await todoRepo.create(rx.entityManager.instantiate(Todo, { title: 'Task 1' }));
  await todoRepo.create(rx.entityManager.instantiate(Todo, { title: 'Task 2' }));

  // await new Todo().save(); // ❌ falls back to the adapter queue and hangs forever
});
```

> Since C2, the transaction callback signature is tightened from `(client)` to `(executor: TransactionExecutor)`. Zero-parameter callbacks remain compatible — TypeScript allows fewer parameters.

### Triggers

PGlite supports database triggers (through Aiao's hook mechanism):

```typescript
@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'updatedAt', type: PropertyType.date }
  ]
})
export class Todo extends EntityBase {
  // Auto-update the timestamp before save
  beforeSave() {
    this.updatedAt = new Date();
  }
}
```

### Views

Create database views (DDL issued through the adapter's exposed `writeQuery()`):

```typescript
// Run after the adapter is initialized
await rx.connect('pglite');

const adapter = await rx.getAdapter('pglite');

// Create a view
await adapter.writeQuery(`
  CREATE VIEW active_todos AS
  SELECT * FROM todos
  WHERE completed = false
`);
```

## Performance optimization

### 1. Index optimization

Use indexes sensibly to improve query performance:

```typescript
@Entity({
  indexes: [
    // single-column index
    { properties: ['createdAt'] },
    // composite index
    { properties: ['completed', 'createdAt'] }
  ]
})
export class Todo extends EntityBase {
  // ...
}
```

> For PostgreSQL-specific indexes such as GIN / partial / expression indexes, create them yourself through raw SQL during migration for now.

### 2. Query optimization

Analyze queries with EXPLAIN (issued through the adapter's exposed `query()`):

```typescript
const adapter = await rx.getAdapter('pglite');

const result = await adapter.query(`
  EXPLAIN ANALYZE
  SELECT * FROM todos
  WHERE completed = false
  ORDER BY created_at DESC
  LIMIT 20
`);

console.log('Query plan:', result);
```

### 3. Batch operations

Use transactions for batch operations:

```typescript
import type { TransactionExecutor } from '@aiao/rx';

const adapter = await rx.getAdapter('pglite');

await adapter.transaction(async (executor: TransactionExecutor) => {
  const todoRepo = executor.getRepository(Todo);
  for (const item of largeDataSet) {
    await todoRepo.create(rx.entityManager.instantiate(Todo, { title: item.title }));
  }
});
```

### 4. Connection reuse

Each AiaoRx instance opens its own PGlite when it connects and cannot share a PGlite instance created elsewhere. Create one AiaoRx instance per page and use it everywhere:

```typescript
let ready: Promise<AiaoRx> | undefined;

async function openDatabase(): Promise<AiaoRx> {
  const rx = new AiaoRx({
    dbName: 'myapp',
    entities: [Todo],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));
  await rx.connect('pglite');
  return rx;
}

// Connects on the first call and returns the same instance afterwards; a failed connection is cleared so the next call retries
export const getDatabase = (): Promise<AiaoRx> =>
  (ready ??= openDatabase().catch(error => {
    ready = undefined;
    throw error;
  }));
```

## Browser compatibility

- **Chromium**: the automated tests run only on Chromium. They cover IndexedDB and in-memory modes.
- **Safari and Firefox**: not tested. We have not verified whether they work or which minimum version they need. To support them, run your app in the target browsers first.
- **OPFS mode**: the automated tests open a real OPFS database in Chromium with Vite in development and production mode, write a row, and read it back after reconnecting and after a reload. They cover nothing beyond that. The Angular setup was checked by hand and has no automated test.

IndexedDB mode needs WebAssembly and IndexedDB. OPFS mode also needs Workers and OPFS synchronous access handles.

## Comparing SQLite

### PGlite advantages

- ✅ full PostgreSQL SQL syntax
- ✅ native JSON/JSONB support
- ✅ array type support
- ✅ more powerful full-text search
- ✅ more data types
- ✅ better extensibility

### PGlite disadvantages

- ⚠️ larger file size (~3-4MB)
- ⚠️ slightly longer initialization time

### Choosing

**Choose PGlite if:**

- you need full PostgreSQL features
- you use JSON/JSONB data
- you need full-text search
- your backend also uses PostgreSQL (consistency)

**Choose SQLite if:**

- you want the smallest footprint
- you need the best compatibility
- you do not need advanced PostgreSQL features

## Troubleshooting

### Database initialization failure

PGlite is created inside `connect()`. Wait for it to finish before reading or writing:

```typescript
// ✅ correct: wait for the connection to complete
await rx.connect('pglite');

// ❌ wrong: did not wait
rx.connect('pglite');
```

### Insufficient storage

IndexedDB has quota limits; request more space:

```typescript
if ('storage' in navigator && 'persist' in navigator.storage) {
  const isPersisted = await navigator.storage.persist();
  console.log(`Persistent storage: ${isPersisted}`);
}
```

### Query performance issues

1. Check whether suitable indexes were created
2. Analyze the query plan with EXPLAIN
3. Consider adding composite indexes

## Migration guide

### From SQLite to PGlite

Aiao has no whole-database export/import API. The data-preserving migration path: keep the old database connected, move the data with the public query/write APIs into a target database with a **new `dbName`**, and disconnect the old one after verifying (see [Adapter switching and data migration](/migration/adapters.md) for the approach).

```typescript
import { firstValueFrom } from 'rxjs';

// 1. Keep the old SQLite connection and read all the data
const sqliteAiaoRx = /* the existing SQLite AiaoRx instance */;
const todos = await firstValueFrom(Todo.find({ where: { combinator: 'and', rules: [] } }));

// 2. Create a PGlite instance (new dbName, so the two underlying stores do not overwrite each other)
const pgliteAiaoRx = new AiaoRx({
  dbName: 'myapp-pglite',
  entities: [Todo],
  sync: {
    local: { adapter: 'pglite' },
    type: SyncType.None
  }
});

pgliteAiaoRx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));

await pgliteAiaoRx.connect('pglite');

// 3. Write into the target database
for (const todo of todos) {
  const copy = new Todo();
  Object.assign(copy, todo);
  await copy.save();
}

// 4. Disconnect the old database after verifying the counts match
await sqliteAiaoRx.disconnect('wa-sqlite');
```

## Complete example

```typescript
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { firstValueFrom } from 'rxjs';

// Define the entity
@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false },
    { name: 'tags', type: PropertyType.stringArray, default: () => [] },
    {
      name: 'metadata',
      type: PropertyType.json,
      default: () => ({ priority: 0, category: 'default' })
    }
  ],
  indexes: [
    { name: 'idx_todo_created_at', properties: ['createdAt'] },
    { name: 'idx_todo_completed_created_at', properties: ['completed', 'createdAt'] }
  ]
})
export class Todo extends EntityBase {
  title!: string;
  completed!: boolean;
  tags!: string[];
  metadata!: { priority?: number; category?: string };
}

// Initialize the database
async function initDatabase() {
  const rx = new AiaoRx({
    dbName: 'todo-app',
    entities: [Todo],
    sync: {
      local: { adapter: 'pglite' },
      type: SyncType.None
    }
  });

  // Register the PGlite adapter
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));

  // Connect the database
  await rx.connect('pglite');

  return rx;
}

// Use the database
async function main() {
  const rx = await initDatabase();

  // Create a todo
  const todo = new Todo();
  todo.title = 'Learn PostgreSQL';
  todo.tags = ['database', 'postgresql'];
  todo.metadata = { priority: 1, category: 'learning' };
  await todo.save();

  // Query by title, newest first
  const todos = await firstValueFrom(
    Todo.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'title', operator: 'contains', value: 'PostgreSQL' }]
      },
      orderBy: [{ field: 'createdAt', sort: 'desc' }]
    })
  );

  console.log('Todos with PostgreSQL in the title:', todos);

  // JSON query
  const highPriority = await firstValueFrom(
    Todo.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'metadata', operator: 'contains', value: { priority: 1 } }]
      }
    })
  );

  console.log('High-priority todos:', highPriority);
}

main();
```

## Reference

- [PGlite](https://github.com/electric-sql/pglite)
- [PostgreSQL documentation](https://www.postgresql.org/docs/)
- [Model definition](../model-definition/)
- [Installation guide](/getting-started/install.md)
