import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  alike,
  AMY,
  BEN,
  createServer,
  failure,
  id,
  lineOf,
  outcomes,
  payloadOf,
  sourceChange,
  sqlFile
} from './supabase-change-log.testkit.mjs';
import {
  assertSynced,
  downgradeScripts,
  everything,
  logContent,
  pullBucket,
  refusal,
  rehearse,
  releasedPlatform,
  runBatch,
  upgradeScripts
} from './supabase-upgrade.testkit.mjs';

// 旧库升级（US-250）：一条命令、一个事务，跑完日志就照业务表重做好。这一份用 0.0.31 的库验重做的结果、停下来等人确认的
// 几种情况、中途断掉与漏跑。后来才加的列在 supabase-change-log-rebuild-columns.spec.mjs，该填哪个值在
// supabase-change-log-rebuild-values.spec.mjs，补齐脚本在 supabase-change-log-rebuild-completion.spec.mjs，升级过的库再跑一遍在
// supabase-change-log-rebuild-again.spec.mjs，退回旧版在 supabase-change-log-downgrade.spec.mjs。

const released = await releasedPlatform('v0.0.31');
const skip = !released && 'git 里没有 v0.0.31 标签（浅克隆），旧库造不出来';

const tables = `
  CREATE TABLE folders (id uuid PRIMARY KEY, name text, "parentId" uuid REFERENCES folders ON DELETE SET NULL);
  CREATE TABLE files (
    id uuid PRIMARY KEY, name text, source text, price numeric(12, 2), meta text,
    "folderId" uuid REFERENCES folders ON DELETE SET NULL, "updatedAt" timestamptz(3)
  );
  CREATE TABLE pages (id uuid PRIMARY KEY, slug text UNIQUE);
  CREATE TABLE teams (id uuid PRIMARY KEY, name text, "leaderId" uuid);
  CREATE TABLE members (id uuid PRIMARY KEY, name text, "teamId" uuid NOT NULL REFERENCES teams);
  ALTER TABLE teams ADD FOREIGN KEY ("leaderId") REFERENCES members;
  CREATE TABLE staff (id uuid PRIMARY KEY, name text, salary integer);
  CREATE TABLE diaries (id uuid PRIMARY KEY, owner uuid, body text);
  CREATE TABLE docs (id uuid PRIMARY KEY, title text, team text);
`;

const entities = {
  folders: 'Folder',
  files: 'File',
  pages: 'Page',
  teams: 'Team',
  members: 'Member',
  staff: 'Staff',
  diaries: 'Diary',
  docs: 'Doc'
};
/** 没有分区、登录用户每一行每一列都读得到的表 */
const open = ['folders', 'files', 'pages', 'teams', 'members'];

/** 部署方自己的覆盖：登录用户能读两个团队的分区 */
const overrides = `
  CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT ARRAY['public', 'team:east', 'team:west']::text[]
  $$;
`;

const serverOnly = `
  ALTER TABLE public.docs ADD rx_bucket text GENERATED ALWAYS AS ('team:' || team) STORED;
  SELECT public.rx_enable_sync_for_table('docs', 'public', 'Doc');
  ${overrides}
  ALTER TABLE public.diaries ENABLE ROW LEVEL SECURITY;
  CREATE POLICY own_diary ON public.diaries TO authenticated USING (owner = (SELECT auth.uid()));
  CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void
  LANGUAGE sql AS $$ INSERT INTO realtime.messages (topic, extension, payload) VALUES (topic, event, payload) $$;
`;

/** 编辑时间：某天八点过几分 */
const at = minute => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString();

/** 同一个 uuid 的两种写法 */
const lower = 'abcdef00-1111-4111-8111-111111111111';
const upper = lower.toUpperCase();

/**
 * 一个用了一阵子的 0.0.31 的库：有推送、有直接改表，也有日志没跟上业务表的行。
 * `ben` 停在中途，还攒着一处没推的修改；`amy` 最后那次推送没等到答复
 */
