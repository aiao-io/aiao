# Storage constraints

Entity metadata can declare three kinds of storage constraints. They are written into the table DDL and checked by the database on every write, whether the write comes from a repository, a batch of `mutations`, undo / redo, or a sync pull:

- **CHECK**: `checks`, or `check` on a property
- **Partial uniqueness**: `where` on an index
- **Range exclusion**: `exclusions`

The SQLite family and PGlite behave identically and throw the same error class on violation. Remote adapters (supabase / http) do not control the DDL: an entity whose primary storage is remote makes `connect()` fail immediately when it declares a constraint, while for a "local + remote sync" entity the local adapter enforces the constraint.

## CHECK

The rule syntax reuses `RuleGroup` from queries (`combinator` + `rules`), narrowed to the subset that looks at a single row, plus `ref` for field-to-field comparison:

```ts
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Line',
  properties: [
    // Property-level syntactic sugar: compiles to an entity-level CHECK named qty
    { name: 'qty', type: PropertyType.integer, nullable: true, check: { operator: '>', value: 0 } },
    { name: 'qtyFormula', type: PropertyType.string, nullable: true },
    { name: 'unitFrom', type: PropertyType.integer, nullable: true },
    { name: 'unitTo', type: PropertyType.integer, nullable: true }
  ],
  checks: [
    {
      name: 'qty_xor_formula', // exactly one of qty and qtyFormula has a value
      rule: {
        combinator: 'or',
        rules: [
          {
            combinator: 'and',
            rules: [
              { field: 'qty', operator: 'notNull' },
              { field: 'qtyFormula', operator: 'null' }
            ]
          },
          {
            combinator: 'and',
            rules: [
              { field: 'qty', operator: 'null' },
              { field: 'qtyFormula', operator: 'notNull' }
            ]
          }
        ]
      }
    },
    {
      name: 'unit_range', // field-to-field: lower bound <= upper bound
      rule: { combinator: 'and', rules: [{ field: 'unitFrom', operator: '<=', ref: 'unitTo' }] }
    }
  ]
})
export class Line extends EntityBase {}
```

- The only operators are `=` `!=` `<` `>` `<=` `>=` `in` `notIn` `between` `notBetween` `null` `notNull`. `contains` / `startsWith` / `exists`, relation paths, and JSON / key-value / binary / encrypted columns fail at declaration time.
- **NULL passes under SQL three-valued logic**: `unitFrom <= unitTo` with a NULL is unknown, so the CHECK passes. Add `notNull` explicitly to reject NULL.
- Literals on an `integer` column must stay within the 32-bit integer range (PG creates it as `integer`). Declare the column as `bigint` if you need a larger range.
- Literals on a `uuid` column must use the canonical lowercase, hyphenated form (for example `'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'`). PG parses the literal as a uuid when creating the table, while SQLite only compares text, so uppercase or unhyphenated forms are inconsistent across the two and fail at declaration time.
- A violation throws `AiaoRxCheckViolationError` with the entity name, the constraint name, and the conflicting column values of the write.

## Partial uniqueness

Add `where` to a unique index so it applies only to the rows that satisfy the condition:

```ts
@Entity({
  name: 'ItemRevision',
  properties: [
    { name: 'itemId', type: PropertyType.uuid },
    { name: 'state', type: PropertyType.string }
  ],
  indexes: [
    {
      name: 'released_item', // at most one released revision per item; drafts are unrestricted
      properties: ['itemId'],
      unique: true,
      where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'released' }] }
    }
  ]
})
export class ItemRevision extends EntityBase {}
```

- `where` uses the same rule syntax and the same operator set as CHECK. It can only be paired with `unique: true`; a plain index with `where` fails at declaration time.
- A violation is the same error as an ordinary unique conflict: `AiaoRxUniqueViolationError`, which carries the namespace, the entity name and every field of the constraint in `fields` (a foreign key appears as `${relationName}Id`).
- A duplicate primary key (including one that also hits a unique index containing the primary key), or a violation of a unique index declared with an expression, a generated column, `method` or `dialects`, still throws the raw database error (PG `23505` / SQLite `UNIQUE constraint failed`). So does running SQL directly.
- When one write violates several constraints at once, the database reports only one, and the two backends pick differently. For example, inserting the same record twice reports the primary key on PG and the unique field on SQLite.

