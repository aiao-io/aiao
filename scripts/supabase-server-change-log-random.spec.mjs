import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { AMY, BEN, createServer, Device, id, lineOf, payloadOf, sourceChange } from './supabase-change-log.testkit.mjs';

// 推送的变更日志由服务端按真正落库的行来写（US-250）：各种表结构上的随机推送。
// 一台设备离线随便改，攒几步推一次；另一台一条一个事务地照做。一条一页是最严的断法：停在哪一条之后外键、唯一值与检查约束
// 都成立，页怎么切就都存得下。推完两台设备都要等于数据库。
// 推的那台有时推完就关掉再开，补的那几条不再认得是自己的；有时没拉就接着改、接着推。
// 另有几台按条件同步的，每次拉完也跟数据库比。
// 随机数的种子是固定的，失败了照原样重来；想多跑几轮，用 RX_TEST_RANDOM_PUSHES 设每种结构推几次。
// 换了种子、推得多了也可能红：几条互相引用、一起删掉，引用又不许空，先换成别的那条正好撞上同名的，是 US-250 写明的已知限制。

const PUSHES = Number(process.env.RX_TEST_RANDOM_PUSHES ?? 5);
// 种子挑过：从 SQL 里拿掉「排先后」「唯一值先让出再占用」「互相引用的一起删时补一条」里的任何一样，默认这几次就会红；
// 按条件拉取的「删除都给」「开始符合条件的给整行」也一样
const SEED = 6;

/**
 * 引用列：取 `table` 里已有的一条；能空的有时是空的，引用自己那张表的有时就是自己。
 * `older` 只指向编号比自己小的，引用就绕不成圈
 */
const to = (table, { required = false, older = false } = {}) => ({ table, required, older });

const upTo = count => Array.from({ length: count }, (_, index) => index + 1);
const STAFF = ['a', 'b'].map(letter => `${letter.repeat(8)}-1111-4111-8111-111111111111`);
const TIMES = ['2026-12-01T08:00:00.000Z', '2026-12-01T09:00:00.000Z', '2026-12-02T08:00:00.000Z', null];
const TEXTS = ['x', 'y', null];

// 列名和同步脚本里用的别名、字段名都一样：取整行、取某一列时不能取错
const ALIASES =
  'source t live data entity pending known key value item change type patch namespace row before after op rank'.split(
    ' '
  );
const aliasColumns = ALIASES.map(name => `"${name}" text`).join(', ');
const aliasValues = Object.fromEntries(ALIASES.map(name => [name, TEXTS]));

/**
 * 每种结构：`tables` 建表语句；`values` 每张表（父表在前）每一列从哪些值里挑，空的表示设备自己不改、新建时照带；
 * `serverOnly`、`deviceOnly` 是只有一头才有的。挑出来的本地约束不许，就换一步
 */
