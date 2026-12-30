# Supabase UPDATE and cascade delete migration

> Since 0.0.30 the server objects are named `rx_*` (tables, functions, triggers and Realtime channels). This page uses the `rxdb_*` names from before the rename. If your database has not been renamed yet, upgrade it with the command in [Upgrade from 0.0.29 and earlier](/migration/supabase-server-change-log.md#upgrade-from-0029-and-earlier), which already includes the server changes on this page. For renamed or newly installed databases, read `rxdb_` on this page as `rx_`.

The batch modifications `@aiao/rx-adapter-supabase` executes through `mutations()` used ordinary `UPDATE`, delivered through `rxdb_mutations.p_updates`. US-220 previously fixed the push path for local changes; this US-223 wires the same semantics into the batch direct-write transaction and makes `mutations()` return the rows the server actually wrote. US-224 also fills in the change logs for child rows actually cascade-deleted by a foreign key after a parent row deletion is pushed.

**Upgrade the server first, then the client.** On the server, run the one command in [Upgrade the Supabase server to 0.1.0](/migration/supabase-server-change-log.md#the-upgrade-command). The changes are in 02 and 04, and both commit together in one transaction.

## UPDATE changes

Upserts (`INSERT … ON CONFLICT DO UPDATE`) are first evaluated as INSERT. A partial-column payload may miss required columns, and the INSERT's `WITH CHECK` may also be narrower than the UPDATE policy: under an owner-type policy a missing author column, or modifying a row someone else created during shared editing, both get wrongly rejected. An ordinary UPDATE is only constrained by the UPDATE and SELECT policies.

| Path                                      | UPDATE payload                                                                                                                                                        | Returned result                                                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Local change push (US-220)                | `id`, the changed columns, and `updatedBy`; columns not present keep their remote values                                                                              | Push result and per-entity receipts                                                                                              |
| `mutations()` batch direct write (US-223) | The serialized full entity, `id` used for locating, `createdBy` removed, the current user's `updatedBy` injected, all other present columns participate in the update | The actual rows of `UPDATE … RETURNING`, returned by `mutations()` together with the new rows, for callers to read server fields |

Direct writes have no per-column dirty tracking, and no diff derivation from the entity cache. New rows still go through `p_upserts` executing INSERT / upsert; the author-injection semantics on creation are unchanged.

The ordinary single-entity `save()` goes through `EntityManager.update` → `SupabaseRepository.update`, which already executed an ordinary UPDATE through PostgREST; only batch graph changes go through `mutations()`. The existing `EntityManager.save` discards the batch RPC return value and returns the original entity; this change does not modify that behavior. Callers that need the server's final row should read `mutations()`'s return value, and must not assume from this that `save()` automatically merges server fields.

The SQL adds `rxdb_batch_update_rows` (`SECURITY INVOKER`); only direct writes return UPDATE rows through it. The direct-write transaction (`p_skip_sync = false`) `upserted` array contains both the created and the modified server rows; pushes do not return modified rows and still use the original `rxdb_batch_update` integer-count entry. `updated` means the modified count on both paths.

Returning full rows from direct writes requires SELECT permission on the corresponding columns, and the modified rows must also satisfy the SELECT policy. The count entry and the push keep UPDATE without RETURNING, and do not gain a full-column SELECT or a post-modification row-visibility requirement just because direct writes return rows; existing permissions and RLS semantics remain compatible.

When an UPDATE updates zero rows, no crippled row is inserted to revive it:

| SQLSTATE | `details.reason` | Meaning                                                                          |
| -------- | ---------------- | -------------------------------------------------------------------------------- |
| `42501`  | `denied`         | The row still exists, but the caller's row-level permissions forbid modifying it |
| `RX001`  | `gone`           | The row no longer exists                                                         |

Direct-write `mutations()` wraps the error as `SupabaseDataError`, and all the batch's inserts, updates, and deletes roll back together. With receipts enabled, pushes handle rejections per entity; without, the whole batch rolls back; see [Push receipts migration](./supabase-push-receipts.md). `details` is JSON text containing `op` / `schema` / `table` / `entityId` / `reason`.

## Cascade delete changes

Previously `p_skip_sync = true` skipped all sync trigger logging; when the client only sent a parent deletion, the child rows cascade-deleted by the foreign key had no log, and other clients were left with ghost child rows after pulling. Since US-224, every child row that goes with its parent gets a log entry of its own. Since 0.1.0 the server writes all logs of a push from the stored rows; the full rules are in [Logging cascade deletes](../adapters/supabase.md#logging-cascade-deletes):

- Each child row not explicitly sent gets one DELETE log, with the full row from before the delete in `beforeData`, `afterData = null` and `snapshotComplete = true`. Each child row whose foreign key is set to null gets one UPDATE log.
- These logs have NULL `clientId` / `localId`, so the client that pushed the parent deletion can also pull back the changes of the child rows.
- Child rows explicitly deleted in the same batch get one log with their own id mapping; explicit deletions pair with actual deletions by the equality relation of the id column type (the same criterion as DELETE, so uuid case and `numeric` `1` versus `1.00` count as the same row), and merge per partition root table. When a child row is first rejected by policy and then cascaded by an allowed parent deletion, the final receipt records `applied` according to the actual result.
- When the same batch creates or modifies child rows and then deletes the parent row, only the real change is left after merging, so other sides do not revive the child rows after pulling. All logs commit or roll back together with the business writes.
- When a batch that already succeeded is pushed again, the server recognizes it and writes nothing twice. In trigger mode (`p_skip_sync = false`) the trigger writes the log right away.

Foreign key actions can delete child rows the caller cannot see under the business tables' RLS. The log contains every column that signed-in users have the privilege to read; business-table RLS does not automatically provide per-row authorization isolation for change logs. The log's authorization and read scope must be designed separately, following the application's data boundaries.

## Upgrade order

1. Run the one command in [Upgrade the Supabase server to 0.1.0](/migration/supabase-server-change-log.md#the-upgrade-command). 02 and 04 must be the same version and commit together, so do not run them separately. The generic sync triggers already mounted on existing business tables use the new functions.
2. Upgrade the `@aiao/rx-adapter-supabase` client dependency.
3. With the application's RLS role, verify `mutations()`'s return values against the database's final rows, and verify the parent-child cascade delete and the pull loop.

Do not rerun the whole `01-rx-system-tables.sql`: the database-wide grants at its end loosen the permissions of the business tables, see [Production deployment](../adapters/supabase.md#production-deployment).

## Old/new version combinations

| Client / SQL combination                 | Result                                                                                                                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Old client + new 02 / 04                 | Function entries stay compatible; the server-side implicit cascade log is fixed. Old clients' direct writes still build upserts the old way; the client must upgrade to fix that path                         |
| New client + SQL from before this change | This deployment order is unsupported; even with `p_updates` present, the old SQL still lacks the modified-row return or the implicit cascade log, so a successful RPC call does not prove the upgrade is done |
| New client + new 02 / 04                 | The UPDATE return rows and cascade log semantics described on this page                                                                                                                                       |

SQL even older, without `p_updates` support, may report `PGRST202` / `Could not find the function public.rxdb_mutations`. The current client's error code is readable from `SupabaseDataError.code`. Upgrade the corresponding SQL and retry; failed local pushes keep their pending changes.

## See also

- [Supabase adapter](../adapters/supabase.md)
- [Supabase push receipts migration](./supabase-push-receipts.md)
- [Supabase transport failure error type migration](./supabase-network-errors.md)
