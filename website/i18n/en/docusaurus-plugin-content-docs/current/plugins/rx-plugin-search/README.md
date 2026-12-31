# @aiao/rx-plugin-search

`@aiao/rx-plugin-search` provides a **unified global full-text search entry** for `@aiao/rx`, built on SQLite FTS5 external content tables and sync triggers: fields marked `searchable: true` stay index-consistent after any INSERT/UPDATE/DELETE, and a single `aiaoRx.search(query)` / `collection.search(query)` API exposes a reactive result stream.

> The adapter allowlist is the registry in [backend-registry.ts](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-search/src/backend/backend-registry.ts): `sqlite-wasm` / `sqlite` / `sqliteai` use the SQLite FTS5 backend, `pglite` uses the `pg-tsvector` backend; `wa-sqlite` and `wa-sqlite-miniprogram` are registered as `unverified` (not cleared by real testing). Other adapters have no local SQL connection, and unallowed adapters fail fast with `SearchUnsupportedAdapterError` at plugin registration.

## Core features

- **FTS5 external content tables**: no duplicated text storage; the original table is the single source of truth
- **Sync triggers**: INSERT / UPDATE / DELETE sync automatically; `stringArray` fields expand through `json_each + group_concat`
- **Reactive state machine**: `idle → loading → success / empty / error`, strictly five states
- **300ms debounce by default**: rapid `setQuery` input only runs the last query; requeries triggered by data changes **bypass the debounce**
- **Failure retention**: the `error` state keeps the last query and results; `retry()` retries in one click
- **Schema drift detection**: based on field signature comparison; a mismatch throws `SearchSchemaMismatchError` immediately instead of silently overwriting
- **Bindings for all three frameworks**: Angular `useSearch` / React `useSearch` / Vue `useSearch` with aligned APIs

## Installation

```bash npm2yarn
npm install @aiao/rx-plugin-search
# framework bindings (pick the one you need)
npm install @aiao/rx-plugin-search-angular
npm install @aiao/rx-plugin-search-react
npm install @aiao/rx-plugin-search-vue
```

Peer dependencies: `@aiao/rx-adapter-pglite`, `@aiao/rx-adapter-sqlite-wasm` (both optional); `@aiao/rx` / `@aiao/rx-adapter-sqlite-core` / `rxjs` are regular dependencies.

## Schema annotation

Only the following field interfaces support `searchable: true`:

- `StringProperty`
- `EnumProperty`
- `StringArrayProperty` (array elements are joined with `\n` before indexing)

```typescript
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Article',
  tableName: 'article',
  properties: [
    { name: 'id', type: PropertyType.uuid, primary: true },
    { name: 'title', type: PropertyType.string, required: true, searchable: true },
    { name: 'body', type: PropertyType.string, required: true, searchable: true },
    { name: 'tags', type: PropertyType.stringArray, default: () => [], searchable: true },
    { name: 'status', type: PropertyType.enum, enum: ['draft', 'published'], searchable: true },
    { name: 'views', type: PropertyType.integer } // not searchable
  ]
})
class Article extends EntityBase {}
```

An entity needs at least one `searchable` field for an FTS5 table to be created; otherwise that collection does not expose `.search()`.

## Register the plugin

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Article],
  sync: { type: SyncType.None, local: { adapter: 'sqlite-wasm' } }
});
rx.use(aiaoRxPluginSearch, {
  debounce: 300, // default 300ms; 0 disables
  pageSize: 50,
  snippetLength: 120,
  excludedCollections: [] // globally exclude some collections
});
await rx.connect('sqlite-wasm');
```

## Angular integration

```typescript
import { Component, inject } from '@angular/core';
import { AiaoRx } from '@aiao/rx';
import { useSearch } from '@aiao/rx-plugin-search-angular';

@Component({
  selector: 'app-search',
  template: `
    <input
      [value]="query()"
      (input)="setQuery($any($event.target).value)"
      aria-label="Search"
      role="searchbox"
      type="search"
    />
    <p [attr.aria-live]="'polite'">
      @switch (state()) {
        @case ('loading') {
          Searching…
        }
        @case ('empty') {
          No results
        }
        @case ('error') {
          Error: {{ error()?.message }}
          <button (click)="retry()">Retry</button>
        }
        @case ('success') {
          {{ results().length }} results
        }
      }
    </p>
  `
})
export class SearchComponent {
  private readonly db = inject(AiaoRx);
  private readonly handle = useSearch(this.db);

  readonly query = this.handle.query;
  readonly results = this.handle.results;
  readonly state = this.handle.state;
  readonly error = this.handle.error;

  setQuery(q: string) {
    this.query.set(q);
  }
  retry() {
    this.handle.retry();
  }
}
```

## React integration

```tsx
'use client';
import { useSearch } from '@aiao/rx-plugin-search-react';
import { useAiaoRx } from '@aiao/rx-react';

