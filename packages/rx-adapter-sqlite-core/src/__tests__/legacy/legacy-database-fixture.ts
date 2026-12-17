/**
 * 「降级成旧库」测试夹具：把新代码建好的库改写成 `rx` 改名之前（0.0.28 的 7、0.0.29 的 9 / 开发分支 8）的形状。
 *
 * @remarks
 * 两种产物：
 * - **旧库**：读出源库全部建表文本与行，按旧名映射改写（系统表物理名、索引名、触发器正文、迁移表行名），
 *   在另一个空库里重放并拷贝数据，再补上旧水位行。只用文本替换与重放，不用 `ALTER TABLE RENAME`——
 *   被测的升级恰恰用它，拿同一种手段造输入就成了自己验证自己。
 * - **旧归档**：把新代码写的备份归档逐条目改写成旧格式（`format` 与 manifest 版本段键用旧值，结构与行条目用旧名），
 *   重新编码出摘要正确的归档。
 *
 * 旧名的换算全部取自 `system/legacy-system-names.ts` 的反向函数；本文件只多两个归档格式的旧值，是 0.0.28 归档的输入，
 * 本文件因此登记在旧名账本的旧库夹具里。不 import vitest：它随共享套件进 `testing` 入口。
 */
import {
  AiaoRxBackupArchiveReader,
  AiaoRxBackupArchiveWriter,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  type AiaoRxBackupEntryHeader,
  type AiaoRxBackupManifest
} from '@aiao/rx';
import {
  parseSqliteRowsEntryPath,
  SQLITE_BACKUP_SCHEMA_ENTRY,
  type SqliteBackupObject,
  type SqliteBackupSchema,
  type SqliteBackupTable
} from '../../backup/sqlite-backup-sql.js';
import { FTS_BIGRAM_SQL_FUNCTION } from '../../fts5/cjk-bigram.js';
import type { SQLiteCompatibleType, SqliteResult } from '../../sqlite-core.interface.js';
import { quote_sql_identifier } from '../../sqlite-core.utils.js';
import {
  LEGACY_MIGRATION_TABLE,
  legacyIndexName,
  legacyMigrationRowName,
  legacySchemaSql,
  legacySystemSchemaWatermark,
  legacySystemTableName,
  renameIndexSql
} from '../../system/legacy-system-names.js';

/** 0.0.28 写的归档格式标识；核心读两种（`backup-manifest.ts`）。 */
const LEGACY_BACKUP_FORMAT = 'rxdb-backup';

/** 0.0.28 归档 manifest 里版本段的键。 */
const LEGACY_BACKUP_VERSION_SECTION_KEY = 'rxdb';