const oldDatabase = async () => {
  const server = await createServer({ tables, serverOnly, entities, platform: released });
  const amy = await server.device(AMY, 'amy-phone');
  const ben = await server.device(BEN, 'ben-laptop');
  const unlogged = sql => server.db.exec(`BEGIN; SET LOCAL rx.sync_enabled = 'false'; ${sql} COMMIT;`);

  await unlogged(`
    INSERT INTO public.folders (id, name) VALUES ('${id(1)}', '登记同步之前就在');
    INSERT INTO public.files (id, name, "updatedAt") VALUES ('${id(9)}', '也是', '${at(0)}');
  `);
  await amy.restore(open);
  await ben.restore(open);
  await amy.edit(
    ['folders', 'INSERT', id(2), { name: '二' }, at(1)],
    ['folders', 'INSERT', id(3), { name: '三', parentId: id(2) }, at(1)],
    ['files', 'INSERT', id(1), { name: '甲', source: '扫描', price: '12.50', folderId: id(2) }, at(1)],
    ['files', 'INSERT', id(2), { name: '乙', source: '上传', price: null, meta: { pages: 3 }, folderId: id(1) }, at(2)],
    ['files', 'INSERT', id(3), { name: '丙' }, at(2)],
    ['pages', 'INSERT', id(1), { slug: 'home' }, at(2)]
  );
  await amy.push();
  await ben.pull();
  await ben.edit(['files', 'UPDATE', id(2), { source: '本机改的' }, at(40)]);

  await amy.edit(
    ['files', 'UPDATE', id(1), { name: '甲二' }, at(10)],
    ['files', 'UPDATE', id(1), { price: '13.50' }, at(12)]
  );
  await amy.edit(['folders', 'DELETE', id(2)], ['files', 'DELETE', id(3)]);
  await amy.edit(['pages', 'UPDATE', id(1), { slug: 'about' }, at(13)]);
  await amy.push();
  await amy.edit(['pages', 'INSERT', id(2), { slug: 'home' }, at(14)]);
  await amy.push();
  await amy.edit(
    ['docs', 'INSERT', id(1), { title: '一', team: 'east' }, at(20)],
    ['docs', 'INSERT', id(2), { title: '二', team: 'east' }, at(20)],
    ['docs', 'INSERT', id(3), { title: '三', team: 'west' }, at(20)],
    ['docs', 'INSERT', id(4), { title: '四', team: 'east' }, at(20)]
  );
  await amy.push();
  // 手写的两次推送：一次把编号写成了大写，一次没带客户端编号
  const byHand = (entity, table, row, source) => ({
    upserts: [{ schema: 'public', table, data: [row] }],
    changes: [sourceChange({ entity, table, entityId: row.id, patch: row, localId: 1, createdAt: at(15), ...source })]
  });
  await server.call(
    AMY,
    byHand('File', 'files', { id: upper, name: '大写', source: null }, { clientId: 'amy-tablet' })
  );
  const typed = byHand('Page', 'pages', { id: id(3), slug: 'contact' });
  await server.call(AMY, typed);

  await server.db.exec(`
    INSERT INTO public.folders (id, name) VALUES ('${id(5)}', '五'), ('${id(6)}', '六');
    UPDATE public.folders SET "parentId" = '${id(6)}' WHERE id = '${id(5)}';
    UPDATE public.folders SET "parentId" = '${id(5)}' WHERE id = '${id(6)}';
    INSERT INTO public.teams (id, name) VALUES ('${id(1)}', '东队');
    INSERT INTO public.members (id, name, "teamId") VALUES ('${id(1)}', '队长', '${id(1)}');
    UPDATE public.teams SET "leaderId" = '${id(1)}';
    INSERT INTO public.staff (id, name, salary) VALUES ('${id(1)}', '老张', 100);
    INSERT INTO public.diaries (id, owner, body) VALUES ('${id(1)}', '${AMY}', '私密');
    REVOKE SELECT ON public.staff FROM authenticated;
    GRANT SELECT (id, name) ON public.staff TO authenticated;
  `);
  await amy.edit(['files', 'UPDATE', id(1), { source: '没等到答复' }, at(30)]);
  await amy.push({ lost: true });

  // 日志没跟上业务表的行
  await unlogged(`
    UPDATE public.files SET name = '库里改的' WHERE id = '${id(2)}';
    UPDATE public.docs SET title = '库里改的' WHERE id = '${id(1)}';
    UPDATE public.docs SET team = 'west' WHERE id = '${id(2)}';
    DELETE FROM public.docs WHERE id = '${id(3)}';
    INSERT INTO public.docs (id, title, team) VALUES ('${id(5)}', '五', 'east');
  `);
  // 登记同步之前就在的行，可以不属于任何分区
  await server.db.exec(`
    ALTER TABLE public.docs DISABLE TRIGGER USER;
    INSERT INTO public.docs (id, title) VALUES ('${id(6)}', '没有团队');
    ALTER TABLE public.docs ENABLE TRIGGER USER;
  `);
  // 旧日志里几种不往新日志写的：编号这张表存不下的、没写分区的、实体已经没有表的、带着表里没有的列的
  await server.db.exec(`
    INSERT INTO public.rx_change (namespace, entity, "entityId", type, patch, "branchId", "clientId", "localId", "createdAt") VALUES
      ('public', 'File', 'draft', 'DELETE', NULL, 'main', 'old-phone', 1, '${at(3)}'),
      ('public', 'Doc', '${id(1)}', 'UPDATE', '{"title": "没写分区"}', 'main', 'old-phone', 2, '${at(3)}'),
      ('public', 'Memo', '${id(1)}', 'INSERT', '{"text": "便签"}', 'main', 'old-phone', 3, '${at(3)}'),
      ('public', 'File', '${id(2)}', 'UPDATE', '{"color": "red"}', 'main', 'old-phone', 4, '${at(3)}');
  `);
  return { server, amy, ben, typed };
};

const confirmed = { 'rx.change_log_confirmed': 'on' };