const structures = {
  '树：删父连带删子，同级不重名，顶层也算一级': {
    tables: `
      CREATE TABLE trees (
        id uuid PRIMARY KEY, "parentId" uuid REFERENCES trees ON DELETE CASCADE, name text NOT NULL, rank integer
      );
      CREATE UNIQUE INDEX ON trees (COALESCE("parentId"::text, ''), lower(name));
    `,
    values: { trees: { parentId: to('trees', { older: true }), name: ['a', 'B', 'b', 'c'], rank: [1, 2, 3, null] } }
  },
  '树：两组唯一值': {
    tables: `
      CREATE TABLE shelves (
        id uuid PRIMARY KEY, "parentId" uuid REFERENCES shelves ON DELETE CASCADE, name text NOT NULL,
        code integer NOT NULL UNIQUE, UNIQUE ("parentId", name)
      );
    `,
    values: { shelves: { parentId: to('shelves'), name: ['a', 'b', 'c'], code: upTo(8) } }
  },
  '树：删父不连带': {
    tables: `CREATE TABLE parts (id uuid PRIMARY KEY, "parentId" uuid REFERENCES parts, code integer NOT NULL UNIQUE);`,
    values: { parts: { parentId: to('parts'), code: upTo(8) } }
  },
  '必填的自引用：每条消息都属于一个主题，主题是它自己': {
    tables: `
      CREATE TABLE posts (
        id uuid PRIMARY KEY, "threadId" uuid NOT NULL REFERENCES posts ON DELETE CASCADE,
        "replyTo" uuid REFERENCES posts ON DELETE SET NULL, body text
      );
    `,
    values: { posts: { threadId: to('posts', { required: true }), replyTo: to('posts'), body: TEXTS } }
  },
  '父子：引用必填': {
    tables: `
      CREATE TABLE crews (id uuid PRIMARY KEY, name text NOT NULL UNIQUE);
      CREATE TABLE members (id uuid PRIMARY KEY, "crewId" uuid NOT NULL REFERENCES crews ON DELETE CASCADE, nick text);
    `,
    values: { crews: { name: ['a', 'b', 'c', 'd'] }, members: { crewId: to('crews', { required: true }), nick: TEXTS } }
  },
  两张表互相引用: {
    tables: `
      CREATE TABLE clubs (id uuid PRIMARY KEY, "leadId" uuid UNIQUE, name text NOT NULL);
      CREATE TABLE captains (
        id uuid PRIMARY KEY, "clubId" uuid NOT NULL REFERENCES clubs ON DELETE CASCADE, badge integer NOT NULL UNIQUE
      );
      ALTER TABLE clubs ADD FOREIGN KEY ("leadId") REFERENCES captains ON DELETE SET NULL;
    `,
    values: {
      clubs: { leadId: to('captains'), name: ['a', 'b', 'c'] },
      captains: { clubId: to('clubs', { required: true }), badge: upTo(6) }
    }
  },
  一对一: {
    tables: `
      CREATE TABLE accounts (id uuid PRIMARY KEY, email text NOT NULL);
      CREATE UNIQUE INDEX ON accounts (lower(email));
      CREATE TABLE profiles (
        id uuid PRIMARY KEY, "accountId" uuid NOT NULL UNIQUE REFERENCES accounts ON DELETE CASCADE, bio text
      );
    `,
    values: {
      accounts: { email: ['a@x', 'B@x', 'b@x', 'c@x', 'd@x'] },
      profiles: { accountId: to('accounts', { required: true }), bio: TEXTS }
    }
  },
  '几列一起的外键：租户列自己有外键，又是另外两个外键的一部分': {
    tables: `
      CREATE TABLE tenants (id uuid PRIMARY KEY, name text);
      CREATE TABLE projects (
        id uuid PRIMARY KEY, "tenantId" uuid NOT NULL REFERENCES tenants, name text NOT NULL,
        UNIQUE ("tenantId", id), UNIQUE ("tenantId", name)
      );
      CREATE TABLE jobs (
        id uuid PRIMARY KEY, "tenantId" uuid NOT NULL REFERENCES tenants, "projectId" uuid, "parentId" uuid, title text,
        UNIQUE ("tenantId", id), FOREIGN KEY ("tenantId", "projectId") REFERENCES projects ("tenantId", id),
        FOREIGN KEY ("tenantId", "parentId") REFERENCES jobs ("tenantId", id)
      );
    `,
    values: {
      tenants: { name: TEXTS },
      projects: { tenantId: to('tenants', { required: true }), name: ['a', 'b', 'c'] },
      jobs: {
        tenantId: to('tenants', { required: true }),
        projectId: to('projects'),
        parentId: to('jobs'),
        title: TEXTS
      }
    }
  },
  '检查约束：填了这一列就得有那一列': {
    tables: `
      CREATE TABLE issues (
        id uuid PRIMARY KEY, status text NOT NULL, "assigneeId" uuid, slug text UNIQUE, published boolean NOT NULL,
        CHECK (status <> 'assigned' OR "assigneeId" IS NOT NULL), CHECK (NOT published OR slug IS NOT NULL)
      );
    `,
    values: {
      issues: {
        status: ['open', 'assigned'],
        assigneeId: [...STAFF, null],
        slug: ['a', 'b', 'c', null],
        published: [true, false]
      }
    }
  },
  '检查约束：几列同时有或同时没有': {
    tables: `
      CREATE TABLE shifts (
        id uuid PRIMARY KEY, status text NOT NULL, "assigneeId" uuid, starts timestamptz(3), ends timestamptz(3),
        CHECK ((status = 'assigned') = ("assigneeId" IS NOT NULL)), CHECK ((starts IS NULL) = (ends IS NULL))
      );
    `,
    values: { shifts: { status: ['open', 'assigned'], assigneeId: [...STAFF, null], starts: TIMES, ends: TIMES } }
  },
  带条件的唯一值: {
    tables: `
      CREATE TABLE cards (id uuid PRIMARY KEY, owner uuid NOT NULL, main boolean NOT NULL, note text);
      CREATE UNIQUE INDEX ON cards (owner) WHERE main;
    `,
    values: { cards: { owner: STAFF, main: [true, false], note: TEXTS } }
  },
  '两列一起唯一，其中一列是时间': {
    tables: `
      CREATE TABLE bookings (
        id uuid PRIMARY KEY, room text NOT NULL, starts timestamptz(3) NOT NULL, note text, UNIQUE (room, starts)
      );
    `,
    values: { bookings: { room: ['a', 'b'], starts: TIMES, note: TEXTS } }
  },
  '日期与小数的唯一值，几列唯一里有空值': {
    tables: `
      CREATE TABLE rates (
        id uuid PRIMARY KEY, day date NOT NULL UNIQUE, price numeric(10, 2), nights integer, UNIQUE (price, nights)
      );
    `,
    values: {
      rates: { day: upTo(5).map(day => `2026-12-0${day}`), price: [1.5, 2, 2.25, null], nights: [1, 2, null] }
    }
  },
  '软删除：没删的不重名；JSON 与数组列': {
    tables: `
      CREATE TABLE papers (
        id uuid PRIMARY KEY, name text NOT NULL, "deletedAt" timestamptz(3), body jsonb, tags text[] NOT NULL
      );
      CREATE UNIQUE INDEX ON papers (name) WHERE "deletedAt" IS NULL;
    `,
    values: {
      papers: { name: ['a', 'b', 'c'], deletedAt: TIMES, body: [{ a: 1 }, [1, 'x'], null], tags: [[], ['a', 'b']] }
    }
  },
  列名和脚本里的别名一样: {
    tables: `
      CREATE TABLE odd_folders (id uuid PRIMARY KEY, ${aliasColumns});
      CREATE TABLE odd_files (
        id uuid PRIMARY KEY, "folderId" uuid REFERENCES odd_folders ON DELETE SET NULL,
        parent uuid REFERENCES odd_folders ON DELETE CASCADE, ${aliasColumns}
      );
    `,
    values: {
      odd_folders: aliasValues,
      odd_files: { folderId: to('odd_folders'), parent: to('odd_folders'), ...aliasValues }
    }
  },
  '整数编号，普通数字列的值和编号撞得上；有一列超过 JSON 的精度': {
    integerIds: true,
    tables: `
      CREATE TABLE depts (id integer PRIMARY KEY, name text, size integer NOT NULL);
      CREATE TABLE emps (
        id integer PRIMARY KEY, "deptId" integer NOT NULL REFERENCES depts ON DELETE CASCADE,
        "bossId" integer REFERENCES emps ON DELETE SET NULL, badge integer UNIQUE, total bigint
      );
    `,
    values: {
      depts: { name: TEXTS, size: upTo(20) },
      emps: {
        deptId: to('depts', { required: true }),
        bossId: to('emps'),
        badge: [1, 2, 3, 4, null],
        total: ['9007199254740993', 12, null]
      }
    }
  },
  默认值与生成列: {
    tables: `
      CREATE TABLE things (
        id uuid PRIMARY KEY, label text NOT NULL DEFAULT 'A', slug text GENERATED ALWAYS AS (lower(label)) STORED,
        shelf text, place integer, count integer NOT NULL DEFAULT 0, UNIQUE (shelf, place)
      );
      CREATE UNIQUE INDEX ON things (lower(label), shelf);
    `,
    values: {
      things: { label: ['A', 'b', 'C'], shelf: ['s', 't', null], place: [1, 2, 3, null], count: [0, 5] }
    }
  },
  '数据库顺带改别的行：子记录动一次给上级记一笔，新建的补一条子记录': {
    tables: `
      CREATE TABLE drives (id uuid PRIMARY KEY, name text NOT NULL, touched integer NOT NULL DEFAULT 0);
      CREATE UNIQUE INDEX ON drives (lower(name));
      CREATE TABLE items (id uuid PRIMARY KEY, "driveId" uuid NOT NULL REFERENCES drives ON DELETE CASCADE, title text);
    `,
    serverOnly: `
      CREATE FUNCTION public.touch_drive() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE public.drives SET touched = touched + 1 WHERE id IN (OLD."driveId", NEW."driveId");
        RETURN NULL;
      END $$;
      CREATE TRIGGER touch_drive AFTER INSERT OR UPDATE OR DELETE ON public.items
        FOR EACH ROW EXECUTE FUNCTION public.touch_drive();
      CREATE FUNCTION public.add_readme() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO public.items VALUES (overlay(NEW.id::text PLACING '2222' FROM 10 FOR 4)::uuid, NEW.id, '说明');
        RETURN NULL;
      END $$;
      CREATE TRIGGER add_readme AFTER INSERT ON public.drives FOR EACH ROW EXECUTE FUNCTION public.add_readme();
    `,
    values: {
      drives: { name: ['a', 'b', 'c'], touched: [] },
      items: { driveId: to('drives', { required: true }), title: TEXTS }
    }
  },
  '数据库没建外键，引用只在设备上查': {
    tables: `
      CREATE TABLE targets (id uuid PRIMARY KEY, title text);
      CREATE TABLE links (id uuid PRIMARY KEY, "targetId" uuid, title text);
    `,
    deviceOnly: `ALTER TABLE links ADD FOREIGN KEY ("targetId") REFERENCES targets;`,
    values: { targets: { title: TEXTS }, links: { targetId: to('targets'), title: TEXTS } }
  },
  '必填的上级：最上面的指着自己，同一个上级下不重名': {
    tables: `
      CREATE TABLE dirs (
        id uuid PRIMARY KEY, "parentId" uuid NOT NULL REFERENCES dirs ON DELETE CASCADE, name text NOT NULL, note text,
        UNIQUE ("parentId", name)
      );
    `,
    values: { dirs: { parentId: to('dirs', { required: true }), name: ['a', 'b', 'c'], note: TEXTS } }
  },
  不是根的一定要有上级: {
    tables: `
      CREATE TABLE menus (
        id uuid PRIMARY KEY, "parentId" uuid REFERENCES menus ON DELETE CASCADE, root boolean NOT NULL,
        slug text NOT NULL UNIQUE, CHECK (root OR "parentId" IS NOT NULL)
      );
    `,
    values: { menus: { parentId: to('menus'), root: [true, false], slug: ['a', 'b', 'c', 'd', 'e'] } }
  },
  '上级删掉就挪到最上面，同级不重名，顶层也算一级': {
    tables: `
      CREATE TABLE drawers (id uuid PRIMARY KEY, "parentId" uuid REFERENCES drawers ON DELETE SET NULL, name text NOT NULL);
      CREATE UNIQUE INDEX ON drawers (COALESCE("parentId"::text, ''), name);
    `,
    values: { drawers: { parentId: to('drawers'), name: ['a', 'b', 'c', 'd'] } }
  },
  '区间排他：时段不重叠': {
    tables: `
      CREATE TABLE stays (
        id uuid PRIMARY KEY, day integer NOT NULL, days integer NOT NULL, note text,
        EXCLUDE USING gist (int4range(day, day + days) WITH &&)
      );
    `,
    values: { stays: { day: upTo(6), days: [1, 1, 2], note: TEXTS } }
  }
};

