import type { SQLiteCompatibleType, SqliteData, SqliteResult } from '@aiao/rx-adapter-sqlite-core';
import { AiaoRxAdapterSqliteError } from '@aiao/rx-adapter-sqlite-core';
import {
  SQLITE_ALTER_TABLE,
  SQLITE_ANALYZE,
  SQLITE_BUSY,
  SQLITE_CREATE_INDEX,
  SQLITE_CREATE_TABLE,
  SQLITE_CREATE_TEMP_INDEX,
  SQLITE_CREATE_TEMP_TABLE,
  SQLITE_CREATE_TEMP_TRIGGER,
  SQLITE_CREATE_TEMP_VIEW,
  SQLITE_CREATE_TRIGGER,
  SQLITE_CREATE_VIEW,
  SQLITE_CREATE_VTABLE,
  SQLITE_DELETE,
  SQLITE_DROP_INDEX,
  SQLITE_DROP_TABLE,
  SQLITE_DROP_TEMP_INDEX,
  SQLITE_DROP_TEMP_TABLE,
  SQLITE_DROP_TEMP_TRIGGER,
  SQLITE_DROP_TEMP_VIEW,
  SQLITE_DROP_TRIGGER,
  SQLITE_DROP_VIEW,
  SQLITE_DROP_VTABLE,
  SQLITE_INSERT,
  SQLITE_OK,
  SQLITE_REINDEX,
  SQLITE_ROW,
  SQLITE_UPDATE
} from 'wa-sqlite';
import type { SQLiteAPI } from './wa-sqlite.interface.js';

const MUTATION_ACTION_CODES = new Set<number>([SQLITE_DELETE, SQLITE_INSERT, SQLITE_UPDATE]);
const SCHEMA_ACTION_CODES = new Set<number>([
  SQLITE_CREATE_INDEX,
  SQLITE_CREATE_TABLE,
  SQLITE_CREATE_TEMP_INDEX,
  SQLITE_CREATE_TEMP_TABLE,
  SQLITE_CREATE_TEMP_TRIGGER,
  SQLITE_CREATE_TEMP_VIEW,
  SQLITE_CREATE_TRIGGER,
  SQLITE_CREATE_VIEW,
  SQLITE_DROP_INDEX,
  SQLITE_DROP_TABLE,
  SQLITE_DROP_TEMP_INDEX,
  SQLITE_DROP_TEMP_TABLE,
  SQLITE_DROP_TEMP_TRIGGER,
  SQLITE_DROP_TEMP_VIEW,
  SQLITE_DROP_TRIGGER,
  SQLITE_DROP_VIEW,
  SQLITE_ALTER_TABLE,
  SQLITE_REINDEX,
  SQLITE_ANALYZE,
  SQLITE_CREATE_VTABLE,
  SQLITE_DROP_VTABLE
]);

/** SQLITE_BUSY 重试上限；超过后视为真实锁竞争，向上抛出而非无限等待。 */
const MAX_BUSY_RETRIES = 3;
const BUSY_RETRY_DELAY_MS = 10;

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isSqliteBusyError(error: unknown): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === SQLITE_BUSY;
}

/**
 * `shared+hint` 锁策略下并发写入仍可能撞上 SQLITE_BUSY（见 wa-sqlite WebLocksMixin）。
 * 有限次数内重试而非立即失败，超过上限则原样抛出，避免静默丢写。
 */
async function stepWithBusyRetry(sqlite3: SQLiteAPI, stmt: number): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sqlite3.step(stmt);
    } catch (error) {
      if (!isSqliteBusyError(error) || attempt >= MAX_BUSY_RETRIES) throw error;
      await delay(BUSY_RETRY_DELAY_MS * (attempt + 1));
    }
  }
}

function wrapExecutionError(sql: string, stage: string, error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  throw new AiaoRxAdapterSqliteError(`wa-sqlite ${stage} failed for SQL "${sql}": ${message}`, { cause: error });
}

type StatementRunner = (stmt: number, statementBindings?: SQLiteCompatibleType[]) => Promise<void>;

/** 执行阶段捕获到的原始错误；包一层是为了区分「没有错误」与「抛出的就是 undefined」。 */
type ExecutionFailure = { readonly error: unknown } | undefined;

/**
 * 逐个 finalize `unscoped` 句柄，再结算执行结果。
 *
 * @remarks
 * 之前写在 `finally` 里串行 `await finalize`：第一个句柄 finalize 抛错会让后面的句柄漏收，
 * 而 `finally` 里抛出的错误又会顶替掉 prepare / step 的原始错误，调用方只看到一句
 * 「finalize failed」。这里每个句柄各自 try/catch，原始错误优先上抛；没有原始错误时
 * 才把清理失败报出来，不静默吞掉。与 sqlite-wasm 的 RV-065 修法一致。
 */