describe('0.0.31 的库一次升好', { skip }, () => {
  /** @type {import('./supabase-change-log.testkit.mjs').Server} */
  let server;
  let amy;
  let ben;
  let typed;
  let scripts;
  let messages;
  /** 重做之后的日志：{ 实体: 日志[] }，按落库次序 */
  let rebuilt;

  before(async () => {
    ({ server, amy, ben, typed } = await oldDatabase());
    scripts = await upgradeScripts({ overrides });
  });
  after(() => server?.close());

  test('要人先看过的一次列全再停下，什么都没改', async () => {
    const before = await everything(server.db);
    assert.equal(
      await refusal(server.db, scripts),
      [
        'rx: check these before the change log is rebuilt, nothing was changed',
        '  public.diaries: its read policies do not open every row to every signed-in user, the change log does',
        '  public."Memo": the change log has this entity, no table is registered for it',
        '  public.files.color: the change log has values for it, the table has no such column',
        '  public.files.meta: devices write JSON, the column is text',
        [
          'for tables and columns the application still declares, add the script of entityTablesSql() to the command',
          'run the whole upgrade again',
          "when every line is fine as the database has it, after SET rx.change_log_confirmed = 'on'"
        ].join('; ')
      ].join('\n')
    );
    assert.deepEqual(await everything(server.db), before);
  });

  test('确认之后接着做完，中途没有实时通知，之后的推送照常通知', async () => {
    const sent = () => server.rows(`SELECT count(*)::int AS count FROM realtime.messages`);
    const before = await sent();
    messages = await runBatch(server.db, scripts, confirmed);
    rebuilt = Object.groupBy(await server.logs(), log => log.entity);
    assert.deepEqual(await sent(), before);
    assert.match(messages.join('\n'), /NOTICE: rx: confirmed before the change log is rebuilt\n {2}public\.diaries: /);

    const mark = await server.mark();
    const tablet = await server.device(AMY);
    await tablet.edit(['folders', 'INSERT', id(20), { name: '升级之后' }]);
    await tablet.push();
    assert.equal((await sent())[0].count, before[0].count + 1);
    assert.deepEqual((await server.logs(mark)).map(lineOf), ['INSERT Folder 20']);
  });

  test('新设备从头拉一遍、落后的设备接着拉，停在哪一条之后都存得下，拉完跟数据库一样', async () => {
    const fresh = await server.device(BEN);
    await fresh.pull();
    await assertSynced(fresh, ...open);
    await ben.pull();
    await assertSynced(ben, ...open);
    // 停在中途的设备攒着的修改，拉完照样推得上去
    await ben.push();
    assert.equal((await server.table('files'))[2].source, '本机改的');
  });

  test('每条记录写成一条整行的新增；已经没有的写一条删除，不按条件筛', () => {
    const lines = entity => rebuilt[entity].map(lineOf);
    assert.deepEqual(lines('File').sort(), [
      'DELETE File 3',
      `DELETE File ${upper}`,
      'INSERT File 1',
      'INSERT File 2',
      'INSERT File 9',
      `INSERT File ${lower}`
    ]);
    assert.deepEqual(lines('Page'), ['INSERT Page 1', 'INSERT Page 2', 'INSERT Page 3']);
    const removed = rebuilt.File.filter(log => log.type === 'DELETE');
    assert.deepEqual(
      removed.map(log => [log.beforeData.id, log.beforeData.name, log.snapshotComplete]),
      [
        [id(3), '丙', false],
        [upper, '大写', false]
      ]
    );
    // 同一条记录先删旧写法，再写它的新增
    const written = lines('File');
    assert.ok(written.indexOf(`DELETE File ${upper}`) < written.indexOf(`INSERT File ${lower}`));
  });

  test('编辑时间沿用旧日志的，每一列另记自己最后改的时间；日志里没有过的行用它自己的更新时间', () => {
    const [first, second, , never] = [1, 2, 3, 9].map(n =>
      rebuilt.File.find(log => log.type === 'INSERT' && log.entityId === id(n))
    );
    const time = log => log.createdAt.toISOString();
    assert.equal(time(first), at(30));
    assert.deepEqual(first.columnTimes, {
      name: at(10),
      price: at(12),
      folderId: at(1),
      meta: at(1),
      updatedAt: at(1)
    });
    assert.equal(first.patch.folderId, null);
    assert.equal(first.patch.price, '13.50');
    // 设备一直用字符串写的数字列，空的还是空，不写成别的
    assert.equal(second.patch.price, null);
    assert.equal(time(never), at(0));
    assert.equal(never.columnTimes, null);
    // 从来没有谁提过的空列不写，设备自己填默认值
    assert.deepEqual(never.patch, {
      id: id(9),
      name: '也是',
      updatedAt: at(0).replace('Z', '+00:00').replace('.000', '')
    });
  });

  test('互相引用的记录先写成没有上级，最后补一条写上', () => {
    const linked = rebuilt.Folder.filter(log => [id(5), id(6)].includes(log.entityId));
    assert.deepEqual(
      linked.map(log => log.type),
      ['INSERT', 'INSERT', 'UPDATE']
    );
    const [first, second, last] = linked;
    assert.deepEqual([first.patch.parentId, second.patch.parentId], [null, first.entityId]);
    assert.deepEqual([last.entityId, last.patch.parentId], [first.entityId, second.entityId]);
    assert.deepEqual(
      rebuilt.Team.map(log => [log.type, log.patch.leaderId]),
      [
        ['INSERT', null],
        ['UPDATE', id(1)]
      ]
    );
  });

  test('表里存不下的编号不写进日志，旧日志整份留在存档里；存档客户端读不到', async () => {
    assert.match(
      messages.join('\n'),
      /left in rx_change_before_rebuild, the table cannot hold these ids\n {2}public\.files: 1, for example draft/
    );
    const kept = await server.rows(
      `SELECT "entityId" FROM public.rx_change_before_rebuild WHERE "clientId" = 'old-phone' ORDER BY id`
    );
    assert.deepEqual(
      kept.map(log => log.entityId),
      ['draft', id(1), id(1), id(2)]
    );
    for (const user of [AMY, null]) {
      await assert.rejects(
        server.as(user, tx => tx.query('SELECT * FROM public.rx_change_before_rebuild')),
        { code: '42501' }
      );
    }
  });

  test('没有读取权限的列：日志里没有，历史里还在', async () => {
    assert.deepEqual(
      rebuilt.Staff.map(log => log.patch),
      [{ id: id(1), name: '老张' }]
    );
    assert.doesNotMatch(JSON.stringify(rebuilt.Staff), /salary/);
    const [recorded] = await server.rows(`SELECT "afterData" FROM public.rx_change_history WHERE entity = 'Staff'`);
    assert.equal(recorded.afterData.salary, 100);
  });

  test('有分区的表：旧日志留着，跟业务表对不上的各补一条；没写分区的移走，不属于任何分区的行不写', async () => {
    const written = n => rebuilt.Doc.filter(log => log.entityId === id(n)).map(log => `${log.type} ${log.bucket}`);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(written), [
      ['INSERT team:east', 'UPDATE team:east'],
      ['INSERT team:east', 'DELETE team:east', 'INSERT team:west'],
      ['INSERT team:west', 'DELETE team:west'],
      ['INSERT team:east'],
      ['INSERT team:east'],
      []
    ]);
    assert.ok(rebuilt.Doc.every(log => log.patch === null && log.afterData === null));
    // 早就拉到底的设备接着拉，两个分区合起来跟业务表一样
    const [last] = await server.rows(`SELECT max(id)::int AS id FROM public.rx_change_before_rebuild`);
    const device = await server.device(BEN);
    for (const n of [1, 2, 3, 4]) {
      await device.apply({
        table: 'docs',
        type: 'INSERT',
        entityId: id(n),
        patch: { id: id(n), title: '旧的', team: '旧的' }
      });
    }
    await pullBucket(device, 'docs', 'team:east', last.id);
    await pullBucket(device, 'docs', 'team:west', last.id);
    const [local, remote] = [await device.table('docs'), await server.table('docs')];
    for (const n of [1, 2, 5]) assert.equal(local[n].title, remote[n].title);
    assert.deepEqual(Object.keys(local), ['1', '2', '4', '5']);
  });

  test('升级前推过、没等到答复的，升级后原样再推：不写第二遍，也不盖别人后来的修改', async () => {
    await server.db.exec(`
      UPDATE public.files SET source = '别人后来改的' WHERE id = '${id(1)}';
      UPDATE public.pages SET slug = '别人后来改的' WHERE id = '${id(3)}';
    `);
    const rows = async () => [await server.table('files'), await server.table('pages')];
    const before = await rows();
    const mark = await server.mark();
    const again = [await amy.push(), await server.call(AMY, typed)];
    assert.deepEqual(
      again.map(result => [Object.values(outcomes(result)), result.changes]),
      [
        [['applied'], 0],
        [['applied'], 0]
      ]
    );
    assert.deepEqual(await server.logs(mark), []);
    assert.deepEqual(await rows(), before);
  });

  test('客户端编号仍归原来用它推送的账号：接着推，日志上照样写它', async () => {
    const mark = await server.mark();
    await amy.edit(['files', 'UPDATE', id(1), { name: '接着改' }]);
    await amy.push();
    assert.deepEqual(
      (await server.logs(mark)).map(log => log.clientId),
      ['amy-phone']
    );
    const owners = await server.rows(
      `SELECT "clientId", "ownerId" FROM public.rx_push_client WHERE "clientId" !~ '^device' ORDER BY 1`
    );
    assert.deepEqual(owners, [
      { clientId: 'amy-phone', ownerId: AMY },
      { clientId: 'amy-tablet', ownerId: AMY },
      { clientId: 'ben-laptop', ownerId: BEN },
      // 历史里查不到是谁推的
      { clientId: 'old-phone', ownerId: '' }
    ]);
  });

  test('整条命令再跑一遍：什么都不变', async () => {
    const before = await everything(server.db);
    const again = await runBatch(server.db, scripts);
    assert.deepEqual(
      again.filter(line => line.includes('rx:')),
      ['NOTICE: rx: the change log has been rebuilt before, nothing to do']
    );
    assert.deepEqual(await everything(server.db), before);
  });
});