/** 夹具只需要执行 SQL 的能力：裸客户端满足。 */
export interface LegacyFixtureSqlRunner {
  execute(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult>;
}

/** 库里一个有建表文本的用户对象。 */
interface SnapshotObject {
  readonly type: string;
  readonly name: string;
  readonly table: string;
  readonly sql: string;
}

/** 一张表的全部行（`SELECT *` 的列与行）。 */
interface SnapshotRows {
  readonly columns: readonly string[];
  readonly rows: readonly SQLiteCompatibleType[][];
}

/** 一个库的用户对象、行与自增序号。 */
export interface DatabaseSnapshot {
  readonly objects: readonly SnapshotObject[];
  readonly rows: ReadonlyMap<string, SnapshotRows>;
  readonly sequences: readonly (readonly [string, SQLiteCompatibleType])[];
}

/** 降级的选项。 */
export interface LegacyReplayOptions {
  /** 旧库停在的系统 schema 版本：0.0.28 是 7，0.0.29 是 9，开发分支上还有 8。 */
  readonly systemSchemaVersion: number;
  /** 重放完之后在同一个事务里追加执行的旧库专有语句（例如按旧函数名调用 bigram 的 FTS 触发器、注入故障的触发器）。 */
  readonly extraSql?: readonly string[];
}

const resultRows = (result: SqliteResult): SQLiteCompatibleType[][] => result.results.flatMap(item => item.rows);

const textOf = (value: SQLiteCompatibleType): string => {
  if (typeof value !== 'string') throw new Error(`Expected text from sqlite_master, got ${String(value)}`);
  return value;
};

/**
 * 读出一个库的全部用户对象、行与自增序号。
 *
 * @param client - 指向源库的裸连接
 * @returns 快照
 */
export const snapshotDatabase = async (client: LegacyFixtureSqlRunner): Promise<DatabaseSnapshot> => {
  const objects = resultRows(
    await client.execute(
      `SELECT type, name, tbl_name, sql FROM sqlite_master
       WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND sql IS NOT NULL ORDER BY rowid`
    )
  ).map(([type, name, table, sql]) => ({
    type: textOf(type),
    name: textOf(name),
    table: textOf(table),
    sql: textOf(sql)
  }));
  const rows = new Map<string, SnapshotRows>();
  for (const object of objects) {
    if (object.type !== 'table') continue;
    const [first] = (await client.execute(`SELECT * FROM ${quote_sql_identifier(object.name)}`)).results;
    rows.set(object.name, { columns: first?.columns ?? [], rows: first?.rows ?? [] });
  }
  const hasSequence = resultRows(
    await client.execute(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`)
  );
  const sequences =
    hasSequence.length === 0 ?
      []
    : resultRows(await client.execute('SELECT name, seq FROM sqlite_sequence')).map(
        ([name, seq]) => [textOf(name), seq] as const
      );
  return { objects, rows, sequences };
};

/** 现名表的旧名；不是系统表的原样。 */
const legacyTable = (name: string): string => legacySystemTableName(name) ?? name;

/**
 * 迁移表里一行的旧名：系统 schema 水位换成指定的旧版本，其余行名族换回旧前缀。
 *
 * @param name - 现名库里的行名
 * @param systemSchemaVersion - 旧库停在的系统 schema 版本
 * @returns 旧行名
 */
const legacyRowName = (name: string, systemSchemaVersion: number): string =>
  name.startsWith(RX_SYSTEM_SCHEMA_WATERMARK_PREFIX) ?
    legacySystemSchemaWatermark(systemSchemaVersion)
  : legacyMigrationRowName(name);

/**
 * 一张表的行改写成旧库的样子：只有迁移表的 `name` 列要换。
 *
 * @param table - 现名表
 * @param data - 行
 * @param systemSchemaVersion - 旧库停在的系统 schema 版本
 * @returns 旧库里的行
 */
const legacyRows = (table: string, data: SnapshotRows, systemSchemaVersion: number): SQLiteCompatibleType[][] => {
  if (legacyTable(table) !== LEGACY_MIGRATION_TABLE) return data.rows.map(row => [...row]);
  const nameIndex = data.columns.indexOf('name');
  return data.rows.map(row =>
    row.map((value, index) => (index === nameIndex ? legacyRowName(textOf(value), systemSchemaVersion) : value))
  );
};

/** 一个对象改写成旧名后的建表文本。 */
const legacyObjectSql = (object: SnapshotObject): string => {
  const sql = legacySchemaSql(object.sql, FTS_BIGRAM_SQL_FUNCTION);
  return object.type === 'index' ? renameIndexSql(sql, legacyIndexName(object.name, object.table)) : sql;
};

const insertRows = async (target: LegacyFixtureSqlRunner, table: string, data: SnapshotRows, version: number) => {
  const columns = data.columns.map(quote_sql_identifier).join(', ');
  const placeholders = data.columns.map(() => '?').join(', ');
  for (const row of legacyRows(table, data, version)) {
    await target.execute(
      `INSERT INTO ${quote_sql_identifier(legacyTable(table))} (${columns}) VALUES (${placeholders})`,
      row
    );
  }
};

const replayObjects = async (
  target: LegacyFixtureSqlRunner,
  snapshot: DatabaseSnapshot,
  objects: readonly SnapshotObject[],
  options: LegacyReplayOptions
): Promise<void> => {
  const tables = objects.filter(object => object.type === 'table');
  for (const table of tables) {
    if (/^CREATE\s+VIRTUAL\s+TABLE/i.test(table.sql)) {
      throw new Error(`降级夹具不重放虚表：${table.name}`);
    }
    await target.execute(legacyObjectSql(table));
  }
  for (const table of tables) {
    const data = snapshot.rows.get(table.name);
    if (data) await insertRows(target, table.name, data, options.systemSchemaVersion);
  }
  for (const [name, seq] of snapshot.sequences) {
    await target.execute('DELETE FROM sqlite_sequence WHERE name = ?', [legacyTable(name)]);
    await target.execute('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', [legacyTable(name), seq]);
  }
  // 索引在行之后建，触发器最后建：先建触发器的话拷贝行会再触发一遍变更日志
  for (const object of objects.filter(item => item.type === 'index')) await target.execute(legacyObjectSql(object));
  for (const object of objects.filter(item => item.type === 'trigger' || item.type === 'view')) {
    await target.execute(legacyObjectSql(object));
  }
  for (const sql of options.extraSql ?? []) await target.execute(sql);
};

/**
 * 把快照按旧名重放进一个空库：得到一个改名之前形状的库。
 *
 * @param target - 指向目标库的裸连接；目标里已有的对象（引擎每条连接自动建的）原样保留、不重放
 * @param snapshot - {@link snapshotDatabase} 读出的源库
 * @param options - 旧库停在的版本与追加语句
 */
export const replayAsLegacyDatabase = async (
  target: LegacyFixtureSqlRunner,
  snapshot: DatabaseSnapshot,
  options: LegacyReplayOptions
): Promise<void> => {
  const existing = new Set(
    resultRows(await target.execute('SELECT name FROM sqlite_master')).map(row => textOf(row[0]))
  );
  const objects = snapshot.objects.filter(object => !existing.has(object.name));
  await target.execute('BEGIN;');
  try {
    await target.execute('PRAGMA defer_foreign_keys = ON;');
    await replayObjects(target, snapshot, objects, options);
    await target.execute('COMMIT;');
  } catch (error) {
    await target.execute('ROLLBACK;').catch(() => undefined);
    throw error;
  }
};

// ─── 旧归档 ──────────────────────────────────────────────────────────────────

/** SQL 字符串字面量（`'…'`，内部单引号写两遍）。 */
const SQL_STRING_LITERAL = /'((?:[^']|'')*)'/g;

/** 0.0.28 形状的 manifest：旧格式标识、旧版本段键、旧系统 schema 版本。 */
const legacyManifest = (manifest: AiaoRxBackupManifest, systemSchemaVersion: number): AiaoRxBackupManifest => {
  const { rx, ...rest } = manifest;
  return {
    ...rest,
    format: LEGACY_BACKUP_FORMAT,
    [LEGACY_BACKUP_VERSION_SECTION_KEY]: { ...rx, systemSchemaVersion }
  } as unknown as AiaoRxBackupManifest;
};

const legacyBackupTable = (table: SqliteBackupTable): SqliteBackupTable => ({
  ...table,
  name: legacyTable(table.name),
  sql: legacySchemaSql(table.sql, FTS_BIGRAM_SQL_FUNCTION)
});

const legacyBackupObject = (object: SqliteBackupObject): SqliteBackupObject => {
  const name = object.type === 'index' ? legacyIndexName(object.name, object.tblName) : object.name;
  return {
    ...object,
    name,
    tblName: legacyTable(object.tblName),
    sql: legacyObjectSql({ type: object.type, name: object.name, table: object.tblName, sql: object.sql })
  };
};

const legacyBackupSchema = (schema: SqliteBackupSchema): SqliteBackupSchema => ({
  ...schema,
  tables: schema.tables.map(legacyBackupTable),
  objects: schema.objects.map(legacyBackupObject),
  sequences: schema.sequences.map(sequence => ({ ...sequence, name: legacyTable(sequence.name) }))
});

/** 迁移表行条目里的字符串字面量换成旧行名。 */
const legacyMigrationRowsText = (text: string, systemSchemaVersion: number): string =>
  text.replace(SQL_STRING_LITERAL, (_literal, body: string) => {
    const value = body.replaceAll("''", "'");
    const legacy = legacyRowName(value, systemSchemaVersion);
    return `'${legacy.replaceAll("'", "''")}'`;
  });

/** 归档条目改写成旧名：结构条目整份换、迁移表的行条目换行名，其余原样。 */
const legacyEntryBytes = (
  path: string,
  bytes: Uint8Array,
  state: { schema?: SqliteBackupSchema },
  systemSchemaVersion: number
): Uint8Array => {
  if (path === SQLITE_BACKUP_SCHEMA_ENTRY) {
    const schema = JSON.parse(new TextDecoder().decode(bytes)) as SqliteBackupSchema;
    state.schema = schema;
    return new TextEncoder().encode(JSON.stringify(legacyBackupSchema(schema)));
  }
  const at = parseSqliteRowsEntryPath(path);
  const table = at === null ? undefined : state.schema?.tables[at.table];
  if (!table || legacyTable(table.name) !== LEGACY_MIGRATION_TABLE) return bytes;
  return new TextEncoder().encode(legacyMigrationRowsText(new TextDecoder().decode(bytes), systemSchemaVersion));
};

const concatBytes = (chunks: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

/**
 * 把新代码写的 SQLite 备份归档改写成改名之前客户端写的样子，重新编码（摘要随之重算）。
 *
 * @param archive - 新代码 `backup()` 的产物
 * @param systemSchemaVersion - 旧归档声明的系统 schema 版本（0.0.28 是 7）
 * @returns 旧归档的字节
 */
export const legacyBackupArchive = async (archive: Uint8Array, systemSchemaVersion: number): Promise<Uint8Array> => {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(archive);
      controller.close();
    }
  });
  const reader = new AiaoRxBackupArchiveReader(source.getReader());
  const chunks: Uint8Array[] = [];
  const writer = new AiaoRxBackupArchiveWriter(
    new WritableStream<Uint8Array>({
      write(chunk) {
        chunks.push(chunk.slice());
      }
    }).getWriter()
  );
  await writer.writeManifest(legacyManifest(await reader.readManifest(), systemSchemaVersion));
  const state: { schema?: SqliteBackupSchema } = {};
  let entry: { header: AiaoRxBackupEntryHeader; parts: Uint8Array[] } | undefined;
  const flush = async (): Promise<void> => {
    if (!entry) return;
    const bytes = legacyEntryBytes(entry.header.path, concatBytes(entry.parts), state, systemSchemaVersion);
    await writer.beginEntry({ ...entry.header, size: bytes.byteLength });
    if (bytes.byteLength > 0) await writer.writeData(bytes);
    entry = undefined;
  };
  for (;;) {
    const item = await reader.next();
    if (item.type === 'data') {
      entry?.parts.push(item.bytes.slice());
      continue;
    }
    await flush();
    if (item.type === 'end') break;
    entry = { header: item.header, parts: [] };
  }
  await writer.finish();
  return concatBytes(chunks);
};