### Handing over a unique value

A handover is when records pass the same unique value between them: renaming a record and creating a new one with the old name, renaming several records in a chain, or swapping the values of two records. Switching branches, merging, undo and redo, importing and restoring commits, and pulling all write the record that gives up a value before the one that takes it, so the batch goes in as long as the final state has no duplicates. For a swap, that one unique index is dropped and then rebuilt from its original definition in the same transaction. If a composite foreign key references the index, it cannot be dropped, so one of the records takes a temporary value first and then its final value. The exceptions are:

- **A swap on an index that a composite foreign key references, when a temporary value cannot be used:** nothing in the batch is written, and `AiaoRxUniqueHandoverError` is thrown with the table, index and records in its message. This happens when:
  - none of the columns can take a temporary value, for example they are all enum or boolean columns, or a CHECK rejects temporary values;
  - the column that could take one is also in another referenced unique index, and the values on that index do not change this time;
  - one of the records in the swap is being deleted;
  - the foreign key references the same table, for example departments that store their parent by code;
  - another record that follows them breaks one of its own constraints, for example a CHECK on the child that rejects the temporary value;
  - the same batch also attaches a child to a value that changed hands, and it is not clear whether the child should follow its old parent or belong to the record that took over the value. It is clear for changes made one after another on this device. It may not be after a pull or an undo, when several steps are undone or redone at once, or in a merge when the current branch has changed since the fork;
  - on PGlite, other records still reference the old values with `onUpdate: RESTRICT`. SQLite does not have this case.
- **A real duplicate:** nothing in the batch is written. An ordinary unique index throws `AiaoRxUniqueViolationError`. An index declared with an expression, a generated column, `method` or `dialects` throws `AiaoRxUniqueHandoverError`, with the original database error in `cause`. Change the duplicated value and the batch goes in.
- **Writes in the right order would still move other records:** this is not a swap, but some records change a referenced value, and the database's cascades attach other records to the wrong parent or delete them. After writing, the result is checked, and if it is wrong the batch is undone and written again another way. That does not help when the foreign key references its own table, or when the value to take over still belongs to a record that can only be deleted after its children leave. In those cases nothing in the batch is written and `AiaoRxUniqueHandoverError` is thrown. An example is a department that changes its code and gives the old code to its parent. Work around it the same way as the first exception. When records are renamed in a chain and it is not clear which parent a newly attached child belongs to, there is no error and the child follows its old parent. Make such a change in two steps: hand over the values first, then attach the child.
- **`saveMany()`:** it only changes the order and never drops an index. Swapping values in one batch, or deleting a record and reusing its name in the same batch, still throws `AiaoRxUniqueViolationError`. To reuse a deleted name, save in two steps. To swap, save one record with a temporary value first, then save the final values.

If records reference them with `onUpdate: RESTRICT`, clear those references or point them somewhere else first, and set them back after the batch has gone in. The error names the foreign key.

To get around the other cases of the first one, change all the records involved to temporary values and save them. Switch, merge or push at that point, and set the final values only after that has gone through. If you push, wait until the other devices have pulled the temporary values before you push the final ones. Setting the final values before you switch does not help: replay only looks at how each record ends up, so the step in between does not count. If a pull already fails, set and push the temporary values on the device that made the changes, pull them, then set the final values. If you swap values on a branch, merge it back and then push, the server reports `23505`. Push temporary values first in that case too.

When you switch branches, both branches also have to end up with the final values. If you change only one of them, the values on the two branches are still swapped and the next switch fails again. Do this in order:

1. On the current branch, change all the records involved to temporary values, then switch to the other branch. If you want to merge, merge now.
2. Set the final values there. If you did not merge, save temporary values for these records first.
3. Switch back and set the final values here too. If you skip this step, a later merge carries the temporary values over.

If the two branches need to keep different values, create another branch and change these records to temporary values on it. From then on, switch to that branch first, then to the one you want.