/** 一台刚做完首次同步、之后没再拉过的设备 */
const stopped = async server => {
  const device = await server.device(BEN);
  await device.restore();
  return device;
};

/** 编码不许重复的一张表 */
const shelves = {
  tables: 'CREATE TABLE shelves (id uuid PRIMARY KEY, code text NOT NULL UNIQUE)',
  entities: { shelves: 'Shelf' },
  platform: released
};
const recode = (n, code) => `UPDATE public.shelves SET code = '${code}' WHERE id = '${id(n)}'`;

test('两条记录换过唯一值：停在哪一步的设备接着拉，每一条之后都存得下', { skip }, async t => {
  const server = await createServer(shelves);
  t.after(() => server.close());
  const devices = [];
  for (const sql of [
    `INSERT INTO public.shelves VALUES ('${id(1)}', 'A'), ('${id(2)}', 'B'), ('${id(3)}', 'C')`,
    ...[recode(3, 'D'), recode(1, 'C'), recode(2, 'A'), recode(1, 'B'), recode(3, 'E')]
  ]) {
    await server.db.exec(sql);
    devices.push(await stopped(server));
  }
  await runBatch(server.db, await upgradeScripts());
  // 一号先写成换的时候用过的编码，三条都写完再补上现在的。那个编码三号更早用过，所以三号排在它前面
  assert.deepEqual(
    (await server.logs()).map(log => [lineOf(log), log.patch.code]),
    [
      ['INSERT Shelf 3', 'E'],
      ['INSERT Shelf 1', 'C'],
      ['INSERT Shelf 2', 'A'],
      ['UPDATE Shelf 1', 'B']
    ]
  );
  for (const device of [...devices, await server.device(BEN)]) {
    await device.pull();
    await assertSynced(device, 'shelves');
  }
});

for (const { name, setup, type, extensions, skip: unavailable, values } of alike) {
  test(
    `唯一值按数据库自己的比法：${name}，换过手的编码写法不同，让出的那条照样排在前面`,
    { skip: skip || unavailable },
    async t => {
      const server = await createServer({
        ...shelves,
        tables: `${setup} CREATE TABLE shelves (id uuid PRIMARY KEY, code ${type} UNIQUE);`,
        extensions
      });
      t.after(() => server.close());
      await server.db.exec(`INSERT INTO public.shelves VALUES ('${id(1)}', '${values[1]}')`);
      await server.db.exec(`INSERT INTO public.shelves VALUES ('${id(2)}', '${values[0]}')`);
      const behind = await stopped(server);
      await server.db.exec(`${recode(2, values[2])}; ${recode(1, values[3])}`);
      await runBatch(server.db, await upgradeScripts());
      assert.deepEqual((await server.logs()).map(lineOf), ['INSERT Shelf 2', 'INSERT Shelf 1']);
      for (const device of [behind, await server.device(BEN)]) {
        await device.pull();
        await assertSynced(device, 'shelves');
      }
    }
  );
}

/** 只同步某一个编码的设备，从头拉一遍之后手里有的记录 */
const heldWith = async (server, code) => {
  const filter = { combinator: 'and', rules: [{ field: 'code', operator: '=', value: code }] };
  const pulled = await server.as(BEN, async tx => {
    const sql = `SELECT type, "entityId", patch FROM public.rx_pull_changes(0, 100, 'public', 'Shelf', 'main', $1)`;
    return (await tx.query(sql, [JSON.stringify(filter)])).rows;
  });
  const held = new Map();
  for (const { type, entityId, patch } of pulled) {
    if (type === 'INSERT' || held.has(entityId)) held.set(entityId, { ...held.get(entityId), ...patch });
  }
  return [...held.values()];
};

test('按条件同步的设备只收到现在符合条件的记录，不留下先写成过渡样子的那条', { skip }, async t => {
  const server = await createServer(shelves);
  t.after(() => server.close());
  await server.db.exec(`INSERT INTO public.shelves VALUES ('${id(1)}', 'A'), ('${id(2)}', 'B')`);
  for (const sql of [recode(1, 'C'), recode(2, 'A'), recode(1, 'B')]) await server.db.exec(sql);
  await runBatch(server.db, await upgradeScripts());
  assert.deepEqual((await server.logs()).map(lineOf), ['INSERT Shelf 1', 'INSERT Shelf 2', 'UPDATE Shelf 1']);
  const stored = Object.values(await server.table('shelves'));
  // 一号先写成 C、再补一条改成 B：现在没有谁是 C，要 C 的设备上不该有它
  for (const code of ['A', 'B', 'C']) {
    const wanted = stored.filter(row => row.code === code);
    assert.deepEqual(await heldWith(server, code), wanted, `code = ${code}`);
  }
});

