# @aiao/rx

The TypeScript database core for local-first applications. `@aiao/rx` defines entities from metadata, provides type-safe repositories, and exposes reactive queries over browser, desktop, and remote adapters.

The core stays independent from storage. Add an adapter such as wa-sqlite, SQLite WASM, PGlite, Supabase, or an HTTP QueryCache adapter, then use the same entity model from Angular, React, or Vue.

## Install

```bash
pnpm add @aiao/rx rxjs
pnpm add @aiao/rx-adapter-wa-sqlite
```

The repository targets Node.js 26+, pnpm 10+, TypeScript 6, and RxJS 7.8+.

## Define an entity

```ts
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Todo',
  tableName: 'todo',
  namespace: 'public',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'done', type: PropertyType.boolean }
  ]
})
export class Todo extends EntityBase {
  declare title: string;
  declare done: boolean;
}
```

## Connect, write, and query

Copy `@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm` from the installed adapter and serve it at `/wa-sqlite/wa-sqlite-async.wasm`.

```ts
import { firstValueFrom } from 'rxjs';
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';

const database = new AiaoRx({
  dbName: 'demo',
  entities: [Todo],
  sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
});

database.adapter(
  'wa-sqlite',
  db =>
    new AiaoRxAdapterWaSqlite(db, {
      vfs: 'IDBBatchAtomicVFS',
      async: true,
      wasmPath: '/wa-sqlite/wa-sqlite-async.wasm'
    })
);
await database.connect('wa-sqlite');

const repository = database.entityManager.getRepository(Todo);
await repository.create(database.entityManager.instantiate(Todo, { title: 'Write docs', done: false }));

const todos = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] } }));
```

Queries return RxJS observables. Writes update active query results through the same local-first change pipeline.

## Choose an adapter

- `@aiao/rx-adapter-wa-sqlite` for the default browser-local SQLite path.
- `@aiao/rx-adapter-sqlite` or `@aiao/rx-adapter-sqlite-wasm` for SQLite WASM variants.
- `@aiao/rx-adapter-pglite` for PostgreSQL semantics in the browser.
- `@aiao/rx-adapter-supabase` and `@aiao/rx-adapter-http` for remote synchronization and QueryCache.
- `@aiao/rx-adapter-electron` or `@aiao/rx-adapter-tauri` for desktop storage.

## Public contracts

The package exports entity metadata, repositories, queries, transactions, migrations, sync contracts, structured errors, and adapter interfaces. Narrow caught errors to the concrete class before reading `code` or the context fields below. Use the code for application logic and translated UI messages. The base `AiaoRxError` also accepts plain messages.

| Code                                  | How to handle it                                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `RX_PARTIAL_SYNC`                     | Inspect `result` for changes already applied and `cause` for the interruption. A retry starts from the updated watermarks. |
| `RX_QUERY_CACHE_CAPABILITY_MISSING`   | Inspect `side` and `missing` to find the adapter members needed by QueryCache.                                             |
| `RX_LOCAL_ADAPTER_CAPABILITY_MISSING` | Supply the members in `missing` on the named local adapter.                                                                |
| `RX_PLUGIN_MISSING`                   | Install `packageName` and apply the suggested `registration` before connecting.                                            |
| `mixed_versioned_cache_transaction`   | Put versioned and QueryCache entities in separate transactions. This existing code uses lowercase.                         |
| `RX_READ_ONLY`                        | Run the rejected `operation` on a writable instance.                                                                       |
| `RX_NETWORK_OFFLINE`                  | Inspect `originalError` and retry when connectivity returns.                                                               |
| `RX_PLUGIN_DEPENDENCY_CYCLE`          | Remove the loop listed in `cycle`.                                                                                         |
| `RX_PLUGIN_AMBIGUOUS_DEPENDENCY`      | Inspect `candidates` and give the dependency one unambiguous registration.                                                 |
| `RX_CHECK_VIOLATION`                  | Inspect `constraint` and the conflicting values in `conflicts`, then correct the write.                                    |
| `RX_EXCLUSION_VIOLATION`              | Inspect `constraint` and `ranges`, then resolve the overlapping records.                                                   |
| `RX_COLUMN_DRIFT`                     | Put the `statements` listed for each entity in `drifts` into a migration, then connect again.                              |
| `RX_CONSTRAINT_DRIFT`                 | Compare `tableName`, `missing` and `extra` with the deployed schema and apply the required migration.                      |

Use `@aiao/rx/testing` for test helpers. Run the core package tests with:

```bash
pnpm nx test rx --run
```

Read the [English entity model and adapter documentation](https://docs.aiao.io/en/docs/getting-started/) for the complete setup path. Chinese readers can use [README.zh-CN.md](https://github.com/aiao-io/aiao/blob/main/packages/rx/README.zh-CN.md).
