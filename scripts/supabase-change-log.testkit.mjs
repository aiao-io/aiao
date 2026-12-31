import { citext } from '@electric-sql/pglite/contrib/citext';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createTestDatabase, postgresUrl, supabaseRoles } from './test-database.testkit.mjs';

// supabase-server-change-log*.spec.mjs 共用的底子：装真实的参考 SQL（docker/sql 的 01、02、04 与生产权限），
// Supabase 托管对象（角色、auth.*、realtime.*）用最小桩代替。
// 推送按客户端的口径拼载荷：同一条记录的几步操作折叠成一次业务写，源变更逐步照列；新建带上本地表的每一列，没填的是空值。
// 设备是同一个库里的另一个 schema，建着同样的表与约束；拉到的日志一条一个事务地照做，停在哪一条之后约束不成立就当场报错。

export const sqlFile = path => readFile(new URL(`../docker/sql/${path}`, import.meta.url), 'utf8');

const git = async (...args) => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  return (await promisify(execFile)('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout;
};

/**
 * 已发布版本的参考 SQL，造旧库用：`await releasedSql('v0.0.31', ['02-rx-sync-functions.sql'])`
 *
 * 内容从发布标签里取。浅克隆没有标签，返回 null，用例写明原因跳过；CI 的 sql job（真 PostgreSQL）取来了全部标签，
 * 那里缺了就报错，不能悄悄少跑
 */
export const releasedSql = async (tag, paths) => {
  if ((await git('tag', '--list', tag)).trim() !== tag) {
    if (postgresUrl) throw new Error(`git 里没有 ${tag} 标签，先取来发布标签再跑`);
    return null;
  }
  return Promise.all(paths.map(path => git('show', `${tag}:docker/sql/${path}`)));
};

export const AMY = '00000000-0000-4000-8000-0000000000a1';
export const BEN = '00000000-0000-4000-8000-0000000000b2';

/** 测试用的记录编号 */
export const id = n => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;

const stubs = `${supabaseRoles}
  -- Supabase 的默认权限：public 里新建的表、函数与序列都授给客户端角色
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('request.jwt.claim.role', true), '')
  $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  CREATE SCHEMA realtime;
  CREATE TABLE realtime.messages (id serial PRIMARY KEY, topic text, extension text, payload jsonb);
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
`;

/** 参考 SQL 的安装次序 */
export const REFERENCE_SQL = [
  '01-rx-system-tables.sql',
  '02-rx-sync-functions.sql',
  '04-rx-utils-functions.sql',
  'production/rx-change-grants.sql'
];

/** 一条日志的简写：`UPDATE File 1`，编号只留开头的数字 */
export const lineOf = ({ type, entity, entityId }) => `${type} ${entity} ${shortId(entityId)}`;
const shortId = entityId => (/^\d{8}-/.test(entityId) ? String(Number(entityId.slice(0, 8))) : entityId);

/** 写法不同、数据库也当成一样的列：`values` 的头尾两个就是。先跑 `setup`，再建用到 `type` 的表 */
export const alike = [
  {
    name: 'citext 列',
    setup: 'CREATE EXTENSION IF NOT EXISTS citext SCHEMA public;',
    type: 'public.citext',
    extensions: { citext },
    values: ['About', 'Home', 'Team', 'about']
  },
  {
    name: '不分大小写的排序规则',
    setup: `CREATE COLLATION IF NOT EXISTS public.caseless (provider = icu, locale = 'und-u-ks-level2', deterministic = false);`,
    type: 'text COLLATE public.caseless',
    skip: !postgresUrl && 'PGlite 没带 ICU，在真 PostgreSQL 上跑',
    values: ['About', 'Home', 'Team', 'about']
  },
  { name: 'numeric 列', setup: '', type: 'numeric', values: ['1.5', '2', '3', '1.50'] }
];

/**
 * 装好参考 SQL，建好业务表并登记同步
 *
 * @param {object} options
 * @param {string} options.tables 建表语句，表名不写 schema：设备的 schema 里也用它建一份
 * @param {string} [options.serverOnly] 只有服务端才有的：触发器、策略、设备上没有的列
 * @param {string} [options.deviceOnly] 只有设备上才有的：例如数据库没建、只在实体上声明的外键
 * @param {Record<string, string>} options.entities 表名 → 实体名，都登记同步并授权给登录用户
 * @param {object} [options.extensions] 用到的 PGlite 扩展，`serverOnly` 里再 CREATE EXTENSION
 * @param {string[]} [options.platform] 平台自己的脚本，默认是现在的参考 SQL；造旧库时给已发布版本的
 */
export async function createServer({ tables, serverOnly = '', deviceOnly = '', entities, extensions = {}, platform }) {
  const db = await createTestDatabase({ extensions });
  await db.exec(stubs);
  for (const sql of platform ?? (await Promise.all(REFERENCE_SQL.map(path => sqlFile(path))))) await db.exec(sql);
  await db.exec(tables);
  for (const [table, entity] of Object.entries(entities)) {
    await db.exec(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON public."${table}" TO authenticated;
      REVOKE ALL ON public."${table}" FROM anon;
      SELECT public.rx_enable_sync_for_table('${table}', 'public', '${entity}');
    `);
  }
  await db.exec(serverOnly);
  return new Server(db, { tables: `${tables}; ${deviceOnly}`, entities });
}

/** 开过的设备数，用来起 schema 的名字：几个会话各开各的设备，名字也不重复 */
let devices = 0;

export class Server {
  constructor(db, { tables, entities }) {
    this.db = db;
    this.tables = tables;
    this.entities = entities;
  }

  close = () => this.db.close();

  /** 同一个库的另一个会话，给两边同时推的用例用；只有真 PostgreSQL 能开第二条连接。用完自己 `close()` */
  session = async () => new Server(await this.db.connect(), { tables: this.tables, entities: this.entities });

  /** 一条查询的结果行 */
  rows = async (sql, params) => (await this.db.query(sql, params)).rows;

  /** 以某个登录用户的身份开一个事务；`user` 为 null 时是没登录的调用者 */
  as = (user, run) =>
    this.db.transaction(async tx => {
      const role = user === null ? 'anon' : 'authenticated';
      await tx.query(
        `SELECT set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true)`,
        [user ?? '', role]
      );
      await tx.exec(`SET LOCAL ROLE ${role}`);
      return run(tx);
    });

  /** 一次 rx_mutations 调用；`timeout` 是这条语句的时限（例如 `8s`），不给就不限；`beforeCommit` 在答复之后、提交之前执行 */
  call = (
    user,
    {
      upserts = [],
      updates = [],
      deletes = [],
      changes = [],
      receipts = true,
      direct = false,
      deferred = [],
      timeout = '0',
      beforeCommit = () => undefined
    }
  ) =>
    this.as(user, async tx => {
      await tx.exec(`SET LOCAL statement_timeout = '${timeout}'`);
      const { rows } = await tx.query(
        `SELECT public.rx_mutations(
           p_upserts => $1::jsonb, p_updates => $2::jsonb, p_deletes => $3::jsonb, p_changes => $4::jsonb,
           p_deferred_columns => $5::jsonb, p_skip_sync => $6, p_receipts => $7
         ) AS result`,
        [...[upserts, updates, deletes, changes, deferred].map(value => JSON.stringify(value)), !direct, receipts]
      );
      await beforeCommit();
      return rows[0].result;
    });

  /** 日志的水位：`logs` 与 `history` 从这里往后读 */
  mark = async () => (await this.rows(`SELECT COALESCE(max(id), 0)::int AS id FROM public.rx_change`))[0].id;

  /** 从水位往后的日志，按落库次序 */
  logs = (since = 0) => this.rows(`SELECT * FROM public.rx_change WHERE id > $1 ORDER BY id`, [since]);

  /** 从水位往后的历史，按落库次序 */
  history = (since = 0) =>
    this.rows(`SELECT * FROM public.rx_change_history WHERE "changeId" > $1 ORDER BY id`, [since]);

  /** 业务表此刻的行：{ 编号: 行 } */
  table = async name => byId(await this.rows(`SELECT to_jsonb(source.*) AS row FROM public."${name}" AS source`));

  /** 新开一台设备 */
  device = async (user, clientId) => {
    const schema = `device_${++devices}`;
    await this.db.exec(`CREATE SCHEMA ${schema}; SET search_path = ${schema}; ${this.tables}; RESET search_path;`);
    const columns = await this.rows(
      `SELECT table_name AS "table", array_agg(column_name::text) AS names
       FROM information_schema.columns WHERE table_schema = $1 AND is_generated = 'NEVER' GROUP BY 1`,
      [schema]
    );
    return new Device(
      this,
      schema,
      user,
      clientId ?? schema,
      new Map(columns.map(({ table, names }) => [table, names]))
    );
  };
}

const byId = rows => Object.fromEntries(rows.map(({ row }) => [shortId(String(row.id)), row]));

export class Device {
  #localId = 0;
  #cursor = 0;
  #unsent = [];
  /** 推上去的源变更，服务端答复的日志号：本地序号 → 日志号 */
  #sent = new Map();
  #deleting = [];
  #columns;

  constructor(server, schema, user, clientId, columns) {
    this.#columns = columns;
    this.server = server;
    this.schema = schema;
    this.user = user;
    this.clientId = clientId;
  }

  table = async name =>
    byId(await this.server.rows(`SELECT to_jsonb(source.*) AS row FROM ${this.schema}."${name}" AS source`));

  /** 本地一张表的列名 */
  columns = name => this.#columns.get(name);

  /** 清空本地，装上服务端此刻的全部行，之后只拉新的日志：相当于首次同步刚做完。给了 `tables` 就只重装这几张 */
  restore = async (tables = Object.keys(this.server.entities)) => {
    await this.server.db.transaction(async tx => {
      await tx.exec(`TRUNCATE ${tables.map(table => `${this.schema}."${table}"`).join(', ')}`);
      // 互相引用的行没有能逐条装的先后，装的时候不查外键
      await tx.exec('SET LOCAL session_replication_role = replica');
      for (const table of tables) {
        const columns = this.#columns
          .get(table)
          .map(name => `"${name}"`)
          .join(', ');
        await tx.exec(`INSERT INTO ${this.schema}."${table}" (${columns}) SELECT ${columns} FROM public."${table}"`);
      }
    });
    this.#cursor = await this.server.mark();
  };

  /**
   * 在本地做几步操作，先攒着
   *
   * @param {[table: string, type: 'INSERT' | 'UPDATE', id: string, patch: object, at?: string][] |
   *   [table: string, type: 'DELETE', id: string][]} steps
   */
  edit = async (...steps) => {
    for (const [index, [table, type, entityId, patch = null, at = new Date().toISOString()]] of steps.entries()) {
      const [before] = await this.server.rows(
        `SELECT to_jsonb(source.*) AS row FROM ${this.schema}."${table}" AS source WHERE id::text = $1`,
        [entityId]
      );
      const change = {
        namespace: 'public',
        entity: this.server.entities[table],
        schema: 'public',
        table,
        entityId,
        type,
        patch: type === 'INSERT' ? { ...this.#blank(table), id: entityId, ...patch } : patch,
        inversePatch: inverseOf(type, patch, before?.row),
        branchId: 'main',
        clientId: this.clientId,
        localId: ++this.#localId,
        createdAt: at
      };
      this.#unsent.push(change);
      // 连着删同一张表的几条合成一句：互相引用的只能一起删
      const next = steps[index + 1];
      this.#deleting = type === 'DELETE' ? [...this.#deleting, entityId] : [];
      if (type === 'DELETE' && next?.[1] === 'DELETE' && next[0] === table) continue;
      await this.apply(change, this.#deleting);
      this.#deleting = [];
    }
  };

  /** 把攒着的操作推上去；`lost` 为 true 时服务端收下了、答复没等到，下次照旧重推 */
  push = async ({ lost = false, ...options } = {}) => {
    const changes = this.#unsent;
    const result = await this.server.call(this.user, { ...payloadOf(changes), changes, ...options });
    if (lost) return result;
    this.#unsent = [];
    this.acknowledge(result);
    return result;
  };

  /** 记下服务端的答复：推上去的每一条，日志号是多少 */
  acknowledge = ({ change_id_mapping: mapping }) => {
    for (const { localId, remoteId } of mapping) this.#sent.set(localId, remoteId);
  };

  /** 关掉再开：数据、没推的操作、答复过的日志号都还在，客户端编号换新的。以前补的那些不带本地序号，不再认得是自己的 */
  reopen = () => {
    this.clientId = crypto.randomUUID();
  };

  /**
   * 拉取：一条日志一个事务，跳过自己的：带着现在这个编号的，和答复里说过的。有分区的表日志里没有内容，客户端按区另拉，这里不拉
   */
  pull = () =>
    this.#receive(
      `SELECT * FROM public.rx_change WHERE id > $1 AND "branchId" = 'main' AND bucket IS NULL ORDER BY id`
    );

  /** 拉取一张按条件同步的表：只要 `field` 等于 `value` 的（或者按 `operator` 比），由服务端来挑，其余同 `pull` */
  pullWhere = (table, field, value, operator = '=') =>
    this.#receive(
      `SELECT * FROM public.rx_pull_changes($1, 1000, 'public', $2, 'main', $3)`,
      this.server.entities[table],
      JSON.stringify({ combinator: 'and', rules: [{ field, operator, value }] })
    );

  /** 照一条变化改本地的表；`deleted` 给了几条，就用一句删掉它们 */
  apply = async ({ table, type, entityId, patch }, deleted = [entityId]) => {
    const target = `${this.schema}."${table}"`;
    if (type === 'DELETE') {
      await this.server.db.query(`DELETE FROM ${target} WHERE id::text = ANY($1)`, [deleted]);
      return;
    }
    // 服务端多出来的列，设备不认识，略过
    const columns = this.#columns
      .get(table)
      .filter(name => name in patch)
      .map(name => `"${name}"`);
    if (columns.length === 0) return;
    const values = `SELECT ${columns.join(', ')} FROM jsonb_populate_record(NULL::${target}, $1::jsonb)`;
    if (type === 'INSERT') {
      const updates = columns.map(name => `${name} = EXCLUDED.${name}`).join(', ');
      await this.server.db.query(
        `INSERT INTO ${target} (${columns.join(', ')}) ${values} ON CONFLICT (id) DO UPDATE SET ${updates}`,
        [JSON.stringify(patch)]
      );
      return;
    }
    await this.server.db.query(
      `UPDATE ${target} AS held SET (${columns.join(', ')}) = ROW(source.*) FROM (${values}) AS source WHERE held.id::text = $2`,
      [JSON.stringify(patch), entityId]
    );
  };

  #receive = async (sql, ...params) => {
    const page = await this.server.as(this.user, async tx => (await tx.query(sql, [this.#cursor, ...params])).rows);
    for (const change of page) {
      const table = Object.entries(this.server.entities).find(([, entity]) => entity === change.entity)?.[0];
      const own = change.clientId === this.clientId || (change.localId && this.#sent.get(change.localId) === change.id);
      if (!own) await this.apply({ ...change, table });
      this.#cursor = change.id;
    }
    return page;
  };

  #blank = table => Object.fromEntries(this.#columns.get(table).map(name => [name, null]));
}

/** 一条源变更，没给的字段取常用值；直接拼载荷的测试用 */
export const sourceChange = fields => ({
  namespace: 'public',
  schema: 'public',
  type: 'INSERT',
  inversePatch: null,
  branchId: 'main',
  createdAt: new Date().toISOString(),
  ...fields
});

/** 改之前的值：修改只记改到的列，删除记整行 */
const inverseOf = (type, patch, before) => {
  if (type === 'INSERT') return null;
  if (type === 'DELETE') return before ?? null;
  return Object.fromEntries(Object.keys(patch).map(name => [name, before?.[name] ?? null]));
};

/** 同一条记录的几步操作折叠成一次业务写：新建之后的修改并进新建，最后是删除的只写删除 */
export const payloadOf = changes => {
  const writes = new Map();
  for (const { table, type, entityId, patch } of changes) {
    const key = `${table}:${entityId}`;
    const earlier = writes.get(key);
    writes.set(key, {
      table,
      entityId,
      type: type === 'UPDATE' && earlier ? earlier.type : type,
      row: type === 'DELETE' ? null : { ...earlier?.row, id: entityId, ...patch }
    });
  }
  const group = type => {
    const chosen = [...writes.values()].filter(write => write.type === type);
    return [...new Set(chosen.map(write => write.table))].map(table => {
      const own = chosen.filter(write => write.table === table);
      return type === 'DELETE' ?
          { schema: 'public', table, ids: own.map(write => write.entityId) }
        : { schema: 'public', table, data: own.map(write => write.row) };
    });
  };
  return { upserts: group('INSERT'), updates: group('UPDATE'), deletes: group('DELETE') };
};

/** 逐实体回执的简写：{ 编号: 'applied' | 拒绝原因 } */
export const outcomes = result =>
  Object.fromEntries(result.entity_results.map(item => [shortId(item.entityId), item.reason ?? item.status]));

/** 期待一次调用报出某个错误码，交回错误 */
export const failure = async (code, run) => {
  try {
    await run();
  } catch (error) {
    if (error.code === code) return error;
    throw error;
  }
  throw new Error(`应当报 ${code}，却成功了`);
};
