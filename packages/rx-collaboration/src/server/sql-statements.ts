/**
 * 把一份 SQL 脚本按顶层的分号切成语句（ADMIN-US-290 阶段 M 评审：安装在执行团队 SQL 之前核对它的事务写法）。
 *
 * @remarks
 * 只做切分需要的最小词法：行注释（`--`）、块注释（`/* *\/`，可以嵌套）、单引号字符串（`''` 转义；`E'…'` 另认反斜杠转义）、
 * 双引号标识符（`""` 转义）与美元引用（`$tag$…$tag$`、`$$…$$`；`$1` 这样的位置参数与标识符里的 `$` 不算）。注释不进语句的文本，字符串、
 * 标识符与美元引用原样留着；分号只在它们之外才切。字符串、注释或美元引用没有收尾时无法判定后面的内容是什么，抛
 * {@link AmbiguousSqlError}，由调用方拒绝整份脚本（失败关闭），不猜。
 */

/** 一条顶层语句：去掉注释之后的文本（首尾空白已去）、在原文里的起点（第一个非空白、非注释字符）与行号（从 1 起）。 */
export interface SqlStatement {
  readonly text: string;
  readonly start: number;
  readonly line: number;
}

/** 脚本里有没收尾的字符串、注释或美元引用：之后的内容无法判定。 */
export class AmbiguousSqlError extends Error {
  /**
   * @param construct - 没收尾的是什么（英文，进错误消息）
   * @param line - 它开始的行号（从 1 起）
   */
  constructor(
    readonly construct: string,
    readonly line: number
  ) {
    super(`unterminated ${construct} starting at line ${line}`);
    this.name = 'AmbiguousSqlError';
  }
}

/** 标识符里能出现的字符（PostgreSQL：字母、数字、下划线、`$` 与非 ASCII 字符）。 */
const identifierChar = /[\w$\u0080-\uffff]/;
/** 美元引用的开头：`$$` 或 `$tag$`（标签不以数字开头）。 */
const dollarTag = /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y;

/** 逐个字符扫描一份脚本，跳过注释、字符串与美元引用，记下顶层语句。 */
class SqlScanner {
  private readonly statements: SqlStatement[] = [];
  /** 当前语句去掉注释之后的文本 */
  private text = '';
  /** 当前语句第一个有内容的字符在原文里的位置；还没有内容时为 -1 */
  private start = -1;

  constructor(private readonly sql: string) {}

  /** 扫完整份脚本，交出顶层语句（空语句不算）。 */
  scan(): SqlStatement[] {
    let index = 0;
    while (index < this.sql.length) index = this.step(index);
    this.finish();
    return this.statements;
  }

  /** 从 `index` 读一个词法单元，交回下一个位置。 */
  private step(index: number): number {
    const char = this.sql[index];
    const next = this.sql[index + 1];
    if (char === '-' && next === '-') return this.lineComment(index);
    if (char === '/' && next === '*') return this.blockComment(index);
    if (char === ';') {
      this.finish();
      return index + 1;
    }
    if (char === "'" || char === '"') return this.keep(index, this.quoted(index, char));
    if (char === '$' && !this.afterIdentifier(index)) {
      dollarTag.lastIndex = index;
      const tag = dollarTag.exec(this.sql)?.[0];
      if (tag) return this.keep(index, this.dollarQuoted(index, tag));
    }
    return this.keep(index, index + 1);
  }

  /** 把 `[from, to)` 原样记进当前语句。 */
  private keep(from: number, to: number): number {
    const piece = this.sql.slice(from, to);
    if (this.start < 0 && piece.trim() !== '') this.start = from;
    if (this.start >= 0) this.text += piece;
    return to;
  }
  /** 当前语句收尾（遇到顶层分号或脚本结束）。 */
  private finish(): void {
    const text = this.text.trim();
    if (text !== '') this.statements.push({ text, start: this.start, line: this.lineAt(this.start) });
    this.text = '';
    this.start = -1;
  }