/** 随便改一张座位表：交回的函数每次给出某一组接下来的一句，数据库的约束不许的那句不算 */
const shuffling = seed => {
  let state = seed;
  const pick = list => {
    state = (state * 48271) % 2147483647;
    return list[state % list.length];
  };
  /** 一次操作要写的几句 */
  const operation = team => {
    const seat = () => `'${id(team * 100 + pick([1, 2, 3, 4, 5]))}'`;
    const [one, other, code] = [seat(), seat(), pick([1, 2, 3, 4, 5, 6])];
    const parent = pick(['NULL', seat()]);
    const add = [`INSERT INTO public.seats VALUES (${one}, ${team}, ${code}, ${parent})`];
    // 两条换编码，分三步：两边原来的都记在临时的编码里
    const swap = [
      `UPDATE public.seats AS a SET code = 100 + 10 * a.code + b.code FROM public.seats AS b WHERE a.id = ${one} AND b.id = ${other}`,
      `UPDATE public.seats AS b SET code = (a.code - 100) / 10 FROM public.seats AS a WHERE a.id = ${one} AND a.code > 100 AND b.id = ${other}`,
      `UPDATE public.seats SET code = code % 10 WHERE id = ${one}`
    ];
    return pick([
      add,
      add,
      swap,
      [`DELETE FROM public.seats WHERE id = ${one}`],
      [`UPDATE public.seats SET code = ${code} WHERE id = ${one}`],
      [`UPDATE public.seats SET "parentId" = ${parent} WHERE id = ${one}`]
    ]);
  };
  const waiting = new Map();
  return team => {
    const [sql, ...rest] = waiting.get(team) ?? operation(team);
    waiting.set(team, rest.length > 0 ? rest : undefined);
    return `DO $$ BEGIN ${sql}; EXCEPTION WHEN integrity_constraint_violation THEN NULL; END $$;`;
  };
};

test('四十组记录随便加减、换唯一值、换上级：停在哪一步的设备接着拉，每一条之后都存得下', { skip }, async t => {
  const tables = `CREATE TABLE seats (
    id uuid PRIMARY KEY, team integer NOT NULL, code integer NOT NULL, "parentId" uuid REFERENCES seats, UNIQUE (team, code)
  )`;
  const server = await createServer({ tables, entities: { seats: 'Seat' }, platform: released });
  t.after(() => server.close());
  // 种子是固定的，失败了照原样重来
  const next = shuffling(3);
  const teams = [...Array(40).keys()];
  const devices = [];
  for (let round = 0; round < 32; round++) {
    if (round % 4 === 0) devices.push(await stopped(server));
    await server.db.exec(teams.map(next).join('\n'));
  }
  await runBatch(server.db, await upgradeScripts());
  for (const device of [...devices, await server.device(BEN)]) {
    await device.pull();
    await assertSynced(device, 'seats');
  }
});

/** 编码与标签在一组（team）里都不许重复；箱子同一级里不许重复，顶层也算一级；门必须有厅，厅也能指着门 */
const rings = {
  tables: `
    CREATE TABLE seats (
      id uuid PRIMARY KEY, team integer NOT NULL, code integer NOT NULL, tag integer NOT NULL, "parentId" uuid REFERENCES seats,
      UNIQUE (team, code), UNIQUE (team, tag)
    );
    CREATE TABLE boxes (id uuid PRIMARY KEY, team integer NOT NULL, code integer NOT NULL, "parentId" uuid REFERENCES boxes);
    CREATE UNIQUE INDEX ON boxes (team, COALESCE("parentId", '${id(0)}'), code);
    CREATE TABLE halls (id uuid PRIMARY KEY, team integer NOT NULL, "doorId" uuid);
    CREATE TABLE doors (id uuid PRIMARY KEY, team integer NOT NULL, code integer NOT NULL, "hallId" uuid NOT NULL REFERENCES halls, UNIQUE (team, code));
    ALTER TABLE halls ADD FOREIGN KEY ("doorId") REFERENCES doors;`,
  entities: { seats: 'Seat', boxes: 'Box', halls: 'Hall', doors: 'Door' },
  platform: released
};

/** 几组记录同时照各自的几步改，一步一台停在那里的设备。写法里的 {1} 是组里第几条记录，{team} 是组号 */
const replay = async (server, histories) => {
  const devices = [];
  for (let step = 0; step < Math.max(...histories.map(history => history.length)); step++) {
    const batch = histories.map((history, team) =>
      (history[step] ?? '').replaceAll('{team}', team).replace(/\{(\d)\}/g, (_, n) => `'${id(team * 100 + Number(n))}'`)
    );
    await server.db.exec(batch.join('\n'));
    devices.push(await stopped(server));
  }
  return devices;
};

const set = (table, n, values) => `UPDATE public.${table} SET ${values} WHERE id = {${n}};`;

/** 座位的几步：'1+5' 是新建一号、编码 5，'1=9' 是把一号的编码改成 9；标签跟着编号，'1+5/8' 是标签 8 */
const seats = line =>
  line.split(' ').map(step => {
    const [n, code, tag = n] = step.split(/[+=/]/);
    return step.includes('+') ?
        `INSERT INTO public.seats VALUES ({${n}}, {team}, ${code}, ${tag}, NULL);`
      : set('seats', n, `code = ${code}`);
  });

