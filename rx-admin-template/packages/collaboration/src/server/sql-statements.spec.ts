import { describe, expect, it } from 'vitest';
import { AmbiguousSqlError, isTransactionControl, topLevelStatements } from './sql-statements.js';

/**
 * 顶层语句的切分（ADMIN-US-290 阶段 M 评审：安装据它核对团队 SQL 的事务外框）：注释不进文本，字符串、标识符与美元引用里的分号不切，
 * 行号按语句的第一个有内容的字符算；没收尾的构造一律报错。
 */
describe('topLevelStatements', () => {
  it('按顶层分号切，注释去掉，字符串与美元引用里的分号不切；行号是语句开头那一行', () => {
    const sql = [
      '-- 文件头',
      'BEGIN;',
      'SELECT \'a;b\', "c;d" /* ; */ FROM t;',
      'DO $body$ BEGIN PERFORM 1; END $body$;',
      'select 1; commit;',
      'COMMIT;',
      '-- 文件尾'
    ].join('\n');
    expect(topLevelStatements(sql).map(statement => [statement.line, statement.text])).toEqual([
      [2, 'BEGIN'],
      [3, 'SELECT \'a;b\', "c;d"   FROM t'],
      [4, 'DO $body$ BEGIN PERFORM 1; END $body$'],
      [5, 'select 1'],
      [5, 'commit'],
      [6, 'COMMIT']
    ]);
  });

  it('行注释在单独的回车处结束（与 PostgreSQL 的词法一致）：注释后面经回车接的 commit 是一条语句', () => {
    expect(topLevelStatements('BEGIN;\nSELECT 1; -- note\rcommit;\nCOMMIT;').map(statement => statement.text)).toEqual([
      'BEGIN',
      'SELECT 1',
      'commit',
      'COMMIT'
    ]);
    expect(topLevelStatements('BEGIN;\n-- note\rEND;\nCOMMIT;').map(statement => statement.text)).toEqual([
      'BEGIN',
      'END',
      'COMMIT'
    ]);
  });

  it('文档里的例子：匿名美元引用里的 COMMIT 不算语句', () => {
    expect(
      topLevelStatements('BEGIN;\nDO $$BEGIN COMMIT; END$$; -- commit;\nCOMMIT;').map(statement => statement.text)
    ).toEqual(['BEGIN', 'DO $$BEGIN COMMIT; END$$', 'COMMIT']);
  });

  it('E 字符串认反斜杠转义，普通字符串不认；标识符里的 $ 与位置参数 $1 不是美元引用', () => {
    expect(topLevelStatements("SELECT E'\\'; x'; SELECT 'a\\'; SELECT 2").map(statement => statement.text)).toEqual([
      "SELECT E'\\'; x'",
      "SELECT 'a\\'",
      'SELECT 2'
    ]);
    expect(topLevelStatements('SELECT a$b$c FROM t; SELECT $1::int').map(statement => statement.text)).toEqual([
      'SELECT a$b$c FROM t',
      'SELECT $1::int'
    ]);
  });

  it.each([
    ['字符串', "SELECT 'x"],
    ['带引号的标识符', 'SELECT "x'],
    ['块注释', 'SELECT 1 /* /* */'],
    ['美元引用', 'DO $tag$ BEGIN END $other$']
  ])('%s没有收尾：报错，写明从哪一行开始', (_case, sql) => {
    const failed = (() => {
      try {
        topLevelStatements(`SELECT 1;\n${sql}`);
      } catch (error) {
        return error;
      }
      return undefined;
    })();
    expect(failed).toBeInstanceOf(AmbiguousSqlError);
    expect((failed as AmbiguousSqlError).line).toBe(2);
  });
});

describe('isTransactionControl', () => {
  it('按开头的关键字认，不区分大小写；PREPARE 只在跟着 TRANSACTION 时算', () => {
    const control = (text: string) => isTransactionControl({ text, start: 0, line: 1 });
    for (const text of ['BEGIN', 'begin work', 'START TRANSACTION', 'Commit', 'END', 'rollback to s', 'ABORT'])
      expect(control(text), text).toBe(true);
    for (const text of ['SAVEPOINT s', 'release savepoint s', "PREPARE TRANSACTION 'x'"])
      expect(control(text), text).toBe(true);
    for (const text of ['PREPARE q AS SELECT 1', 'SELECT 1', 'DO $$BEGIN END$$', 'SET LOCAL x = 1', 'ending()'])
      expect(control(text), text).toBe(false);
  });
});