export function SearchPage() {
  const db = useAiaoRx();
  const { query, setQuery, results, state, error, retry } = useSearch(db);
  return (
    <div>
      <input
        type="search"
        role="searchbox"
        value={query}
        onChange={e => setQuery(e.target.value)}
        aria-label="Search"
      />
      <p aria-live="polite">
        {state === 'loading' && 'Searching…'}
        {state === 'empty' && 'No results'}
        {state === 'error' && (
          <>
            Error: {error?.message} <button onClick={retry}>Retry</button>
          </>
        )}
        {state === 'success' && `${results.length} results`}
      </p>
    </div>
  );
}
```

## Vue integration

```vue
<script lang="ts" setup>
import { useAiaoRx } from '@aiao/rx-vue';
import { useSearch } from '@aiao/rx-plugin-search-vue';

const db = useAiaoRx();
const { query, results, state, error, retry } = useSearch(db);
</script>

<template>
  <input v-model="query" aria-label="Search" role="searchbox" type="search" />
  <p aria-live="polite">
    <span v-if="state === 'loading'">Searching…</span>
    <span v-else-if="state === 'empty'">No results</span>
    <span v-else-if="state === 'error'">
      Error: {{ error?.message }}
      <button @click="retry">Retry</button>
    </span>
    <span v-else-if="state === 'success'">{{ results.length }} results</span>
  </p>