test('互相等着的，先写成以前有过的样子：挑哪条、挑哪个样子，停在哪一步的设备都存得下', { skip }, async t => {
  const server = await createServer(rings);
  t.after(() => server.close());
  // 每一组盯着一条规则：从重做脚本里拿掉它，那一组就有设备存不下，或者多写一条
  const devices = await replay(server, [
    // 一号、二号互换编码，中间用过 9 的是先新建的那条；是后新建的那条
    seats('1+1 2+2 1=9 2=1 1=2'),
    seats('1+1 2+2 2=9 1=2 2=1'),
    // 门必须有厅。后来的那间厅指着门，门又搬了进去：先空着的是厅，门不用动
    [
      `INSERT INTO public.halls VALUES ({1}, {team}, NULL);`,
      `INSERT INTO public.doors VALUES ({1}, {team}, 7, {1});`,
      set('doors', 1, 'code = 1'),
      `INSERT INTO public.halls VALUES ({2}, {team}, {1});`,
      set('doors', 1, '"hallId" = {2}')
    ],
    // 一号用过 3 和 9。3 现在是三号的，那次改动没有记日志
    [
      ...seats('1+3 2+2 3+8 1=1'),
      `SET rx.sync_enabled = 'false'; ${set('seats', 3, 'code = 3')} RESET rx.sync_enabled;`,
      ...seats('1=9 2=1 1=2')
    ],
    // 一号等二号的编码，也等三号的标签：只换编码的那个样子不要
    [
      ...seats('3+3 4+9 4=6 2+5 2=2'),
      set('seats', 3, 'code = 5, tag = 10'),
      ...seats('1+9/8'),
      set('seats', 1, 'code = 7, tag = 3'),
      ...seats('1=1 2=12 1=2 2=1 5+12')
    ],
    // 一号用过 3 和 5：跟它互等的二号也用过 3，5 是不相干的四号用过的
    seats('4+5 4=6 1+5 2+3 2=1 1=3 1=2 2=7 1=1 2=2 5+7'),
    // 一号跟二号、三号跟四号两圈都想用 5，三号还能用 8
    seats('1+5 1=11 2+12 5+8 5=9 3+8 3=5 3=13 4+14 1=21 2=11 1=12 6+21 3=22 4=13 3=14 7+22'),
    // 一号用 3 要等三号，三号又在等它；用 5 谁也不等
    seats('3+3 3=8 1+3 2+2 1=4 1=1 3=4 4+8 1=5 2=1 1=2'),
    // 一号只能用 5，排在它后面的三号以前用过
    seats('1+4 2+2 3+5 3=6 1=5 1=1 5+4 2=9 1=2 2=1 4+9'),
    // 一号换成 5、三号换成 30 之后，五号又跟三号互等：5 已经有人用了，它只能用 8
    seats('5+30 5=5 5=8 1+5 1=11 2+12 3+31 3=30 5=31 3=13 4+14 6+8 6=9 1=21 2=11 1=12 7+21 3=22 4=13 3=14 8+22'),
    // 一号删掉了，以前在它下面的二号接过它的编码
    [
      ...seats('1+1 2+2'),
      set('seats', 2, '"parentId" = {1}'),
      set('seats', 2, '"parentId" = NULL'),
      'DELETE FROM public.seats WHERE id = {1};',
      ...seats('2=1')
    ]
  ]);
  await runBatch(server.db, await upgradeScripts());
  for (const device of [...devices, await server.device(BEN)]) {
    await device.pull();
    await assertSynced(device, ...Object.keys(rings.entities));
  }
  const moved = (await server.logs()).filter(log => log.entity === 'Hall' || log.entity === 'Door');
  assert.deepEqual(moved.map(lineOf), ['INSERT Hall 201', 'INSERT Hall 202', 'INSERT Door 201', 'UPDATE Hall 202']);
});

test('互相等着、又没有样子可换的：升级照样做完，新设备从头拉得完', { skip }, async t => {
  const server = await createServer(rings);
  t.after(() => server.close());
  const box = (n, code) => `INSERT INTO public.boxes VALUES ({${n}}, {team}, ${code}, NULL);`;
  const devices = await replay(server, [
    // 一号用 41 要等三号，用 42 要等四号，三号、四号又都在等一号
    seats('3+41 3=45 4+42 4=46 1+41 1=42 1=43 1=44 3=43 1=51 4=44 2+52 1=61 2=51 1=52 5+61 6+45 7+46'),
    // 二号到了一号下面，一号用了它在顶层的编码：二号先空着上级，就跟一号重复
    [
      ...[box(1, 2), box(2, 1), box(3, 3), set('boxes', 2, '"parentId" = {3}'), set('boxes', 1, 'code = 1'), box(4, 2)],
      set('boxes', 2, '"parentId" = {1}')
    ]
  ]);
  await runBatch(server.db, await upgradeScripts());
  for (const device of [devices.at(-1), await server.device(BEN)]) {
    await device.pull();
    await assertSynced(device, ...Object.keys(rings.entities));
  }
});

test('互相引用的两条，数据库里没写必填、设备上却必填的那几列：不能先空着写', { skip }, async t => {
  // 船队与船员：删掉船长时置空，两对的先后各不相同。球队与球员：外键没写删除时怎么办，先有的那条一开始就空着。
  // 船队、球队还引用着一个港口，它不在圈里
  const server = await createServer({
    tables: `
      CREATE TABLE ports (id uuid PRIMARY KEY);
      CREATE TABLE crews (id uuid PRIMARY KEY, "portId" uuid REFERENCES ports, "leaderId" uuid);
      CREATE TABLE sailors (id uuid PRIMARY KEY, "crewId" uuid REFERENCES crews);
      ALTER TABLE crews ADD FOREIGN KEY ("leaderId") REFERENCES sailors ON DELETE SET NULL;
      CREATE TABLE teams (id uuid PRIMARY KEY, "portId" uuid REFERENCES ports, "leaderId" uuid);
      CREATE TABLE players (id uuid PRIMARY KEY, "teamId" uuid REFERENCES teams);
      ALTER TABLE teams ADD FOREIGN KEY ("leaderId") REFERENCES players;`,
    deviceOnly: `
      ALTER TABLE crews ALTER "portId" SET NOT NULL;
      ALTER TABLE sailors ALTER "crewId" SET NOT NULL;
      ALTER TABLE teams ALTER "portId" SET NOT NULL;
      ALTER TABLE players ALTER "teamId" SET NOT NULL;`,
    entities: { ports: 'Port', crews: 'Crew', sailors: 'Sailor', teams: 'Team', players: 'Player' },
    platform: released
  });
  t.after(() => server.close());
  await server.db.exec(`
    INSERT INTO public.ports VALUES ('${id(1)}');
    INSERT INTO public.crews VALUES ('${id(1)}', '${id(1)}', NULL);
    INSERT INTO public.sailors VALUES ('${id(1)}', '${id(1)}');
    UPDATE public.crews SET "leaderId" = '${id(1)}';
    INSERT INTO public.sailors VALUES ('${id(2)}', NULL);
    INSERT INTO public.crews VALUES ('${id(2)}', '${id(1)}', '${id(2)}');
    UPDATE public.sailors SET "crewId" = '${id(2)}' WHERE id = '${id(2)}';
    INSERT INTO public.teams VALUES ('${id(1)}', '${id(1)}', NULL);
    INSERT INTO public.players VALUES ('${id(1)}', '${id(1)}');
    UPDATE public.teams SET "leaderId" = '${id(1)}';
  `);
  await runBatch(server.db, await upgradeScripts());
  const device = await server.device(BEN);
  await device.pull();
  await assertSynced(device, ...Object.keys(server.entities));
});