async function finalizeStatements(
  sqlite3: SQLiteAPI,
  statements: readonly number[],
  failure: ExecutionFailure
): Promise<void> {
  const finalizeErrors: unknown[] = [];
  for (const stmt of statements) {
    try {
      await sqlite3.finalize(stmt);
    } catch (finalizeError) {
      finalizeErrors.push(finalizeError);
    }
  }
  if (failure) throw failure.error;
  if (finalizeErrors.length > 0) throw finalizeErrors[0];
}

/** 执行带绑定的单条语句；多语句在任何一条执行之前就拒绝，已取得的句柄全部回收。 */
async function runBoundStatement(
  sqlite3: SQLiteAPI,
  db: number,
  sql: string,
  bindings: SQLiteCompatibleType[],
  runStatement: StatementRunner
): Promise<void> {
  const statements: number[] = [];
  let failure: ExecutionFailure;
  try {
    for await (const stmt of sqlite3.statements(db, sql, { unscoped: true })) {
      statements.push(stmt);
      if (statements.length === 2) break;
    }
    if (statements.length > 1) {
      throw new AiaoRxAdapterSqliteError(
        'multi-statement SQL with bindings is not supported; execute one statement per call'
      );
    }
    const statement = statements[0];
    if (statement !== undefined) await runStatement(statement, bindings);
  } catch (error) {
    failure = { error };
  }
  await finalizeStatements(sqlite3, statements, failure);
}

/** 按顺序执行无绑定的（可能多条）语句；每条执行完立即 finalize，再取下一条。 */
async function runStatementsInOrder(
  sqlite3: SQLiteAPI,
  db: number,
  sql: string,
  runStatement: StatementRunner
): Promise<void> {
  for await (const stmt of sqlite3.statements(db, sql, { unscoped: true })) {
    let failure: ExecutionFailure;
    try {
      await runStatement(stmt);
    } catch (error) {
      failure = { error };
    }
    await finalizeStatements(sqlite3, [stmt], failure);
  }
}

/**
 * 拒绝含 NUL 的字符串参数。
 *
 * @remarks
 * wa-sqlite 的 `bind_text` 按 C 字符串传参（长度 -1），值在第一个 NUL 处被截断：`'id\0tail'` 会按
 * `'id'` 写进库、按 `'id'` 去比较，存进去的与查的都成了另一个值，而且不报错。绑定层给不出无损写法，
 * 宁可在执行前拒绝。
 */
const assertNoNulTextBindings = (bindings: readonly SQLiteCompatibleType[]): void => {
  const index = bindings.findIndex(value => typeof value === 'string' && value.includes('\0'));
  if (index === -1) return;
  throw new AiaoRxAdapterSqliteError(
    `wa-sqlite cannot bind a string containing NUL (parameter ${index + 1}): bind_text would truncate it at the NUL`
  );
};

/** 执行 SQL 并返回结果集、影响行数和耗时。 */
async function executeHelper(
  sqlite3: SQLiteAPI,
  db: number,
  sql: string,
  bindings?: SQLiteCompatibleType[]
): Promise<SqliteResult> {
  if (bindings) assertNoNulTextBindings(bindings);
  const runStart = performance.now();
  const results: SqliteData[] = [];
  let rowsAffected = 0;
  let statementMutates = false;
  let statementChangesAreReliable = true;

  const runStatement = async (stmt: number, statementBindings?: SQLiteCompatibleType[]): Promise<void> => {
    if (statementBindings) {
      // reset 返回 Promise：不 await 就 bind，绑定会落到尚未复位的语句上
      await sqlite3.reset(stmt);
      sqlite3.bind_collection(stmt, statementBindings);
    }

    const rows: SQLiteCompatibleType[][] = [];
    while ((await stepWithBusyRetry(sqlite3, stmt)) === SQLITE_ROW) {
      rows.push(sqlite3.row(stmt));
    }

    const columns = sqlite3.column_names(stmt);
    if (columns.length) results.push({ columns, rows });
    if (statementMutates && statementChangesAreReliable) rowsAffected += sqlite3.changes(db);
    statementMutates = false;
    statementChangesAreReliable = true;
  };

  try {
    sqlite3.set_authorizer(
      db,
      (_userData, actionCode) => {
        if (SCHEMA_ACTION_CODES.has(actionCode)) statementChangesAreReliable = false;
        if (MUTATION_ACTION_CODES.has(actionCode)) statementMutates = true;
        return SQLITE_OK;
      },
      undefined
    );

    if (bindings?.length) {
      await runBoundStatement(sqlite3, db, sql, bindings, runStatement);
    } else {
      await runStatementsInOrder(sqlite3, db, sql, runStatement);
    }
  } catch (error) {
    wrapExecutionError(sql, 'execute()', error);
  }

  return {
    sql,
    results,
    rowsAffected,
    elapsed: performance.now() - runStart
  };
}

export { executeHelper };