</template>
```

## API reference

### `aiaoRxPluginSearch(options?)`

| Option                | Type                | Default | Description                        |
| --------------------- | ------------------- | ------- | ---------------------------------- |
| `debounce`            | `number`            | `300`   | Input debounce (ms); `0` disables  |
| `pageSize`            | `number`            | `50`    | Results per page                   |
| `snippetLength`       | `number`            | `120`   | Max characters of the hit snippet  |
| `excludedCollections` | `readonly string[]` | `[]`    | Globally excluded collection names |

### `aiaoRx.search(query, options?)` / `collection.search(query, options?)`

Returns a `SearchHandle`:

| Member        | Type                                            | Description                                              |
| ------------- | ----------------------------------------------- | -------------------------------------------------------- |
| `results$`    | `Observable<readonly SearchResult[]>`           | Result stream (BM25 rank ascending)                      |
| `state$`      | `Observable<SearchState>`                       | `idle` / `loading` / `success` / `empty` / `error`       |
| `error$`      | `Observable<SearchExecutionError \| undefined>` | Most recent execution error                              |
| `hasMore$`    | `Observable<boolean>`                           | Whether another page exists                              |
| `setQuery(q)` | `(q: string) => void`                           | Update the query; goes through the debounce channel      |
| `loadMore()`  | `() => Promise<void>`                           | Append the next page; no-op when there is no more        |
| `clear()`     | `() => void`                                    | Clear the query → `idle`                                 |
| `retry()`     | `() => void`                                    | In `error` state, re-enter `loading` with the last query |
| `destroy()`   | `() => void`                                    | Cancel all subscriptions                                 |

### `SearchResult`

| Field          | Description                                                    |
| -------------- | -------------------------------------------------------------- |
| `entity`       | Entity name (e.g. `Article`)                                   |
| `collection`   | Aiao collection name                                           |
| `id`           | Primary key                                                    |
| `rank`         | BM25 rank (ascending)                                          |
| `matchedField` | The matched field name                                         |
| `snippet`      | Hit snippet (truncated from the original text, no HTML markup) |

### Error types

- **`SearchSchemaMismatchError`** — the signature of the index differs from the current searchable fields; the index is **never dropped automatically**; see [Schema drift handling](#schema-drift-handling) for how to recover
- **`SearchExecutionError`** — a runtime execution error (SQL failure, etc.); recoverable through `retry()`; `cause` exposes the original exception
- **`SearchUnsupportedAdapterError`** — an adapter outside the allowlist is in use; fails fast at plugin registration

## Accessibility

The binding layer does not force a DOM, but the demos / docs follow one convention:

- Input has `role="searchbox"` + `aria-label`
- The status text container has `aria-live="polite"`
- While searching, write `aria-busy="true"`
- The error state's "Retry" button must be keyboard reachable
- Empty state / result counts are announced by the `aria-live` region

## Schema drift handling

When the plugin indexes a table for the first time, it computes a signature from `(table, searchable fields, tokenizer version)` and writes it into an Aiao migration record. Every later connection compares the signature:

- **Signature matches**: the index is reused, and `.search()` works immediately
- **Signature differs**: `SearchSchemaMismatchError` is thrown; the index is **never dropped and rebuilt automatically**

The signature changes when you add, remove, or rename a searchable field, or when the plugin moves to a new tokenizer version.

> Design intent: once created, the index and its triggers are treated as user data. An automatic rebuild would scan the whole table again and could lose the consistency guarantee of the index, so the plugin stops and leaves the decision to the application.

To recover, delete the old index, the triggers, and the installation records together. Put the statements into an [application migration](../../migration/schema.md), so that each user's database runs them once during the upgrade. If the migration also changes this table, run these statements first. The example uses the `article` table in the `public` namespace; replace both with your own. Pass one statement at a time to `executor.query()`.

SQLite family, where the physical table name is `<namespace>$<table>`:

```sql
DROP TRIGGER IF EXISTS "_fts_public$article_ai";
DROP TRIGGER IF EXISTS "_fts_public$article_ad";
DROP TRIGGER IF EXISTS "_fts_public$article_au";
DROP TABLE IF EXISTS "_fts_public$article";
DELETE FROM "rx$rx_migration" WHERE name GLOB 'fts5__public$article__v1__*';
```

PGlite:

```sql
SET CONSTRAINTS ALL IMMEDIATE;
DROP TRIGGER IF EXISTS "article__fts_trg" ON "public"."article";
ALTER TABLE IF EXISTS "public"."article" DROP COLUMN IF EXISTS "_fts";
DELETE FROM "rx"."rx_migration" WHERE starts_with("name", 'pgfts__public$article__v1__');
SET CONSTRAINTS ALL DEFERRED;
```

After the migration, the plugin rebuilds the index for the current fields during the same connection and fills it for the existing rows.

## Writable checkouts

A writable checkout of [`@aiao/rx-plugin-working-tree`](../rx-plugin-working-tree/README.md) owns one set of business tables (shadow tables) in the same database, and each table set has its own full-text index:

- `checkouts.add()` builds and backfills the checkout's table indexes in the same transaction that creates the tables (this plugin's declared `worktreeTableSet.created` hook). SQLite: the shadow table's own `_fts_<physical table name>` virtual table and triggers; PostgreSQL: the `_fts` column, GIN index, and triggers on that table in the shadow schema.
- Queries follow whichever table set the instance is currently mounted on: mounted on a checkout, you only search its tables; back on the main checkout, you only search the main tables. Existing `SearchHandle`s requery automatically after a remount.
- If this plugin was not installed when the checkout was created, the first search after mounting builds the indexes in one transaction.
- Migration records (the previous section) only track the main table set. The checkout's copy is checked by catalog; missing pieces are added, and deleting a checkout deletes its indexes with the tables.
- This plugin contributes a segment to the checkout fingerprint (the backend plus each member's install-plan signature: searchable fields and tokenizer version): when fields, the tokenizer version, or the exclusion list change, mounting the checkout rebuilds the whole set and its indexes.

## Field-level exclusion

Only fields that satisfy both conditions enter the FTS5 index:

1. Type is `StringProperty` / `EnumProperty` / `StringArrayProperty`
2. Explicitly marked `searchable: true`

Other fields (such as `IntegerProperty` or an unmarked `string`) **do not participate in the index, do not participate in the BM25 rank**, and never appear in `SearchResult.matchedField`.

```typescript
{ name: 'title', type: PropertyType.string, searchable: true },   // indexed
{ name: 'body',  type: PropertyType.string, searchable: true },   // indexed
{ name: 'views', type: PropertyType.integer },                    // not indexed
{ name: 'note',  type: PropertyType.string }                      // not indexed (unmarked)
```

## Collection scope control

`aiaoRx.search(query, options)` computes the intersection in this order when aggregating:

1. **Candidates**: all collections with at least one `searchable` field
2. **Plugin-level exclusion**: minus `excludedCollections` (a hard exclusion, regardless of what the caller asks)
3. **Per-call allowlist**: intersect with `SearchOptions.collections` (skipped when absent)

```typescript
// Globally exclude comments; this call only searches Article
db.search('rx', { collections: ['Article'] });
```

A collection without any mounted `searchable` field does not expose `collection.search()`; calling `(collection as any).search` yields `undefined`, usable as a capability probe.

> The resolution logic is implemented as a pure function in [resolveSearchScope](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-search/src/core/scope-resolver.ts) and can be unit-tested independently.

## Reactive updates and retry

`SearchHandle` exposes the five states plus two requery channels:

- **User input path**: `setQuery(q)` → default 300 ms debounce → enter `loading`
- **Data change path**: underlying entity create/update/remove events **bypass the debounce** and go straight to the pipeline, so results are visible immediately after a write
- **Failure retention**: the `error` state keeps the last query and the previous result set (the UI is not cleared)
- **Retry re-entry**: in the `error` state, `retry()` re-enters `loading` with `lastQuery`; other states are a no-op

A successful recovery **does not introduce a sixth state**: the state goes `error → loading → success/empty`, and the UI announces the change through the `aria-live` region.

```ts
// React example: the user clicks "Retry" after a failure
{state === 'error' && (
  <button onClick={retry} aria-label="Retry last search">
    Retry
  </button>
)}
```