test('引用没建外键的旧库：编号是 uuid、文本还是整数，停在哪一步的设备接着拉，每一条之后都存得下', { skip }, async t => {
  const kinds = { uuid: n => `'${id(n)}'`, text: n => `'n${n}'`, integer: n => `${n}` };
  const each = make => Object.entries(kinds).map(make).join('');
  const server = await createServer({
    tables: each(
      ([type]) => `
        CREATE TABLE halls_${type} (id ${type} PRIMARY KEY, title text, "ownerId" ${type});
        CREATE TABLE seats_${type} (id ${type} PRIMARY KEY, title text, "hallId" ${type}, size integer);`
    ),
    deviceOnly: `
      ${each(([type]) => `ALTER TABLE seats_${type} ADD UNIQUE (title), ADD FOREIGN KEY ("hallId") REFERENCES halls_${type};`)}
      ALTER TABLE halls_uuid ADD FOREIGN KEY ("ownerId") REFERENCES seats_uuid;`,
    entities: Object.fromEntries(
      Object.keys(kinds).flatMap(type => [
        [`halls_${type}`, `Hall_${type}`],
        [`seats_${type}`, `Seat_${type}`]
      ])
    ),
    platform: released
  });
  t.after(() => server.close());
  const devices = [];
  // 照最后一次改动排，大厅 1 会落到座位后面；照新建的先后排，座位 11 会在后来才有的大厅 3 前面。座位 11 改了名，座位 13 用上旧名，
  // 名字不许重复只写在设备上；座位 11 的大小又恰好是 13，看着像在等它。
  // 大厅 1 的负责人编号跟座位 12 的一样，看着像互相引用：编号是 uuid 的真是，文本与整数的只是碰巧
  for (const step of [
    ([type, n]) => `INSERT INTO public.halls_${type} VALUES (${n(1)}, '一'), (${n(2)}, '二');`,
    ([type, n]) => `INSERT INTO public.seats_${type} VALUES (${n(11)}, '甲', ${n(1)}), (${n(12)}, '乙', ${n(2)});`,
    ([type, n]) => `UPDATE public.halls_${type} SET title = '改过名', "ownerId" = ${n(12)} WHERE id = ${n(1)};`,
    ([type, n]) => `UPDATE public.seats_${type} SET "hallId" = ${n(1)} WHERE id = ${n(12)};`,
    ([type, n]) => `DELETE FROM public.halls_${type} WHERE id = ${n(2)};`,
    ([type, n]) => `UPDATE public.seats_${type} SET title = '改过名' WHERE id = ${n(12)};`,
    ([type, n]) => `INSERT INTO public.halls_${type} VALUES (${n(3)}, '三');`,
    ([type, n]) => `UPDATE public.seats_${type} SET title = '丙', "hallId" = ${n(3)}, size = 13 WHERE id = ${n(11)};`,
    ([type, n]) => `INSERT INTO public.seats_${type} VALUES (${n(13)}, '甲', ${n(1)});`
  ]) {
    await server.db.exec(each(step));
    devices.push(await stopped(server));
  }
  await runBatch(server.db, await upgradeScripts());
  // 碰巧相同的不先空着，也就不用补
  assert.deepEqual((await server.logs()).filter(log => log.type === 'UPDATE').map(lineOf), ['UPDATE Hall_uuid 1']);
  for (const device of [...devices, await server.device(BEN)]) {
    await device.pull();
    await assertSynced(device, ...Object.keys(server.entities));
  }
});

test('列改过类型、唯一索引建得比旧日志晚，有的旧值读不出来：照样升好', { skip }, async t => {
  const server = await createServer({
    tables: `
      CREATE TABLE bolts (id uuid PRIMARY KEY, code text UNIQUE, name text UNIQUE);
      CREATE TABLE parts (id uuid PRIMARY KEY, code text, name text UNIQUE);
      CREATE TABLE tools (id uuid PRIMARY KEY, code text, name text UNIQUE)`,
    entities: { bolts: 'Bolt', parts: 'Part', tools: 'Tool' },
    platform: released
  });
  t.after(() => server.close());
  const each = make => server.db.exec(['bolts', 'parts', 'tools'].map(make).join('\n'));
  const rows = [
    [1, 'abc', 'A'],
    [2, '7', 'B'],
    [3, 'xyz', 'D'],
    [4, '1', 'E'],
    [5, '9', 'F']
  ];
  const values = rows.map(([n, code, name]) => `('${id(n)}', '${code}', '${name}')`).join();
  await each(table => `INSERT INTO public.${table} VALUES ${values};`);
  const early = await stopped(server);
  // 名字换了一圈，4 用上 5 让出来的编码；旧编码都换掉、删掉以后，螺栓的编码改短了，另两张表才加上照数字查重的索引。
  // 工具那张表的，要跟后来加的批号拼起来才算不出来
  for (const change of [
    `UPDATE public.? SET name = 'C' WHERE id = '${id(1)}';`,
    `UPDATE public.? SET name = 'A' WHERE id = '${id(2)}';`,
    `UPDATE public.? SET name = 'B', code = '5' WHERE id = '${id(1)}';`,
    `DELETE FROM public.? WHERE id = '${id(3)}';`,
    `UPDATE public.? SET code = '8' WHERE id = '${id(5)}';`,
    `UPDATE public.? SET code = '9' WHERE id = '${id(4)}';`
  ]) {
    await each(table => change.replace('?', table));
  }
  // 先把表重写一遍：改之前的那几行还没清掉时，建索引也要算它们
  await each(table => `ALTER TABLE public.${table} ALTER COLUMN code TYPE text USING code || '';`);
  await server.db.exec(`
    ALTER TABLE public.bolts ALTER COLUMN code TYPE varchar(2);
    CREATE UNIQUE INDEX ON public.parts ((code::integer));
    ALTER TABLE public.tools ADD COLUMN batch text DEFAULT '1';
    CREATE UNIQUE INDEX ON public.tools (((code || batch)::integer));
  `);
  await runBatch(server.db, await upgradeScripts());
  // 名字的先后照样排得出来；编码的先后，读得出来的照排
  for (const [entity, coded] of Object.entries({ Bolt: [5, 4], Part: [4, 5], Tool: [4, 5] })) {
    const lines = (await server.logs()).filter(log => log.entity === entity).map(lineOf);
    const inserted = [1, 2, ...coded].map(n => `INSERT ${entity} ${n}`);
    assert.deepEqual(lines, [...inserted, `DELETE ${entity} 3`, `UPDATE ${entity} 1`]);
  }
  for (const device of [early, await server.device(BEN)]) {
    await device.pull();
    await assertSynced(device, 'bolts', 'parts', 'tools');
  }
});