const values = Object.assign({}, ...Object.values(structures).map(structure => structure.values));
const entities = Object.fromEntries(Object.keys(values).map(table => [table, table[0].toUpperCase() + table.slice(1)]));

/** @type {import('./supabase-change-log.testkit.mjs').Server} */
let server;
/** @type {import('./supabase-change-log.testkit.mjs').Device} */
let amy;
/** @type {import('./supabase-change-log.testkit.mjs').Device} */
let ben;

before(async () => {
  const join = part =>
    Object.values(structures)
      .map(structure => structure[part] ?? '')
      .join('\n');
  server = await createServer({
    tables: join('tables'),
    serverOnly: join('serverOnly'),
    deviceOnly: join('deviceOnly'),
    entities
  });
  [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await server.db.exec(recorder(amy.schema));
});
after(() => server.close());

/** 离线那台设备的日志由本地库的触发器记，外键连带改到的也在里面，跟客户端一样；JSON 放不下的整数写成字符串 */
const recorder = schema => `
  CREATE TABLE ${schema}._edits (n serial PRIMARY KEY, "table" text, type text, id text, before jsonb, after jsonb);
  CREATE FUNCTION ${schema}._wire(p_row jsonb) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_object_agg(key, CASE
      WHEN jsonb_typeof(value) = 'number' AND abs((value #>> '{}')::numeric) > 9007199254740991 THEN to_jsonb(value #>> '{}')
      ELSE value
    END) FROM jsonb_each(p_row)
  $$;
  CREATE FUNCTION ${schema}._record() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    INSERT INTO ${schema}._edits ("table", type, id, before, after) VALUES (
      TG_TABLE_NAME, TG_OP, COALESCE(NEW.id, OLD.id)::text, ${schema}._wire(to_jsonb(OLD)), ${schema}._wire(to_jsonb(NEW))
    );
    RETURN NULL;
  END $$;
  ${Object.keys(values)
    .map(
      table => `CREATE TRIGGER record AFTER INSERT OR UPDATE OR DELETE ON ${schema}.${table}
        FOR EACH ROW EXECUTE FUNCTION ${schema}._record();`
    )
    .join('\n')}
`;

/** 固定种子的随机数，取 0 到 1 */
const seeded = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
};

