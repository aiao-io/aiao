/**
 * @fileoverview 引导收尾重建变更触发器之前，要先删掉的是哪些。
 *
 * 在真实 SQLite 上跑；整条 `connect()` 的行为见 `rx-adapter-electron` 的 `change-triggers-after-migration.spec.ts`。
 */
import {
  AiaoRxChange,
  compileExclusionConstraint,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  WorktreeTableSet
} from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../__tests__/fixtures/real-sqlite.js';
import { buildFtsTriggersSql } from '../fts5/build-fts-triggers.js';
import { get_table_name_by_entity_type } from '../table-name-resolver.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { exclusion_trigger_sql } from './exclusion_trigger_sql.js';
import { find_change_triggers } from './find-change-triggers.js';
import { generate_table_trigger_sql } from './trigger_sql.js';

@Entity({
  name: 'Booking',
  namespace: 'triggers',
  properties: [
    { name: 'room', type: PropertyType.string },
    { name: 'from', type: PropertyType.integer },
    { name: 'to', type: PropertyType.integer }
  ],
  exclusions: [{ name: 'no_overlap', equal: ['room'], ranges: [{ from: 'from', to: 'to', bounds: '[)' }] }]
})
class Booking extends EntityBase {}

const metadata = getEntityMetadata(Booking);
const TABLE = 'triggers$Booking';
const CHANGE_TRIGGERS = ['insert', 'update', 'delete'].map(event => `${TABLE}_${event}`);

describe('find_change_triggers', () => {
  let db: RealSqliteDatabase;
  let statements: number;
  let executor: SqlExecutor;

  beforeEach(async () => {
    db = await createRealSqliteDatabase();
    statements = 0;
    executor = {
      execute: async (sql, bindings) => {
        statements += 1;
        return { sql, rowsAffected: 0, elapsed: 0, results: [{ columns: [], rows: db.all(sql, bindings) as never }] };
      }
    };
    const changes = get_table_name_by_entity_type(AiaoRxChange, WorktreeTableSet.MAIN);
    db.exec(
      `CREATE TABLE "${changes}" (type, namespace, entity, branchId, tableSetSuffix, transactionId, entityId, inversePatch, patch)`
    );
    db.exec(`CREATE TABLE "${TABLE}" ("id", "createdAt", "updatedAt", "createdBy", "updatedBy", "room", "from", "to")`);
    db.exec(generate_table_trigger_sql(metadata, { branchId: 'main', tableSet: WorktreeTableSet.MAIN }));
  });
  afterEach(() => db.close());

  const find = async (...tables: string[]) => (await find_change_triggers(executor, tables)).sort();

  it('按触发器挂在哪张表上找：表改名之后仍找得到，几张表也只查一次', async () => {
    expect(await find(TABLE)).toEqual([...CHANGE_TRIGGERS].sort());

    db.exec(`ALTER TABLE "${TABLE}" RENAME TO "triggers$Reservation"`);

    expect(await find('triggers$Reservation', 'triggers$Missing')).toEqual([...CHANGE_TRIGGERS].sort());
    expect(await find(TABLE)).toEqual([]);
    expect(statements).toBe(3);
  });

  it('区间排他、全文检索与应用自己的触发器都不算', async () => {
    const [exclusion] = metadata.exclusionMap.values();
    db.exec(exclusion_trigger_sql(metadata, compileExclusionConstraint(metadata, exclusion), WorktreeTableSet.MAIN));
    db.exec(buildFtsTriggersSql(TABLE, [{ name: 'room', isArray: false }]));
    db.exec('CREATE TABLE "audit" (note)');
    db.exec(
      `CREATE TRIGGER "audit_insert" AFTER INSERT ON "${TABLE}" BEGIN INSERT INTO "audit" VALUES ('rx$rx_change'); END`
    );

    expect(db.all(`SELECT count(*) FROM sqlite_master WHERE type = 'trigger'`)).toEqual([[9]]);
    expect(await find(TABLE)).toEqual([...CHANGE_TRIGGERS].sort());
  });
});