test('两张表登记成同一个实体：先停下，确认之后只写登记着的那一张', { skip }, async t => {
  const tables =
    'CREATE TABLE notes (id uuid PRIMARY KEY, body text); CREATE TABLE notes_copy (id uuid PRIMARY KEY, body text);';
  const server = await createServer({ tables, entities: { notes_copy: 'Note', notes: 'Note' }, platform: released });
  t.after(() => server.close());
  await server.db.exec(
    `INSERT INTO public.notes_copy VALUES ('${id(1)}', '旧表'); INSERT INTO public.notes VALUES ('${id(2)}', '新表');`
  );
  const scripts = await upgradeScripts();
  assert.match(
    await refusal(server.db, scripts),
    /\n {2}public\.notes_copy: registered as public\."Note" like public\.notes, only the rows of public\.notes go into the rebuilt change log\n/
  );
  await runBatch(server.db, scripts, confirmed);
  assert.deepEqual((await server.logs()).map(lineOf), ['DELETE Note 1', 'INSERT Note 2']);
});

describe('01 又跑了一遍，它的整库授权也落在换下来的旧日志上', { skip }, () => {
  /** 换下来的旧日志里，客户端还有权限的。退回旧版时换下来的那份名字带时间 */
  const reachable = server =>
    server.rows(`
      SELECT relname AS name FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'rx_change_before_rebuild%' AND (
        has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
        OR has_table_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      )
    `);

  test('日志还是空的旧库，升级之前跑过这一版的 01：升好之后客户端碰不到', async t => {
    const server = await createServer(shelves);
    t.after(() => server.close());
    await runBatch(server.db, [await sqlFile('01-rx-system-tables.sql')]);
    await runBatch(server.db, await upgradeScripts());
    assert.deepEqual(await reachable(server), []);
  });

  test('退回过一次、留着两份旧日志的库：重跑权限脚本，两份都收回', async t => {
    const server = await createServer(shelves);
    t.after(() => server.close());
    const upgrade = await upgradeScripts();
    await runBatch(server.db, upgrade);
    await runBatch(server.db, await downgradeScripts(released));
    await runBatch(server.db, upgrade);
    await runBatch(server.db, [
      await sqlFile('01-rx-system-tables.sql'),
      await sqlFile('production/rx-change-grants.sql')
    ]);
    const kept = await server.rows(
      `SELECT 1 FROM pg_class WHERE relname LIKE 'rx_change_before_rebuild%' AND relkind = 'r'`
    );
    assert.equal(kept.length, 2);
    assert.deepEqual(await reachable(server), []);
  });
});

describe('升级中途断掉、漏跑一份', { skip }, () => {
  /** @type {import('./supabase-change-log.testkit.mjs').Server} */
  let server;
  before(async () => {
    ({ server } = await oldDatabase());
  });
  after(() => server?.close());

  test('跑完哪一份之后断掉都整批退回，库和升级前一样', async () => {
    const before = await everything(server.db);
    const scripts = await upgradeScripts({ overrides });
    for (const index of scripts.keys()) {
      if (!scripts[index]) continue;
      await rehearse(server.db, scripts.slice(0, index + 1), confirmed);
      assert.deepEqual(await everything(server.db), before, `第 ${index + 1} 份之后`);
    }
  });

  test('漏跑重做日志的那一份：有警告，照常推拉；补跑之后跟一次跑完的一样', async () => {
    const whole = await rehearse(server.db, await upgradeScripts({ overrides }), confirmed, () =>
      logContent(server.db)
    );
    const missed = await runBatch(server.db, await upgradeScripts({ overrides, rebuild: false }));
    assert.match(missed.join('\n'), /WARNING: rx: the change log written before this upgrade has not been rebuilt yet/);
    const later = await runBatch(server.db, (await upgradeScripts()).slice(-2), confirmed);
    assert.deepEqual(
      later.filter(line => line.startsWith('WARNING')),
      []
    );
    assert.deepEqual(await logContent(server.db), whole);
  });
});

test(
  '升级过的库只重跑了旧的 02 或旧的 04：推送停下并点名，直接改表照常记日志；整条命令重跑就恢复',
  { skip },
  async t => {
    const server = await createServer({
      tables: `CREATE TABLE notes (id uuid PRIMARY KEY, title text);`,
      entities: { notes: 'Note' }
    });
    t.after(server.close);
    const amy = await server.device(AMY, 'amy-phone');
    const ben = await server.device(BEN, 'ben-laptop');
    const [, syncFunctions, utilsFunctions] = released;
    const older = [
      [syncFunctions, /02-rx-sync-functions\.sql is older/],
      [utilsFunctions, /04-rx-utils-functions\.sql is older/]
    ];

    for (const [index, [script, named]] of older.entries()) {
      await server.db.exec(script);
      const mark = await server.mark();
      const [pushed, direct] = [index + 1, index + 11];
      await amy.edit(['notes', 'INSERT', id(pushed), { title: '推的' }]);
      const shared = { entity: 'Note', table: 'notes', entityId: id(99), clientId: 'amy-tablet', localId: index + 1 };
      const absent = sourceChange({ ...shared, type: 'DELETE', patch: null });
      const draft = sourceChange({ ...shared, branchId: 'draft', patch: { id: id(99), title: '草稿' } });
      const pushes = [
        () => amy.push(),
        // 一行都没改到的、往分支推的，业务表上的触发器碰不到
        () => server.call(AMY, { ...payloadOf([absent]), changes: [absent] }),
        () => server.call(AMY, { changes: [draft] })
      ];
      for (const push of pushes) assert.match((await failure('RX006', push)).message, named);
      assert.deepEqual(await server.logs(mark), []);

      await server.db.exec(`INSERT INTO public.notes (id, title) VALUES ('${id(direct)}', '直接加的')`);
      const logs = await server.logs(mark);
      assert.deepEqual(
        logs.map(log => [lineOf(log), log.patch.title]),
        [[`INSERT Note ${direct}`, '直接加的']]
      );

      await runBatch(server.db, await upgradeScripts());
      assert.deepEqual(outcomes(await amy.push()), { [pushed]: 'applied' });
      await ben.pull();
      await assertSynced(ben, 'notes');
    }
  }
);