/** 一种结构的表此刻的全部内容，写成文本：大整数也比得出差别 */
const contents = (schema, structure) =>
  server.rows(
    `${Object.keys(structure.values)
      .map(
        table =>
          `SELECT '${table}' AS "table", id::text, to_jsonb(source.*)::text AS row FROM ${schema}.${table} AS source`
      )
      .join(' UNION ALL ')} ORDER BY 1, 2`
  );

/** 每一步做什么，出现几次就占几份；RELAY 是接力：一条换个值，另一条接过它原来的值 */
const KINDS = ['INSERT', 'INSERT', 'INSERT', 'UPDATE', 'UPDATE', 'UPDATE', 'UPDATE', 'RELAY', 'DELETE', 'DELETE'];

/** 在离线的设备上随便改，只碰一种结构的表 */
class Scribbler {
  #structure;
  #random;
  #tables;
  #serial = 0;
  #localId;
  /** 每张表此刻有哪些记录 */
  #ids;
  /** 每张表删过哪些编号：新建时有时拿来再用 */
  #removed;

  constructor(structure, seed, firstLocalId) {
    this.#structure = structure;
    this.#random = seeded(seed);
    this.#tables = Object.keys(structure.values);
    this.#localId = firstLocalId;
    this.#removed = Object.fromEntries(this.#tables.map(table => [table, []]));
  }

