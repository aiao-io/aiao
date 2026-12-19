/**
 * 初始化用的 SQL 工具（运行时无关：只用 WebCrypto 与标准库，不依赖驱动）：服务角色口令只以 SCRAM 校验值发给数据库，
 * 稳定键初始化走唯一约束上的原子 upsert，重复或并发执行保留已有数据、不产生重复记录。
 */

/** 执行参数化查询的最小接口（`pg` 的 `Pool` / `Client` 同形）。 */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rowCount: number | null }>;
}

const encoder = new TextEncoder();
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
/** PostgreSQL 默认的 SCRAM 迭代次数。 */
const defaultIterations = 4096;
const hmac = async (key: Uint8Array<ArrayBuffer>, text: string) => {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(text)));
};

/**
 * 口令的 SCRAM-SHA-256 校验值（PostgreSQL 存在 `pg_authid.rolpassword` 里的格式，RFC 5802 / 7677）：
 * `SCRAM-SHA-256$<迭代次数>:<盐>$<StoredKey>:<ServerKey>`。
 *
 * @param password - 明文口令
 * @param options - 盐（默认 16 字节随机数，测试可注入）与迭代次数（默认 4096）
 * @returns 校验值
 */
export async function scramVerifier(
  password: string,
  options: { salt?: Uint8Array<ArrayBuffer>; iterations?: number } = {}
): Promise<string> {
  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const iterations = options.iterations ?? defaultIterations;
  const base = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salted = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256)
  );
  const clientKey = await hmac(salted, 'Client Key');
  const storedKey = new Uint8Array(await crypto.subtle.digest('SHA-256', clientKey));
  const serverKey = await hmac(salted, 'Server Key');
  return `SCRAM-SHA-256$${iterations}:${base64(salt)}$${base64(storedKey)}:${base64(serverKey)}`;
}

/** SCRAM 校验值只含这些字符：可以直接放进 SQL 字符串字面量，不需要转义。 */
const verifierFormat = /^SCRAM-SHA-256\$\d+:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/;
/** 允许的标识符：小写字母、数字与下划线，不以数字开头（不接受需要转义的名字）。 */
const identifier = /^[a-z_][a-z0-9_]*$/;
const quote = (name: string) => {
  if (!identifier.test(name)) throw new Error(`Unsupported SQL identifier: ${JSON.stringify(name)}`);
  return `"${name}"`;
};

/**
 * 允许角色登录并设置口令的语句：口令只以 SCRAM 校验值出现，明文不进 SQL 与数据库日志。以迁移所有者执行。
 *
 * @param role - 角色名（小写标识符）
 * @param password - 明文口令，不能为空
 * @returns `ALTER ROLE "<角色>" WITH LOGIN PASSWORD '<校验值>'`
 */
export async function rolePasswordStatement(role: string, password: string): Promise<string> {
  const name = quote(role);
  if (!password) throw new Error('The role password must not be empty');
  const verifier = await scramVerifier(password);
  if (!verifierFormat.test(verifier)) throw new Error('Unexpected SCRAM verifier format');
  return `ALTER ROLE ${name} WITH LOGIN PASSWORD '${verifier}'`;
}

/** {@link ensureRows} 的输入。 */
export interface EnsureRowsInput {
  /** 表名，可带 schema（`schema.table`）。 */
  table: string;
  /** 稳定键的列：表上必须有以它们为列的唯一约束或主键。 */
  key: readonly string[];
  /** 预置的行（列集合一致）。 */
  rows: readonly Readonly<Record<string, unknown>>[];
}

/**
 * 稳定键初始化：一条 `INSERT … ON CONFLICT (<稳定键>) DO NOTHING` 把预置行落库。已有的行（含被修改过的）原样保留，
 * 重复或并发执行不产生重复记录——判定交给唯一约束，不先查后写。
 *
 * @param db - 迁移所有者的连接
 * @param input - 表、稳定键与预置行
 * @returns 这次新插入的行数
 */
export async function ensureRows(db: Queryable, input: EnsureRowsInput): Promise<number> {
  const { rows, key } = input;
  if (!rows.length) return 0;
  const columns = Object.keys(rows[0]);
  if (!key.length || key.some(column => !columns.includes(column)))
    throw new Error('ensureRows: the stable key must be a non-empty subset of the columns');
  if (rows.some(row => Object.keys(row).join() !== columns.join()))
    throw new Error('ensureRows: every row must have the same columns in the same order');
  const table = input.table.split('.').map(quote).join('.');
  const values = rows.flatMap(row => columns.map(column => row[column]));
  const tuples = rows.map(
    (_, index) => `(${columns.map((__, offset) => `$${index * columns.length + offset + 1}`).join(', ')})`
  );
  const text =
    `INSERT INTO ${table} (${columns.map(quote).join(', ')}) VALUES ${tuples.join(', ')} ` +
    `ON CONFLICT (${key.map(quote).join(', ')}) DO NOTHING`;
  const result = await db.query(text, values);
  return result.rowCount ?? 0;
}

/**
 * 让并发启动的初始化串行执行：在同一个事务里先取以 `name` 为键的事务级咨询锁（`pg_advisory_xact_lock`），做完提交、出错回滚。
 * 唯一约束已经保证行不重复，这把锁再挡住 `ALTER ROLE` 这类并发执行会报 `tuple concurrently updated` 的语句。
 * `client` 必须是同一条连接（`pool.connect()` 得到的客户端），不能是连接池。
 *
 * @param client - 迁移所有者的一条连接
 * @param name - 锁的名字（按 `hashtextextended` 换成锁键）
 * @param work - 持锁执行的初始化
 * @returns `work` 的结果
 */
export async function withBootstrapLock<T>(client: Queryable, name: string, work: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [name]);
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
