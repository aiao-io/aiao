/**
 * @fileoverview 旧名系统表改名时，把 PostgreSQL **不会**跟着表名走的派生对象一起改到现名。
 *
 * @remarks
 * `ALTER TABLE … RENAME` 只改表名本身：主键 `<表>_pkey`、`serial` 序列 `<表>_<列>_seq`、PostgreSQL 18 的具名非空约束
 * `<表>_<列>_not_null`、外键 `rxdb.rxdb_X_<列>_fk`、索引 `idx_rxdb_…` 全都停在旧名。留着不改的后果不只是名字难看：
 * `reconcileEntityIndexes` 每次连接按现名 `CREATE INDEX IF NOT EXISTS`，名字对不上就再建一份重复索引；
 * `setval('rx.rx_change_id_seq')` 找不到对象。
 *
 * 名字分两类改：PostgreSQL 自己起的（主键、序列、非空约束）按它的取名算法用现名重算；我们拼的（外键、索引）按
 * `legacy_system_names.ts` 的规则换段，截短过的索引按登记表。全部按目录枚举，不按实体元数据：没装某个插件的进程
 * 也要把那个插件的表改对，否则装上插件之后按现名补建出一套重复对象。
 */
import type { PGliteQueryable } from '../backup/pglite-backup-compat.js';
import { AiaoRxAdapterPGliteError, quoteIdentifier } from '../pglite.utils.js';
import { makePostgresObjectName, toCurrentIndexName, toCurrentSystemName } from './legacy_system_names.js';

interface ConstraintRow {
  readonly name: string;
  readonly type: string;
  readonly column: string | null;
}

interface NamedRow {
  readonly name: string;
}

interface OwnedSequenceRow {
  readonly name: string;
  readonly column: string;
}

const qualified = (schema: string, name: string): string => `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`;

/**
 * 约束在现名表上该叫什么。
 *
 * @param table - 现名表名
 * @param row - 目录里的一条约束
 * @returns 现名
 * @throws {@link AiaoRxAdapterPGliteError} 非空约束在目录里查不到所属列（目录损坏，不猜）
 */
const currentConstraintName = (table: string, row: ConstraintRow): string => {
  if (row.type === 'p') return makePostgresObjectName(table, null, 'pkey');
  if (row.type !== 'n') return toCurrentSystemName(row.name);
  if (row.column === null) {
    throw new AiaoRxAdapterPGliteError(`非空约束 ${row.name} 在目录里查不到所属列，无法按现名重算它的名字`);
  }
  return makePostgresObjectName(table, row.column, 'not_null');
};

/** 改表上的约束；主键约束改名时 PostgreSQL 连带改它背后的索引。 */
const renameConstraints = async (tx: PGliteQueryable, relation: string, table: string): Promise<void> => {
  const result = await tx.query<ConstraintRow>(
    `SELECT con.conname AS "name", con.contype::text AS "type", a.attname::text AS "column"
     FROM pg_catalog.pg_constraint AS con
     LEFT JOIN pg_catalog.pg_attribute AS a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
     WHERE con.conrelid = $1::regclass
     ORDER BY con.conname`,
    [relation]
  );
  for (const row of result.rows) {
    const current = currentConstraintName(table, row);
    if (current === row.name) continue;
    await tx.query(
      `ALTER TABLE ${relation} RENAME CONSTRAINT ${quoteIdentifier(row.name)} TO ${quoteIdentifier(current)}`
    );
  }
};

/** 改表上不归约束管的索引（主键、唯一约束、排他约束背后的索引随约束改名）。 */
const renameStandaloneIndexes = async (tx: PGliteQueryable, schema: string, relation: string): Promise<void> => {
  const result = await tx.query<NamedRow>(
    `SELECT ic.relname AS "name"
     FROM pg_catalog.pg_index AS i
     JOIN pg_catalog.pg_class AS ic ON ic.oid = i.indexrelid
     WHERE i.indrelid = $1::regclass
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_constraint AS con
         WHERE con.conindid = i.indexrelid AND con.conrelid = i.indrelid AND con.contype IN ('p', 'u', 'x')
       )
     ORDER BY ic.relname`,
    [relation]
  );
  for (const { name } of result.rows) {
    const current = toCurrentIndexName(name);
    if (current === name) continue;
    await tx.query(`ALTER INDEX ${qualified(schema, name)} RENAME TO ${quoteIdentifier(current)}`);
  }
};

/** 改表上各列拥有的序列（`serial` / 标识列）；改名不影响列默认值，后者按对象 id 引用序列。 */
const renameOwnedSequences = async (
  tx: PGliteQueryable,
  schema: string,
  relation: string,
  table: string
): Promise<void> => {
  const result = await tx.query<OwnedSequenceRow>(
    `SELECT s.relname AS "name", a.attname::text AS "column"
     FROM pg_catalog.pg_depend AS d
     JOIN pg_catalog.pg_class AS s ON s.oid = d.objid AND s.relkind = 'S'
     JOIN pg_catalog.pg_attribute AS a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
     WHERE d.classid = 'pg_catalog.pg_class'::regclass
       AND d.refobjid = $1::regclass
       AND d.deptype IN ('a', 'i')
     ORDER BY s.relname`,
    [relation]
  );
  for (const row of result.rows) {
    const current = makePostgresObjectName(table, row.column, 'seq');
    if (current === row.name) continue;
    await tx.query(`ALTER SEQUENCE ${qualified(schema, row.name)} RENAME TO ${quoteIdentifier(current)}`);
  }
};

/**
 * 把一张已经改成现名的表上残留的旧名派生对象改到现名：约束、索引、序列。
 *
 * @param tx - 升级所在的事务
 * @param schema - 表所在的 schema
 * @param table - 表的现名
 *
 * @remarks
 * 幂等：已经是现名的对象一律跳过。调用方必须先确认目标名字没被别的对象占着——升级时现名 schema 是刚由旧 schema 改名得来的，
 * 里面只有旧对象，不会撞名。
 */
export const renameDerivedObjects = async (tx: PGliteQueryable, schema: string, table: string): Promise<void> => {
  const relation = qualified(schema, table);
  await renameConstraints(tx, relation, table);
  await renameStandaloneIndexes(tx, schema, relation);
  await renameOwnedSequences(tx, schema, relation, table);
};

/**
 * 表改名，连同它的派生对象。
 *
 * @param tx - 升级所在的事务
 * @param schema - 表所在的 schema
 * @param legacyTable - 旧表名
 * @param currentTable - 现名
 */
export const renameTableAndDerivedObjects = async (
  tx: PGliteQueryable,
  schema: string,
  legacyTable: string,
  currentTable: string
): Promise<void> => {
  await tx.query(`ALTER TABLE ${qualified(schema, legacyTable)} RENAME TO ${quoteIdentifier(currentTable)}`);
  await renameDerivedObjects(tx, schema, currentTable);
};
