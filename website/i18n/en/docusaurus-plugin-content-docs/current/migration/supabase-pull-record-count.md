# Supabase pull counts by record

US-226 makes the pull count on the other side (`pullableCount$`, the ↓N in the top bar) use the same unit as the local push count and the operation history: one transaction is one record, and each change outside a transaction is one record. When one `saveMany()` adds 10 rows, the other side shows 1 record to pull instead of 10.

## Changes

| Object                                             | Change                                                                                                                                                                                                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rx_insert_changes` (04)                           | Stores the `transactionId` in the payload (`rx_change."transactionId"`, a column that already exists). If it is not a uuid, the whole batch is rejected (`22P02`). The removal added when a row moves to another bucket keeps the transaction of the original change |
| `rx_mutations` (04)                                | Cascade deletes added by the server: when all source logs of the batch belong to one client transaction, they are recorded in that transaction                                                                                                                       |
| `rx_server_protocol()` (04)                        | Declares one more capability, `pullRecordCount: 1`                                                                                                                                                                                                                   |
| `rx_change_broadcast` (02)                         | Each change in a Realtime notification has one more field, `transactionId` (`null` outside a transaction). Notifications still carry metadata only, no row content                                                                                                   |
| `rx_pending_change_counts` (02)                    | Counts by record: `COUNT(DISTINCT COALESCE("transactionId"::text, id::text))`. Ids pushed by this database are excluded as before                                                                                                                                    |
| `@aiao/rx-adapter-supabase`                        | The push payload carries the `transactionId` of the local change. The adapter negotiates `pullRecordCount` when it connects (`adapter.pullRecordCount`), and passes the transaction in a notification on to remote events only when the server declares it           |
| `@aiao/rx`                                         | The entities of a remote event have one more optional field, `transactionId`. `PullResult` and `PullRepositoryResult` have one more required field, `pulledRecords`                                                                                                  |
| `@aiao/rx-plugin-history` / `@aiao/rx-plugin-sync` | The live count is deduplicated by transaction (within one settling window a transaction counts once, and a large transaction split over several broadcasts still counts once). When a pull stops before the end, the count is reduced by `pulledRecords`             |

Logs recorded by triggers for direct server writes to business tables have no client transaction. Each still counts as one.

## Upgrade

### 1. Update the server SQL

All changes are in 02 and 04. There are no table changes, and the function signatures stay the same. Run them with the upgrade command of the [sync access migration](./supabase-sync-access.md) (incremental script → 02 → 04 → production permission script, one transaction). Every run of 02 and 04 resets your `rx_caller_buckets()`, `rx_caller_grants()` and `rx_caller_can_edit()` overrides to the platform default. Deployments that override them put their overrides before the production permission script. Admin is upgraded by its own installation steps (the platform scripts and the three overrides commit in one transaction).

Old clients do not send `transactionId`. The new SQL accepts their pushes as usual, and each of those logs counts as one.

### 2. Upgrade the client

The order does not matter. When a new client connects to a server that has not been upgraded, `rx_server_protocol()` has no `pullRecordCount`, and both the live count and the recount from the watermark still count by row (10 rows added in bulk show ↓10 on the other side). Connecting and syncing report no error.

`PullResult` / `PullRepositoryResult` have a new required field, `pulledRecords`. Code that builds these two result objects itself (test doubles, custom sync orchestration) must add it: changes of one transaction count as one, and each change outside a transaction counts as one.

## Verify

Run as a signed-in user:

```sql
SELECT public.rx_server_protocol()->>'pullRecordCount';
-- 1

SELECT public.rx_pending_change_counts(
  '[{"namespace":"public","entity":"Todo","bucket":null,"afterId":0,"excludeIds":[]}]',
  ARRAY['main']
);
-- [<unbucketed Todo logs on main, counted by record>]
```