  /** 行注释：到行尾为止（换行留给语句，当空白）。与 PostgreSQL 的词法一样，单独的回车（`\r`）同样结束行注释。 */
  private lineComment(index: number): number {
    const ends = [this.sql.indexOf('\n', index), this.sql.indexOf('\r', index)].filter(at => at >= 0);
    return ends.length ? Math.min(...ends) : this.sql.length;
  }
  /** 块注释（可以嵌套），在语句里当一个空格（`SELECT/* *\/1` 仍是两个词）。 */
  private blockComment(index: number): number {
    let depth = 0;
    let at = index;
    while (at < this.sql.length) {
      const pair = this.sql.slice(at, at + 2);
      depth +=
        pair === '/*' ? 1
        : pair === '*/' ? -1
        : 0;
      at += pair === '/*' || pair === '*/' ? 2 : 1;
      if (depth > 0) continue;
      if (this.start >= 0) this.text += ' ';
      return at;
    }
    throw new AmbiguousSqlError('block comment', this.lineAt(index));
  }
  /** 单引号字符串或双引号标识符：同一种引号写两遍是转义；`E'…'` 另认反斜杠转义。交回收尾引号之后的位置。 */
  private quoted(index: number, quote: string): number {
    const escapes = quote === "'" && /[Ee]/.test(this.sql[index - 1] ?? '') && !this.afterIdentifier(index - 1);
    let at = index + 1;
    while (at < this.sql.length) {
      const char = this.sql[at];
      if (escapes && char === '\\') at += 2;
      else if (char === quote && this.sql[at + 1] === quote) at += 2;
      else if (char === quote) return at + 1;
      else at++;
    }
    throw new AmbiguousSqlError(quote === "'" ? 'string' : 'quoted identifier', this.lineAt(index));
  }
  /** 美元引用：到下一个同样的标签为止。交回收尾标签之后的位置。 */
  private dollarQuoted(index: number, tag: string): number {
    const end = this.sql.indexOf(tag, index + tag.length);
    if (end < 0) throw new AmbiguousSqlError(`dollar-quoted body ${tag}`, this.lineAt(index));
    return end + tag.length;
  }
  /** `index` 前一个字符是不是标识符的一部分（`a$b` 里的 `$`、`xE'…'` 里的 `E` 都不是新的开头）。 */
  private afterIdentifier(index: number): boolean {
    return index > 0 && identifierChar.test(this.sql[index - 1]);
  }
  private lineAt(index: number): number {
    return this.sql.slice(0, index).split('\n').length;
  }
}

/**
 * 按顶层的分号切出语句（词法见文件开头）。
 *
 * @param sql - 整份脚本
 * @returns 顶层语句，按出现顺序；空语句（连续的分号、只有注释）不算
 * @throws AmbiguousSqlError 字符串、注释或美元引用没有收尾
 *
 * @example
 * ```ts
 * topLevelStatements("BEGIN;\nDO $$BEGIN COMMIT; END$$; -- commit;\nCOMMIT;").map(statement => statement.text);
 * // ['BEGIN', 'DO $$BEGIN COMMIT; END$$', 'COMMIT']
 * ```
 */
export function topLevelStatements(sql: string): SqlStatement[] {
  return new SqlScanner(sql).scan();
}

/** 开头的关键字表明它是事务控制语句的那些（PREPARE 只在后面跟 TRANSACTION 时算：两阶段提交会结束当前事务）。 */
const controlKeywords: readonly string[] = Object.freeze([
  'BEGIN',
  'START',
  'COMMIT',
  'END',
  'ROLLBACK',
  'ABORT',
  'SAVEPOINT',
  'RELEASE'
]);

/**
 * 一条语句是不是事务控制（开始、提交、回滚、保存点、两阶段提交）：按开头的关键字认，不区分大小写。
 *
 * @param statement - {@link topLevelStatements} 切出的一条语句
 * @returns 是事务控制时为 true
 */
export function isTransactionControl(statement: SqlStatement): boolean {
  const words = statement.text.toUpperCase().split(/\s+/, 2);
  return controlKeywords.includes(words[0]) || (words[0] === 'PREPARE' && words[1] === 'TRANSACTION');
}

/** 事务外框：第一条语句是 `BEGIN`、最后一条是 `COMMIT`（不区分大小写，不带别的写法）。 */
const frameBegin = /^BEGIN$/i;
const frameCommit = /^COMMIT$/i;

/**
 * 一份脚本是不是恰好一个事务：第一条语句是 `BEGIN`、最后一条是 `COMMIT`，中间没有任何事务控制。中途的 `COMMIT` 会把它之前的语句提前提交，
 * 之后的核对拦不住它们。
 *
 * @param statements - {@link topLevelStatements} 切出的语句
 * @returns 不是时写明是哪一行（英文，进错误消息）；是时为 null
 */
export function transactionFrameProblem(statements: readonly SqlStatement[]): string | null {
  const first = statements.at(0);
  const last = statements.at(-1);
  const framed = !!first && !!last && first !== last && frameBegin.test(first.text) && frameCommit.test(last.text);
  const stray = statements.filter(
    statement => isTransactionControl(statement) && !(framed && (statement === first || statement === last))
  );
  if (framed && !stray.length) return null;
  return (
    stray.map(statement => `line ${statement.line}: ${statement.text.split('\n')[0].slice(0, 60)}`).join('; ') ||
    `line ${first?.line ?? 1}: the file does not start with BEGIN; and end with COMMIT;`
  );
}