  chance = share => this.#random() < share;
  number = (least, most) => least + Math.floor(this.#random() * (most - least + 1));

  /** 做几步，交回要推的源变更；新建了又删掉的不推 */
  work = async steps => {
    await server.db.exec(`TRUNCATE ${amy.schema}._edits`);
    this.#ids = await this.#listed();
    for (let done = 0, tries = 0; done < steps && tries < steps * 10; tries++) done += await this.#step();
    const edits = await server.rows(`SELECT * FROM ${amy.schema}._edits ORDER BY n`);
    const changes = edits.map(this.#changeOf).filter(change => change !== null);
    const keyOf = change => `${change.table}:${change.entityId}`;
    const vanished = new Set(
      [...Map.groupBy(changes, keyOf)]
        .filter(([, own]) => own[0].type === 'INSERT' && own.at(-1).type === 'DELETE')
        .map(([key]) => key)
    );
    return changes.filter(change => !vanished.has(keyOf(change)));
  };

  #pick = list => list[Math.floor(this.#random() * list.length)];

  /** 随便做一步，做成了算 1 */
  #step = async () => {
    const table = this.#pick(this.#tables);
    const own = this.#ids[table];
    const type = own.length < 2 ? 'INSERT' : this.#pick(KINDS);
    if (type === 'RELAY') return this.#relay(table);
    const entityId = type === 'INSERT' ? this.#newId(table) : this.#pick(own);
    // 有时一句删掉几条，或者整张表：互相引用、又没写级联的只能一起删
    const share = this.#pick([0, 0, 0, 0.3, 1]);
    const deleted = [entityId, ...own.filter(() => this.chance(share))];
    const done = await this.#apply({ table, type, entityId, patch: this.#patchOf(table, type, entityId) }, deleted);
    const before = this.#ids;
    this.#ids = await this.#listed();
    for (const name of this.#tables) {
      this.#removed[name].push(...before[name].filter(value => !this.#ids[name].includes(value)));
    }
    return done;
  };

  #relay = async table => {
    const plain = Object.entries(this.#structure.values[table]).filter(([, allowed]) => allowed.length > 0);
    const [name, allowed] = this.#pick(plain);
    const [giver, taker] = [this.#pick(this.#ids[table]), this.#pick(this.#ids[table])];
    const [{ value }] = await server.rows(
      `SELECT to_jsonb("${name}") AS value FROM ${amy.schema}.${table} WHERE id::text = $1`,
      [giver]
    );
    const update = (entityId, next) =>
      this.#apply({ table, type: 'UPDATE', entityId, patch: { [name]: next } }, [entityId]);
    return (await update(giver, this.#pick(allowed))) && update(taker, value);
  };

  /** 在本地照做，约束不许就算没做 */
  #apply = async (change, deleted) => {
    try {
      await amy.apply(change, deleted);
      return 1;
    } catch (error) {
      if (error.code?.startsWith('23')) return 0;
      throw error;
    }
  };

  #listed = async () => {
    const queries = this.#tables.map(table => `SELECT '${table}' AS "table", id::text FROM ${amy.schema}.${table}`);
    const rows = await server.rows(`${queries.join(' UNION ALL ')} ORDER BY 1, 2`);
    return Object.fromEntries(
      this.#tables.map(table => [table, rows.filter(row => row.table === table).map(row => row.id)])
    );
  };

  #newId = table => {
    const free = this.#removed[table].filter(value => !this.#ids[table].includes(value));
    if (free.length > 0 && this.chance(0.3)) return this.#pick(free);
    this.#serial += 1;
    return this.#structure.integerIds ? String(this.#serial) : id(this.#serial);
  };

  /** 新建给每一列，修改给一到几列 */
  #patchOf = (table, type, entityId) => {
    const columns = Object.entries(this.#structure.values[table]).filter(([, allowed]) => allowed.length !== 0);
    const [certain] = this.#pick(columns);
    const chosen = columns.filter(([name]) => type === 'INSERT' || name === certain || this.chance(0.3));
    const patch = chosen.map(([name, allowed]) => [name, this.#valueOf(table, allowed, entityId)]);
    return Object.fromEntries(type === 'INSERT' ? [['id', entityId], ...patch] : patch);
  };

  #valueOf = (table, allowed, entityId) => {
    if (Array.isArray(allowed)) return this.#pick(allowed);
    if (allowed.table === table && !allowed.older && this.chance(0.1)) return entityId;
    if (!allowed.required && this.chance(0.15)) return null;
    return this.#pick(this.#ids[allowed.table].filter(value => !allowed.older || value < entityId)) ?? null;
  };

  /** 本地触发器记下的一步写成源变更：新建、删除是整行，修改只有改到的列；生成列不带，一列都没改到的不算 */
  #changeOf = ({ table, type, id: entityId, before, after }) => {
    const names = Object.keys(this.#structure.values[table]);
    const columns =
      type === 'UPDATE' ? names.filter(name => !isDeepStrictEqual(before[name], after[name])) : ['id', ...names];
    if (columns.length === 0) return null;
    const part = row => row && Object.fromEntries(columns.map(name => [name, row[name]]));
    this.#localId += 1;
    return sourceChange({
      ...{ entity: entities[table], table, entityId, type, clientId: amy.clientId, localId: this.#localId },
      ...{ patch: part(after), inversePatch: part(before) }
    });
  };
}

/** 照客户端的次序拼：新建与修改先父表后子表，删除反过来 */
const orderedPayload = (changes, structure) => {
  const tables = Object.keys(structure.values);
  const { upserts, updates, deletes } = payloadOf(changes);
  const parentsFirst = (a, b) => tables.indexOf(a.table) - tables.indexOf(b.table);
  return {
    upserts: upserts.sort(parentsFirst),
    updates: updates.sort(parentsFirst),
    deletes: deletes.sort((a, b) => parentsFirst(b, a)),
    changes
  };
};

/** 推一次，交回是不是全收下了。同一张表里互相引用的两条新建、互换唯一值的两条，数据库收不下：前者逐条被拒，后者整批退回 */
const push = async (payload, partials) => {
  try {
    const result = await server.call(AMY, payload);
    for (const device of [amy, ...partials.map(item => item.device)]) device.acknowledge(result);
    return result.entity_results.every(item => item.status === 'applied');
  } catch (error) {
    if (['23505', '23P01'].includes(error.code)) return false;
    throw error;
  }
};

/** 按条件同步的设备开过几台 */
let partial = 0;

/** 筛随便一列：等于、不等于随便一个值，或者为空、不为空 */
const ruleOf = (columns, pick) => {
  const [field, allowed] = pick(Object.entries(columns).filter(([, allowed]) => allowed.length > 0));
  const value = pick(allowed);
  const plain = value === null || typeof value === 'object';
  return { field, value, operator: pick(plain ? ['null', 'notNull'] : ['=', '!=', 'null', 'notNull']) };
};

/**
 * 按条件同步的设备，一台只管一张表：每张表一台只看的、一台推的（`pusher`，和离线改的那台是同一台）。
 * 不建外键与唯一约束：条件外的记录它们本来就没有，存不存得下由应用的条件决定，这里只看内容
 */
const partialDevices = async (structure, pick) => {
  const opened = [];
  for (const [table, columns] of Object.entries(structure.values)) {
    for (const pusher of [false, true]) {
      const schema = `partial_${++partial}`;
      await server.db.exec(`
        CREATE SCHEMA ${schema};
        CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING GENERATED, PRIMARY KEY (id));
      `);
      const names = new Map([[table, amy.columns(table)]]);
      const device = new Device(server, schema, pusher ? AMY : BEN, schema, names);
      opened.push({ table, rule: ruleOf(columns, pick), pusher, device });
    }
  }
  return opened;
};

/** 推的那台按条件同步时，手里也有自己刚改的；没收下的，换回服务端的样子 */
const takeOver = async ({ device, table }, changes) => {
  const names = device.columns(table).map(name => `"${name}"`);
  const ids = changes.filter(change => change.table === table).map(change => change.entityId);
  await server.db.query(`DELETE FROM ${device.schema}.${table} WHERE id::text = ANY($1)`, [ids]);
  await server.db.query(
    `INSERT INTO ${device.schema}.${table} (${names}) SELECT ${names} FROM ${amy.schema}.${table} WHERE id::text = ANY($1)`,
    [ids]
  );
};

/** 按条件拉一次：符合条件的都在、内容和数据库一样，数据库里已经没有的一条不留。早先符合、现在不符合的旧样子可以留着 */
const assertPartial = async ({ device, table, rule, pusher }, about) => {
  await device.pullWhere(table, rule.field, rule.value, rule.operator);
  const wrong = await server.rows(
    `SELECT id, live.row AS live, held.row AS held
     FROM (SELECT id::text, to_jsonb(source.*) AS row FROM public.${table} AS source) AS live
     FULL JOIN (SELECT id::text, to_jsonb(source.*) AS row FROM ${device.schema}.${table} AS source) AS held USING (id)
     WHERE live.row IS NULL OR public.rx_jsonb_matches_rule(live.row, $1) AND live.row IS DISTINCT FROM held.row`,
    [JSON.stringify(rule)]
  );
  const who = `${pusher ? '推的' : '只看的'}设备，${table} 只要 ${rule.field} ${rule.operator} ${JSON.stringify(rule.value)}`;
  assert.deepEqual(wrong, [], `${who}，${about}`);
};

let localIds = 0;

for (const [index, [name, structure]] of Object.entries(structures).entries()) {
  test(`随机推送｜${name}`, async t => {
    const tables = Object.keys(structure.values);
    // 从眼下的日志接着往后拉：前一种结构失败了，不连累这一种
    for (const device of [amy, ben]) await device.restore(tables);
    const scribbler = new Scribbler(structure, SEED + index, localIds);
    const dice = seeded(SEED * 100 + index);
    const partials = await partialDevices(structure, list => list[Math.floor(dice() * list.length)]);
    const [viewers, pushers] = [partials.filter(item => !item.pusher), partials.filter(item => item.pusher)];
    let accepted = 0;
    let written = 0;
    for (let round = 1; round <= PUSHES; round++) {
      const changes = await scribbler.work(scribbler.number(4, 16));
      if (changes.length === 0) continue;
      localIds = changes.at(-1).localId;
      for (const item of pushers) await takeOver(item, changes);
      const mark = await server.mark();
      const whole = await push(orderedPayload(changes, structure), pushers);
      const logs = await server.logs(mark);
      written += logs.length;
      accepted += whole ? 1 : 0;

      const told = list => list.map(log => `  ${lineOf(log)} ${JSON.stringify(log.patch)}`).join('\n');
      const about = `第 ${round} 次推送\n推的：\n${told(changes)}\n日志：\n${told(logs)}`;
      const expected = await contents('public', structure);
      await assert.doesNotReject(ben.pull, `拉取的设备存不下，${about}`);
      assert.deepEqual(await contents(ben.schema, structure), expected, `拉取的设备和数据库不同，${about}`);
      for (const item of viewers.filter(() => round === PUSHES || dice() < 0.6)) await assertPartial(item, about);
      // 有没收下的：客户端会撤回本地的改动，这里重新装上服务端的样子
      if (!whole) await amy.restore(tables);
      for (const item of whole ? [] : pushers) {
        await takeOver(item, changes);
        await assertPartial(item, about);
      }
      if (round % 2 === 0) amy.reopen();
      // 有时没拉就接着改，最后一次一定拉。日志里有它手里没有的新行，就先拉：没拉到就把上级删掉、把唯一值让给别的，
      // 设备走到了日志前面，那条新行怎么排都存不下。客户端每次推送之前都先拉
      const unknown = logs.some(log => log.type === 'INSERT' && !log.localId);
      if (round % 3 === 0 && round < PUSHES && !unknown) continue;
      await assert.doesNotReject(amy.pull, `推送的设备存不下，${about}`);
      assert.deepEqual(await contents(amy.schema, structure), expected, `推送的设备和数据库不同，${about}`);
      for (const item of pushers) await assertPartial(item, about);
    }
    t.diagnostic(`推了 ${PUSHES} 次，全收下 ${accepted} 次，日志 ${written} 条`);
    assert.ok(written >= PUSHES, '日志太少，这组随机数不顶用');
  });
}

test('随机推送都推完之后，收集表是空的', async () => {
  assert.deepEqual(await server.rows(`SELECT * FROM public.rx_change_pending`), []);
});
