import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// docker/sql 用例的测试库（scripts/supabase-*.spec.mjs）。平常用进程里的 PGlite，不用装任何东西；设了
// RX_TEST_POSTGRES_URL（超级用户的连接串）就在那台 PostgreSQL 上跑。PGlite 只有一个版本，Supabase 上还有 15 与 17，
// CI 的 sql job 用同一批用例在这两个版本上各跑一遍（pnpm nx run @aiao/source:test-sql）。

/** Supabase 自带的三个角色。角色由整个集群共用：在真 PostgreSQL 上，别的用例建过（或同时在建）的就用它的 */
export const supabaseRoles = `
  DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
  DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
  DO $$ BEGIN CREATE ROLE service_role BYPASSRLS; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
`;

/** 真 PostgreSQL 的连接串；没设时是 undefined，用例在 PGlite 上跑 */
export const postgresUrl = process.env.RX_TEST_POSTGRES_URL;

/**
 * 建一个空的测试库，用完 `close()`
 *
 * @param {object} [options]
 * @param {object} [options.extensions] 用到的 PGlite 扩展；真 PostgreSQL 自带，不看这一项。库里再 CREATE EXTENSION
 */
export const createTestDatabase = ({ extensions } = {}) =>
  postgresUrl ? PostgresDatabase.create(postgresUrl) : PGlite.create({ extensions });

const INT8 = 20;
/** int8 与 PGlite 一样解析：安全整数给数字，更大的给 BigInt */
const parseInt8 = value => (Number.isSafeInteger(Number(value)) ? Number(value) : BigInt(value));
const parsers = {
  getTypeParser: (oid, format) => (oid === INT8 ? parseInt8 : pg.types.getTypeParser(oid, format))
};

const connect = async url => {
  const client = new pg.Client({ connectionString: url, types: parsers });
  await client.connect();
  return client;
};

/** 真 PostgreSQL 的一条连接，调用方式与 PGlite 相同（只有用例用到的几样） */
class PostgresSession {
  #client;

  constructor(client) {
    this.#client = client;
  }

  /** 几条语句一起发；`onNotice` 收到其间的每一条 NOTICE 与 WARNING */
  async exec(sql, { onNotice } = {}) {
    if (onNotice) this.#client.on('notice', onNotice);
    try {
      return [await this.#client.query(sql)].flat();
    } finally {
      if (onNotice) this.#client.off('notice', onNotice);
    }
  }

  query(sql, params) {
    return this.#client.query(sql, params);
  }

  async transaction(run) {
    await this.exec('BEGIN');
    try {
      const result = await run(this);
      await this.exec('COMMIT');
      return result;
    } catch (error) {
      await this.exec('ROLLBACK');
      throw error;
    }
  }

  close() {
    return this.#client.end();
  }
}

/** 真 PostgreSQL 上的一个库：各建各的，关掉时删掉 */
class PostgresDatabase extends PostgresSession {
  #admin;
  #name;
  #url;

  constructor(client, { admin, name, url }) {
    super(client);
    this.#admin = admin;
    this.#name = name;
    this.#url = url;
  }

  static async create(url) {
    const admin = await connect(url);
    const name = `rx_test_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE DATABASE ${name} TEMPLATE template0`);
    const own = new URL(url);
    own.pathname = `/${name}`;
    return new PostgresDatabase(await connect(own.href), { admin, name, url: own.href });
  }

  /** 同一个库再开一条连接，给两个会话同时写的用例用；PGlite 只有一条连接，没有这一样。用完自己 `close()` */
  async connect() {
    return new PostgresSession(await connect(this.#url));
  }

  async close() {
    await super.close();
    await this.#admin.query(`DROP DATABASE ${this.#name}`);
    await this.#admin.end();
  }
}
