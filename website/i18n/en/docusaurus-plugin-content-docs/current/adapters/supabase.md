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
  When a pull merges changes, it compares `createdAt` against the edit time of its own pending pushes; both sides must be the same kind of time.
  Ordinary edit times stay between 1970 and the server’s current time. Recreated parent rows retain their timestamp marker. See [Rows created on the remote again](../collaboration/sync.md#rows-created-on-the-remote-again)
- `columnTimes` — remote only. Several edits to one record in one push become one log entry, and this holds the time each column was last edited. It is not written when all columns were edited at the same moment

### Sync cursor

Uses the auto-incrementing `id` of the `AiaoRxChange` table as the sync cursor (rather than timestamps), avoiding duplicates when several changes land in the same millisecond.

The auto-increment `id` is assigned at write time and only visible to other sessions at commit. So that the cursor never skips rows, the reference SQL attaches a statement-level trigger
`rx_change_serialize_append` to `rx_change`: every log-writing transaction first takes the same transaction-level advisory lock and holds it until commit, so a later-committed change is guaranteed a larger `id`.
Without this lock, a transaction that took its `id` first but committed later would be permanently skipped by pullers that already passed it — silently.

Send sync reads to the primary database, not to read replicas. Pulling on a branch takes several reads, one for the branch and one for each ancestor,
and a later read must see every commit that an earlier read saw. With a lagging replica, the cursor can pass changes on an ancestor branch, again silently.

The cost is that log-writing transactions queue from the first log write to commit:

- Push writes its logs only after the business write completes, so only the tail end queues; a push that changed no row has no log to write and does not queue;
- a long transaction writing business tables directly keeps blocking push, and push fails when the calling role's `statement_timeout` is exceeded, resending on the next sync round;
- a multi-statement direct-write transaction and a push touching the same row may deadlock; PostgreSQL aborts one of them (SQLSTATE `40P01`) and the adapter's write retry resends the aborted push.

The cursor is only valid within one database: after the database is torn down and rebuilt, or after `rx_change` is `TRUNCATE`d, `id` counts from the start again and an old cursor skips past every `id` of the new database.
So the remote also carries an identity value: the `id` of the single-row table `rx_backend`, read through `rx_backend_id()` (the adapter's `backendId()`).
Rebuilding the database rebuilds this table and generates a new value; `TRUNCATE rx_change` rotates it via the trigger `rx_change_rotate_backend_id`.
The sync plugin `@aiao/rx-plugin-sync` stores it together with the cursor, and on mismatch stops syncing and reports `RemoteBackendMismatchError`; see [Sync strategy](../collaboration/sync.md#remote-reset).
Batch reads (`rx_sync_exchange`) and pushes (`p_backend_id` of `rx_mutations`) carry the locally bound identity in the request and compare it there. When the server declares `bucketExchange` and `pushBackendCheck` in `rx_server_protocol()`, per-repository pulls, a `pull()` without a repository filter and per-repository pushes no longer call `rx_backend_id()` separately at the start.
When the server also declares `mutationsReconcile`, a conditional push (`pushRepository(…, { conditional: true })`) calls `rx_mutations_reconcile` instead: it writes only if no other client changed the remote after the local cursor, and reads back the part needed for reconciling in the same transaction; see [Write and read back](#write-and-read-back-rx_mutations_reconcile).

### QueryCache mode

`fetchMetadata` only pulls `{id, updatedAt}` for freshness comparison, and dirty data is then pulled in full through `findByIds` — cutting data transfer by 90%+.

Under this strategy Supabase is the single source of truth: writes go through `create` / `update` / `delete` straight to the remote, and only on success is the local cache updated;
the local side **records no `AiaoRxChange`**, so there is no push phase and no undo/redo or conflict resolution. Rows deleted on the remote are cleared locally on the next
sync of that `where`. Configuration and call surface: [Sync strategy · QueryCache quick start](../collaboration/sync.md#querycache-quick-start).

## Syncing by authorized buckets

US-033 splits authorization and entity filtering into two layers. The database generates `rx_bucket` on a business table, which decides the authorization bucket a row belongs to. `rx_caller_buckets()` decides which buckets the current caller can read. The entity's `remote.filter()` can only narrow the range further inside those buckets.

### Declare the bucket on the business table

Add a generated column to the business table. The application defines the expression. Clients can only write the business columns that take part in it and cannot set `rx_bucket` directly.

```sql
CREATE TABLE public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visibility text NOT NULL,
  "tenantId" uuid,
  title text NOT NULL,
  "createdAt" timestamptz(3) DEFAULT now(),
  "updatedAt" timestamptz(3) DEFAULT now(),
  "createdBy" text,
  "updatedBy" text,
  rx_bucket text GENERATED ALWAYS AS (
    CASE
      WHEN visibility = 'public' THEN 'public'
      WHEN "tenantId" IS NOT NULL THEN 'tenant:' || "tenantId"::text
      ELSE 'private:unassigned'
    END
  ) STORED
);

SELECT public.rx_enable_sync_for_table('documents', 'public', 'Document');
CREATE INDEX documents_rx_bucket_id ON public.documents (rx_bucket, id);
```

**Remote column names are the property names.** Quote camel-case names; the same goes for foreign key columns (such as `"parentId"`). `columnName` on a property or relation only sets the column name in the local database: pushes, queries and filters address remote columns by property name. If the property is `tenantId` but the remote column was created as `tenant_id`, inserts and updates with a value for it are both rejected as a whole batch: the error code is `RX002`, `reason` is `unknown_column`, and the error names the table and the column (see [A push fails with RX002](#a-push-fails-with-rx002)). A null value does not count. The primary key column must be named `id`, and the entity's `id` property must not declare another `columnName`, because it is the exception to the rule above: pushes always use the `id` column, but direct queries, tree queries, QueryCache, single-entity writes and deletes, and the reads by id that sync makes look for the remote primary key under that `columnName`. `saveMany` and `mutations` throw `SupabaseConfigError` for such an entity. Entities that extend `EntityBase` also need the four columns `"createdAt"`, `"updatedAt"`, `"createdBy"` and `"updatedBy"`.

Direct writes, `rx_mutations` and the trigger all record a change in its bucket. When a row moves from `public` to a tenant bucket, the log of the old bucket first gets a delete, then the log of the new bucket gets an insert, and neither entry stores row content. A client that can read the new bucket gets the current row from the business table when it pulls. The side that lost access only receives the removal and never gets the new content from the log.

### Configure caller buckets

The built-in implementation returns:

- `['public']` for `anon`.
- `['public', 'user:<auth.uid()>']` for `authenticated` with a user identity.
- Tenant buckets are up to the application, which adds them from its membership data, for example `tenant:<tenant_id>`.

Put the membership check into a `SECURITY DEFINER` function with a fixed `search_path`. The membership table needs at least a composite index on `(user_id, tenant_id)`. In policies, wrap `auth.uid()` as `(SELECT auth.uid())` so that PostgreSQL can evaluate it once per statement.

```sql
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE app.tenant_members (
  user_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  PRIMARY KEY (user_id, tenant_id)
);

CREATE INDEX tenant_members_user_tenant_idx
  ON app.tenant_members (user_id, tenant_id);

CREATE FUNCTION app.caller_tenant_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app, public
AS $$
  SELECT tenant_id
  FROM app.tenant_members
  WHERE user_id = (SELECT auth.uid())
$$;

REVOKE ALL ON FUNCTION app.caller_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.caller_tenant_ids() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.rx_caller_buckets()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, app, pg_temp
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN ARRAY['public']::text[]
    ELSE ARRAY['public', 'user:' || auth.uid()::text]
      || COALESCE(
        ARRAY(
          SELECT 'tenant:' || tenant_id::text
          FROM app.caller_tenant_ids()
        ),
        ARRAY[]::text[]
      )
  END
$$;
```

The production permission script limits the SELECT policy of `rx_change` to `bucket = ANY((SELECT public.rx_caller_buckets())::text[])` and keeps the old unbucketed log readable by `authenticated`. The business tables need a matching SELECT policy too. Write the same bucket condition into it and do not rely on the RLS of the log table alone.

```sql
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY documents_select_by_bucket
ON public.documents
FOR SELECT
USING (rx_bucket = ANY((SELECT public.rx_caller_buckets())::text[]));
```

Do not leave out `::text[]`. PostgreSQL reads the double parentheses of `ANY((SELECT ...))` as a subquery and compares `text` with `text[]` row by row, so creating the policy fails with `operator does not exist: text = text[]`. With the cast, the whole thing is an array expression, and the caller buckets are evaluated once per statement.

The owner of the `SECURITY DEFINER` membership function must be able to read the membership table. Do not grant the membership table to client roles, and do not use a `search_path` in the function that a client role can override. When membership changes without any write to the business table, the next sync round follows the new caller buckets and adds or removes the whole tenant bucket.

Running `02-rx-sync-functions.sql` again resets `rx_caller_buckets()` to the platform default (only `public` and `user:<auth.uid()>`), and the [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command) includes that step. Until your override is back, pulls, business-table RLS and realtime channels only know the two default buckets: clients treat the tenant buckets as revoked, delete their local rows, and pull everything again once the override returns, all without an error. So put your override into the upgrade command, in the same transaction, right after 02 and 04.

### Use entity filters inside authorized buckets

`remote.filter()` is still the `RuleGroup` of `SyncType.Filter`. The Supabase adapter first pulls by caller buckets, then applies the filter to the snapshot and the increments inside each authorized bucket. A client that widens its filter cannot go beyond what `rx_caller_buckets()` authorizes.

```ts
@Entity({
  name: 'Document',
  tableName: 'documents',
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'wa-sqlite' },
    remote: {
      adapter: 'supabase',
      filter: () => ({
        combinator: 'and',
        rules: [{ field: 'visibility', operator: '!=', value: 'archived' }]
      })
    }
  }
})
export class Document extends EntityBase {}
```

Each combination of bucket, entity, branch and filter fingerprint has its own progress. When a filter is widened, the new fingerprint takes a fresh snapshot of every authorized bucket, so rows that are older than the current log cursor but only match now are pulled as well. When a filter is narrowed, the data of the old fingerprint is cleaned up after every bucket of the new fingerprint has been pulled. A change that moves a row out of the filter produces a local delete. Local changes that have not been pushed yet are kept, so offline writes are not mistaken for stale remote data.

A failure in one bucket does not roll back the progress of the others. The failed bucket keeps its own snapshot point and cursor, and the next pull continues from there. When access to a bucket is revoked, its synced rows and its progress record are deleted locally.

### Write bucketed entities locally

Bucketed entities can be created, updated and deleted locally like any other entity (US-034). A write leaves a change with `patch` / `inversePatch`, works offline, and can be undone and redone with `rx.versionManager.history(Entity)` until it is pushed. The push goes through `rx_mutations` and needs no extra protocol:

- The server computes the bucket from the row after the write. An `rx_bucket` in the payload is ignored (it is a generated column, and a push does not write it), and the bucketed log carries no row content. The full before and after snapshots of every change are in the [remote change history](#remote-change-history), which is only open to members who can edit the row.
- When a row changes bucket (for example from public to tenant-internal), the old bucket gets a removal without content and the new bucket gets a write. A client that can only read the old bucket deletes the row on its next sync.
- The RLS of the business table decides whether a write is allowed. A rejected change is aligned to the remote row locally, and the rejected list is in `lastRejections` of `rx.syncState` (see [Rejected pushes](../plugins/rx-plugin-sync/README.md#rejected-pushes)). When a caller is removed from a bucket, the local cleanup skips rows that have not been pushed; their later push is rejected and they are aligned in the same way.
- A successful push clears the undo history, and pushed changes can no longer be undone. The history is also cleared after a pull rewrites local data. Changes that have not been pushed still wait to be pushed.
- Conflicts with remote changes use the [conflict resolution](../collaboration/sync.md#conflict-resolution) of pulls: by default changes are merged by field, and the later edit of the same field wins.
- Pushes run in the same order as for tables without buckets. When a child row moves to another parent and the old parent is deleted, the old parent is deleted only after the child has moved, even if the child changed bucket (see [Push order](../collaboration/sync.md#push-order)). This covers pushes only. Another device that pulls such a move can still lose the child row: with a `CASCADE` foreign key, it goes when the old parent is deleted locally.

The short forms of entity write permissions (`'both'` / `'system'`) are static metadata and cannot tell identities apart. To check by identity locally, declare a scope and the required permissions on the entity ([Check member permissions locally](#check-member-permissions-locally)). Without that declaration, the application disables the write entry points for identities that must not write (for example an anon visitor who only reads public data). Even if such a visitor writes locally, the change cannot be pushed, because anon cannot call the push. To tell admins from staff in one tenant, see [Configure member permissions](#configure-member-permissions).

### Configure member permissions

Caller buckets only decide which buckets a caller can read. To tell admins from staff in one tenant (staff can sync and browse all data of their tenant, but cannot create, update or delete it and cannot see the remote change history), decide on the write side by member permissions (US-234). Only the server's RLS decides. The grants a client reads are only for failing fast locally and for the write entry points in the UI ([Check member permissions locally](#check-member-permissions-locally)).

`rx_caller_grants()` says which permissions the caller has in each scope, one row per scope:

| Column        | Type     | Meaning                                                              |
| ------------- | -------- | -------------------------------------------------------------------- |
| `scope`       | `text`   | the scope key, such as `user:<auth.uid()>` or `tenant:<tenant id>`   |
| `permissions` | `text[]` | the caller's permissions in this scope, such as `{read,edit,manage}` |

The platform default (`04-rx-utils-functions.sql`) returns no rows for anon. A signed-in user only gets their own `user:<auth.uid()>` with `read` and `edit`, which matches the platform default of the history check, `rx_caller_can_edit_default` (for bucketed entities it only accepts the caller's own user bucket). Permission names belong to the deployment. The reference implementation uses the six names of epic-015: `read`, `edit` (create, update, delete), `comment`, `review`, `merge` and `manage` (change member permissions). An admin has `read + edit + manage`, and staff have `read`.

`rx_caller_scopes(p_permission)` returns every scope key on which the caller has a permission, sorted by key. Both the write policies and the history check read `rx_caller_grants()` through it, so they use the same result the client reads. Both functions are granted to `anon` and `authenticated`; anon gets an empty result.

Override `rx_caller_grants()` to read your own membership table (keep the signature and the result columns), in the same way as you [configure caller buckets](#configure-caller-buckets). Continuing with `app.tenant_members` from above:

```sql
ALTER TABLE app.tenant_members
  ADD COLUMN permissions text[] NOT NULL DEFAULT ARRAY['read']::text[]
  CHECK (
    permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[]
    AND 'read' = ANY(permissions)
  );

CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
  WHERE auth.uid() IS NOT NULL
  UNION ALL
  SELECT 'tenant:' || member.tenant_id::text, member.permissions
  FROM app.tenant_members AS member
  WHERE member.user_id = auth.uid()
  ORDER BY 1
$$;
```

The membership table is not granted to clients. The override reads it as `SECURITY DEFINER` and only takes the caller's own rows by `auth.uid()`. Use the same condition in the write policies and in the history check. All three write policies of the business table test `edit`:

```sql
CREATE POLICY documents_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));

CREATE POLICY documents_update ON public.documents
  FOR UPDATE TO authenticated
  USING (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]))
  WITH CHECK (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));

CREATE POLICY documents_delete ON public.documents
  FOR DELETE TO authenticated
  USING (('tenant:' || "tenantId"::text) = ANY((SELECT public.rx_caller_scopes('edit'))::text[]));

CREATE OR REPLACE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN p_namespace = 'public' AND p_entity = 'Document' THEN
      ('tenant:' || (p_row->>'tenantId')) = ANY(public.rx_caller_scopes('edit'))
    ELSE public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
  END
$$;
```

As with caller buckets, `(SELECT …)::text[]` evaluates the member permissions once per statement instead of querying the membership table for every row. The read policy does not change: staff are still members, `rx_caller_buckets()` still returns their tenant bucket, and the data of their tenant keeps syncing.

The platform's reference implementation of the membership table, the grants function and the member commands is [`@aiao/rx-plugin-team`](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md) (US-239). The `sql/` it ships contains:

- the team membership table (six permissions) and the `rx_caller_grants()` / `rx_caller_scopes()` derived from it. `rx_caller_grants()` is `SECURITY DEFINER` and returns nothing until the caller's email is verified; after that it returns `team:<team>` for each team where the caller is an active member with `read`, plus the caller's own `user:<uid>`. `rx_caller_scopes()` is `SECURITY INVOKER` and only reads that result. The membership table is not granted to clients;
- the member commands: nobody can grant more than they have, and a team always keeps at least one member who holds the permission set configured by the deployer (by default just `manage`);
- invitations, bound to a verified email and usable once. The deployer can limit the grantable permissions to a few sets, and members with `manage` can read the invitation list (US-341);
- a private channel authorized per team.

The membership table, the grants function, the member commands and the invitations are generated from the templates in [`@aiao/supabase-sql`](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md). Generate your own membership table from the same templates; the scope key prefix follows the template's `scope` parameter (the demo below is generated for `tenant:<tenant>`).

The same package also covers team data on the server:

- **Commit-graph exchange** (US-321): commits and refs are stored on the server per team × app, uploaded through a command entry, downloaded page by page through a read-only function, and connected directly to working-tree export and import.
- **Changes through pull requests only** (US-322): once a workbench registers its entities, their shared data changes only through data pull requests. The server builds immutable merge candidates (a three-way field merge, checked against the schema manifest), aggregates the reviews, and merges atomically through the same command entry. The approval stages of a merge policy carry an id and prerequisites (`after`): stages without prerequisites are reviewed in parallel, a stage needs at most 100 approvals, and a designated reviewer must hold `review` when the policy is set. Older policies without ids and prerequisites are read as a sequence, and stages with ids may share a name (US-337). Pull request titles, review reasons and stage names take up to 10,000 characters.
- **Squash merge** per workbench (US-336): the trunk only gets single-parent versions that carry the candidate reference and is downloaded page by page in mainline sequence, `TeamCommitSync` lands the merged local branch on pull, and the source branch is final after the merge. Two-parent merges stay the default.
- **Composite commands** (US-338): submit for review, one-step merge (direct mode only), approve and merge, auto-merge (the last approval merges as the member who enabled it, in the same review transaction), and a one-step transition to a target state (reopen, edit the title and description, switch to draft or in review, generate the candidate, or close, in that order as needed). Each is one server command in one all-or-nothing transaction.
- **Preview lifecycle** inside platform transactions (US-339): after the trunk moves, a reviewer who only holds `review` can refresh an outdated candidate; refreshing a current one is refused, and the later of two concurrent refreshes gets `conflict`. With `regenerateOnPush` on the command entry, an upload regenerates the candidate of the pull request under review in the same transaction, so earlier approvals expire and auto-merge turns off; uploads still do not lock the team row and queue with merges on the pull request row and the refs. A change request can still be dismissed on a closed, unmerged pull request. When a reviewer loses the right to review, their change request keeps blocking until someone dismisses it, unless the command entry sets `onlyActiveReviewersBlock`. Pull requests can have a description and can be created as drafts, which cannot be reviewed or merged. Creating and submitting accept a pull request id chosen by the client, and an id that was already used is refused with `state`. A pull request can be retargeted to a successor branch and keeps its id and review history. A candidate that changes more than 10,000 records is refused with `limit`, and a merge without changes with `empty`.
- **Schemas registered by deployments only** (US-340): the deploy script calls `deployTeamSchema()` on a server connection. The actor is recorded as the deploy identity `deploy:<release>`, and running the same version with the same content again changes nothing. `previewTeamSchema()` is a dry run that writes nothing, and `deployOnlySchema` on the command entry refuses registration from every member session, admins included. Manifest fields also carry type, format, range and step rules, and typed unique fields are compared after normalization (the boolean `1` and `true`, or two notations of the same instant, are duplicates).
- **Extension points inside the transaction** of the command entry (US-334): a product built on the platform hangs its own rules, such as branch ownership, extra merge blockers, excluded reviewers, notices and audit, as hooks that decide in the same transaction and under the same locks as the platform. Its tables share a connection with the platform through `pgTeamDatabase()`. When the app owns the transaction, platform commands run in it step by step through `pgTeamBoundDatabase()` (one savepoint per step, so a failed step leaves nothing behind and the outer transaction stays usable). The extension's `mergeMessage` can provide the message of the merge commit. See "服务端扩展点" in the package README.
- **Realtime on the team channel** (US-343): a successful upload broadcasts `refs` with the ref name and without a team revision (uploads still do not lock the team row). Presence can carry fields the app registers in the plugin option `presenceFields`, such as the pull request being viewed and the current branch; an entry with unregistered fields or over-long values is dropped as a whole. The command-entry role `rx_team_commands` can send the app's own event kinds through `teamEventStatement`. A revocation says whether the member still holds `read` (`keepsRead`): the client sets `revoked` only when it lost `read` itself and only refreshes its grants when it was downgraded, and a member who lost `read` leaves everyone else's presence list at once. `useTeamChannel` has the same names and meaning in Angular, React and Vue. See "频道上的事件与在线信息" in the package README.
- **Read-only queries** on the command entry (US-342), all `GET` routes that do not lock the team row and write nothing. The reference SQL only adds indexes for the list and the audit, no new functions or grants. They cover the caller's own receipt by operation id (`team.commits.receipt()` / `team.pulls.receipt()` return the original receipt or `null`; receipts of others and those past the 30-day retention are `null`, so a pending request can be confirmed without resending it), a paged and filtered pull request list (`team.pulls.listPage()`: by state, author and source ref, paged by update time, each item with the same entry points as reading the pull request), the review inbox (`team.pulls.inbox()`: the open pull requests the caller can approve and has not approved yet, in one request; `useTeamReviewInbox` has the same names and meaning in all three frameworks), a candidate by id with its result delta (`team.pulls.candidate()`: the location of each changed record with old and new field values; an old candidate can still be read after the trunk moves on or the pull request is merged, with the content it was generated with), and the platform audit pages for members with `manage` (`team.pulls.audit()`: filtered by kind, pull request and time range). See "只读查询" in the package README.

The demo below (`catalog-demo.sql`) lets anyone join any tenant so that membership changes can be simulated with one click. Do not do this in production.

When the team SQL and your app's own grant scheme share a database (for example, a workspace is granted both per team and per team × app), the app owns the grants function (US-335). `sql/08-default-grants.sql` of `@aiao/rx-plugin-team` is the platform default `rx_caller_grants()` (scope keys `team:<team>` and `user:<uid>`) and can be left out. Install `01`–`07` and then your own `rx_caller_grants()`, which reads `rx_team.members` and keeps the signature and result columns. It **must** return `team:<team>` for every member who can read the team: the team read functions (`rx_team_refs`, `rx_team_commit_page()`, `rx_team_members()`) and the policy of the private team channel decide read access by that key. Any other scope keys you return (such as `team:<team>:app:<app>`) also appear in `rx_caller_scopes()`, so your own RLS can use them. `02-members-scopes.sql` creates `rx_caller_scopes()` without requiring the grants function to exist, and running `01`–`07` again neither creates nor replaces the grants function, so your version stays in force across upgrades. Just keep `08` out of your install set. See [App-owned grants function](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md#应用独占授权函数) in the package README.

A few points to keep in mind:

- **No self-promotion**: clients cannot write the membership table and have no privileges on it. Adding members, changing permissions and leaving only go through `SECURITY DEFINER` RPCs. Changing permissions requires the caller to have `manage` in that scope, cannot grant more than the caller has, and refuses to remove the last member with `manage`. Leaving protects the same invariant (if the only admin could delete their own membership row, nobody could manage the scope any more). These rules are the functions generated by the member command template of `@aiao/supabase-sql` (`membersSql`). They lock the partition row first, so two admins who demote each other at the same time cannot leave the scope without one. The demo (`apps/dev-rx-supabase/supabase/catalog-demo.sql`) generates them for `tenant:`; its self-service join (`demo_join_tenant`, which only grants `read`) and its entry points for changing permissions and leaving (`demo_set_member_permissions`, `demo_leave_tenant`) are a thin wrapper around them.
- **Keep permissions in the membership table, not in the JWT**: permissions are per scope and do not fit into the token's `app_metadata`. Roles in a token only take effect after a refresh, while a change to the membership table applies to the next request.
- **Which columns staff can see**: column privileges are granted per database role, and staff and admins are both `authenticated`, so column privileges cannot tell them apart. Staff can read every column of the rows in their tenant (including the cost price in the demo). To hide columns per person, use a view or an RPC.
- **Pushes after a downgrade are rejected**: a change made locally before the downgrade and not pushed yet updates 0 rows while the row still exists, so the push reports `42501`, the receipt says rejected, and the local row is aligned to the remote; see [Rejected pushes](../plugins/rx-plugin-sync/README.md#rejected-pushes). The client reads `rpc('rx_caller_grants')` once when it connects and once at the start of every pull or push; after the application changes a membership, it has to call `rx.grants.refresh()` itself. Between two reads the UI may still show the old permissions; the server's decision at push time counts. Undo and redo are not disabled by permission: staff cannot create changes in the first place, and undoing a change from before the downgrade brings the local row back to the remote state.
- **Reload your overrides after an upgrade**: running `04-rx-utils-functions.sql` again resets both `rx_caller_grants()` and `rx_caller_can_edit` to the platform default. Until your overrides are back, policies written with `rx_caller_scopes('edit')` only accept the caller's own user bucket, so every write in a tenant is rejected (access is never widened). Put your overrides into the [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command), right after 02 and 04.

#### Check member permissions locally

Once an entity declares a scope and the required permissions ([Scoped member permissions](/model-definition/permissions.md#scoped-member-permissions)), the adapter is the source of the grant snapshot. It reads the same `rx_caller_grants()` as above, and the client rejects an unauthorized write on the spot by the same grants, without leaving a pending change that RLS is bound to reject.

```ts
@Entity({
  name: 'Document',
  tableName: 'documents',
  properties: [
    // The remote column is "tenantId" too. A scope property cannot be nullable, so with this declaration make the remote column NOT NULL
    { name: 'tenantId', type: PropertyType.uuid },
    { name: 'visibility', type: PropertyType.string },
    { name: 'title', type: PropertyType.string }
  ],
  // Builds the same key as 'tenant:' || "tenantId" in the write policies; requires names the permission the policies test
  access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
  permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } }
})
class Document extends EntityBase {}
```

- **When it reads**: once when the remote connects, once at the start of every sync round (`pull` / `push` / `sync` and their per-repository entry points, `bulkSync`, `syncBranches`), and once when the application calls `rx.grants.refresh()`. It checks the session identity before each read. The application can no longer call `rx.grants.set()` itself.
- **It never reads when no entity declares a scope**: deployments without member permissions keep working, and upgrading the client does not require upgrading the server at the same time.
- **The server has no `rx_caller_grants()`**: a client that declares a scope gets a `SupabaseConfigError` when it connects, which names the missing function and the deployment docs. It does not silently allow writes and does not treat this as an empty grant. Deploy as described in [Install member permissions](#install-member-permissions) first.
- **Offline**: when the remote cannot be reached at connect time, the last snapshot in the local database is used. A downgrade only takes effect locally after the next sync round. Changes written before that are rejected at push time and aligned by the receipt (see "Pushes after a downgrade are rejected" above).

The items in `dev-rx-supabase` (`CatalogItem`) are declared this way. The create, edit and delete entry points of the catalog page are derived per row from the declaration and the grant snapshot (`deriveRowCapabilities()` / `deriveCreateCapability()` of `@aiao/rx-model`), and the demo has no checks of its own. A local write by staff throws `PermissionDeniedError` at once, and reopening offline uses the last snapshot.

#### Identity and grants only

Some apps want only the platform's identity check and grant snapshot and do not sync data through Supabase (for example, shared data changes only through server commands or reviewed merges). Their entities are all local-only, while the instance still declares the Supabase remote as the source of grants:

```ts
// One local database per team: every row in it belongs to team:<teamId>, so entities need no team column (one scope for the whole database, US-039)
@Entity({
  name: 'TeamNote',
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' } },
  access: { scope: 'database' },
  permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class TeamNote extends EntityBase {}

const rx = new AiaoRx({
  dbName,
  identity: { scope: new URL(supabaseUrl).origin, subject: userId },
  access: { scope: `team:${teamId}` },
  entities: [TeamNote],
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});
```

- **The identity `scope` is the origin of the project URL**: it must equal the value the adapter reports, character by character. With a trailing slash or a path it counts as another identity, and connecting is refused.
- **One scope for the whole database**: the entity above uses the database scope. Write checks look up the instance's `access.scope` in the snapshot and do not read the previous row, and `EntityList` in all three frameworks shows or hides its entry points by the same scope; see [One scope for the whole database](/model-definition/permissions.md#database-scope). On the server, `rx_caller_grants()` only has to return the `team:<teamId>` row to team members.
- **Connecting only calls the grants function**: when no entity of the instance syncs through Supabase, `connect()` only calls `rx_caller_grants()`. It does not run the [RLS self-check](#rls-self-check), does not subscribe to change channels, and does not call `rx_caller_buckets()`; later sign-in events and token changes do not add a subscription either. The identity check and the offline snapshot work as in the previous section.
- **What counts as syncing through Supabase**: the effective sync config has a remote, and the sync type reads the remote (`Full`, `Filter`, `QueryCache` or remote-only). One such entity is enough for the instance to connect with full change-log sync. Local-only entities, and entities that declare both sides with `SyncType.None`, do not count. The remote adapter name on the entity does not matter: change-log sync always goes through the instance's `sync.remote`.
- **Local-only must be explicit**: an entity that inherits the instance-level `SyncType.None` with both sides resolves to full sync (the default lets the entity decide). Write `{ type: SyncType.None, local }` on the entity or in `syncOverrides`.
- **Calling sync by mistake is a configuration error**: sync entry points such as `syncManager.pull()` / `push()`, and the adapter's change-log methods (`backendId()`, `syncIdentity()`, pulling and pushing changes, bucket reads, pushing and pulling branches), throw a `SupabaseConfigError` saying that no entity of the instance syncs through Supabase. No request reaches the server.
- **Local branches still work**: such an instance never registers branches on the remote, so `branchExists()` answers `false` without a request, and the history plugin's remote pre-check before creating a local branch passes (a database with the working-tree plugin still switches and creates branches).
- **The server only installs the grants functions**: `docker/sql/production/rx-identity-grants-only.sql`, plus your own `rx_caller_grants()` override that reads your membership table; see [Identity and grants only: the minimal installation](../migration/supabase-member-permissions.md#identity-and-grants-only-the-minimal-installation).

### Public data outside the rules: online browsing

Sync rules only bring the selected public rows to the device. When visitors who are not signed in should also see the rest of the public data, declare a separate **read-only browsing entity**. It maps to a public view on the server, uses `SyncType.QueryCache`, and queries online as the caller. anon needs no sign-in and no anonymous account.

|                    | Synced subset (the bucketed entity)                                                                                                                                                        | Browsing entity (QueryCache)                                                         |
| :----------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| Suitable data      | what must be available offline: followed categories, recent items, favorites, the data of your tenant                                                                                      | public data outside the rules that is only viewed online                             |
| On the device      | the complete subset selected by the rules, readable offline                                                                                                                                | only caches the conditions that were queried; every query reconciles with the remote |
| Writes             | created, updated and deleted locally, with undo and redo until pushed; on push the server computes the bucket from the row after the write, and RLS decides (US-034)                       | read-only: all three write permissions are declared as system-only                   |
| How the two relate | two entities and two local tables: sync cleanup never touches the browsing cache, and browsing never changes the synced subset; the same row may exist in both, each kept fresh on its own |                                                                                      |

The public view selects only public rows and only the columns that may be public (here without the cost price `cost`), plus the `id`, `createdAt` and `updatedAt` that QueryCache needs:

```sql
CREATE VIEW public.catalog_items_public WITH (security_invoker = true) AS
  SELECT id, name, category, price, "tenantId", "createdAt", "updatedAt", "createdBy", "updatedBy"
  FROM public.catalog_items
  WHERE visibility = 'public';

GRANT SELECT ON public.catalog_items_public TO anon, authenticated;
```

There are two ways to write the view:

- **`security_invoker = true` (recommended)**: runs as the querying user, so the RLS and column privileges of the business table still apply. anon needs SELECT on the columns of the business table that the view uses, and the policies of the business table must allow the public rows (bucket policies already allow the `public` bucket). Hide columns with column privileges, for example `REVOKE ALL ON public.catalog_items FROM anon` followed by a per-column `GRANT SELECT (...)`.
- **Definer rights (without `security_invoker`)**: runs as the view owner and bypasses the RLS and column privileges of the business table. The business table does not have to be granted to anon at all, and the view is the only way in. The price is that the `WHERE` of the view is the only line of defense, and Supabase Advisor reports it as `security_definer_view` (ERROR).

Declare the browsing entity separately from the synced entity, and set the sync types in `syncOverrides`:

```ts
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';

@Entity({
  name: 'PublicCatalogItem',
  tableName: 'catalog_items_public',
  permissions: { create: 'system', update: 'system', delete: 'system' },
  properties: [
    { name: 'name', type: PropertyType.string },
    { name: 'category', type: PropertyType.string },
    { name: 'price', type: PropertyType.number }
  ]
})
export class PublicCatalogItem extends EntityBase {}

const rx = new AiaoRx({
  // ...
  entities: [CatalogItem, PublicCatalogItem],
  syncOverrides: [
    {
      entity: CatalogItem,
      sync: {
        type: SyncType.Filter,
        local: { adapter: 'wa-sqlite' },
        remote: { adapter: 'supabase', filter: () => followedCategoriesRule() }
      }
    },
    {
      entity: PublicCatalogItem,
      sync: { type: SyncType.QueryCache, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
    }
  ]
});
// Pass the factory functions themselves, do not call them. The order does not matter: the host uses `inject` to install history before sync
rx.use(aiaoRxPluginHistory);
rx.use(aiaoRxPluginSync);
rx.use(aiaoRxPluginQueryCache);
```

Browse with bounded conditions, for example by category or by a name keyword, and then paginate. The sync unit of QueryCache is the whole `where`: every query fetches `{ id, updatedAt }` of all rows that match the condition in order to reconcile, and `limit` does not narrow that step. Listing all public rows without a condition fetches all of that metadata every time. When a row that was viewed becomes private or is deleted, it disappears from the browsing cache the next time the same condition is queried.

To make something you browsed available offline, add it to the sync rules (for example, follow that category). After the rules are widened, the next sync takes a snapshot of every authorized bucket for the new condition fingerprint, and from then on the rows are readable offline in the synced entity. The browsing entity itself never becomes part of the synced subset.

When the browsing entity maps to a view, the [RLS self-check](#rls-self-check) at connect time recognizes the view and does not report it as a missing table or a table without RLS.

### Create a local database per identity

Use `scopedDatabaseName()` to give each combination of Supabase project and identity a stable database name of its own. The result contains an opaque digest of the identity and not the user id itself. Use `RX_ANONYMOUS_SUBJECT` when nobody is signed in. A user who signed in anonymously still has the `sub` of the Supabase JWT and therefore never shares a local database with visitors who are not signed in.

```ts
import { RX_ANONYMOUS_SUBJECT, AiaoRx, SyncType, type AiaoRxIdentity } from '@aiao/rx';
import { scopedDatabaseName } from '@aiao/rx-plugin-sync';

const supabaseUrl = 'https://your-project.supabase.co';
const identity: AiaoRxIdentity = {
  // Same form as the adapter's callerIdentity(): the origin of the project URL, without a trailing slash or a path
  scope: new URL(supabaseUrl).origin,
  subject: session?.user.id ?? RX_ANONYMOUS_SUBJECT
};

const rx = new AiaoRx({
  dbName: scopedDatabaseName('notes', identity),
  identity,
  entities: [Document],
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'wa-sqlite' },
    remote: { adapter: 'supabase' }
  }
});
```

With the [session layer](#session-layer), `session.databaseName()` and `session.snapshot.identity` give you the database name and `identity`, so you do not have to build them yourself.

The first sync that reaches the remote also binds the identity locally. If a database bound to A is then used by B or by anon, sync throws an identity mismatch, sends no request to the remote and does not change local rows. The application should close the current instance, compute the database name again from the current Supabase session, and open the database of that identity. When A refreshes their token and the `sub` stays the same, A keeps using the same database.

When `identity` is declared, the session is first checked against the declared identity, and a mismatch throws the core `AiaoRxIdentityMismatchError`, so a wrong local binding is never written. Without a declaration, the database is bound to the session of the first sync, and a later mismatch throws `IdentityMismatchError` of the sync plugin. That binding is also recorded as the identity of the database: if the application later opens the same database with a declared `identity`, it is checked against the session of the first sync when it opens, and connecting with another identity is refused. `IdentityMismatchError` is a subclass of `AiaoRxIdentityMismatchError`, so catching the latter covers both cases:

```ts
import { AiaoRxIdentityMismatchError } from '@aiao/rx';

try {
  await rx.syncManager.sync();
} catch (error) {
  if (!(error instanceof AiaoRxIdentityMismatchError)) throw error;
  await rx.disconnectAll();
  // Create a new instance for the scopedDatabaseName() of the current session's identity
}
```

Identity binding also works for Supabase clients created with an `accessToken` callback. Binding and checking both use the token sent with the request and never call `auth.getSession()`, which such a client does not support. A token has exactly one identity. The identity of a `service_role` token is `service_role`, and it is never treated as anon.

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
When you pass `client`, it is the one that counts and `supabaseKey` is not used. `supabaseUrl` is optional. If you give it, it must point to the same project as the client (compared by the origin of the URL); otherwise constructing the adapter throws `SupabaseConfigError`. The `scope` of the caller identity comes from the client's project URL, and the adapter does not guess the project when the two disagree. Recommended for projects that already have a Supabase client, to avoid creating multiple instances.
:::

:::caution Log sync is authorized by identity and bucket
After you deploy with the [production permission script](#log-sync-only-for-signed-in-users), `anon` can read the `public` bucket of the bucketed log, and `authenticated` can read the buckets returned by `rx_caller_buckets()`. General log pulls, pushes, branch registration and realtime notifications are still open to `authenticated` only. A client that only has the anon key cannot call the general log protocol and does not subscribe to realtime notifications.

To sync by authorized buckets, hand the adapter the Supabase client that is already signed in to your app. A client created by option 1 has no app session and only suits the read-only RPCs of the public bucket or QueryCache. With a static `accessToken` configuration, the adapter binds the local identity from the `sub` of the JWT.
:::

### Option 3: use the session layer (recommended)

`SupabaseSession` holds the only supabase-js client on the page and gives you the database name and `identity` of the current identity; see [Session layer](#session-layer) below:

```typescript
import { SupabaseSession } from '@aiao/rx-adapter-supabase/session';

const session = new SupabaseSession({ url: 'https://your-project.supabase.co', key: 'your-anon-key', visitor: true });
await session.start();

rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: session.client }));
```

## Session layer

`SupabaseSession` from `@aiao/rx-adapter-supabase/session` is the standard way for an app to connect to Supabase. There is one supabase-js client per page. The session layer confirms sign-ins, restores sessions, keeps an offline identity, handles sign-out and account changes across tabs, can block a sign-out, and gives you the local database name of the current identity. The adapter and your app's own REST and RPC calls use the same client. The identity's `scope` comes from the project URL through the same function as the adapter's `callerIdentity()`, so the two are equal character by character, and a database named by it passes the check of the [identity binding](#create-a-local-database-per-identity).

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';
import { SupabaseSession } from '@aiao/rx-adapter-supabase/session';
import { AiaoRxAdapterWaSqlite, WA_SQLITE_MAX_DATABASE_NAME_BYTES } from '@aiao/rx-adapter-wa-sqlite';

// visitor: without a session, access public data as anon. When it is off, no session means signed out and no identity
const session = new SupabaseSession({ url: 'https://your-project.supabase.co', key: 'your-anon-key', visitor: true });
const { identity } = await session.start();
if (!identity) throw new Error('visitor mode always has an identity after start()');

const rx = new AiaoRx({
  dbName: session.databaseName('notes', { maxBytes: WA_SQLITE_MAX_DATABASE_NAME_BYTES }),
  identity,
  entities: [Note],
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});
rx.adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db));
rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: session.client }));

// Account change: when the identity changes, reload the page and open the new identity's own database
session.identityChange$.subscribe(() => location.reload());
```

### Signing in

Your app chooses the sign-in method. `signIn()` passes you `auth` to call a supabase-js sign-in method, takes its result as is, and then waits for Auth to confirm the identity. Calls that create no session, such as sending a one-time code, go through `session.client.auth` directly:

```typescript
await session.client.auth.signInWithOtp({ email });
await session.signIn(auth => auth.verifyOtp({ email, token, type: 'email' }));
await session.signIn(auth => auth.signInWithPassword({ email, password }));
await session.signIn(auth => auth.signInAnonymously());
```

With `requireConfirmedEmail: true`, a sign-in only counts once the email is confirmed. An unconfirmed account (and an anonymous user) gets `email_not_confirmed`, and the session layer also clears the local session, so no half-finished sign-in is left behind. Errors returned by the sign-in method are thrown as they are. The session layer's own errors are `SupabaseSessionError`; branch on `code`:

| code                  | Meaning                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `not_started`         | the client, a sign-in or a sign-out was requested before `start()`                                                    |
| `no_identity`         | a database name was requested while signed out, with visitor access off                                               |
| `no_session`          | the sign-in method returned no session (for example, a sign-up in a project that requires confirming the email first) |
| `email_not_confirmed` | a confirmed email is required and this account has none                                                               |
| `rejected`            | Auth refused this session (the token is invalid, or the user no longer exists)                                        |
| `unreachable`         | the sign-in returned a session, but Auth could not be reached to confirm the identity                                 |
| `superseded`          | the identity changed again during confirmation (another sign-in or sign-out finished first)                           |

### State and offline identity

`session.snapshot` (and `snapshot$`, which emits the current one on subscription) contains:

- `status`: `starting` (`start()` has not finished), `signed-in`, `visitor` or `signed-out`;
- `identity`: the identity of the local database. For a signed-in user, `subject` is the user id; for a visitor it is `RX_ANONYMOUS_SUBJECT`; when signed out, `identity` is `null`;
- `user`: the signed-in user's id, email and whether the user is anonymous;
- `online`: whether a successful exchange with Auth confirmed the current identity; `false` when offline or when the local record is used;
- `expiresAt`: when the signed-in identity's session expires, in milliseconds. Online it comes from the session, offline from the local record, and it follows token refreshes. It is `null` without a signed-in user. Your app can use it to decide how long local data stays unlocked offline;
- `generation`: the generation of the identity, which goes up by one whenever `identity` changes.

Online, the user confirmed by Auth's `getUser` counts, and the user id, email, anonymous flag and session expiry are recorded locally, without any token. An offline cold start only uses that record while it has not expired, and sends no network request; when it is expired or missing, the state is signed out (or visitor, when visitor access is on). Before `start()`, the snapshot already contains the last recorded identity (`status` is `starting`), so your app can create the database synchronously before the first paint. If starting confirms someone else, an identity change is emitted.

Failing to reach Auth (an aborted request, no network, a gateway 5xx) does not mean that the session is invalid. The session layer treats it as offline, keeps using the local record and does not clear it; only an explicit refusal by Auth signs the user out. After the network is back, call `session.reconnect()` to refresh the session and confirm the identity again. The session layer only reports the identity and the online state. Your app decides by its own rules which local data to unlock.

### Account changes and multiple tabs

Whenever the identity changes (a sign-in, an account change, a sign-out, or a start that confirms someone other than the local record), `generation` goes up by one and `identityChange$` emits once. Going online or offline and repeated confirmations do not count. After an account change, reload the page and open the new identity's own database; the session layer does not replace an Aiao instance that your app has already injected. When an async callback returns, compare with `session.isCurrent(generation)` and drop the results of an old identity. The identity binding guarantees that sync responses in flight never end up in another identity's database.

Within one browser, when a user signs out in one tab, the other tabs sign out as well through a cross-tab channel, even offline. When a tab signs in or changes the account, supabase-js broadcasts it to the other tabs, and each of them emits the same identity change after confirming it with Auth. The databases open in the tabs stay as they are; the session layer does not manage local data.

### Blocking a sign-out

If a guard throws, the user is not signed out, and the identity and the local session stay the same. After the guard is released, signing out works as usual:

```typescript
const release = session.guardSignOut(() => {
  if (form.dirty) throw new Error('There is unsaved input');
});
await session.signOut(); // only clears the local session (scope: 'local'); sign-ins of the account on other devices are not revoked
release();
```

When your own backend refuses the current session (for example, the command entry answers this token with 401), call `session.invalidate()`. It runs no guards, clears the local identity and the local session, and notifies the other tabs.

### Database name limits

`databaseName(baseName, { maxBytes })` checks the limit of the local backend while it computes the name. If the name is too long, the error states the limit, the actual length and the longest possible base name, instead of an opaque failure when the database is opened. The name is 17 bytes longer than the base name, and the database name the backend sees (`rx.config.dbName`) has another 4 bytes for `@0_1`:

| Local backend                    | Name limit (including `@0_1`) | Longest base name | Constant                                  |
| -------------------------------- | ----------------------------- | ----------------- | ----------------------------------------- |
| wa-sqlite built-in VFS           | 49 bytes                      | 28 bytes          | `WA_SQLITE_MAX_DATABASE_NAME_BYTES`       |
| sqlite-wasm idb / idb-memory VFS | 46 bytes                      | 25 bytes          | `SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES` |

Both adapters also check the same limit when they connect.

### Subscribing in the three frameworks

The session layer is a framework-independent RxJS interface without framework bindings. Each framework subscribes to the same state and events in its usual way:

```typescript
// Angular
const snapshot = toSignal(session.snapshot$, { initialValue: session.snapshot });

// React
const snapshot = useSyncExternalStore(
  onChange => {
    const subscription = session.snapshot$.subscribe(onChange);
    return () => subscription.unsubscribe();
  },
  () => session.snapshot
);

// Vue
const snapshot = shallowRef(session.snapshot);
const subscription = session.snapshot$.subscribe(value => (snapshot.value = value));
onScopeDispose(() => subscription.unsubscribe());
```

## Configuration options

```typescript
interface SupabaseAdapterOptions extends IAiaoRxAdapterOptions {
  /** Supabase project URL */
  supabaseUrl?: string;

  /** Supabase API key (usually the anon key) */
  supabaseKey?: string;

  /** An existing Supabase client instance (takes priority over URL + key; if supabaseUrl is given too, it must point to the same project) */
  client?: SupabaseClient;

  /** Enable trunk batch reads (`rx_sync_exchange`) when every pullable entity of the database is registered with the same kind of single bucket */
  bucketExchange?: 'public' | 'user';

  /** Version manifest and shared snapshots of the public bucket: only used with `bucketExchange: 'public'` and an anonymous caller, see below */
  publicSnapshot?: SupabasePublicSnapshotSource;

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

By default it checks the change log `rx_change`, the branch table `rx_branch`, and the tables or views of the business entities that sync through the remote. System tables contributed by the sync plugin and others (`rx_migration`, `rx_sync`, `rx_sync_bucket_progress` and so on) only exist locally, and local-only business entities (including those that declare both sides with `SyncType.None`) have no remote table either, so none of these are checked. When no entity of the instance syncs through the remote ([Identity and grants only](#identity-and-grants-only)), nothing is checked and the RPC is not called. Tables given in `rlsCheck.tables` are checked exactly as listed.

A view has no RLS of its own. A normal view runs with the privileges of its owner, so anyone with `SELECT` on it bypasses the RLS of the underlying tables, and it is reported just like a table without RLS. Only a `security_invoker` view uses the caller's privileges and RLS and is not reported (for example `catalog_items_public`, which the [browsing entity for public data](#public-data-outside-the-rules-online-browsing) maps to). `rx_check_rls` returns an extra `securityInvoker` for this. A server whose reference SQL has not been upgraded does not return it, and every entity mapped to a view is then reported. Rebuild a normal view with `CREATE OR REPLACE VIEW … WITH (security_invoker = true)`.

- If the RPC is installed and finds a table without RLS enabled, it logs a warning.
- To block misconfiguration outright in development or CI, set `rlsCheck: { failureMode: 'throw' }`.
- If your environment guarantees RLS itself, set `rlsCheck: false` to skip this step.

The SQL install scripts in the repository already include `rx_check_rls(jsonb)`; it takes effect after the database initialization script is synced.

### Version manifest and shared snapshots of the public bucket

When a visitor's database only reads the public bucket (`bucketExchange: 'public'`), you can give the adapter a `publicSnapshot`: a version manifest and snapshots by version, usually two addresses on a same-origin service that a CDN can cache (US-248).

```typescript
interface SupabasePublicSnapshotSource {
  /** { backendId, versions: { 'namespace:entity': version } } */
  manifest(): Promise<SupabasePublicSnapshotManifest>;
  /** request is { namespace, entity, version, backendId, limit }; the answer is { backendId, version, page }, where page is a snapshot page of the batch read */
  snapshot(request: SupabasePublicSnapshotRequest): Promise<SupabasePublicSnapshot>;
}
```

The version is the log watermark of an entity in the public bucket (`rx_bucket_snapshot_point`, on the trunk). The adapter fetches the manifest before a batch read:

- The local cursor is not below the manifest version: it returns an empty `changes` page and sends no request.
- There is no local snapshot yet: it fetches the snapshot of the manifest version, checks it by the rules of the batch read and returns it, without a batch read. The request carries the remote identity and the page size of this batch read. Use both in the cache key of the address, so that after the remote is rebuilt, the same version number does not return a snapshot of the old remote. If the snapshot has a different remote identity or the wrong shape, it throws `SupabaseDataError`.
- The local cursor is behind the manifest, the manifest does not list the entity, or the manifest's remote identity is not the one bound locally: the batch read runs as usual.
- The manifest has the wrong shape (no remote identity or no version table, or a version that is not a non-negative integer): it throws `SupabaseDataError` and does not treat this as "nothing changed".
- The manifest or the snapshot cannot be fetched: the error is thrown as is, and this round is handled as temporarily unreachable. It does not switch to another way of reading.

A shared snapshot is what an anonymous caller sees; signed-in callers still use batch reads under their own identity. The two addresses must read through PostgREST with the public key (the same rows and columns that visitors can read themselves). Do not generate them with a server key. When a snapshot has more than one page, the following pages are pulled through `rx_pull_bucket_snapshot` as usual. The collaboration service of the Admin template provides both addresses (`GET /catalog/manifest` and `GET /catalog/snapshot?backend=&version=&limit=`).

## Realtime sync

The adapter subscribes to private channels of Supabase Realtime. The old unbucketed log uses `rx:changes`; a log split by bucket uses `rx:changes:bucket:<bucket>`. The adapter reads the bucket channels it may subscribe to from `rx_caller_buckets()` under the current identity. A notification says which entities changed on which branch. The sync plugin adds it to the pullable count, and the data itself is pulled under the subscriber's own identity:

- Notifications are sent by the statement-level trigger `rx_change_broadcast` of the reference SQL. It calls `realtime.send` after the log is written, with one message per 200 changes of the same bucket. The payload is metadata only (`namespace`, `entity`, `entityId`, `type`, `branchId`, `clientId`, `createdAt`, `bucket`). It does **not** carry `patch`, `inversePatch`, `beforeData` or `afterData`.
- The channels are private: Realtime lets a client join according to the RLS policy on `realtime.messages` and its signed-in identity. The channel of the old log is open to `authenticated` only, and a bucket channel must also match `rx_caller_buckets()`. Clients cannot send on any of these channels. The adapter calls `client.realtime.setAuth()` before it subscribes; without it the Realtime client joins with the apikey (the anon token) and is refused.
- Without a sign-in there is no subscription. When the token is the anon key, is not a JWT (such as the new keys that start with `sb_publishable_`) or is missing, `connect()` only prints a `console.info` message and does not subscribe, so it does not retry over and over. The `INITIAL_SESSION` event that supabase-js reports after subscribing is not an identity change and does not rebuild the channels. Pulls and pushes are authorized per request and work right after signing in; for realtime notifications, call `rx.connect('supabase')` once more after signing in.
- When no entity of the instance syncs through Supabase, the adapter subscribes to nothing: connecting, sign-in events and token changes create no channel and never call `rx_caller_buckets()`; see [Identity and grants only](#identity-and-grants-only).
- A token that claims a signed-in role (such as `authenticated`) but has no `sub` is not subscribed either. The adapter cannot tell whose buckets to use, so it logs a warning and skips the subscription. `callerIdentity()` refuses to answer for such a token too, so an instance that declares `identity` does not exchange data with the remote.
- When the account changes, the channels are rebuilt for the new identity. Clients that sign in with a session are notified by the auth event. Clients that use the `accessToken` callback have no auth event; the adapter notices the new owner of the token the next time sync asks for the caller identity, or when you call `rx.connect('supabase')` again.
- When the buckets of the same identity change (added to or removed from a tenant), the channels are rebuilt too: each bucketed pull and each pending count reads `rx_caller_buckets()`, and when the result differs from the one at subscription time, the adapter subscribes again with the new buckets. Notifications for a new bucket do not have to wait for a reconnect, and the channels of a revoked bucket are left at the same time. If the buckets could not be read when subscribing, so that only the channel of the old log was joined, the next successful read adds the missing channels in the same way.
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

Transactional batch operation: it writes the entity tables, then writes the change log from the rows that were actually stored:

```typescript
// Internal call shape
const { data } = await client.rpc('rx_mutations', {
  p_upserts: [{ table: 'todos', schema: 'public', data: [...] }],
  p_updates: [{ table: 'todos', schema: 'public', data: [{ id, completed: true }] }],
  p_deletes: [{ table: 'todos', schema: 'public', ids: [...] }],
  p_changes: [...],        // source changes: local number, edit time, transaction id and the columns to change
  p_skip_sync: true         // push: once all business writes are done, the log is written from the stored rows
});
```

| parameter            | type      | description                                                                                                                                                                                    |
| -------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `p_upserts`          | `json[]`  | new entities grouped by table (all columns), `INSERT … ON CONFLICT DO UPDATE`                                                                                                                  |
| `p_updates`          | `json[]`  | modified entities grouped by table (`id` + modified columns), plain `UPDATE`                                                                                                                   |
| `p_deletes`          | `json[]`  | ids to delete, grouped by table                                                                                                                                                                |
| `p_changes`          | `json[]`  | source changes, one for each local edit. The server takes the number, the edit time, the transaction id and the columns to change from them; the content of the log comes from the stored rows |
| `p_skip_sync`        | `boolean` | `true` is a push: the log is written once all business writes are done. `false` is a direct write: the trigger writes the log at once, and `p_changes` is not allowed                          |
| `p_deferred_columns` | `json[]`  | optional. Foreign key columns of a cycle that are left empty first and filled in later, `{schema, table, column}`; see [foreign-key cycles](#three-passes-for-foreign-key-cycles)              |
| `p_backend_id`       | `uuid`    | optional. The remote identity the caller expects; see [checking the remote identity](#checking-the-remote-identity-in-the-write-transaction)                                                   |

Entity tables execute in the order `p_upserts` → `p_updates` → `p_deletes`. The returned object's `upserted` array contains the inserted rows; direct-write transactions (`p_skip_sync = false`) additionally contain the modified server rows, while push does not return modified rows. `updated` / `deleted` are counts; push also returns the change-id mapping, and with push receipts enabled additionally per-entity results.

A batch in which a unique value changes hands can be written (server scripts 0.0.32 and later): creating a row under the old name after a rename or a delete, or a chain of renames. Rows that hit the unique constraint are set aside and retried once the rest of the batch is written, together with the rows that reference them. A push without such a handover takes no extra pass. Range exclusion (`EXCLUDE`) works the same way: moving a meeting and then taking its time slot. If the old name has been released but the row that takes it over references a parent that is gone, only that row (and the rows that reference it) is rejected with `dependency`; the rest is written. In the log, the record that gives up a unique value comes before the one that takes it.

A batch that cannot be ordered fails as a whole with `23505`. Nothing is written, and the changes stay local, waiting to be pushed:

- Several rows swap unique values.
- A child row moves to the new parent that takes over the old name, the old parent is deleted in the same batch, and the foreign key is `ON DELETE CASCADE`: deleting the old parent first would take the child with it. `@aiao/rx-plugin-sync` pushes these steps in separate requests, so this only happens when all of them, including the move, were written in one local transaction.
- With a foreign key cycle, a column that is filled in later points to a row still waiting for the old name. The same happens when a row in the batch takes over an old name and another column filled in later points to a row someone else deleted: the whole batch fails, not just that row.
- There is a real duplicate.

For the first three, give every row that takes over a unique value (the rows being swapped, the new parent, the row waiting for the old name) a temporary value and push, then set the final values and push again. A push only looks at the final state of each record, so setting the final values before that first push changes nothing. For a real duplicate, change the duplicated value and push again.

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

A write that raised no error but was not kept is also `denied` in the push receipt, with the `message` `rx: the database did not keep this write`: a trigger dropped the insert or changed the update back. A row in which only the creation and update times and users changed counts as unchanged. When a trigger drops an update as a whole or blocks a delete, no row is affected. The `reason` is `denied` as well, and the `message` is the same as for missing permissions: `rx: UPDATE denied by row-level security: …` and `rx: DELETE denied by row-level security: …`.

Distinguishing "rejected" from "no longer exists" relies on the existence probe `rx_existing_ids` (`SECURITY DEFINER`, only accepting tables with Aiao sync triggers attached), which answers "do these ids exist" bypassing row-level permissions and returns no column values. See [Supabase update push semantics migration](../migration/supabase-update-push.md) for upgrading from older versions.

#### A repeated push is not written twice

A device pushes again when it did not get the reply. Every accepted source change leaves one receipt in `rx_push_receipt`, kept separately for each account that pushes, and the server recognizes a repeated push by it. Every item of `p_changes` should carry `clientId`, `localId` and `createdAt`:

- The server compares the account, the local change number, the record, the branch and the edit time. It also recognizes the change under a new `clientId`.
- A change that was accepted before is not written again, and the reply has the log id from the first time.
- If only part of the edits to a record was accepted, only the columns that were not accepted are written. Edits that others made in the meantime are not overwritten.
- Without `createdAt`, a change only counts as repeated when `clientId`, type and content are all the same. Without `clientId` as well, it is written every time and leaves no receipt.

Receipts do not expire. Each takes about 200 bytes, and they are cleared together with the log table (`TRUNCATE rx_change`).

#### The log follows the stored rows

During a push (`p_skip_sync = true`), the sync triggers collect what each row changed from and to. Once all business writes are done, the server merges these changes, puts them in order, and writes them to `rx_change` and `rx_change_history` in the same transaction as the business writes:

- **The content comes from the stored rows.** Columns changed by a trigger, column defaults and rounded decimals are in the log as the database holds them. If no row changed, there is no log entry.
- **Times are written the way clients write them.** `timestamptz` and `timestamp` columns (and arrays of them) are UTC with milliseconds and `Z` (`2026-01-01T10:00:00.000Z`) in the log, in the history and in rows pulled by bucket. Extra microseconds are cut off. The same holds for direct table writes. `date` and `time` columns are written as the database writes them (`2026-01-01`, `10:00:00`), and the content of `json` and `jsonb` columns is not touched. A `PropertyType.date` property on an entity needs one of the first two column types.
- **Several edits to one record in one push become one entry.** `columnTimes` holds the time each column was last edited.
- **Entries are in order.** For inserts and updates the parent comes before the child, for deletes the child comes before the parent, and the record that gives up a unique value or a time slot (range exclusion) comes before the one that takes it. Some records wait for each other and cannot be put in order, for example records that reference each other and are deleted together, or a child that moves to a new parent which takes over the old name. In that case the reference is set to null first, or to another record if it cannot be null, and a later entry writes the real value. These extra entries are only in the log, not in the history.
- **The order follows the constraints in the database.** The server does not know about constraints that are only declared on the entity: unique constraints, range exclusion, check constraints and required references. If a page ends in the middle of such a handover, the device may not be able to store it. Create the same constraints in the database.
- **The device that pushed also gets the values that the database changed.** When the stored row is not what it pushed, one more entry without a `clientId` follows, with only the columns that the device does not know. The same happens when it changed or deleted a record before it had pulled someone else's edit of that record. Otherwise the older edit would overwrite its change once it is pulled. Differences only in creation and update times do not count. Bucketed tables do not need it: a pull by bucket does not skip the device's own changes and reads the current row.
- **Columns that signed-in users may not read do not go into the log** and are only kept in the [remote change history](#remote-change-history). The exception is a table where they may not read any column: such a table is only delivered through the log.

When a business table is written directly (`mutations()`, SQL, server functions), the trigger writes the log at once, one entry for each change, also from the stored row.

#### Logging cascade deletes

Child rows that a foreign key deletes along with their parent get a DELETE entry each, although they were not sent, and child rows whose foreign key is set to null get an UPDATE entry each. `clientId` and `localId` of these entries are null, so the device that pushed the delete of the parent pulls them too. In the DELETE entry of an unbucketed table, `beforeData` is the whole row before the delete, with `afterData = null` and `snapshotComplete = true`. The entry for a reference that was set to null keeps the last edit time of the record, so it does not overwrite edits that others have not pushed yet.

A child row that is deleted explicitly gets one entry, with its own number. If a row-level policy rejects it first and an allowed delete of the parent then removes it, what actually happened counts, and the receipt says `applied`. When a batch inserts or updates a child and then deletes the parent, only the actual change remains after merging: a child that existed before gets one DELETE entry, and a child that was created in the same batch and removed with its parent gets no entry and is reported as rejected.

Foreign key actions can change child rows that the caller cannot see under the RLS of the business tables. The log entry has all columns that signed-in users have the column privilege to read, the same as for a direct write. Business-table RLS does not automatically give the logs per-row authorization isolation; the logs' read policy must be designed separately around the application's data boundaries.

#### Checking the remote identity in the write transaction

With `p_backend_id`, `rx_mutations` first compares it with `rx_backend_id()` at the entry, and refuses without writing a row when the remote has a new identity. It compares once more after writing the log. At that point the transaction holds a lock on `rx_change`, and the only way to change the identity, `TRUNCATE rx_change`, has to wait for it to end. A mismatch raises `RX005` with the remote's current identity in `DETAIL`, and the whole transaction rolls back: no business rows, logs, change history or realtime notifications remain. On a match, the response has an extra `backend_id`. Without the parameter, the behavior is exactly as before.

The server declares `pushBackendCheck: 1` in `rx_server_protocol()`. The adapter finds it when connecting and sets `supportsExpectedBackendId` to `true`. The sync plugin then sends the identity bound to its local sync record with every batch and no longer asks separately before it stores the receipts. The exception is a push with rejected rows: the plugin first reads their current remote rows and then checks the identity once more. The adapter returns `RX005` as `{ results: [], backendId }`, and the sync plugin reports `RemoteBackendMismatchError` from it.

#### Write and read back: rx_mutations_reconcile

`rx_mutations_reconcile(p_backend_id, p_requests, p_limit, p_conditional, p_upserts, p_deletes, p_changes, p_updates, p_deferred_columns)` puts a write and the read that reconciles after the push into one transaction (US-044), optionally as a conditional write (US-247):

1. It compares the remote identity first. On a mismatch it only returns `{ backendId }` and writes nothing.
2. It checks the request before taking locks and writing: at most 4 ranges, `p_limit` between 1 and 100, and cursors that are non-negative integers (a client that has not finished its snapshot pulls first and does not come here). The bucket of each range is derived from the registration on the server (the same rule as `rx_sync_exchange`: `public` when the registered `bucketScope` is `public`, and the caller's own `user:<self>` when it is `user`). A mismatch raises `22023`.
3. When `p_conditional` is true, it takes transaction-level advisory locks for the derived buckets, in the order of the bucket names: `pg_advisory_xact_lock(hashtext('rx_bucket'), hashtext(<bucket name>))`. Then it checks each range for log rows of other clients after the cursor. Clients are told apart by `clientId`, so changes this client pushed earlier do not count, and the first item of `p_changes` must carry a `clientId`. If there are any, it writes nothing and returns `{ conflict: true, exchange }`. This check requires the read committed isolation level.
4. The write goes through `rx_mutations` as usual (per-item receipts, `p_backend_id` checked in the write transaction). Afterwards it reads one page for `p_requests` in the same way as `rx_sync_exchange` and returns `{ mutations, exchange }`.

The read runs in the same transaction, after the write. A transaction that writes logs holds the log append lock until it commits, so every id before its own logs is already committed and visible, and reading from the cursor before the push cannot skip changes made elsewhere. The read runs while the lock is held, which is why the server limits the number of ranges and the page size. The sync plugin reads 100 rows per page and continues with further pages when `hasMore` is set. The function is granted to `authenticated` only, and the read runs as the caller under RLS and column privileges. The server declares `mutationsReconcile: 1` in `rx_server_protocol()`; the adapter finds it when connecting and sets `supportsMergeReconcile` to `true`.

A server command that clears the same bucket can take part in conditional writes by taking the same bucket lock before it writes business rows and logs. The checkout of the Admin template, `storefront_place_order`, does this: it cannot empty the cart between the check and the end of a conditional write.

#### Three passes for foreign-key cycles

When two tables hold foreign keys to each other (for example `"user"."idCardId"` ↔ `id_card."ownerId"` in shop, neither of them `DEFERRABLE`), a pair created in the same batch violates a foreign key whichever row is written first. The client breaks the cycle at a nullable foreign key (see <a href="/docs/collaboration/sync#外键成环">foreign-key cycles</a>, in Chinese) and puts the columns to leave empty at first into `p_deferred_columns`. `rx_mutations` then runs three passes in one transaction (US-038):

1. It writes INSERT / UPDATE with the deferred columns taken out of the payload: the column is empty on new rows and unchanged on modified rows.
2. Before any DELETE, it fills in the deferred columns.
3. It runs DELETE.

The fill-in is a plain UPDATE as the caller, so the tables in a cycle need an UPDATE policy for the creator of the row. With push receipts, an entity whose fill-in fails (`23503` / `42501` / `RX001`) is recorded as rejected with that error, the round is rolled back and repeated without it, and the other entities are written as usual. Entities that depend on a rejected entity are rejected with `dependency`. The pairing check and the way repeated pushes are recognized do not change. A row that is written empty first and filled in later has one log entry, with the state after the fill-in. Without `p_deferred_columns` there is only one pass, exactly as before.

Deferred columns are checked before anything is written. An invalid one refuses the whole call with `RX003`:

| Invalid deferred column                                                                         | `message` of `RX003`                                                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| the parameter is not a JSON array                                                               | `rx: p_deferred_columns must be a JSON array`                                         |
| an item lacks a key or has an invalid identifier                                                | `rx: invalid deferred column …`                                                       |
| the table or column does not exist                                                              | `rx: deferred column table … does not exist` / `rx: deferred column … does not exist` |
| the column is `id`                                                                              | `rx: the id of … cannot be deferred`                                                  |
| the column is not nullable                                                                      | `rx: deferred column … is NOT NULL`                                                   |
| the column is not part of a foreign key                                                         | `rx: deferred column … is not part of a foreign key`                                  |
| the column is in a composite `MATCH FULL` foreign key (one empty column is already a violation) | `rx: deferred column … belongs to a MATCH FULL foreign key`                           |

Deferred columns only apply to the main branch. Other branches write logs and no business tables, and the client does not send the parameter for them. When the server does not have the parameter yet, PostgREST finds no function with that signature (`PGRST202`), and the client throws a `SupabaseConfigError` that points to the [migration guide](../migration/supabase-fk-cycle-push.md). Models without a cycle do not send the parameter and keep pushing.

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

## Junction tables

To push many-to-many junction entities to the remote and pull them back, create the remote junction table in the shape of the entity (US-228):

```sql
CREATE TABLE shop."Category_OrderItem" (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  "categoriesId" uuid NOT NULL REFERENCES shop.category (id) ON DELETE CASCADE,
  "orderItemsId" uuid NOT NULL REFERENCES shop.order_item (id) ON DELETE CASCADE,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" varchar,
  "updatedBy" varchar,
  PRIMARY KEY ("categoriesId", "orderItemsId"),
  CONSTRAINT "Category_OrderItem_id_key" UNIQUE (id)
);

SELECT public.rx_enable_sync_for_table('Category_OrderItem', 'shop', 'Category_OrderItem');
```

- The table name and the entity name are both the junction entity name (the two entity names joined in alphabetical order). The foreign key columns are the two relation names plus `Id`.
- `id` is unique: pushes locate the row by it (the `id` in the payload, `ON CONFLICT (id)` in `rx_batch_upsert`), and the sync trigger records logs by it.
- The primary key is the two foreign keys. PostgREST only recognizes a table as a many-to-many junction table when the foreign keys are part of the primary key; with `id` as the primary key, embedded queries across the junction table (`select=*,category(*)`) cannot find the relation. The primary key also keeps each pair unique.
- Both foreign keys are `ON DELETE CASCADE`: deleting either side deletes the junction rows. When the delete comes from a push, the client has already pushed the deletes of the junction rows, children first. When a side is deleted directly in the business table, the trigger also records logs for the junction rows deleted by the cascade, and the association disappears on other clients after they pull.
- Registering the table for sync also installs the `updatedAt` trigger.

The client derives the id of a junction row from the two ids ([Junction row ids](/model-definition/relations.md#junction-row-ids)). When two clients link the same pair at the same time, both push the same id: the later one is an upsert by `id`, the remote has one row, and the push does not fail. When the server writes junction rows itself, use the same formula. Otherwise a client that links the same pair later violates the primary key (`23505`):

```sql
INSERT INTO shop."Category_OrderItem" (id, "categoriesId", "orderItemsId")
VALUES (
  extensions.uuid_generate_v5(
    '9fb02b21-84d4-40f2-8847-bb5c3878b0e0',
    'rxdb-junction:v1:shop.Category_OrderItem|categoriesId=' || $1::uuid || '|orderItemsId=' || $2::uuid
  ),
  $1,
  $2
);
```

The foreign keys are joined in the order of their property names, and uuids are written in lower case (`uuid::text` already is). `uuid_generate_v5` comes from `uuid-ossp`, which Supabase installs in the `extensions` schema by default. When the primary keys on both sides are text, first escape `%` and `|` in each value, by the same rule as the client: `replace(replace("categoriesId", '%', '%25'), '|', '%7C')`. Uuids and numbers contain neither character, so the statement above works for them as it is. A direct write without `id` gets `gen_random_uuid()`, which only suits pairs that clients will never link again. For existing junction rows with random ids, see the [migration guide](../migration/many-to-many-junction-id.md).

## Remote change history

The sync log `rx_change` is only a sync channel: the bucketed log carries no row content, the unbucketed log is readable by every signed-in identity, and neither records who made a change. To see who changed a row, through which path and how, read the remote change history (US-229).

Every write that takes effect on a business table registered for sync adds one record to `rx_change_history`, for bucketed and unbucketed tables alike. The history is written in the same transaction as the business write. Rejected and rolled-back writes are not recorded. Neither are pushes to non-main branches, which only write logs and no business tables.

| Field                      | Meaning                                                                                                                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beforeData` / `afterData` | the whole row before and after the write; an insert has no before image, a delete no after image                                                                                                                                    |
| `patch` / `inversePatch`   | what this write changed, and what to change back to undo it                                                                                                                                                                         |
| `actor` / `role`           | the actor `auth.uid()` and the role in the JWT; for `service_role` or writes without a session, `actor` is `null`                                                                                                                   |
| `source`                   | `trigger`: a direct write to the business table; `push`: pushed through `rx_mutations`; `cascade`: a row that the database changed along with a push, such as a child row that a foreign key deleted or set to null with its parent |
| `clientId` / `localId`     | the client that pushed the change and its local change number, the earliest one when several edits were merged; `null` for direct writes and for rows changed along with a push                                                     |
| `bucket`                   | the bucket of the row at the time of the write; a change that moves the row records the new bucket; `null` for unbucketed entities                                                                                                  |
| `changeId`                 | the id of the same write in `rx_change`                                                                                                                                                                                             |

Several edits to one record in one push become one history entry, with the state before and after. Server scripts before 0.1.0 write one entry for each edit. A change and its undo were already removed locally and are never pushed. The snapshots are taken from the stored rows, so they match the business table. Columns that signed-in users may not read are recorded too, and removed by column privileges when the history is read.

### Reading the history

The history table has RLS turned on with `FORCE` and no policies, so a direct `SELECT` by a client role is always refused. It can only be read through `rx_entity_history` (`SECURITY DEFINER`, granted to `authenticated` only; anon has no execute privilege):

- It only returns the history of rows the caller can edit **now**, decided by `rx_caller_can_edit`. Records that fail the check are left out without an error.
- The check uses the row as it was when the record was written (`afterData`, or `beforeData` for a delete). When a row moved from tenant 1 to tenant 2, the history before the move is only visible to members of tenant 1, and the history after it only to members of tenant 2. After a row is deleted, its history is still open according to the row before the delete.
- The before image of a change is checked separately. The record of a tenant move belongs to tenant 2, while its `beforeData` and `inversePatch` are the old row of tenant 1. When the caller cannot edit the row as it was before the change, these two fields are `null`, and only the side after the change is returned (`afterData` and `patch`). Members who can edit in both tenants see both sides.
- The four content fields are masked column by column according to the column `SELECT` privileges of the caller's role: a column without the privilege does not appear in any of them.
- Results are paged in ascending `id` order (the order of the writes), with 1 to 1000 records per page and 100 by default.

`getEntityHistory` of the adapter wraps this RPC. `createdAt` is converted to a `Date`; the other fields are as in the table above:

```ts
import type { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';

const adapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
const page = await adapter.getEntityHistory(CatalogItem, item.id, { limit: 50 });
const last = page.at(-1);
const nextPage = last ? await adapter.getEntityHistory(CatalogItem, item.id, { afterId: last.id, limit: 50 }) : [];
```

A call as anon, a remote without this RPC, or a result that is not an array of history records throws `SupabaseDataError`. When the remote cannot be reached, it throws `NetworkOfflineError` like other remote calls. Local changes that have not been pushed are not in the remote history; they are in the local undo history (`rx.versionManager.history(Entity)`).

### Checking against your own permission model

The platform default `rx_caller_can_edit_default` works like this: for unbucketed entities it checks whether the caller's role has the `UPDATE` privilege on the business table; for bucketed entities it only accepts the caller's own `user:<auth.uid()>` bucket, so by default nobody sees the history of the public bucket or any other bucket. Deployments with another permission model override `rx_caller_can_edit` with `CREATE OR REPLACE` (same signature), in the same way as they [configure caller buckets](#configure-caller-buckets). Only handle the entities you care about and pass the rest to the default. The items in dev-rx-supabase are only open to members of the owning tenant who have `edit` (staff do not see the history). This is the same condition as in the `catalog_items_member_*` write policies; both read the member permissions through `rx_caller_scopes` (see [Configure member permissions](#configure-member-permissions)):

```sql
CREATE OR REPLACE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN p_namespace = 'public' AND p_entity = 'CatalogItem' THEN
            ('tenant:' || (p_row->>'tenantId')) = ANY(public.rx_caller_scopes('edit'))
        ELSE public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
    END
$$;

REVOKE ALL ON FUNCTION public.rx_caller_can_edit(text, text, jsonb) FROM PUBLIC, anon, authenticated;
```

The default for unbucketed entities only looks at the table privilege. When the business table restricts edits per row with RLS (for example, users can only change rows they created), the default check is wider than RLS: a signed-in identity with the table-level `UPDATE` privilege can read the history of every row in the table. The row content is already in the unbucketed log, which signed-in identities can read; what the history adds is the actor and the source. Override the check for such tables too, with the same condition as the UPDATE policy.

`p_row` is the whole row at the time of the record. The check can only use it and the caller's identity, and must not assume that the row is still in the business table. The check function is only called inside the read RPC, as its owner. After overriding it, revoke the execute privilege from the client roles as well, so that it does not become a way to probe other people's permissions. Running `04-rx-utils-functions.sql` again resets it to the platform default, so put your override into the [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command). The same goes for `02-rx-sync-functions.sql` and `rx_caller_buckets()`; see [Configure caller buckets](#configure-caller-buckets).

### Retention

The history is kept forever by default. Every business write that takes effect adds one record, so the number of records is of the same order as `rx_change`. Each record has two full row snapshots and two patches, about 1.5 times the size of an unbucketed log row with content (about 1 KB per item in the demo). The history does not take part in sync, and cleaning up old history does not affect the pulls and pushes of any client. There is no archiving policy yet; when you need one, delete by `createdAt` as `service_role` or as the database owner.

## Production deployment

### Upgrade the server scripts

A database that is already in use is upgraded with one command, whatever version it is on. The command runs in one transaction, and if any step fails, everything rolls back. The command, the order, how long it takes and how to go back are described in [Upgrade the Supabase server to 0.1.0](../migration/supabase-server-change-log.md). **Upgrade the server first, then release your app with the new client.**

The sections below describe what the server scripts contain and what to watch for. The upgrade command installs all of it at once, so there is nothing to run section by section.

Where a section mentions a new client on an old server, it means clients up to 0.0.33. The 0.1.0 client (planned) will refuse to sync with a server that has not been upgraded to 0.1.0.

### Upgrade a pre-rename server (0.0.30)

0.0.30 renamed the tables, functions, triggers, policies and Realtime channels of the reference SQL to `rx_*`. The server keeps no aliases for the pre-rename `rxdb_*` names. For a database that runs 0.0.29 or earlier, or reference SQL from before the rename, put `docker/sql/production/rx-rename-upgrade.sql` in front of the upgrade command, see [Upgrade from 0.0.29 and earlier](../migration/supabase-server-change-log.md#upgrade-from-0029-and-earlier). Change your own overrides to the new names first.

The rename script renames in place. Data, sequences, the remote identity, permissions and RLS stay the same, and pull cursors stay valid. It checks that the whole batch is complete before committing; if not, the whole batch rolls back. An existing bucket column `rxdb_bucket` keeps its name, and the new 02 accepts both column names. When connecting, the adapter first asks `rx_server_protocol()`; if the server still has the old names, it throws a `SupabaseConfigError` with upgrade instructions. The renamed objects are listed in the [migration guide](../migration/persisted-identifiers.md).

### Make log id order equal commit order

The trigger `rx_change_serialize_append` on `rx_change` (in 02) makes the order of log ids equal the order of commits, so the pull cursor does not skip rows. For changes that were missed before it was installed, see the [migration guide](../migration/supabase-change-log-order.md#changes-already-missed-before-the-upgrade).

### Install the remote identity

The remote identity is stored in the single-row table `rx_backend` and read through `rx_backend_id()`. A new client that connects to a database without it gets `Could not find the function public.rx_backend_id` at the sync entry. Upgrade the server first. See the [migration guide](../migration/supabase-remote-backend.md).

When resetting the remote on purpose, tearing it down and rebuilding, or `TRUNCATE public.rx_change`, both rotate the identity automatically; existing clients stop and wait for the app to rebind.
Only `DELETE`ing logs without resetting the sequence keeps the cursor valid and the identity unchanged; a manual `ALTER SEQUENCE ... RESTART` is not detectable — rotate an identity at the same time.

### Install the batched sync status RPCs

`rx_entity_sync_infos` and `rx_pending_change_counts` ([Sync status RPCs](#sync-status-rpcs)). Old clients do not call the two functions and keep syncing. A new client on a server without them gets `Could not find the function public.rx_entity_sync_infos` from status queries and pulls. See the [migration guide](../migration/supabase-sync-status-batch.md).

### Update the UPDATE and cascade-delete functions

Plain `UPDATE` pushes, direct writes that return the stored rows, and delete logs that follow what actually happened all need 02 and 04 of the same version, so the two must not be committed separately. The upgrade command replaces both in one transaction. If only one of them is replaced, pushes stop with `RX006`, and the error names the outdated file. The earlier behavior is described in the [migration guide](../migration/supabase-update-push.md).

### Install the remote change history

The history is stored in `rx_change_history` and read through `rx_entity_history`. If you have overridden `rx_caller_can_edit`, put your override into the upgrade command. Clients keep syncing without an upgrade; reading the history needs an adapter with `getEntityHistory`. Writes from before the upgrade have no history. See the [migration guide](../migration/supabase-change-history.md).

### Install pushes for foreign-key cycles

The parameter `p_deferred_columns` of `rx_mutations`. Old clients do not pass it and keep pushing. Tables in a cycle need an UPDATE policy for the creator of the row. See the [migration guide](../migration/supabase-fk-cycle-push.md).

### Install the remote identity check on writes

The parameter `p_backend_id` of `rx_mutations`; `rx_server_protocol()` declares `pushBackendCheck`. Old clients do not pass it and keep pushing with the same response shape; a new client on an old server keeps checking the identity in a separate request. See the [migration guide](../migration/supabase-remote-backend.md#checking-the-identity-inside-the-request).

### Install reads that come back with the write, and conditional writes

The function `rx_mutations_reconcile`, granted to `authenticated` only; `rx_server_protocol()` declares `mutationsReconcile`. Pushes without a read and old clients are not affected. A new client on an old server does not find the capability, and a conditional push pulls first and then pushes, as before. See the [migration guide](../migration/supabase-remote-backend.md#reads-that-come-back-with-the-write-and-conditional-writes).

### Install member permissions

`rx_caller_grants()` and `rx_caller_scopes()`. With the platform default only, every signed-in user has `read + edit` on their own user bucket, and existing write policies and sync are not affected. To tell admins from staff by member permissions, first override `rx_caller_grants()`, then make the write policies and the history check test `edit` ([Configure member permissions](#configure-member-permissions)), and put all three into your override script, which the upgrade command installs. Clients do not need an upgrade. A client whose entities declare a scope, so that it also checks member permissions locally ([Check member permissions locally](#check-member-permissions-locally)), must go live after the server is installed; otherwise connecting fails. See the [migration guide](../migration/supabase-member-permissions.md).

### Deployments with identity and grants only

Projects where no entity of the instance syncs through Supabase, and which only connect for the identity check and the grant snapshot ([Identity and grants only](#identity-and-grants-only)), run only `docker/sql/production/rx-identity-grants-only.sql` and their own `rx_caller_grants()` override on the server. They need neither 01–04 and the production permission script nor the upgrade command. For the list of objects and how to write the membership table, see the [migration guide](../migration/supabase-member-permissions.md#identity-and-grants-only-the-minimal-installation). `pnpm nx run rx-adapter-supabase:test-identity-grants-only-stack` re-checks this on a throwaway stack that has only that file.

### Update the change-log read policies

In the production permission script up to 0.0.31, the read policies on `rx_change` and `realtime.messages` use `ANY(public.rx_caller_buckets())` directly, so PostgreSQL calls that function again for every log row it reads: a deployment whose override looks up a membership table does 1,000 lookups to pull 1,000 rows. The new script puts the check in a sub-select, so each statement decides once; the visible rows do not change. This script is the last step of the upgrade command, so you do not run it separately.

### Log sync only for signed-in users

The base SQL `docker/sql/01-rx-system-tables.sql` and `03-business-tables.sql` grant privileges to `anon` / `authenticated` with `GRANT ALL ON ALL TABLES IN SCHEMA public`. The default privileges of Supabase also grant `anon` access when tables and functions are created. On a new database, run the production permission script once after the base SQL (for a database that is already in use, it is the last step of the [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command)):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/production/rx-change-grants.sql
```

After the script, the two client roles can do the following:

| object                                                                                                                         | `anon`                                                   | `authenticated`                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| change log `rx_change` and its sequence                                                                                        | reads the `public` bucket only; RLS hides all other rows | read-only, filtered by caller buckets; `INSERT` / `UPDATE` / `DELETE` are revoked            |
| branches `rx_branch`                                                                                                           | no access                                                | read-only; writes only go through `rx_enable_sync_for_branch`                                |
| branch owners `rx_branch_owner`                                                                                                | no access                                                | no access (claimed only through an internal function)                                        |
| general pull, push (`rx_mutations`), branch registration and `rx_existing_ids`                                                 | cannot call them; can call the read-only bucket RPCs     | can call them                                                                                |
| internal functions that write the log and the history                                                                          | cannot call them                                         | cannot call them on their own; they only work inside `rx_mutations`                          |
| push receipts `rx_push_receipt` and client numbers `rx_push_client`                                                            | no access                                                | no access (read and written only by server functions)                                        |
| `rx_change_pending`, which collects row changes during a push, and `rx_change_before_rebuild`, the log replaced by the upgrade | no access                                                | no access                                                                                    |
| `rx_server_version`, `rx_server_protocol`, `rx_backend_id`, `rx_check_rls`                                                     | can call them (used when connecting)                     | can call them                                                                                |
| notification channels `rx:changes` / `rx:changes:bucket:<bucket>`                                                              | subscription refused                                     | receives only: the old log channel, and bucket channels by caller buckets; cannot send       |
| remote identity `rx_backend`                                                                                                   | read-only                                                | read-only                                                                                    |
| remote change history `rx_change_history` and its sequence                                                                     | no access                                                | no access (read only through `rx_entity_history`)                                            |
| `rx_entity_history`                                                                                                            | cannot call it                                           | can call it; returns only the history of rows it can edit now, redacted by column privileges |
| member permissions `rx_caller_grants`, `rx_caller_scopes`                                                                      | can call them; the result is empty                       | can call them; returns only the caller's own grants                                          |

`anon` can still read public business rows directly under the business tables' own GRANT and RLS, and can call the bucket snapshot and bucket change RPCs.

The remote identity is read-only because a client that could change this row could make every client believe the remote was reset and stop syncing. Reads go through `rx_backend_id()`, and it only rotates through the trigger on `TRUNCATE rx_change`; both are `SECURITY DEFINER`.

The branch table and the remote identity table have RLS turned on with read policies only, like the log table. Without a write policy, a client cannot change a row even if a schema-wide `GRANT` gives it the write privilege back. Supabase Advisor therefore does not report these tables as `RLS Disabled in Public`, and `rx_branch` passes the [RLS self-check](#rls-self-check). Existing deployments run the production permission script once more to get this.

The script can be run repeatedly, and it always runs last. Any script with `GRANT ALL ON ALL TABLES IN SCHEMA public` (such as `docker/sql/01-rx-system-tables.sql`) loosens the permissions again, and functions that 01–04 drop and create again get their default privileges back. The script only takes back privileges on Aiao's own objects. The schema-wide grant in 01 also opens the business tables that exist in `public` at that moment, and the script does not undo that. So when upgrading from an older version, do not re-run 01; use the incremental script, see [Upgrading from older versions](#upgrading-from-older-versions). After running 01 for the first time on a database that already has business tables, check and restore the privileges of those tables.

The repository's development initialization script (`docker/init-db.sh`) and the CI Supabase environment both load this script after 01–04, so development and production have the same permissions.

#### Where change-log sync applies

The old unbucketed log is still readable by `authenticated`, with full row content. This is not only the history from before the upgrade: an entity without `rx_bucket` keeps writing this kind of log. The filter of `SyncType.Filter` is supplied by the client and is not an authorization.

When a database is upgraded to 0.1.0, every existing row of the unbucketed tables is written into this kind of log. For tables that limit who can read them, the upgrade stops first and lists them for you to check, see [Tables that limit who can read them](../migration/supabase-server-change-log.md#tables-that-limit-who-can-read-them).

Entities with `rx_bucket` use a log split by identity: by default anon reads only `public`, and authenticated reads only the buckets returned by `rx_caller_buckets()`. A filter can only narrow the range within the buckets the caller may read; it does not replace the RLS of the business tables. For entities that need tenant isolation, deploy the generated column, the caller buckets, the RLS of the business tables and the production permission script before using bucketed log sync. See [Syncing by authorized buckets](#syncing-by-authorized-buckets).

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

For a push to main, the bucket is taken from the stored row. When the write moves the row to another bucket, the old bucket first gets a removal without content, then the new bucket gets a write, the same as for a direct write to the business table. A delete uses the bucket of the row before the delete. A record that is already gone from the server needs no bucket and gets no log entry, so when two devices delete the same record, the one that pushes later also succeeds.

The branch list is still readable by every signed-in user, and the bucketed log is filtered by caller buckets (see [Where change-log sync applies](#where-change-log-sync-applies)). Write access to one branch for several users is not available yet.

#### Upgrading from older versions

Run the [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command), then upgrade the client. If you only go to 0.0.32 or 0.0.33 for now, follow the steps for that version in [v0 → 1.0 upgrade](../migration/v1.md#version-specific-breaking-changes).

- Do not re-run the whole 01 for this: its schema-wide grant loosens the permissions of the business tables.
- If any step fails, the whole batch rolls back and the database stays in its state from before the upgrade.
- If the database still has the `rxdb_*` names (0.0.29 or earlier), put the rename script in front of the command. See [Upgrade a pre-rename server (0.0.30)](#upgrade-a-pre-rename-server-0030).
- 02 resets `rx_caller_buckets()`, and 04 resets `rx_caller_grants()` and `rx_caller_can_edit()`, to the platform default. If you have overridden them, pass your overrides in the `your-overrides.sql` line of the command.

When you upgrade from a version in which branches had no owners yet (before US-225), also note:

- Old clients subscribe to `postgres_changes` of the log table and receive no realtime notifications after the upgrade. Pull and push are not affected until you turn an entity into a bucketed entity. After that, old clients pull bucketed logs without row content, so upgrade every client first.
- An app that syncs with the anon key must add a sign-in (or anonymous sign-in) before the upgrade.
- Bucketed entities also need the generated column, the caller buckets and the matching RLS.
- Old branches need an owner, see the [migration guide](../migration/supabase-sync-access.md#3-register-owners-for-existing-branches).

There are only two write paths for the logs:

| write path                                                              | how the log is written                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| push `rx_mutations`                                                     | the triggers collect the row changes; once all business writes are done, the internal function `rx_finish_push` (`SECURITY DEFINER`) merges them, puts them in order and writes them; on the main branch, source changes must pair with the entity writes of the same batch, otherwise `RX002` |
| direct writes to business tables (`mutations()`, `p_skip_sync = false`) | written at once by the sync trigger function `rx_log_change_trigger` (`SECURITY DEFINER`)                                                                                                                                                                                                      |

Clients writing `rx_change` directly via PostgREST get `42501 permission denied for table rx_change`. Calling `rx_finish_push` directly also gets `42501` (`rx: rx_finish_push may only be called by rx_mutations`).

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
- **Log read scope**: RLS filters logs with `rx_bucket` by `rx_caller_buckets()`: by default anon reads only the `public` bucket, and authenticated reads only the buckets it is authorized for. The old unbucketed log is still readable by authenticated. The log of a cascade delete has the row from before the delete, except for columns that signed-in users may not read; the RLS of the business tables does not apply to the log automatically.
- **Shared branches**: only the owner can write a non-main branch, see [Non-main branches are written by their owner](#non-main-branches-are-written-by-their-owner).

## Troubleshooting

### RPC function does not exist

```text
ERROR: function rx_mutations does not exist
```

Make sure the required RPC functions (`rx_mutations`, `get_descendants`, etc.) have been created in the Supabase database.

On a new database, run 01, 02, 04 and the production permission script in this order. On a database that is already in use, the errors below all mean that the server scripts are older than the client: run the [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command), then retry. Local rows and pending changes stay as they are.

| Error                                                                                                         | What the server lacks                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SupabaseConfigError: The Supabase server still runs the reference SQL of 0.0.29 or earlier …`                | it still has the pre-rename `rxdb_*` objects (`rxdb_server_version()`, but no `rx_server_protocol()`); [put the rename script in front](../migration/supabase-server-change-log.md#upgrade-from-0029-and-earlier) of the upgrade command |
| `Could not find the function public.rx_mutations(p_changes, p_deletes, p_skip_sync, p_updates, p_upserts)`    | `p_updates` for [update pushes](../migration/supabase-update-push.md)                                                                                                                                                                    |
| `SupabaseConfigError: The server rx_mutations does not accept p_deferred_columns`                             | [pushes for foreign-key cycles](../migration/supabase-fk-cycle-push.md)                                                                                                                                                                  |
| `Could not find the function public.rx_backend_id`                                                            | the [remote identity](../migration/supabase-remote-backend.md)                                                                                                                                                                           |
| `Could not find the function public.rx_entity_sync_info` (or `rx_caller_buckets`, `rx_bucket_snapshot_point`) | the functions for [sync by bucket](../migration/supabase-sync-access.md)                                                                                                                                                                 |
| `Could not find the function public.rx_entity_sync_infos` (or `rx_pending_change_counts`, code `PGRST202`)    | the two [batched status functions](../migration/supabase-sync-status-batch.md)                                                                                                                                                           |

If the server has been upgraded and still reports `Could not find the function …`, run `NOTIFY pgrst, 'reload schema';` to refresh PostgREST's schema cache.

### A push fails with RX002

The content of the push does not match the tables on the server, and nothing in the batch is written. `message` is `rx: push integrity violation (<reason>): <schema>.<table>[.<column>] id=<id>`, `details` is JSON and its `reason` tells which case it is. The first four cases also have a `HINT` that says what to do. The changes stay on the device and are pushed once this is fixed.

| `reason`                                                              | Cause                                                                                | What to do                                                                                                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unregistered_table`                                                  | the table is not registered for sync                                                 | run the upgrade command with the [completion script](../migration/supabase-server-change-log.md#generate-the-completion-script), or call `rx_enable_sync_for_table` |
| `unknown_column`                                                      | a value is given for a column that the table does not have; null values do not count | the completion script adds the column; if the column should not sync, stop sending it                                                                               |
| `entity_mismatch`                                                     | the table is registered as another entity                                            | check its `rx_enable_sync_for_table` registration                                                                                                                   |
| `uppercase_id`                                                        | a new record has an uppercase uuid                                                   | delete the record on the device and create it again; updates and deletes of existing records are not affected                                                       |
| `unknown_type`                                                        | the type of a source change is not insert, update or delete                          | only happens when you call `rx_mutations` yourself; correct `type`                                                                                                  |
| `explicit_log_in_trigger_mode`                                        | a direct write (`p_skip_sync = false`) has `p_changes`, for any branch               | do not pass `p_changes` with direct writes                                                                                                                          |
| `duplicate_write`, `unpaired_change`, `unpaired_write`, `op_mismatch` | source changes and entity writes do not pair up                                      | only happens when you call `rx_mutations` yourself; give every entity write its source change                                                                       |

### A push fails with RX006

02 and 04 are not the same version, and the error names the outdated file. Run the whole [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command) again to recover; do not run only one of the files. A push that is running at the moment of the upgrade may fail with `rx: the server was upgraded while this push was waiting, push again` (`40P01`). The client pushes it again on its own, so there is nothing to do.

### Sync reports RemoteBackendMismatchError

The local cursor belongs to another remote: the remote was torn down and rebuilt, `rx_change` was `TRUNCATE`d, or `supabaseUrl` was changed to another project. Sync stops in place; local data is untouched.
After confirming the new remote is the one to sync with, call `rx.syncManager.rebindRemoteBackend()` then `pull({ fetchAll: true })`; when the address was misconfigured, change it back instead of rebinding.

### AiaoRxIdentityMismatchError

The instance declares `AiaoRxOptions.identity`, and the database or the remote session belongs to another identity:

- Thrown by `connect()`: the local database is bound to another identity (for example, the account changed but the database of the previous account is still open). Local data is untouched. Switch to the current identity's own database; compute its name with `getAiaoRxIdentityDatabaseName`.
- Thrown while syncing or by QueryCache reads and writes: the database declares identity A, but the session token of the adapter already belongs to B. No request was sent, and pending changes stay where they are. Sync continues once the session is A again.

Do not rebind in either case; see [Create a local database per identity](#create-a-local-database-per-identity).

### Realtime receives no changes

1. Confirm the Supabase project has Realtime enabled and the database has `realtime.send` (created when the Realtime service starts).
2. Confirm the production permission script was run: `realtime.messages` must have the policy `rx_changes_receive`, otherwise clients cannot join the private channels `rx:changes` or `rx:changes:bucket:<bucket>`.
3. Confirm the client is signed in: an anon subscription is refused and its state is `CHANNEL_ERROR`; the topic in the Realtime log is `rx:changes` or the bucket channel. If the token in that log is the anon key itself (such as `iss=supabase-demo`), `realtime.setAuth()` was not called before subscribing.
4. Notifications do not go through `postgres_changes`. It is expected that `rx_change` is not in the Realtime Publication. Do not add it back: subscribers would receive full rows including `patch`.

If the startup log says `RLS self-check skipped because RPC "rx_check_rls" is not installed`, the server scripts are still an older version. Run the [upgrade command](../migration/supabase-server-change-log.md#the-upgrade-command).

### clientId conflicts

If multiple tabs use the same `clientId`, changes get wrongly filtered. Make sure each client instance has a unique `clientId`.

When you do not set `clientId`, `AiaoRx` generates one and replaces it every time the local database is reconnected, so read `rx.context.clientId` when you need it instead of storing it. A `clientId` set by your app is never changed: after you delete the local database or restore it from a backup, assign an unused value to `rx.context.clientId` before reconnecting. Otherwise records pushed earlier are not pulled back. With server scripts before 0.1.0, local change numbers start again and new writes are treated as already pushed as well.

After a reconnect or a page reload, a batch that reached the server but whose receipt was lost is pushed again with the new `clientId`. Server scripts since 0.1.0 [recognize it](#a-repeated-push-is-not-written-twice) and do not write it a second time. Earlier ones do not, and the push may overwrite changes others made in the meantime. After reconnecting, call `sync()`, which pulls before it pushes, instead of calling `push()` directly.

## Known limitations

- **Existence probe**: `rx_existing_ids` bypasses row-level permissions to answer whether certain ids exist in synced tables. In the reference deployment `rx_change` itself is readable by `anon`, so the probe strictly leaks less than that; but if you tightened `rx_change`'s read permission yourself, the probe is the remaining existence channel. ids should not carry sensitive information: UUID primary keys are unenumerable, while auto-increment or business primary keys can be probed one by one. Non-synced tables (such as `auth.users`) always refuse probing.