Version 0.0.32 has more exceptions: swaps on an index that a composite foreign key references, and swaps and some rename chains on an index declared with an expression, a generated column, `method` or `dialects`, all throw `AiaoRxUniqueHandoverError`. After you upgrade to 0.0.33, try again and they go in. The data does not need to change.

If importing commits fails this way, setting temporary values on the importing device does not help. See [Commits that swap unique values cannot be imported](../plugins/rx-plugin-working-tree/README.md#commits-that-swap-unique-values-cannot-be-imported).

## Range exclusion

"Equality columns + range dimensions": two rows exclude each other when all equality columns are equal and the ranges intersect in **every dimension**. This fits invariants such as "the effective periods of occurrences on the same line must not overlap":

```ts
@Entity({
  name: 'LineOccurrence',
  properties: [
    { name: 'lineId', type: PropertyType.uuid },
    { name: 'effectiveFrom', type: PropertyType.date, nullable: true },
    { name: 'effectiveTo', type: PropertyType.date, nullable: true },
    { name: 'unitFrom', type: PropertyType.integer, nullable: true },
    { name: 'unitTo', type: PropertyType.integer, nullable: true }
  ],
  exclusions: [
    {
      name: 'occurrence_no_overlap',
      equal: ['lineId'],
      ranges: [
        { from: 'effectiveFrom', to: 'effectiveTo', bounds: '[)' }, // left-closed, right-open: an end touching the next start does not overlap
        { from: 'unitFrom', to: 'unitTo', bounds: '[]' } // both closed: adjacent 136 and 137 do not overlap
      ]
    }
  ]
})
export class LineOccurrence extends EntityBase {}
```

- Range dimensions only accept `date` / `integer` / `bigint` columns, and `bounds` can only be `'[)'` or `'[]'`. A NULL endpoint means that side is unbounded.
- On a `bigint` `'[]'` dimension, the upper endpoint can take the maximum value `9223372036854775807n`. On PGlite this is the same as being unbounded above, so on violation `ranges` reports `null` for that end, while the SQLite family reports the original value.
- An inverted range whose start is after its end counts as an empty range and never conflicts with any row. To reject inverted ranges, add a CHECK `from <= to`.
- Equality columns can be the entity's own properties or relation foreign keys (for example `parentId`). Rows with any equality column NULL do not participate in conflicts.
- A violation throws `AiaoRxExclusionViolationError`. `ranges` gives, per dimension, the ranges of the row being written (`incoming`) and of the existing conflicting row (`existing`).
- Checks run per row, immediately. Within a single `saveMany` / `mutations`, an undo / redo, or a branch switch, entities with range exclusions execute in "delete → update → insert" order, so "closing the old row + opening a new row" can be saved and replayed together. Two rows that **swap** ranges must pass through an overlap in any order and are still rejected; write through an intermediate value in two steps.
- On PGlite this becomes `EXCLUDE USING gist`, and the adapter loads the `btree_gist` extension automatically. The Electron PGlite is created by the main process, so load `@electric-sql/pglite/contrib/btree_gist` in `createRuntime`; use `pgliteServerExtensionRequirementsOf(entities)` to decide whether it is needed.
- On SQLite this becomes two triggers, one for insert and one for update, that look up the rows of the same group by the equality columns. When the data is large, declare a plain index on the equality columns as well.

## Existing tables and constraint drift

Constraint names are generated deterministically from the metadata: a prefix (`ck_` / `uq_` / `ex_`) + the table name + your `name` + an 8-character hash of the definition. `name` must start with a lowercase letter and contain only lowercase letters, digits, and underscores, and the whole constraint name must not exceed 63 bytes. For an entity that declares constraints, the table name may also contain only letters, digits, and underscores: the constraint name must appear verbatim in violation messages, and spaces, colons, or quotes would truncate it.

`connect()` compares the constraints actually present in the database against the declarations. **On an existing table, a missing declared constraint or an extra undeclared constraint both throw `AiaoRxConstraintDriftError`**, listing the missing and extra constraint names. The framework does not add them for you, because old data might already violate the new constraint. Add them in `migrations` (migrations run before the comparison), then call `connect()` again. Changing only the rule while keeping `name` also changes the name and is treated as drift in the same way. Columns that do not match throw `AiaoRxColumnDriftError` instead; see [Schema migrations](../migration/schema.md#when-a-tables-columns-do-not-match-its-entity).

The SQLite host version must be 3.47.0 or later (the trigger messages for range exclusions must carry the conflicting range). When any storage constraint is declared and the host version is lower, `connect()` fails and names the actual version. Applications that declare none are unaffected.

### Upgrade: renamed exclusions with a `bigint` `'[]'` range dimension

For an exclusion with a `bigint` range dimension and `bounds: '[]'`, the PG expression now treats an upper endpoint equal to `9223372036854775807n` as unbounded above. Previously such a valid row could not be written on PGlite even with no competing rows, because range normalization added one to the upper bound and threw `22003 bigint out of range`. The expression takes part in the constraint name hash, so **exclusions containing such a range dimension are renamed**; exclusions over `date`, `integer`, and `bigint` `'[)'` dimensions keep their names.

After the upgrade, existing databases (including ones restored from old archives) throw `AiaoRxConstraintDriftError` on `connect()`: `extra` holds the old name and `missing` the new one. In `migrations`, drop the old constraint and rebuild it under the new name (migrations run before the drift comparison). Replace `LEGACY` in the examples with the old constraint name from the drift error's `extra`; on the SQLite family, `extra` holds trigger names, so strip the `_i` / `_u` suffix to get the constraint name.

PGlite:

```typescript
import {
  compileExclusionConstraint,
  exclusionRangeExpressionPG,
  getEntityMetadata,
  type MigrationType
} from '@aiao/rx';

const LEGACY = 'ex_SerialLedger_serial_no_overlap_<old hash>'; // from the drift error's extra

export const rebuildSerialExclusion: MigrationType = {
  name: '20261110-rebuild-serial-exclusion',
  async up(executor) {
    const metadata = getEntityMetadata(SerialLedger);
    const { name, equal, ranges } = compileExclusionConstraint(
      metadata,
      metadata.exclusionMap.get('serial_no_overlap')!
    );
    const elements = [
      ...equal.map(({ column }) => `"${column}" WITH =`),
      ...ranges.map(range => `${exclusionRangeExpressionPG(range)} WITH &&`)
    ].join(', ');
    const table = executor.tableRef(SerialLedger);
    await executor.query(`ALTER TABLE ${table} DROP CONSTRAINT "${LEGACY}"`);
    await executor.query(`ALTER TABLE ${table} ADD CONSTRAINT "${name}" EXCLUDE USING gist (${elements})`);
  },
  async down() {}
};
```

Do not use `RENAME CONSTRAINT` instead: the name matches and the drift check passes, but the old expression that overflows stays. Rows with `to = maximum value` could never be written under the old constraint anyway, so validating the existing data during the rebuild does not fail.

SQLite family (SQLite has no dynamic SQL, so the `_i` and `_u` triggers each fetch their original text, replace the constraint name, and rebuild):

```typescript
import { compileExclusionConstraint, exclusionTriggerNames, getEntityMetadata, type MigrationType } from '@aiao/rx';

const LEGACY = 'ex_SerialLedger_serial_no_overlap_<old hash>'; // from the drift error's extra, with the _i / _u suffix stripped

export const renameSerialExclusionTriggers: MigrationType = {
  name: '20261110-rename-serial-exclusion-triggers',
  async up(executor) {
    const metadata = getEntityMetadata(SerialLedger);
    const { name } = compileExclusionConstraint(metadata, metadata.exclusionMap.get('serial_no_overlap')!);
    for (const trigger of exclusionTriggerNames(LEGACY)) {
      const { rows } = await executor.query(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`, [
        trigger
      ]);
      await executor.query(`DROP TRIGGER "${trigger}"`);
      await executor.query(String(rows[0][0]).replaceAll(LEGACY, name));
    }
  },
  async down() {}
};
```

Do this once for each exclusion that contains a `bigint` `'[]'` range dimension. After the rebuild, call `connect()` again; the same migration does not run twice.
