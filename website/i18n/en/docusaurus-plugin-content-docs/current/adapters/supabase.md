# Supabase adapter

`@aiao/rx-adapter-supabase` provides integration with a [Supabase](https://supabase.com/) backend, enabling bidirectional sync between local data and the cloud database, realtime subscriptions, and transactional batch operations.

:::warning bigint / binary do not support remote sync
The Supabase adapter currently does not support remote CRUD,
push, pull, RPC, or Realtime for `PropertyType.bigint` or `PropertyType.binary`. When an entity actually bound to a Supabase remote contains these fields, `connect()`
fails fast before any network request; bypassing the connection check and accessing that remote Repository directly also fails immediately.

bigint/binary entities that only use local adapters can coexist with other Supabase-synced entities and do not block the whole
database connection.
:::

## Installation

```bash npm2yarn
npm install @aiao/rx @aiao/rx-adapter-supabase @supabase/supabase-js
```

## Core concepts

### Change tracking

All data changes are recorded in a single `AiaoRxChange` table (rather than per entity); each record contains:

- `namespace` / `entity` / `entityId` — identify the changed entity
- `type` — `INSERT` / `UPDATE` / `DELETE`
- `patch` / `inversePatch` — forward and inverse patches (for undo)
- `clientId` — identifier of the client that initiated the change (for filtering out its own changes)
- `createdAt` / `updatedAt` — in a pushed write's log, `createdAt` is the change's local edit time and `updatedAt` is the push time.
  The puller's LWW conflict resolution compares `createdAt` against the edit time of its own pending pushes; both sides must be the same kind of time

### Sync cursor

Uses the auto-incrementing `id` of the `AiaoRxChange` table as the sync cursor (rather than timestamps), avoiding duplicates when several changes land in the same millisecond.

The auto-increment `id` is assigned at write time and only visible to other sessions at commit. So that the cursor never skips rows, the reference SQL attaches a statement-level trigger
`rx_change_serialize_append` to `rx_change`: every log-writing transaction first takes the same transaction-level advisory lock and holds it until commit, so a later-committed change is guaranteed a larger `id`.
Without this lock, a transaction that took its `id` first but committed later would be permanently skipped by pullers that already passed it — silently.

Send sync reads to the primary database, not to read replicas. Pulling on a branch takes several reads, one for the branch and one for each ancestor,
and a later read must see every commit that an earlier read saw. With a lagging replica, the cursor can pass changes on an ancestor branch, again silently.

The cost is that log-writing transactions queue from the first log write to commit:

- Push writes its logs only after the business write completes, so only the tail end queues;
- a long transaction writing business tables directly keeps blocking push, and push fails when the calling role's `statement_timeout` is exceeded, resending on the next sync round;
- a multi-statement direct-write transaction and a push touching the same row may deadlock; PostgreSQL aborts one of them (SQLSTATE `40P01`) and the adapter's write retry resends the aborted push.

The cursor is only valid within one database: after the database is torn down and rebuilt, or after `rx_change` is `TRUNCATE`d, `id` counts from the start again and an old cursor skips past every `id` of the new database.
So the remote also carries an identity value: the `id` of the single-row table `rx_backend`, read through `rx_backend_id()` (the adapter's `backendId()`).
Rebuilding the database rebuilds this table and generates a new value; `TRUNCATE rx_change` rotates it via the trigger `rx_change_rotate_backend_id`.
The sync plugin `@aiao/rx-plugin-sync` stores it together with the cursor, and on mismatch stops syncing and reports `RemoteBackendMismatchError`; see [Sync strategy](../collaboration/sync.md#remote-reset).

### QueryCache mode

`fetchMetadata` only pulls `{id, updatedAt}` for freshness comparison, and dirty data is then pulled in full through `findByIds` — cutting data transfer by 90%+.

Under this strategy Supabase is the single source of truth: writes go through `create` / `update` / `delete` straight to the remote, and only on success is the local cache updated;
the local side **records no `AiaoRxChange`**, so there is no push phase and no undo/redo or conflict resolution. Rows deleted on the remote are cleared locally on the next
sync of that `where`. Configuration and call surface: [Sync strategy · QueryCache quick start](../collaboration/sync.md#querycache-quick-start).

## Basic usage

### Option 1: pass URL + key

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo, User, Order],
  sync: {
    remote: { adapter: 'supabase' },
    type: SyncType.Full
  }
});

rx.adapter('supabase', db => {
  return new AiaoRxAdapterSupabase(db, {
    supabaseUrl: 'https://your-project.supabase.co',
    supabaseKey: 'your-anon-key'
  });
});
```

### Option 2: pass an existing client

```typescript
import { createClient } from '@supabase/supabase-js';

const supabase = createClient('https://your-project.supabase.co', 'your-anon-key');

rx.adapter('supabase', db => {
  return new AiaoRxAdapterSupabase(db, { client: supabase });
});
```

:::tip Client first
When `client` is passed, `supabaseUrl` and `supabaseKey` are ignored. Recommended for projects that already have a Supabase client, to avoid creating multiple instances.
:::

## Configuration options

```typescript
interface SupabaseAdapterOptions extends IAiaoRxAdapterOptions {
  /** Supabase project URL */
  supabaseUrl?: string;

  /** Supabase API key (usually the anon key) */
  supabaseKey?: string;

  /** An existing Supabase client instance (takes priority over URL + key) */
  client?: SupabaseClient;

  /**
   * Run the RLS self-check on connect.
   * By default it calls the `rx_check_rls` RPC and logs a warning when it finds tables without RLS enabled.
   */
  rlsCheck?:
    | boolean
    | {
        rpcName?: string;
        failureMode?: 'warn' | 'throw';
        tables?: Array<{ schema?: string; table: string }>;
      };
}
```

### RLS self-check

`connect()` by default tries to call the `rx_check_rls` RPC, checking whether the current Aiao business tables have Row Level Security enabled.

When no entity of the instance syncs through Supabase, there is nothing to check and the RPC is not called; see [Identity and grants only](#identity-and-grants-only).

- If the RPC is installed and finds a table without RLS enabled, it logs a warning.
- To block misconfiguration outright in development or CI, set `rlsCheck: { failureMode: 'throw' }`.
- If your environment guarantees RLS itself, set `rlsCheck: false` to skip this step.

The SQL install scripts in the repository already include `rx_check_rls(jsonb)`; it takes effect after the database initialization script is synced.

## Realtime sync

The adapter subscribes to private channels of Supabase Realtime. The old unbucketed log uses `rx:changes`; a log split by bucket uses `rx:changes:bucket:<bucket>`. The adapter reads the bucket channels it may subscribe to from `rx_caller_buckets()` under the current identity. A notification says which entities changed on which branch. The sync plugin adds it to the pullable count, and the data itself is pulled under the subscriber's own identity:

- Notifications are sent by the statement-level trigger `rx_change_broadcast` of the reference SQL. It calls `realtime.send` after the log is written, with one message per 200 changes of the same bucket. The payload is metadata only (`namespace`, `entity`, `entityId`, `type`, `branchId`, `clientId`, `createdAt`, `bucket`). It does **not** carry `patch`, `inversePatch`, `beforeData` or `afterData`.
- The channels are private: Realtime lets a client join according to the RLS policy on `realtime.messages` and its signed-in identity. The channel of the old log is open to `authenticated` only, and a bucket channel must also match `rx_caller_buckets()`. Clients cannot send on any of these channels. The adapter calls `client.realtime.setAuth()` before it subscribes; without it the Realtime client joins with the apikey (the anon token) and is refused.
- Without a sign-in there is no subscription. When the token is the anon key, is not a JWT (such as the new keys that start with `sb_publishable_`) or is missing, `connect()` only prints a `console.info` message and does not subscribe, so it does not retry over and over. The `INITIAL_SESSION` event that supabase-js reports after subscribing is not an identity change and does not rebuild the channels. Pulls and pushes are authorized per request and work right after signing in; for realtime notifications, call `rx.connect('supabase')` once more after signing in.
- When no entity of the instance syncs through Supabase, the adapter subscribes to nothing: connecting, sign-in events and token changes create no channel and never call `rx_caller_buckets()`; see [Identity and grants only](#identity-and-grants-only).
- A token that claims a signed-in role (such as `authenticated`) but has no `sub` is not subscribed either. The adapter cannot tell whose buckets to use, so it logs a warning and skips the subscription. `callerIdentity()` refuses to answer for such a token too, so an instance that declares `identity` does not exchange data with the remote.
- When the account changes, the channels are rebuilt for the new identity. Clients that sign in with a session are notified by the auth event. Clients that use the `accessToken` callback have no auth event; the adapter notices the new owner of the token the next time sync asks for the caller identity, or when you call `rx.connect('supabase')` again.
- When the buckets of the same identity change (added to or removed from a tenant), the channels are rebuilt too: each bucketed pull and each pending count reads `rx_caller_buckets()`, and a different result triggers a new subscription.
- When the database has no `realtime.send` (a deployment without the Realtime service), the notification trigger sends nothing, and pushes and business writes commit as usual.
- The `data` of a dispatched Remote event contains only `id`, not the row. The sync plugin only uses it to add up the pullable count (filtered by the current branch); live queries do not listen to remote events.
- When the subscription state becomes `CHANNEL_ERROR`, `TIMED_OUT`, or `CLOSED`, the adapter reconnects automatically with exponential backoff. After a successful resubscription, the backoff counter resets and the pullable count is recomputed from each repository's watermark.
- The channels created together (the shared channel plus one per bucket) request that recount once, after every one of them has reported its subscription outcome, not once per channel. A channel that later rejoins on its own requests its own recount. Each recount checks the remote identity once and calls `rx_entity_sync_infos` and `rx_pending_change_counts` once; see [Sync status RPCs](#sync-status-rpcs).
- With trunk batch reads (`bucketExchange`), a batch read waits until the channels created by `connect()` (or by an identity change) have reported their outcome (`realtimeSettled()`, at most 2 seconds; it starts right away when there is no subscription, and does not wait for channels created by a reconnect). A whole-database batch read that starts after the subscription and finishes completely already covers the changes made before it, and notifications count the later ones, so the sync plugin does not recount for that batch. It recounts as usual when the batch read started before the subscription, when the pull failed or has another page, or when no whole-database pull happens within 2 seconds after the subscription. An app that pulls right after connecting saves these 4 requests.

```text
Client A pushes (rx_mutations RPC) or writes a business table directly
    │
    ▼
Write entity tables + rx_change table
    │
    ▼
The rx_change_broadcast trigger sends a notification through realtime.send (metadata only)
    │
    ▼
Signed-in client B receives the notification (an anon subscription is refused)
    │
    ├── clientId === its own? → ignore (avoid echo)
    │
    └── otherwise → dispatch Remote events (data has only id); the sync plugin adds up the pullable count
         ├── INSERT → EntityRemoteCreatedEvent
         ├── UPDATE → EntityRemoteUpdatedEvent
         └── DELETE → EntityRemoteRemovedEvent
```

### Connect and disconnect

```typescript
// Start the realtime subscription
await rx.connect('supabase');

// Tear down the subscription
await rx.disconnect('supabase');
```

## RPC functions

The adapter depends on the following PostgreSQL functions (created in advance in the Supabase database):

### rx_mutations

Transactional batch operation writing entity tables and the change table together:

```typescript
// Internal call shape
const { data } = await client.rpc('rx_mutations', {
  p_upserts: [{ table: 'todos', schema: 'public', data: [...] }],
  p_updates: [{ table: 'todos', schema: 'public', data: [{ id, completed: true }] }],
  p_deletes: [{ table: 'todos', schema: 'public', ids: [...] }],
  p_changes: [...],        // AiaoRxChange records
  p_skip_sync: true         // triggers capture actual deletes; the RPC writes implicit DELETEs after the source logs in one go
});
```

| parameter     | type      | description                                                                                                                                    |
| ------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `p_upserts`   | `json[]`  | new entities grouped by table (all columns), `INSERT … ON CONFLICT DO UPDATE`                                                                  |
| `p_updates`   | `json[]`  | modified entities grouped by table (`id` + modified columns), plain `UPDATE`                                                                   |
| `p_deletes`   | `json[]`  | ids to delete, grouped by table                                                                                                                |
| `p_changes`   | `json[]`  | change records (written into the AiaoRxChange table)                                                                                           |
| `p_skip_sync` | `boolean` | whether explicit changes use `p_changes`; triggers capture actual deletes, and the RPC writes implicit DELETEs after the source logs in one go |

Entity tables execute in the order `p_upserts` → `p_updates` → `p_deletes`. The returned object's `upserted` array contains the inserted rows; direct-write transactions (`p_skip_sync = false`) additionally contain the modified server rows, while push does not return modified rows. `updated` / `deleted` are counts; push also returns the change-id mapping, and with push receipts enabled additionally per-entity results.

A batch in which a unique value changes hands can be written (since 0.0.32, after re-running `04-rx-utils-functions.sql`): creating a row under the old name after a rename or a delete, or a chain of renames. Rows that hit the unique constraint are set aside and retried once the rest of the batch is written, together with the rows that reference them. A push without such a handover takes no extra pass. The order of the change log is not affected.

A batch that cannot be ordered fails as a whole with `23505`. Nothing is written, and the changes stay local, waiting to be pushed:

- Two rows swap unique values, or there is a real duplicate. Push one of them with a temporary value first, then change it to the final value.
- A child row moves to the new parent that takes over the old name, the old parent is deleted in the same batch, and the foreign key is `ON DELETE CASCADE`: deleting the old parent first would take the child with it. Push in two steps.
- With a foreign key cycle, a column that is filled in later points to a row still waiting for the old name.

These are not reported as per-entity rejections: a rejected change is aligned to the remote row locally and is not pushed again.

#### Update semantics

Local modifications push as plain `UPDATE`: only the columns present in the payload change, others keep the remote values; they are constrained only by the target table's UPDATE and SELECT policies, not the INSERT policy. So under an owner-style policy, pushes need not carry the `owner` column, and rows created by others can be modified on a table open for shared editing.

`mutations()` also sends modifications through `p_updates`. This bulk direct-write path uses serialized whole entities with no per-column dirty tracking: `id` locates the row, `createdBy` is not sent, the remaining present columns participate in the UPDATE, and `updatedBy` is injected with the current user. The server returns the rows actually written via `UPDATE … RETURNING`, and callers can read server fields such as `updatedAt` from the `mutations()` return value; inserts still go through `p_upserts`.

Ordinary single-entity `save()` goes through `EntityManager.update` → `SupabaseRepository.update` and performs a plain PostgREST UPDATE as before; `mutations()` is only for bulk graph changes. The existing `EntityManager.save` discards the bulk RPC's return value and returns the original entity; this behavior is unchanged here, and `save()` does not promise to auto-merge server fields.

`rx_batch_update_rows` executes the UPDATE as `SECURITY INVOKER` and returns rows; the direct-write role needs SELECT permission on the returned columns, and the modified rows must also satisfy the SELECT policy. Push and the original `rx_batch_update` count entry keep using UPDATE without RETURNING, preserving the existing column-permission and RLS visibility semantics — no new full-column SELECT or modified-row visibility requirements are introduced for this return value.

An update affecting 0 rows throws — no silent skip, no partial row inserted:

| SQLSTATE | `details.reason` | meaning                                                                                |
| -------- | ---------------- | -------------------------------------------------------------------------------------- |
| `42501`  | `denied`         | the row still exists, but the caller's row-level permissions do not allow modifying it |
| `RX001`  | `gone`           | the row no longer exists (deleted)                                                     |

Both errors carry JSON-text `details` with keys `op` / `schema` / `table` / `entityId` / `reason`; `message` starts with `rx:`. Direct-write `mutations()` throws `SupabaseDataError` and rolls back the whole batch. Whether push fails the whole batch or returns per-entity rejections depends on whether [push receipts](../migration/supabase-push-receipts.md) are enabled.

Distinguishing "rejected" from "no longer exists" relies on the existence probe `rx_existing_ids` (`SECURITY DEFINER`, only accepting tables with Aiao sync triggers attached), which answers "do these ids exist" bypassing row-level permissions and returns no column values. See [Supabase update push semantics migration](../migration/supabase-update-push.md) for upgrading from older versions.

Every `p_changes` in a local push carries `clientId` and `localId`, which together form the remote idempotency key. The database must have the partial unique indexes from `docker/sql/01-rx-system-tables.sql` installed and use the same version of `rx_mutations`: on a pure retry batch the RPC returns the first commit's remoteId and skips duplicate entity upserts/deletes. The upgrade script keeps the earliest change per duplicate key, deletes the later duplicates, and only then creates the unique index.

#### Logging cascade deletes

With `p_skip_sync = true`, the sync triggers capture the actual DELETE inside the transaction context. The RPC first orders the client's `p_changes` in source order, then appends logs for child rows deleted by `ON DELETE CASCADE` but not explicitly sent, writing them all into `rx_change`. Each implicit delete gets its own log with `clientId` / `localId` NULL, so even the client that pushed the parent delete can pull the child-row deletions back; the full `OLD` is kept in `beforeData`, with `afterData = null` and `snapshotComplete = true`.

Source logs come before implicit DELETEs. When the same batch inserts or modifies a child and then deletes the parent, other clients pull INSERT / UPDATE → implicit DELETE, and the child row ends up absent. The RPC preserves array order and writes both parts in one go, committing or rolling back both log parts with the business writes in the same transaction.

Child rows explicitly deleted in the same batch keep the client log and id mapping; the trigger only captures `OLD` to avoid duplicate logs. Explicit deletes pair with actual deletes by equality on the id column type (the same criterion as DELETE: uuid case, `numeric` `1` vs `1.00` count as the same row), and merge by partition root table, so deleting via the partition root table or a leaf partition still logs exactly once. If a row is first rejected by a row-level policy and then cascaded by an allowed parent delete, the final receipt follows the actual delete and is recorded as `applied`; the last explicit DELETE's snapshot always takes the actual delete's `OLD` — the client DELETE's `inversePatch` has no `id` and cannot substitute. Retrying a successful batch skips the entity side effects, and implicit logs are not produced twice.

Foreign key actions can delete child rows the caller cannot see under the business tables' RLS. The added logs reuse the existing trigger pattern's full snapshot and readable scope and may contain all columns of the child row. Business-table RLS does not automatically give the logs per-row authorization isolation; the logs' read policy must be designed separately around the application's data boundaries.

### Sync status RPCs

The sync plugin's status queries (`syncManager.getAllRepositorySyncStatus()` and the pullable-count recount after a Realtime resubscription) ask the remote once per round, however many repositories there are. `pull()` likewise asks for the registrations once at the start (US-236):

| function                   | parameters                            | purpose                                                                                                                                                   |
| -------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rx_entity_sync_infos`     | `p_entities jsonb`                    | registrations of several entities in one call, in request order; each item is what `rx_entity_sync_info` returns                                          |
| `rx_pending_change_counts` | `p_probes jsonb, p_branch_ids text[]` | for several repositories (bucketed entities per bucket), the log rows after the cursor on the given branches that this client did not push (`excludeIds`) |

Both are `SECURITY INVOKER` and granted to `anon` and `authenticated`: the count runs under the change log's RLS, so anon only counts readable buckets and never the unbucketed log, and a bucket revoked mid-way counts 0. Custom remote adapters may skip the matching `getEntitySyncInfos` / `countPendingChanges`; the sync plugin then asks one repository at a time and gets the same numbers.

### Tree query RPCs

| function               | parameters           | purpose                                    |
| ---------------------- | -------------------- | ------------------------------------------ |
| `get_descendants`      | `root_id, max_level` | recursive CTE query of descendants         |
| `get_root_descendants` | `max_level`          | query all root nodes and their descendants |
| `get_ancestors`        | `node_id, max_level` | recursive CTE query of ancestors           |

## Pull/push sync

### Pulling changes

```typescript
// Pull remote changes by cursor
const changes = await adapter.pullChanges(sinceId, limit);
```

- Uses `AiaoRxChange.id` (auto-increment) as the cursor
- Supports `repositoryFilter` to filter by entity
- Supports `filter` (RuleGroup) for row-level filtering
- Returns `RemoteChange[]`, ordered by `id ASC`

### Merging changes

```typescript
// Transactional double write: entity tables + AiaoRxChange table
const maxChangeId = await adapter.mergeChanges(actions);
```

Parses the `entityKey` format `namespace:entity:entityId` and implements atomicity through the `rx_mutations` RPC.

## Relation queries

Through PostgREST's nested query syntax the adapter supports automatic JOINs of related data:

| relation type      | supported | example                                |
| ------------------ | --------- | -------------------------------------- |
| many-to-one (m:1)  | ✅        | `order.customer`                       |
| one-to-one (1:1)   | ✅        | `user.profile`                         |
| one-to-many (1:m)  | ✅        | `customer.orders`                      |
| many-to-many (m:n) | ✅        | `post.tags` (through a junction table) |

### Nested WHERE queries

Query related entities' properties through dot paths:

```typescript
// Find customers with an order amount > 100
const customers = await Customer.find({
  where: {
    'orders.amount': { $gt: 100 }
  }
});
```

## Query operator mapping

| Aiao operator           | PostgREST mapping                |
| ----------------------- | -------------------------------- |
| `=` / `!=`              | `eq` / `neq`                     |
| `<` / `<=` / `>` / `>=` | `lt` / `lte` / `gt` / `gte`      |
| `in` / `notIn`          | `.in()` / `.not('in')`           |
| `contains`              | `ilike.*value*`                  |
| `startsWith`            | `ilike.value*`                   |
| `endsWith`              | `ilike.*value`                   |
| `between`               | `.gte().lte()`                   |
| `null` / `notNull`      | `.is(null)` / `.not('is', null)` |
| `exists` / `notExists`  | related-table `!inner` JOIN      |

## Error handling

```typescript
import {
  SupabaseSyncError,
  SupabaseConfigError,
  SupabaseNetworkError,
  SupabaseDataError
} from '@aiao/rx-adapter-supabase';

try {
  await rx.connect('supabase');
} catch (error) {
  if (error instanceof SupabaseConfigError) {
    // configuration error: invalid URL or key
  } else if (error instanceof SupabaseNetworkError) {
    // network error: cannot connect to Supabase
  } else if (error instanceof SupabaseDataError) {
    // data error: type conversion failure etc.
  }
}
```

| error type             | code                                     | scenario                                                                                 |
| ---------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `SupabaseConfigError`  | `CONFIG_ERROR`                           | invalid URL/key configuration                                                            |
| `SupabaseNetworkError` | `NETWORK_ERROR`                          | network connection failure                                                               |
| `SupabaseDataError`    | the database error code, or `DATA_ERROR` | remote rejection (RLS, constraints, row no longer exists, etc.), non-conforming response |

When the remote returns a database error, `SupabaseDataError.code` is that error code (SQLSTATE such as `42501`, `RX001`; or PostgREST's `PGRST*`),
`details` is the database's `DETAIL`, and `HINT` is appended into `message`; data errors without an error code (wrong response shape, type conversion failure) have `code` `DATA_ERROR`.

## Data type conversion

Data returned from Supabase is converted automatically:

| property type                          | conversion rule                         |
| -------------------------------------- | --------------------------------------- |
| `date`                                 | `string → Date`                         |
| `boolean`                              | `Boolean(value)`                        |
| `keyValue`                             | nested properties converted recursively |
| `json` / `stringArray` / `numberArray` | kept as-is                              |

`bigint` and `binary` are not in the remote conversion table. To preserve the original types and exact values, configure the corresponding entities as
local-only and use the SQLite family or PGlite; do not bypass the validation with string/base64 fallbacks.

## Performance optimization

1. **Use the QueryCache mode**: `fetchMetadata` only transfers `{id, updatedAt}`, drastically reducing network traffic
2. **Batch operations**: use `saveMany()` / `removeMany()` instead of per-row operations to reduce HTTP requests
3. **Transactional double write**: `mutations()` completes everything in one RPC call, guaranteeing atomicity
4. **Cursor sync**: based on auto-increment ids rather than timestamps, avoiding duplicate pulls

## Production deployment

### Identity and grants only

Some apps want only the platform's identity check and grant snapshot and do not sync data through Supabase (for example, shared data changes only through server commands or reviewed merges). Their entities are all local-only (`sync: { type: SyncType.None, local }` on the entity or in `syncOverrides`), while the instance still declares the Supabase remote as the source of grants. An entity syncs through Supabase when its effective sync config has a remote and its sync type reads the remote (`Full`, `Filter`, `QueryCache` or remote-only); an entity that declares both sides with `SyncType.None` does not. An entity that inherits the instance-level `SyncType.None` with both sides resolves to full sync, so local-only must be explicit. The remote adapter name on the entity does not matter: change-log sync always goes through the instance's `sync.remote`.

For such an instance `connect()` calls only `rx_caller_grants()`: no RLS self-check, no change channels, no `rx_caller_buckets()`. Sync entry points (`syncManager.pull()` / `push()`) and the adapter's change-log methods (`backendId()`, `syncIdentity()`, pulling and pushing changes, bucket reads, pushing and pulling branches) throw `SupabaseConfigError` instead of reaching the server. Local branches still work: such an instance never registers branches on the remote, so `branchExists()` answers `false` without a request and the history plugin's remote pre-check before creating a local branch passes (a database with the working-tree plugin still switches and creates branches).

The server needs only `docker/sql/production/rx-identity-grants-only.sql` (the platform default `rx_caller_grants()`, `rx_caller_scopes(text)` and their execute grants) plus your own `rx_caller_grants()` override that reads your membership table, in one transaction (the reference member table and override ship with [`@aiao/rx-plugin-team`](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md), generated from the [`@aiao/supabase-sql`](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md) caller-grants template; its member commands keep at least one active member holding a per-team last-admin permission set (default `manage`), invitations can be limited to a per-team list of permission sets, and members with `manage` can list the team's invitations, US-341, all configured by the deployer through `rx_team.set_member_rules()`; the same package ships the server half of commit-graph exchange, US-321: commits and refs stored per team × app, uploaded through a command entry and downloaded page by page through a read-only function, wired straight to working-tree export / import, and pr-only team data, US-322: a workbench registers the entities whose shared data changes only through data pull requests, the server builds immutable merge candidates with a three-way field merge and schema-manifest checks, aggregates reviews and merges atomically through the same command entry, with merge-policy approval stages that carry an id and `after` prerequisites (stages without prerequisites are reviewed in parallel, a stage needs at most 100 approvals, designated reviewers must hold review when the policy is set, and older policies without ids and prerequisites are read as a sequence, while stages that carry ids may share a name, US-337; pull titles, review reasons and stage names take up to 10,000 characters), an optional squash merge per workbench (the trunk gets one single-parent version carrying the candidate reference, the trunk downloads page by mainline sequence, `TeamCommitSync` lands the merged local branch on pull, and the merged source becomes final; two-parent merges stay the default, US-336), composite commands (submit for review, one-step merge in direct mode, approve and merge, auto-merge, where the last approval merges as the member who enabled it in the same review transaction, and a one-step transition to a target state, which reopens, edits the title and description, switches between draft and in review, and generates the candidate, or closes, as needed) that each run in one all-or-nothing transaction (US-338), a pull preview lifecycle that holds inside platform transactions (US-339: once the trunk moves, a review-only member can refresh a stale candidate, refreshing a current one is refused and the later of two concurrent refreshes gets `conflict`; the command entry's `regenerateOnPush` makes an upload regenerate the candidate of the pull under review in the same transaction, so earlier approvals lapse and auto-merge turns off, while uploads still never lock the team row and queue with merges on the pull row and the refs; change requests can still be dismissed on a closed, unmerged pull; a change request keeps blocking after its reviewer loses the right to review until someone dismisses it, unless the command entry sets `onlyActiveReviewersBlock`, which stops it from blocking for as long as that lasts; pulls carry a description and can start as drafts that cannot be reviewed or merged; create and submit may carry a client-chosen pull id, and an id already used is refused with `state`; a pull can be retargeted to a successor branch keeping its id and review history; candidates changing more than 10,000 records are refused with `limit` and merges with no changes with `empty`), deploy-only schema registration (US-340: a deploy script calls `deployTeamSchema()` on a server connection, the actor is recorded as the deploy identity `deploy:<release>`, re-running the same version with the same content changes nothing, `previewTeamSchema()` dry-runs the checks without writing, and the command entry's `deployOnlySchema` refuses every member session, admins included; manifest fields also carry type, format, range and step rules, and typed unique fields compare normalized values, so `1` and `true`, or two spellings of the same instant, are duplicates), and the command entry's in-transaction extension seam, US-334: an app built on the platform hangs its own rules — branch ownership, extra merge blockers and excluded reviewers, notices and audit — as hooks that run in the platform's transaction under the same locks, its tables sharing the connection through `pgTeamDatabase()`, and when the app owns the transaction, platform commands run inside it step by step through `pgTeamBoundDatabase()` (one savepoint per step, so a failed step leaves nothing behind and the outer transaction stays usable), and the extension's `mergeMessage` can set the merge commit message; see the package README, "服务端扩展点"; the team channel also carries the realtime the platform owns, US-343: every successful upload broadcasts `refs` with the ref name and no team revision (uploads still never lock the team row), presence can carry fields the app registers in the plugin option `presenceFields` (such as the pull request being viewed and the current branch; unregistered fields and over-long values drop the whole entry), the command-entry role `rx_team_commands` can send the app's own event kinds through `teamEventStatement`, and revocations say whether each revoked member still holds read (`keepsRead`) — the client sets `revoked` only when it lost read itself, only refreshes its grants when merely downgraded, and members who lost read leave everyone else's presence list at once; `useTeamChannel` has the same names and meaning in Angular, React and Vue; see the package README, "频道上的事件与在线信息"; the command entry also answers a few read-only queries, US-342, all `GET` routes that never lock the team row and write nothing, with only list and audit indexes added to the reference SQL and no new functions or grants: look up the caller's own receipt by operation id (`team.commits.receipt()` / `team.pulls.receipt()` return the original receipt or `null`; someone else's operation id and receipts past the 30-day retention are `null`, so a pending request is confirmed without resending it), a paged and filtered pull-request list (`team.pulls.listPage()`: filter by state, author and source ref, page by update time, each item carrying the same entries as reading the pull request), the review inbox (`team.pulls.inbox()`: the open pull requests the caller can approve and has not approved yet, in one request; `useTeamReviewInbox` has the same names and meaning in Angular, React and Vue), a candidate by id with its result delta (`team.pulls.candidate()`: each changed record's location with old and new field values; an old candidate reads the same as when it was generated even after the trunk moves on or the pull request is merged), and the platform audit pages for members with `manage` (`team.pulls.audit()`, filtered by kind, pull request and time range; see the package README, "只读查询")); 01–04 and the production permission script are not needed. `pnpm nx run rx-adapter-supabase:test-identity-grants-only-stack` re-checks this on a throwaway stack that has only that file.

When the same database also runs the `@aiao/rx-plugin-team` SQL and your app has its own grant scheme (for example a workspace granted both per team and per team × app), the app owns the grants function (US-335): `sql/08-default-grants.sql` in that package is the platform default `rx_caller_grants()` (scope keys `team:<team>` and `user:<uid>`) and can be skipped. Install `01`–`07`, then your own `rx_caller_grants()` reading `rx_team.members` with the same signature and result columns. Your function **must** return `team:<team>` for every readable member: the team read functions (`rx_team_refs`, `rx_team_commit_page()`, `rx_team_members()`) and the private team channel policy decide read access by that key. Any extra keys (such as `team:<team>:app:<app>`) appear in `rx_caller_scopes()` as well, so your own RLS can use them. `02-members-scopes.sql` creates `rx_caller_scopes()` without requiring the grants function to exist yet, and re-running `01`–`07` never creates or replaces the grants function, so your version stays in force across upgrades; just keep `08` out of your install set. See [App-owned grants function](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md#应用独占授权函数) in the package README.

### Upgrade a pre-rename server (0.0.30)

0.0.30 renamed the tables, functions, triggers, policies and Realtime channels of the reference SQL to `rx_*`. The server keeps no aliases for the pre-rename `rxdb_*` names. For a database that runs 0.0.29 or earlier, or reference SQL from before the rename, first run these in one transaction: `docker/sql/production/rx-rename-upgrade.sql`, `rx-sync-access-upgrade.sql`, the new 02 and 04, your own overrides (changed to the new names) and the production permission script. Then upgrade the client.

The rename script renames in place. Data, sequences, the remote identity, permissions and RLS stay the same, and pull cursors stay valid. It checks that the whole batch is complete before committing; if not, the whole batch rolls back. An existing bucket column `rxdb_bucket` keeps its name, and the new 02 accepts both column names. When connecting, the adapter first asks `rx_server_protocol()`; if the server still has the old names, it throws a `SupabaseConfigError` with upgrade instructions. Full steps in the [migration guide](../migration/persisted-identifiers.md).

### Make log id order equal commit order

Existing deployments just re-run `docker/sql/02-rx-sync-functions.sql` once to install the `rx_change_serialize_append` trigger;
no client upgrade needed, `01-rx-system-tables.sql` does not need a re-run. Changes already missed before the upgrade are not backfilled automatically; see the [migration guide](../migration/supabase-change-log-order.md).

### Install the remote identity

Existing deployments first create the `rx_backend` table, then re-run the new `docker/sql/02-rx-sync-functions.sql` and the production permission script, and finally upgrade the client.
A new client connecting to a database without `rx_backend_id()` gets `Could not find the function public.rx_backend_id` at the sync entry. Full steps in the [migration guide](../migration/supabase-remote-backend.md).

When resetting the remote on purpose, tearing it down and rebuilding, or `TRUNCATE public.rx_change`, both rotate the identity automatically; existing clients stop and wait for the app to rebind.
Only `DELETE`ing logs without resetting the sequence keeps the cursor valid and the identity unchanged; a manual `ALTER SEQUENCE ... RESTART` is not detectable — rotate an identity at the same time.

### Install the batched sync status RPCs

Existing deployments run the new `docker/sql/02-rx-sync-functions.sql`, their own `rx_caller_buckets` override, and the production permission script in one transaction to install `rx_entity_sync_infos` and `rx_pending_change_counts` ([Sync status RPCs](#sync-status-rpcs)), then upgrade the client. 02 resets `rx_caller_buckets()` to the platform default, so the override goes before the permission script. Old clients do not call the two functions and keep syncing; a new client against old SQL gets `Could not find the function public.rx_entity_sync_infos` from status queries and pulls. Full steps in the [migration guide](../migration/supabase-sync-status-batch.md).

### Update the UPDATE and cascade-delete functions

Databases with existing system tables and idempotency indexes: first run the new `docker/sql/02-rx-sync-functions.sql` and `docker/sql/04-rx-utils-functions.sql` in the same database transaction in 02 → 04 order and commit together, then upgrade the client. The former updates DELETE capture; the latter updates UPDATE row returns and unified delete-log writes; the two must go together and must not be committed separately under write traffic.

Use `psql --single-transaction` with both `-f`s; in the Supabase SQL Editor, wrap the complete contents of both files in `BEGIN` / `COMMIT` in one execution. If the tool cannot execute atomically, block business writes in a maintenance window until both scripts are deployed. `01-rx-system-tables.sql` is unchanged in this release and needs no re-run for these two fixes; upgrading from even earlier versions still must satisfy the original system-table and push-receipt migration prerequisites. Full commands in the [migration guide](../migration/supabase-update-push.md).

### Install the remote change history

Existing deployments run the incremental script → 02 → 04 → the production permission script once in one transaction (the same command as in [Upgrading from older versions](#upgrading-from-older-versions)), then reload their own `rx_caller_can_edit` override and run the production permission script again. 02 resets `rx_caller_buckets()` to the platform default. If you have overridden it, put your override into the same transaction, before the production permission script; see <a href="/docs/adapters/supabase#配置-caller-buckets">configuring caller buckets</a> (in Chinese). Clients keep syncing without an upgrade; reading the history needs an adapter with `getEntityHistory`. Writes from before the upgrade have no history. Full steps in the [migration guide](../migration/supabase-change-history.md).

### Install pushes for foreign-key cycles

Existing deployments run the new `docker/sql/04-rx-utils-functions.sql` and the production permission script in one transaction: `psql --single-transaction -f docker/sql/04-rx-utils-functions.sql -f docker/sql/production/rx-change-grants.sql`. The new 04 drops the old six-parameter `rx_mutations` and installs a seven-parameter version with `p_deferred_columns`, and the permission script grants access for the new signature. 04 resets `rx_caller_can_edit` to the platform default; if you have overridden it, reload your override and run the production permission script again. Old clients do not pass this parameter and keep pushing. Tables in a cycle need an UPDATE policy for the creator of the row. Full steps in the [migration guide](../migration/supabase-fk-cycle-push.md).

### Install the remote identity check on writes

Existing deployments run the new `docker/sql/04-rx-utils-functions.sql` and the production permission script in one transaction, with the same command as above. The new 04 drops the seven-parameter `rx_mutations` and installs an eight-parameter version with `p_backend_id`, `rx_server_protocol()` declares `pushBackendCheck`, and the permission script grants access for the new signature. 04 resets `rx_caller_can_edit` to the platform default; if you have overridden it, reload your override before the production permission script. Old clients do not pass this parameter and keep pushing with the same response shape; a new client on an old server keeps checking the identity in a separate request. See the [migration guide](../migration/supabase-remote-backend.md#checking-the-identity-inside-the-request).

### Install reads that come back with the write, and conditional writes

Existing deployments run the new `docker/sql/04-rx-utils-functions.sql` and the production permission script in one transaction, with the same command as above. The new 04 adds `rx_mutations_reconcile`, `rx_server_protocol()` declares `mutationsReconcile`, and the permission script grants the function to `authenticated` only. Pushes without a read and old clients are not affected. A new client on an old server does not find the capability, and a conditional push pulls first and then pushes, as before. See the [migration guide](../migration/supabase-remote-backend.md#reads-that-come-back-with-the-write-and-conditional-writes).

### Install member permissions

Existing deployments run the new `docker/sql/04-rx-utils-functions.sql`, their own overrides and the production permission script in one transaction. 04 installs `rx_caller_grants()` and `rx_caller_scopes()` and also resets `rx_caller_can_edit` to the platform default, so reload your overrides before the production permission script.

With the platform default only, every signed-in user has `read + edit` on their own user bucket, and existing write policies and sync are not affected. To tell admins from staff by member permissions, first override `rx_caller_grants()`, then make the write policies and the history check test `edit` (<a href="/docs/adapters/supabase#配置成员权限">configuring member permissions</a>, in Chinese), and put all three into the same transaction. Clients do not need an upgrade. A client whose entities declare a scope, so that it also checks member permissions locally, must go live after the server is installed; otherwise connecting fails. Full steps in the [migration guide](../migration/supabase-member-permissions.md).

### Update the change-log read policies

In the production permission script up to 0.0.31, the read policies on `rx_change` and `realtime.messages` use `ANY(public.rx_caller_buckets())` directly, so PostgreSQL calls that function again for every log row it reads: a deployment whose override looks up a membership table does 1,000 lookups to pull 1,000 rows. The new script puts the check in a sub-select, so each statement decides once; the visible rows do not change. Deployments whose server SQL is already at 0.0.31 re-run the production permission script once; 01–04 do not need a re-run and clients do not need an upgrade. Older deployments lack functions the script grants, so running it alone fails: run the whole batch as described in [Upgrading from older versions](#upgrading-from-older-versions):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/production/rx-change-grants.sql
```

### Log sync only for signed-in users

The base SQL `docker/sql/01-rx-system-tables.sql` and `03-business-tables.sql` grant privileges to `anon` / `authenticated` with `GRANT ALL ON ALL TABLES IN SCHEMA public`. The default privileges of Supabase also grant `anon` access when tables and functions are created. After the base SQL, run the production permission script once:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/production/rx-change-grants.sql
```

After the script, the two client roles can do the following:

| object                                                                                 | `anon`                                                   | `authenticated`                                                                              |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| change log `rx_change` and its sequence                                                | reads the `public` bucket only; RLS hides all other rows | read-only, filtered by caller buckets; `INSERT` / `UPDATE` / `DELETE` are revoked            |
| branches `rx_branch`                                                                   | no access                                                | read-only; writes only go through `rx_enable_sync_for_branch`                                |
| branch owners `rx_branch_owner`                                                        | no access                                                | no access (claimed only through an internal function)                                        |
| general pull, push (`rx_mutations` and its internal functions) and branch registration | cannot call them; can call the read-only bucket RPCs     | can call them                                                                                |
| `rx_server_version`, `rx_server_protocol`, `rx_backend_id`, `rx_check_rls`             | can call them (used when connecting)                     | can call them                                                                                |
| notification channels `rx:changes` / `rx:changes:bucket:<bucket>`                      | subscription refused                                     | receives only: the old log channel, and bucket channels by caller buckets; cannot send       |
| remote identity `rx_backend`                                                           | read-only                                                | read-only                                                                                    |
| remote change history `rx_change_history` and its sequence                             | no access                                                | no access (read only through `rx_entity_history`)                                            |
| `rx_entity_history`                                                                    | cannot call it                                           | can call it; returns only the history of rows it can edit now, redacted by column privileges |
| member permissions `rx_caller_grants`, `rx_caller_scopes`                              | can call them; the result is empty                       | can call them; returns only the caller's own grants                                          |

`anon` can still read public business rows directly under the business tables' own GRANT and RLS, and can call the bucket snapshot and bucket change RPCs.

The remote identity is read-only because a client that could change this row could make every client believe the remote was reset and stop syncing. Reads go through `rx_backend_id()`, and it only rotates through the trigger on `TRUNCATE rx_change`; both are `SECURITY DEFINER`.

The branch table and the remote identity table have RLS turned on with read policies only, like the log table. Without a write policy, a client cannot change a row even if a schema-wide `GRANT` gives it the write privilege back. Supabase Advisor therefore does not report these tables as `RLS Disabled in Public`, and `rx_branch` passes the [RLS self-check](#rls-self-check). Existing deployments run the production permission script once more to get this.

The script can be run repeatedly, and it always runs last. Any script with `GRANT ALL ON ALL TABLES IN SCHEMA public` (such as `docker/sql/01-rx-system-tables.sql`) loosens the permissions again, and functions that 01–04 drop and create again get their default privileges back. The script only takes back privileges on Aiao's own objects. The schema-wide grant in 01 also opens the business tables that exist in `public` at that moment, and the script does not undo that. So when upgrading from an older version, do not re-run 01; use the incremental script, see [Upgrading from older versions](#upgrading-from-older-versions). After running 01 for the first time on a database that already has business tables, check and restore the privileges of those tables.

The repository's development initialization script (`docker/init-db.sh`) and the CI Supabase environment both load this script after 01–04, so development and production have the same permissions.

#### Where change-log sync applies

The old unbucketed log is still readable by `authenticated`, with full row content. This is not only the history from before the upgrade: an entity without `rx_bucket` keeps writing this kind of log. The filter of `SyncType.Filter` is supplied by the client and is not an authorization.

Entities with `rx_bucket` use a log split by identity: by default anon reads only `public`, and authenticated reads only the buckets returned by `rx_caller_buckets()`. A filter can only narrow the range within the buckets the caller may read; it does not replace the RLS of the business tables. For entities that need tenant isolation, deploy the generated column, the caller buckets, the RLS of the business tables and the production permission script before using bucketed log sync. See <a href="/docs/adapters/supabase#按授权分区同步">syncing by authorized buckets</a> (in Chinese).

#### Non-main branches are written by their owner

When pushing a non-main branch, `rx_mutations` only writes logs and no entities, so the RLS of the business tables does not apply to it. The reference SQL therefore records an owner for every non-main branch (`rx_branch_owner`, the value is `auth.uid()`):

- The first signed-in user who registers the branch (`rx_enable_sync_for_branch`) or pushes it claims it. A push also sends ancestor branches that were never registered on their own; they are claimed by the user who pushes, too.
- After that only the owner can register it, change it, or push logs to it. Other users get `42501` (`rx: branch <id> belongs to another user`), and the whole batch rolls back.
- Branch ids are unique in a backend, first come, first served. When two users each create a branch with the same name (for example `feature-1`), the one who pushes later is refused, and someone else may already hold a common name. Add a user prefix or a random suffix to branch names. When a name is already taken, only an administrator can change `rx_branch_owner`.
- An old branch that has logs or a registration but no owner refuses every write (`rx: branch <id> has no owner`). After upgrading from an older version, first register owners by branch id, as an administrator, for the branches still in use. Ancestor branches that were only sent along with a push are not in `rx_branch` and only appear in the log; the [migration guide](../migration/supabase-sync-access.md#3-register-owners-for-existing-branches) has the query that lists every branch to register:

```sql
INSERT INTO public.rx_branch_owner ("branchId", "ownerId")
VALUES ('feature-checkout', '00000000-0000-0000-0000-000000000000')  -- replace with the auth.users.id of the user of this branch
ON CONFLICT ("branchId") DO NOTHING;
```

A non-main push of a bucketed entity goes through two more checks. Both run before the log is written, and a failure rolls back the whole batch:

- The `entityId` of the change must convert to the type of the business table's `id` column (for example, a `uuid` table that receives `not-a-uuid`); otherwise the push gets `22P02`.
- The bucket of the change must be known. It is taken from `rx_bucket` in the before and after snapshots that `rx_mutations` records. These snapshots come from the current row, if the caller can read it, or from the `inversePatch` the client sends, plus the change itself. If no bucket can be found, the push gets `23502`; if the bucket is not in `rx_caller_buckets()`, it gets `42501`.

For a push to main, the bucket is the `rx_bucket` of the business row after the write. When the write moves the row to another bucket, the old bucket gets a removal without content and the new bucket gets a write, the same as what the trigger records for a direct write to the business table. One batch records at most one removal per row.

The branch list is still readable by every signed-in user, and the bucketed log is filtered by caller buckets (see [Where change-log sync applies](#where-change-log-sync-applies)). Write access to one branch for several users is not available yet.

#### Upgrading from older versions

In one transaction (`psql --single-transaction`), run in this order: the incremental script `production/rx-sync-access-upgrade.sql` (creates the owner table and removes the log table from the Realtime publication), `02-rx-sync-functions.sql` (owner checks and the notification trigger), `04-rx-utils-functions.sql` (checks the branch owner on push), and last the production permission script. Then upgrade the client.

- Do not re-run the whole 01 for this: its schema-wide grant loosens the permissions of the business tables.
- If any step fails, the whole batch rolls back and the database stays in its state from before the upgrade.
- 02 and 04 reset `rx_caller_buckets()` and `rx_caller_can_edit` to the platform default. If you have overridden them, reload your overrides in the same transaction, before the production permission script.
- Old clients subscribe to `postgres_changes` of the log table and receive no realtime notifications after the SQL upgrade. Pull and push are not affected until you turn an entity into a bucketed entity. After that, old clients pull bucketed logs without row content, so upgrade every client first.
- An app that syncs with the anon key must add a sign-in (or anonymous sign-in) before the upgrade.
- Bucketed entities also need the generated column, the caller buckets and the matching RLS.

The full commands and the registration of old branches are in the [migration guide](../migration/supabase-sync-access.md).

After tightening, only two write paths remain for the logs:

| write path                                                              | how the log is written                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| push `rx_mutations`                                                     | triggers capture the actual DELETE, and the RPC appends implicit logs after the source logs, writing them all through the internal function `rx_insert_changes` (`SECURITY DEFINER`); on the main branch, source logs must pair with the same batch's entity writes, otherwise `RX002` |
| direct writes to business tables (`mutations()`, `p_skip_sync = false`) | written by the sync trigger function `rx_log_change_trigger` (`SECURITY DEFINER`)                                                                                                                                                                                                      |

Clients writing `rx_change` directly via PostgREST get `42501 permission denied for table rx_change`. Calling `rx_insert_changes` directly also gets `42501` (`rx: rx_insert_changes may only be called by rx_mutations`): it only recognizes the guard set by `rx_mutations` within the same transaction, and clients cannot pre-set that guard.

### Recommended business-table RLS policies

`rx_mutations` is `SECURITY INVOKER` — pushes land under the caller's identity, and the business tables' row-level security policies directly decide which changes can be written. Write one policy per operation rather than one `FOR ALL` covering everything:

```sql
ALTER TABLE public.todos ENABLE ROW LEVEL SECURITY;

CREATE POLICY todos_select ON public.todos
  FOR SELECT USING (true);

CREATE POLICY todos_insert ON public.todos
  FOR INSERT WITH CHECK ("createdBy" = auth.uid()::text);

CREATE POLICY todos_update ON public.todos
  FOR UPDATE USING ("createdBy" = auth.uid()::text);

CREATE POLICY todos_delete ON public.todos
  FOR DELETE USING ("createdBy" = auth.uid()::text);
```

Why separate:

- Update pushes are plain `UPDATE`, constrained only by the UPDATE and SELECT policies (see [Update semantics](#update-semantics)). A `FOR ALL`'s `WITH CHECK` constrains both newly inserted rows and modified rows, and cannot relax modification separately.
- Combinations like "read-only, no modification" and "modify but not delete" are only expressible with separate policies.

`connect()` checks by default whether business tables have RLS enabled; see [RLS self-check](#rls-self-check).

What happens when a push is rejected by policy depends on the database and client versions:

| version                                                  | behavior                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| client does not send `p_receipts` (before push receipts) | whole batch rolls back: throws `SupabaseDataError` with `code` `42501` (rejected) or `RX001` (row no longer exists); the watermark does not advance and the whole batch stays pending                                                                                                        |
| both client and database support push receipts           | per-entity handling: rejected entities get `rejectedAt` and `rejection` written and are not pushed again; other entities in the batch land as usual; the rejected list is exposed via `syncState.lastRejections`, see [Rejected pushes](../plugins/rx-plugin-sync/README.md#rejected-pushes) |

See [Supabase push receipts migration](../migration/supabase-push-receipts.md) for the two version combinations and the upgrade order.

### Known limitations in production deployment

- **Existence probe**: `rx_existing_ids`'s remaining probe surface is in [Known limitations](#known-limitations) below. ids should not carry sensitive information.
- **Log read scope**: RLS filters logs with `rx_bucket` by `rx_caller_buckets()`: by default anon reads only the `public` bucket, and authenticated reads only the buckets it is authorized for. The old unbucketed log is still readable by authenticated. Cascade deletes keep the full `OLD` snapshot; the RLS of the business tables does not apply to the log automatically.
- **Shared branches**: only the owner can write a non-main branch, see [Non-main branches are written by their owner](#non-main-branches-are-written-by-their-owner).

## Troubleshooting

### RPC function does not exist

```text
ERROR: function rx_mutations does not exist
```

Make sure the required RPC functions (`rx_mutations`, `get_descendants`, etc.) have been created in the Supabase database.

`connect()` throws `SupabaseConfigError: The Supabase server still runs the reference SQL of 0.0.29 or earlier …`: the server still has the pre-rename `rxdb_*` objects (it has `rxdb_server_version()` but no `rx_server_protocol()`). Run `rx-rename-upgrade.sql` and the new SQL as described in the [rename migration guide](../migration/persisted-identifiers.md), then reconnect. Local rows and pending changes stay as they are.

A new client against old SQL reports on push `Could not find the function public.rx_mutations(p_changes, p_deletes, p_skip_sync, p_updates, p_upserts)`: update the new 02 and 04 in one transaction per the [migration guide](../migration/supabase-update-push.md), then retry.

A push throws `SupabaseConfigError: The server rx_mutations does not accept p_deferred_columns`: the model has entities in a foreign-key cycle, and the server still has the old `rx_mutations`. Upgrade 04 and the production permission script per the [foreign-key cycle migration guide](../migration/supabase-fk-cycle-push.md), then retry. Local rows and pending changes stay as they are.

The sync entry reports `Could not find the function public.rx_backend_id`: the database has no remote identity yet; create the table and re-run 02 per the [remote identity migration guide](../migration/supabase-remote-backend.md).

A pull or an update check reports `Could not find the function public.rx_entity_sync_info` (or `rx_caller_buckets`, `rx_bucket_snapshot_point`): the client was upgraded while the server still has old SQL. New clients need these functions to sync by bucket. Update the server SQL per the [change-log sync migration guide](../migration/supabase-sync-access.md) first, then upgrade the client.

Status queries or pulls report `Could not find the function public.rx_entity_sync_infos` (or `rx_pending_change_counts`, code `PGRST202`): the server does not have the two batched status functions yet. Update 02 and the production permission script per the [migration guide](../migration/supabase-sync-status-batch.md); if it still fails after deploying, run `NOTIFY pgrst, 'reload schema';` to refresh PostgREST's schema cache.

### Sync reports RemoteBackendMismatchError

The local cursor belongs to another remote: the remote was torn down and rebuilt, `rx_change` was `TRUNCATE`d, or `supabaseUrl` was changed to another project. Sync stops in place; local data is untouched.
After confirming the new remote is the one to sync with, call `rx.syncManager.rebindRemoteBackend()` then `pull({ fetchAll: true })`; when the address was misconfigured, change it back instead of rebinding.

### AiaoRxIdentityMismatchError

The instance declares `AiaoRxOptions.identity`, and the database or the remote session belongs to another identity:

- Thrown by `connect()`: the local database is bound to another identity (for example, the account changed but the database of the previous account is still open). Local data is untouched. Switch to the current identity's own database; compute its name with `getAiaoRxIdentityDatabaseName`.
- Thrown while syncing or by QueryCache reads and writes: the database declares identity A, but the session token of the adapter already belongs to B. No request was sent, and pending changes stay where they are. Sync continues once the session is A again.

Do not rebind in either case; see <a href="/docs/collaboration/sync#每个身份一个本地库">one local database per identity</a> (in Chinese).

### Realtime receives no changes

1. Confirm the Supabase project has Realtime enabled and the database has `realtime.send` (created when the Realtime service starts).
2. Confirm the production permission script was run: `realtime.messages` must have the policy `rx_changes_receive`, otherwise clients cannot join the private channels `rx:changes` or `rx:changes:bucket:<bucket>`.
3. Confirm the client is signed in: an anon subscription is refused and its state is `CHANNEL_ERROR`; the topic in the Realtime log is `rx:changes` or the bucket channel. If the token in that log is the anon key itself (such as `iss=supabase-demo`), `realtime.setAuth()` was not called before subscribing.
4. Notifications do not go through `postgres_changes`. It is expected that `rx_change` is not in the Realtime Publication. Do not add it back: subscribers would receive full rows including `patch`.

If the startup log says `RLS self-check skipped because RPC "rx_check_rls" is not installed`, the database has not applied the latest `04-rx-utils-functions.sql` yet.

### clientId conflicts

If multiple tabs use the same `clientId`, changes get wrongly filtered. Make sure each client instance has a unique `clientId`.

When you do not set `clientId`, `AiaoRx` generates one and replaces it every time the local database is reconnected, so read `rx.context.clientId` when you need it instead of storing it. A `clientId` set by your app is never changed: after you delete the local database or restore it from a backup, local change numbers are counted again, so assign an unused value to `rx.context.clientId` before reconnecting. Otherwise new writes are treated as already pushed, and records pushed earlier are not pulled back.

After a reconnect or a page reload, a batch that reached the server but whose receipt was lost is pushed again with the new `clientId`. The server cannot tell that it is a retry, so it may overwrite changes others made in the meantime. After reconnecting, call `sync()`, which pulls before it pushes, instead of calling `push()` directly.

## Known limitations

- **Existence probe**: `rx_existing_ids` bypasses row-level permissions to answer whether certain ids exist in synced tables. In the reference deployment `rx_change` itself is readable by `anon`, so the probe strictly leaks less than that; but if you tightened `rx_change`'s read permission yourself, the probe is the remaining existence channel. ids should not carry sensitive information: UUID primary keys are unenumerable, while auto-increment or business primary keys can be probed one by one. Non-synced tables (such as `auth.users`) always refuse probing.
