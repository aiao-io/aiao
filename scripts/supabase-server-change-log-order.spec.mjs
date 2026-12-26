import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { AMY, BEN, createServer, failure, id, lineOf, outcomes, sourceChange } from './supabase-change-log.testkit.mjs';

// 推送的变更日志由服务端按真正落库的行来写（US-250）：这一份管日志的先后，以及推送内部重来时每条变化只记一次。
// 设备一页一页地拉，可能停在任何一条日志之后；测试里的设备一条一个事务地照做，停下时外键与唯一值不成立就会报错。

const tables = `
  CREATE TABLE orders (id uuid PRIMARY KEY, title text);
  CREATE TABLE steps (id uuid PRIMARY KEY, title text, "orderId" uuid NOT NULL REFERENCES orders);
  CREATE TABLE labels (id uuid PRIMARY KEY, title text UNIQUE, used integer);
  CREATE TABLE marks (id uuid PRIMARY KEY, "labelId" uuid NOT NULL REFERENCES labels);
  CREATE TABLE nodes (id uuid PRIMARY KEY, title text, "nextId" uuid REFERENCES nodes);
  CREATE TABLE rings (id uuid PRIMARY KEY, title text, "nextId" uuid NOT NULL REFERENCES rings);
  CREATE TABLE people (id uuid PRIMARY KEY, title text UNIQUE, "cardId" uuid);
  CREATE TABLE cards (id uuid PRIMARY KEY, title text, "ownerId" uuid NOT NULL REFERENCES people ON DELETE CASCADE);
  ALTER TABLE people ADD FOREIGN KEY ("cardId") REFERENCES cards ON DELETE SET NULL;
  CREATE TABLE links (id uuid PRIMARY KEY, "targetId" uuid);
  CREATE TABLE tickets (id uuid PRIMARY KEY, title text);
  CREATE TABLE rooms (id uuid PRIMARY KEY, title text, rx_bucket text NOT NULL);
  CREATE TABLE pages (id uuid PRIMARY KEY, title text, "noteId" uuid);
  CREATE TABLE footnotes (id uuid PRIMARY KEY, title text, "pageId" uuid REFERENCES pages DEFERRABLE INITIALLY DEFERRED);
  ALTER TABLE pages ADD FOREIGN KEY ("noteId") REFERENCES footnotes DEFERRABLE INITIALLY DEFERRED;
  -- 同级不重名：实体上写 normalized 的唯一索引建成这样，空的上级也算一级，不分大小写
  CREATE TABLE shelves (
    id uuid PRIMARY KEY, name text, "parentId" uuid REFERENCES shelves ON DELETE CASCADE, size integer NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX ON shelves (lower(COALESCE(CAST("parentId" AS text), '')), lower(COALESCE(CAST(name AS text), '')));
  -- 只有顶层不重名
  CREATE TABLE plans (
    id uuid PRIMARY KEY, name text, "parentId" uuid REFERENCES plans ON DELETE CASCADE, size integer NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX ON plans (name) WHERE "parentId" IS NULL;
  CREATE TABLE stickers (id uuid PRIMARY KEY, name text, size text);
  CREATE TABLE topics (id uuid PRIMARY KEY, slug text UNIQUE, "parentId" uuid REFERENCES topics ON DELETE SET NULL);
  CREATE TABLE remarks (
    id uuid PRIMARY KEY, title text UNIQUE, kind text,
    "parentId" uuid REFERENCES remarks ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
    "lastId" uuid REFERENCES remarks ON DELETE SET NULL
  );
  CREATE TABLE crews (id uuid PRIMARY KEY, title text, "leadId" uuid);
  CREATE TABLE members (id uuid PRIMARY KEY, "crewId" uuid REFERENCES crews ON DELETE CASCADE);
  ALTER TABLE crews ADD FOREIGN KEY ("leadId") REFERENCES members ON DELETE SET NULL;
  CREATE TABLE badges (id uuid PRIMARY KEY, title text, "fromId" uuid);
  CREATE TABLE chats (id uuid PRIMARY KEY, title text, "lastId" uuid);
  CREATE TABLE lines (id uuid PRIMARY KEY, title text, "chatId" uuid);
`;

// 实体上声明了、数据库里没建的约束
const deviceOnly = `
  ALTER TABLE members ALTER "crewId" SET NOT NULL;
  ALTER TABLE badges ADD UNIQUE (title);
  ALTER TABLE lines ADD FOREIGN KEY ("chatId") REFERENCES chats ON DELETE CASCADE;
  ALTER TABLE chats ADD FOREIGN KEY ("lastId") REFERENCES lines ON DELETE SET NULL;
`;

const entities = {
  orders: 'Order',
  steps: 'Step',
  labels: 'Label',
  marks: 'Mark',
  nodes: 'Node',
  rings: 'Ring',
  people: 'Person',
  cards: 'Card',
  links: 'Link',
  tickets: 'Ticket',
  rooms: 'Room',
  pages: 'Page',
  footnotes: 'Footnote',
  shelves: 'Shelf',
  plans: 'Plan',
  stickers: 'Sticker',
  topics: 'Topic',
  remarks: 'Remark',
  crews: 'Crew',
  members: 'Member',
  badges: 'Badge',
  chats: 'Chat',
  lines: 'Line'
};

const serverOnly = `
  -- 新建订单时，数据库顺带建好第一步；触发器名排在同步触发器前面，子记录先写进去
  CREATE FUNCTION public.first_step() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    INSERT INTO public.steps VALUES (md5(NEW.id::text)::uuid, '第一步', NEW.id);
    RETURN NULL;
  END $$;
  CREATE TRIGGER a_first_step AFTER INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION public.first_step();

  -- 新建标签时，数据库把其他标签各加一：先改过名的标签，随后又动了一次。触发器名排在同步触发器后面，新建的那条先记下来
  CREATE FUNCTION public.count_labels() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    UPDATE public.labels SET used = used + 1 WHERE id <> NEW.id;
    RETURN NULL;
  END $$;
  CREATE TRIGGER z_count_labels AFTER INSERT ON public.labels FOR EACH ROW EXECUTE FUNCTION public.count_labels();

  -- 有几个下级由数据库算：下级一增一减，上级就跟着动一次
  CREATE FUNCTION public.count_children() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    EXECUTE format(
      'UPDATE %1$s AS parent SET size = (SELECT count(*) FROM %1$s WHERE "parentId" = parent.id) WHERE id = $1', TG_RELID::regclass
    ) USING COALESCE(NEW."parentId", OLD."parentId");
    RETURN NULL;
  END $$;
  CREATE TRIGGER count_children AFTER INSERT OR DELETE ON public.shelves FOR EACH ROW EXECUTE FUNCTION public.count_children();
  CREATE TRIGGER count_children AFTER INSERT OR DELETE ON public.plans FOR EACH ROW EXECUTE FUNCTION public.count_children();

  -- 上级里写着最后一条回复，由数据库维护
  CREATE FUNCTION public.keep_last() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    UPDATE public.remarks SET "lastId" = NEW.id WHERE id = NEW."parentId";
    RETURN NULL;
  END $$;
  CREATE TRIGGER keep_last AFTER INSERT ON public.remarks FOR EACH ROW EXECUTE FUNCTION public.keep_last();

  -- 徽章改名时，数据库把空出来的名字给候补的那枚。触发器名排在同步触发器后面，改名的那条先记下来
  CREATE FUNCTION public.pass_title() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    UPDATE public.badges SET title = OLD.title WHERE title = '候补';
    RETURN NULL;
  END $$;
  CREATE TRIGGER z_pass_title AFTER UPDATE OF title ON public.badges FOR EACH ROW EXECUTE FUNCTION public.pass_title();

  -- 读整行的；条件之外的行算不出来的，条件又写得比表达式长
  CREATE FUNCTION public.sticker_code(sticker public.stickers) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower($1.name) $$;
  CREATE UNIQUE INDEX ON public.stickers (size, public.sticker_code(stickers));
  CREATE UNIQUE INDEX ON public.stickers (size, hash_record(stickers));
  CREATE UNIQUE INDEX ON public.stickers ((size::integer))
    WHERE name LIKE '一号%' OR name LIKE '二号%' OR name LIKE '三号%' OR name LIKE '四号%' OR name LIKE '五号%' OR name LIKE '六号%'
      OR name LIKE '七号%' OR name LIKE '八号%' OR name LIKE '九号%';

  -- 新建工单时，数据库自己也调一次 rx_mutations 建一条链接
  CREATE FUNCTION public.link_ticket() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    PERFORM public.rx_mutations(p_upserts => jsonb_build_array(jsonb_build_object(
      'table', 'links', 'data', jsonb_build_array(jsonb_build_object('id', md5(NEW.id::text)::uuid, 'targetId', NEW.id))
    )));
    RETURN NULL;
  END $$;
  CREATE TRIGGER a_link_ticket AFTER INSERT ON public.tickets FOR EACH ROW EXECUTE FUNCTION public.link_ticket();

  CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT ARRAY['public', 'room:east', 'room:west']::text[]
  $$;
`;

/** @type {import('./supabase-change-log.testkit.mjs').Server} */
let server;

before(async () => {
  server = await createServer({ tables, serverOnly, deviceOnly, entities });
});
after(() => server.close());

/** 一台设备刚做完首次同步 */
const synced = async user => {
  const device = await server.device(user);
  await device.restore();
  return device;
};

/** 回执表里的条数 */
const receipts = async () => (await server.rows(`SELECT count(*)::int AS n FROM public.rx_push_receipt`))[0].n;

/** 每台设备拉完之后，给定的表都等于数据库 */
const converge = async (devices, ...names) => {
  for (const device of devices) {
    await device.pull();
    for (const name of names) assert.deepEqual(await device.table(name), await server.table(name));
  }
};

test('新建记录时数据库顺带建了它的子记录：日志里父记录在前', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(['orders', 'INSERT', id(1), { title: '订单' }]);
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [log.type, log.entity, log.clientId]),
    [
      ['INSERT', 'Order', amy.clientId],
      ['INSERT', 'Step', null]
    ]
  );
  await converge([amy, ben], 'orders', 'steps');
});

test('改名之后用旧名新建，让出名字的那条随后又被数据库改过：日志里让出在前，占用在后', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  await amy.edit(['labels', 'INSERT', id(10), { title: '甲', used: 0 }]);
  await amy.push();
  await ben.pull();
  const mark = await server.mark();
  await amy.edit(
    ['labels', 'UPDATE', id(10), { title: '乙' }],
    ['labels', 'INSERT', id(11), { title: '甲', used: 0 }],
    ['marks', 'INSERT', id(12), { labelId: id(11) }]
  );
  assert.deepEqual(outcomes(await amy.push()), { 10: 'applied', 11: 'applied', 12: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.clientId]),
    [
      ['UPDATE Label 10', amy.clientId],
      // 计数是数据库另外改的，推送的设备靠补的这条收到
      ['UPDATE Label 10', null],
      ['INSERT Label 11', amy.clientId],
      ['INSERT Mark 12', amy.clientId]
    ]
  );
  assert.equal((await server.history(mark)).length, 3);
  await converge([amy, ben], 'labels', 'marks');
});

test('一次推送里还有两条互相引用的新建：只有它们的先后让步，让出名字的仍在占用它的前面', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  await amy.edit(['labels', 'INSERT', id(100), { title: '春', used: 0 }]);
  await amy.push();
  const mark = await server.mark();
  await amy.edit(
    ['labels', 'UPDATE', id(100), { title: '夏' }],
    ['labels', 'INSERT', id(101), { title: '春', used: 0 }],
    ['pages', 'INSERT', id(102), { title: '正文' }],
    ['footnotes', 'INSERT', id(103), { pageId: id(102) }],
    ['pages', 'UPDATE', id(102), { noteId: id(103) }]
  );
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(logs.filter(log => log.entity === 'Page' || log.entity === 'Footnote').map(lineOf), [
    'INSERT Page 102',
    'INSERT Footnote 103',
    'UPDATE Page 102'
  ]);
  assert.deepEqual(logs.filter(log => log.entity === 'Label' && log.clientId !== null).map(lineOf), [
    'UPDATE Label 100',
    'INSERT Label 101'
  ]);
  await converge([amy, ben], 'labels', 'pages', 'footnotes');
});

for (const [kind, table, more] of [
  ['建在表达式上', 'shelves', []],
  ['带着条件（下级不受它管，互换了名字）', 'plans', ['丁', '丙'].map((name, index) => [15 + index, { name }])]
]) {
  test(`唯一索引${kind}：一条改名，另一条改用它的旧名，改名的那条随后又被数据库改过，日志里仍是让出在前`, async () => {
    await server.db.exec(`
      INSERT INTO public.${table} (id, name, "parentId") VALUES
        ('${id(13)}', '甲', NULL), ('${id(14)}', '乙', NULL),
        ('${id(15)}', '丙', '${id(13)}'), ('${id(16)}', '丁', '${id(13)}'), ('${id(17)}', '戊', '${id(13)}')
    `);
    const [amy, ben] = [await synced(AMY), await synced(BEN)];
    const mark = await server.mark();
    const edits = [[13, { name: '己' }], [14, { name: '甲' }], ...more];
    await amy.edit(...edits.map(([n, patch]) => [table, 'UPDATE', id(n), patch]), [table, 'DELETE', id(17)]);
    await amy.push();
    const named = (await server.logs(mark)).filter(log => log.patch?.name && log.clientId !== null);
    assert.equal(named.length, edits.length);
    const place = n => named.findIndex(log => log.entityId === id(n));
    assert.ok(place(13) < place(14), named.map(lineOf).join('，'));
    await converge([amy, ben], table);
  });
}

test('少见的唯一索引不挡推送：读整行的、条件之外的行算不出来的、没建成留下的', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(['stickers', 'INSERT', id(95), { name: '没写尺寸的', size: '大' }]);
  await amy.push();
  // 有一行不是数字，建不成；PostgreSQL 会留下一个不管事的索引
  await failure('22P02', () =>
    server.db.exec(`CREATE UNIQUE INDEX CONCURRENTLY stickers_size ON public.stickers ((size::integer))`)
  );
  await amy.edit(
    ['stickers', 'UPDATE', id(95), { size: '小' }],
    ['stickers', 'INSERT', id(96), { name: '一号', size: '1' }],
    ['stickers', 'INSERT', id(97), { name: '也没写的', size: '大' }]
  );
  assert.deepEqual(outcomes(await amy.push()), { 95: 'applied', 96: 'applied', 97: 'applied' });
  // 这几个索引不影响先后：照设备自己改的次序
  assert.deepEqual((await server.logs(mark)).map(lineOf), [
    'INSERT Sticker 95',
    'UPDATE Sticker 95',
    'INSERT Sticker 96',
    'INSERT Sticker 97'
  ]);
  await converge([amy, ben], 'stickers');
});

test('接力改名要写好几遍：每条记录仍各有一条日志、一条历史、一个回执', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  await amy.edit(...['子', '丑', '寅'].map((title, index) => ['people', 'INSERT', id(20 + index), { title }]));
  await amy.push();
  await ben.pull();
  const mark = await server.mark();
  const before = await receipts();
  await amy.edit(
    ['people', 'UPDATE', id(22), { title: '卯' }],
    ['people', 'UPDATE', id(21), { title: '寅' }],
    ['people', 'UPDATE', id(20), { title: '丑' }],
    ['people', 'INSERT', id(23), { title: '子' }]
  );
  const result = await amy.push();
  assert.deepEqual(outcomes(result), { 20: 'applied', 21: 'applied', 22: 'applied', 23: 'applied' });
  assert.equal(result.changes, 4);
  const expected = ['UPDATE Person 22', 'UPDATE Person 21', 'UPDATE Person 20', 'INSERT Person 23'];
  assert.deepEqual((await server.logs(mark)).map(lineOf), expected);
  assert.deepEqual((await server.history(mark)).map(lineOf), expected);
  assert.equal(await receipts(), before + 4);
  await converge([amy, ben], 'people');
});

test('整组失败后逐条重写：先写进去又撤回的那次不留下日志，被拒的没有日志和回执', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  const before = await receipts();
  await amy.edit(['orders', 'INSERT', id(30), { title: '订单' }]);
  const step = (n, orderId) => ['steps', 'INSERT', id(n), { title: `第 ${n} 步`, orderId }];
  await amy.edit(step(31, id(30)));
  // 本地还有、服务端已经没有的订单：引用它的那一条写不进去
  await server.db.exec(`INSERT INTO ${amy.schema}.orders VALUES ('${id(39)}', '已删')`);
  await amy.edit(step(32, id(39)), step(33, id(30)));
  const result = await amy.push();
  assert.deepEqual(outcomes(result), { 30: 'applied', 31: 'applied', 32: 'dependency', 33: 'applied' });
  const lines = (await server.logs(mark)).filter(log => log.clientId !== null).map(lineOf);
  assert.deepEqual(lines, ['INSERT Order 30', 'INSERT Step 31', 'INSERT Step 33']);
  assert.equal((await server.history(mark)).length, 4);
  assert.equal(await receipts(), before + 3);
  await converge([ben], 'orders', 'steps');
});

test('外键成环的一批补写失败、整轮重来：每条变化只记一次，日志是补写完的样子', async () => {
  const amy = await server.device(AMY);
  const mark = await server.mark();
  const before = await receipts();
  const change = (table, n, patch, localId) =>
    sourceChange({
      ...{ entity: entities[table], table, entityId: id(n) },
      ...{ patch: { id: id(n), ...patch }, clientId: amy.clientId, localId }
    });
  const changes = [
    change('people', 40, { title: '有证', cardId: id(42) }, 1),
    change('people', 41, { title: '缺证', cardId: id(49) }, 2),
    change('cards', 42, { title: '证', ownerId: id(40) }, 3)
  ];
  const result = await server.call(AMY, {
    upserts: ['people', 'cards'].map(table => ({
      schema: 'public',
      table,
      data: changes.filter(item => item.table === table).map(item => item.patch)
    })),
    changes,
    deferred: [{ schema: 'public', table: 'people', column: 'cardId' }]
  });
  assert.deepEqual(outcomes(result), { 40: 'applied', 41: 'dependency', 42: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.patch.cardId]),
    [
      ['INSERT Person 40', null],
      ['INSERT Card 42', undefined],
      ['UPDATE Person 40', id(42)]
    ]
  );
  const history = await server.history(mark);
  assert.deepEqual(
    history.map(entry => [entry.type, entry.beforeData]),
    [
      ['INSERT', null],
      ['INSERT', null]
    ]
  );
  assert.equal(await receipts(), before + 2);
});

// '2>1:4' 是第 2 条要等第 1 条先写，级别 4；原来的次序就是 1、2、3……
for (const [rule, graph, order] of [
  ['级别低的让', '1>2:4 2>1:3', '2 1'],
  ['级别低的让，次序颠倒也一样', '1>2:3 2>1:4', '1 2'],
  ['一样高、让哪处都只让一处：照原来的次序', '1>2:3 2>1:3', '1 2'],
  ['让一处就够的不让两处', '1>2:3 2>3:3 3>1:3', '3 2 1'],
  ['第 1 级只是线索：跟原来次序相反的都不信', '1>2:1 2>3:1 3>1:1', '1 2 3'],
  ['一圈让一圈的，别的圈照旧', '1>2:4 2>1:3 3>4:3 4>5:3 5>3:3', '2 1 5 4 3']
]) {
  test(`互相等着的谁让步：${rule}`, async () => {
    const edges = graph.split(' ').map(edge => edge.split(/[>:]/).map(Number));
    const [{ rank }] = await server.rows(`SELECT public.rx_order_by_needs($1, $2, $3, $4) AS rank`, [
      Math.max(...edges.map(([node]) => node)),
      ...[0, 1, 2].map(part => edges.map(edge => edge[part]))
    ]);
    const placed = rank.map((_, place) => rank.indexOf(place + 1) + 1);
    assert.equal(placed.join(' '), order);
  });
}

test('两条互相引用的记录一起删掉：删之前先有一条把引用改成空的，历史里仍是两次删除', async () => {
  await server.db.exec(`INSERT INTO public.nodes VALUES
    ('${id(50)}', '甲', '${id(51)}'), ('${id(51)}', '乙', '${id(50)}'), ('${id(52)}', '丙', NULL)`);
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  const before = await receipts();
  await amy.edit(['nodes', 'DELETE', id(50)], ['nodes', 'DELETE', id(51)]);
  const result = await amy.push();
  assert.deepEqual(outcomes(result), { 50: 'applied', 51: 'applied' });

  const logs = await server.logs(mark);
  assert.equal(logs.length, 3);
  const [blanked, first, second] = logs;
  assert.equal(lineOf(blanked), lineOf(second).replace('DELETE', 'UPDATE'));
  assert.notEqual(lineOf(first), lineOf(second));
  assert.deepEqual(blanked.patch, { nextId: null });
  assert.deepEqual(blanked.inversePatch, { nextId: first.entityId });
  // 推送的设备自己已经删了，跳过这一条；它不对应哪条源变更
  assert.deepEqual([blanked.clientId, blanked.localId], [amy.clientId, null]);
  assert.deepEqual(result.change_id_mapping.map(entry => entry.remoteId).sort(), [first.id, second.id]);

  assert.deepEqual(
    (await server.history(mark)).map(entry => entry.type),
    ['DELETE', 'DELETE']
  );
  assert.equal(await receipts(), before + 2);
  await converge([amy, ben], 'nodes');
});

test('三条绕成一圈的一起删掉：解开一处就够，只补一条', async () => {
  const ring = [90, 91, 92];
  await server.db.exec(
    `INSERT INTO public.nodes VALUES ${ring.map((n, index) => `('${id(n)}', '环', '${id(ring[(index + 1) % 3])}')`)}`
  );
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(...ring.map(n => ['nodes', 'DELETE', id(n)]));
  assert.deepEqual(outcomes(await amy.push()), { 90: 'applied', 91: 'applied', 92: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => log.type),
    ['UPDATE', 'DELETE', 'DELETE', 'DELETE']
  );
  assert.deepEqual([logs[0].entityId, logs[0].patch], [logs[3].entityId, { nextId: null }]);
  await converge([amy, ben], 'nodes');
});

test('两张表各一条互相引用、外键提交时才查，在一次推送里都删掉：也只补一条', async () => {
  await server.db.exec(`
    BEGIN;
    INSERT INTO public.pages VALUES ('${id(93)}', '正文', '${id(94)}');
    INSERT INTO public.footnotes VALUES ('${id(94)}', '脚注', '${id(93)}');
    COMMIT;
  `);
  const ben = await synced(BEN);
  const mark = await server.mark();
  const removing = [
    ['pages', 93],
    ['footnotes', 94]
  ];
  const result = await server.call(AMY, {
    deletes: removing.map(([table, n]) => ({ schema: 'public', table, ids: [id(n)] })),
    changes: removing.map(([table, n], index) =>
      sourceChange({
        ...{ entity: entities[table], table, entityId: id(n), type: 'DELETE', patch: null },
        ...{ clientId: 'ring-client', localId: index + 1 }
      })
    )
  });
  assert.deepEqual(outcomes(result), { 93: 'applied', 94: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => log.type),
    ['UPDATE', 'DELETE', 'DELETE']
  );
  assert.equal(logs[0].entityId, logs[2].entityId);
  await converge([ben], 'pages', 'footnotes');
});

test('互相引用、引用又必填的一起删掉：改成指向自己', async () => {
  await server.db.exec(
    `INSERT INTO public.rings VALUES ('${id(53)}', '甲', '${id(54)}'), ('${id(54)}', '乙', '${id(53)}')`
  );
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(['rings', 'DELETE', id(53)], ['rings', 'DELETE', id(54)]);
  await amy.push();
  const [pointed, first, second] = await server.logs(mark);
  assert.deepEqual([pointed.type, first.type, second.type], ['UPDATE', 'DELETE', 'DELETE']);
  assert.equal(pointed.entityId, second.entityId);
  assert.deepEqual(pointed.patch, { nextId: second.entityId });
  await converge([amy, ben], 'rings');
});

test('两张表互相引用、只有一头能空：改成空的是能空的那一头', async () => {
  await server.db.exec(`
    INSERT INTO public.people VALUES ('${id(55)}', '持证人', NULL);
    INSERT INTO public.cards VALUES ('${id(56)}', '证', '${id(55)}');
    UPDATE public.people SET "cardId" = '${id(56)}' WHERE id = '${id(55)}';
  `);
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  // 删人时，数据库把他的证一起删掉
  await amy.edit(['people', 'DELETE', id(55)]);
  assert.deepEqual(outcomes(await amy.push()), { 55: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['UPDATE Person 55', 'DELETE Card 56', 'DELETE Person 55']);
  assert.deepEqual(logs[0].patch, { cardId: null });
  assert.deepEqual(
    (await server.history(mark)).map(entry => [lineOf(entry), entry.source]),
    [
      ['DELETE Card 56', 'cascade'],
      ['DELETE Person 55', 'push']
    ]
  );
  await converge([amy, ben], 'people', 'cards');
});

test('删掉上级，下级接过它的唯一编码：先补一条把引用空出来，停在哪一条之后都存得下', async () => {
  await server.db.exec(
    `INSERT INTO public.topics VALUES ('${id(110)}', '新闻', NULL), ('${id(111)}', '每日新闻', '${id(110)}')`
  );
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(
    ['topics', 'UPDATE', id(111), { parentId: null }],
    ['topics', 'DELETE', id(110)],
    ['topics', 'UPDATE', id(111), { slug: '新闻' }]
  );
  assert.deepEqual(outcomes(await amy.push()), { 110: 'applied', 111: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['UPDATE Topic 111', 'DELETE Topic 110', 'UPDATE Topic 111']);
  assert.deepEqual(logs[0].patch, { parentId: null });
  assert.equal((await server.history(mark)).length, 2);
  await converge([amy, ben], 'topics');
});

test('数据库补出来的互相引用：新建的先空着引用，等对方写完再补上，停在哪一条之后都存得下', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(
    ['remarks', 'INSERT', id(120), { title: '会话' }],
    ['remarks', 'INSERT', id(121), { title: '回复', parentId: id(120) }]
  );
  const result = await amy.push();
  assert.deepEqual(outcomes(result), { 120: 'applied', 121: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.patch.lastId, log.clientId]),
    [
      ['INSERT Remark 120', null, amy.clientId],
      ['INSERT Remark 121', null, amy.clientId],
      // 不是推送的设备写的，它也要收到
      ['UPDATE Remark 120', id(121), null]
    ]
  );
  assert.deepEqual(
    result.change_id_mapping.map(entry => entry.remoteId),
    [logs[0].id, logs[1].id]
  );
  // 历史里仍是两次新建，写着落库的样子
  assert.deepEqual(
    (await server.history(mark)).map(entry => [lineOf(entry), entry.patch.lastId]),
    [
      ['INSERT Remark 120', id(121)],
      ['INSERT Remark 121', null]
    ]
  );
  await converge([amy, ben], 'remarks');
});

test('自己写的互相引用：补上的那条也带着推送设备的编号，它拉到就跳过', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(
    ['nodes', 'INSERT', id(122), { title: '甲' }],
    ['nodes', 'INSERT', id(123), { title: '乙', nextId: id(122) }],
    ['nodes', 'UPDATE', id(122), { nextId: id(123) }]
  );
  await amy.push({ deferred: [{ schema: 'public', table: 'nodes', column: 'nextId' }] });
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.patch.nextId, log.clientId]),
    [
      ['INSERT Node 122', null, amy.clientId],
      ['INSERT Node 123', id(122), amy.clientId],
      ['UPDATE Node 122', id(123), amy.clientId]
    ]
  );
  await converge([amy, ben], 'nodes');
});

test('旧的改名、归到用旧名新建的那条下面：改名在前，归过去的那一步等新建写完', async () => {
  await server.db.exec(`INSERT INTO public.remarks VALUES ('${id(124)}', '周报', 'old', NULL, NULL)`);
  const [amy, ben, eve] = [await synced(AMY), await synced(BEN), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(
    ['remarks', 'UPDATE', id(124), { title: '周报（旧）', kind: 'new' }],
    ['remarks', 'INSERT', id(125), { title: '周报', kind: 'new' }],
    ['remarks', 'UPDATE', id(124), { parentId: id(125) }]
  );
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.patch.parentId]),
    [
      ['UPDATE Remark 124', null],
      ['INSERT Remark 125', null],
      ['UPDATE Remark 124', id(125)]
    ]
  );
  await converge([amy, ben], 'remarks');
  // 按条件同步的设备以前没有这一条，现在才符合：先收到的整行也空着引用
  await server.db.exec(`DELETE FROM ${eve.schema}.remarks`);
  await eve.pullWhere('remarks', 'kind', 'new');
  const wanted = Object.entries(await server.table('remarks')).filter(([, row]) => row.kind === 'new');
  assert.deepEqual(await eve.table('remarks'), Object.fromEntries(wanted));
});

test('设备上必填、数据库里却能空的引用：空出来的是删除时本来就会置空的那一头', async () => {
  await server.db.exec(`
    INSERT INTO public.crews VALUES ('${id(126)}', '一组', NULL);
    INSERT INTO public.members VALUES ('${id(127)}', '${id(126)}');
    UPDATE public.crews SET "leadId" = '${id(127)}' WHERE id = '${id(126)}';
  `);
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(['crews', 'DELETE', id(126)], ['members', 'DELETE', id(127)]);
  assert.deepEqual(outcomes(await amy.push()), { 126: 'applied', 127: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['UPDATE Crew 126', 'DELETE Member 127', 'DELETE Crew 126']);
  assert.deepEqual(logs[0].patch, { leadId: null });
  await converge([amy, ben], 'crews', 'members');
});

test('唯一只在客户端声明、数据库没建唯一索引：日志照设备自己改的先后，数据库顺带改的跟在后面', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  /** 推一次，看日志的先后；另一台设备照着一条一条地做 */
  const pushed = async (...edits) => {
    const mark = await server.mark();
    await amy.edit(...edits.map(([op, n, row]) => ['badges', op, id(n), row]));
    await amy.push();
    await converge([amy, ben], 'badges');
    return (await server.logs(mark)).map(lineOf);
  };
  await pushed(['INSERT', 128, { title: '春' }]);
  // 改名，再用旧名新建
  assert.deepEqual(await pushed(['UPDATE', 128, { title: '夏' }], ['INSERT', 129, { title: '春', fromId: id(128) }]), [
    'UPDATE Badge 128',
    'INSERT Badge 129'
  ]);
  // 改了两次的，照最后一次：这时另一枚已经把名字让出来了
  assert.deepEqual(
    await pushed(['UPDATE', 128, { title: '秋' }], ['UPDATE', 129, { title: '冬' }], ['UPDATE', 128, { title: '春' }]),
    ['UPDATE Badge 129', 'UPDATE Badge 128']
  );
  // 数据库把让出来的名字给了候补的那枚
  await pushed(['INSERT', 140, { title: '候补' }]);
  assert.deepEqual(await pushed(['UPDATE', 129, { title: '雨' }]), ['UPDATE Badge 129', 'UPDATE Badge 140']);
  // 一直指着删掉的那枚、这次没改过指向的：先后不由它定
  assert.deepEqual(await pushed(['DELETE', 128], ['UPDATE', 129, { title: '春' }]), [
    'DELETE Badge 128',
    'UPDATE Badge 129'
  ]);
});

test('互相引用只在客户端声明、数据库没建外键：新建与删除都有一条把引用隔开', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  let mark = await server.mark();
  await amy.edit(
    ['chats', 'INSERT', id(130), { title: '会话' }],
    ['lines', 'INSERT', id(131), { title: '消息', chatId: id(130) }],
    ['chats', 'UPDATE', id(130), { lastId: id(131) }]
  );
  await amy.push();
  assert.deepEqual(
    (await server.logs(mark)).map(log => [lineOf(log), log.patch.lastId]),
    [
      ['INSERT Chat 130', null],
      ['INSERT Line 131', undefined],
      ['UPDATE Chat 130', id(131)]
    ]
  );
  await converge([amy, ben], 'chats', 'lines');
  mark = await server.mark();
  await amy.edit(['chats', 'DELETE', id(130)], ['lines', 'DELETE', id(131)]);
  await amy.push();
  const removed = await server.logs(mark);
  assert.deepEqual(
    removed.map(log => log.type),
    ['UPDATE', 'DELETE', 'DELETE']
  );
  assert.equal(removed[0].entityId, removed[2].entityId);
  await converge([amy, ben], 'chats', 'lines');
});

test('引用只在客户端声明、数据库没建外键：被引用的新建在前，删除在后', async () => {
  const amy = await synced(AMY);
  let mark = await server.mark();
  await amy.edit(['links', 'INSERT', id(60), { targetId: id(61) }], ['nodes', 'INSERT', id(61), { title: '目标' }]);
  await amy.push();
  assert.deepEqual((await server.logs(mark)).map(lineOf), ['INSERT Node 61', 'INSERT Link 60']);
  mark = await server.mark();
  await amy.edit(['nodes', 'DELETE', id(61)], ['links', 'DELETE', id(60)]);
  await amy.push();
  assert.deepEqual((await server.logs(mark)).map(lineOf), ['DELETE Link 60', 'DELETE Node 61']);
});

test('编号是整数、数据库建了外键：座位坐进 7 号大厅，不会当成在等 7 号座位', async t => {
  const halls = await createServer({
    tables: `
      CREATE TABLE halls (id integer PRIMARY KEY, title text);
      CREATE TABLE seats (id integer PRIMARY KEY, title text, "hallId" integer REFERENCES halls);`,
    deviceOnly: `ALTER TABLE seats ADD UNIQUE (title);`,
    entities: { halls: 'Hall', seats: 'Seat' }
  });
  t.after(() => halls.close());
  const [amy, ben] = [await halls.device(AMY), await halls.device(BEN)];
  await amy.edit(['halls', 'INSERT', '7', { title: '大厅' }], ['seats', 'INSERT', '1', { title: '甲' }]);
  await amy.push();
  // 一号改名、坐进去，七号接过它的名字：名字不许重复只写在设备上，次序一换别的设备就存不下
  await amy.edit(['seats', 'UPDATE', '1', { title: '乙', hallId: 7 }], ['seats', 'INSERT', '7', { title: '甲' }]);
  await amy.push();
  await ben.pull();
  assert.deepEqual(await ben.table('seats'), await halls.table('seats'));
});

// 编号不只有 uuid：设备上可以用文本、整数做主键
for (const [type, key] of [
  ['uuid', id],
  ['text', n => `n${n}`],
  ['varchar(20)', n => `n${n}`],
  ['integer', String],
  ['bigint', String]
]) {
  test(`编号是 ${type}、数据库没建外键：被引用的随后又被数据库改过，日志里仍是它在前，删除在后`, async t => {
    const [room, seat, lateRoom, lateSeat] = [70, 71, 72, 73].map(key);
    const halls = await createServer({
      tables: `
        CREATE TABLE halls (id ${type} PRIMARY KEY, title text, "ownerId" ${type}, size integer NOT NULL DEFAULT 0);
        CREATE TABLE seats (id ${type} PRIMARY KEY, title text, "hallId" ${type});`,
      deviceOnly: `ALTER TABLE seats ADD FOREIGN KEY ("hallId") REFERENCES halls;`,
      // 有几个座位由数据库算：座位一增一减，它的大厅就跟着动一次
      serverOnly: `
        CREATE FUNCTION public.count_seats() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          UPDATE public.halls SET size = (SELECT count(*) FROM public.seats WHERE "hallId" = halls.id)
          WHERE id = COALESCE(NEW."hallId", OLD."hallId");
          RETURN NULL;
        END $$;
        CREATE TRIGGER count_seats AFTER INSERT OR DELETE ON public.seats FOR EACH ROW EXECUTE FUNCTION public.count_seats();`,
      entities: { halls: 'Hall', seats: 'Seat' }
    });
    t.after(() => halls.close());
    const [amy, ben] = [await halls.device(AMY), await halls.device(BEN)];
    // 负责人的编号恰好跟座位的一样，看着像大厅也引用座位
    await amy.edit(
      ['halls', 'INSERT', room, { title: '大厅', ownerId: seat, size: 0 }],
      ['seats', 'INSERT', seat, { hallId: room }]
    );
    await amy.push();
    const created = await halls.logs();
    assert.deepEqual(
      created.filter(log => log.type === 'INSERT').map(log => log.entity),
      ['Hall', 'Seat']
    );
    // 互相指着，分不出哪个是引用：编号是 uuid 的，大厅那一列先空着，座位写完再补；文本与整数多半是碰巧相同，照原样写
    assert.deepEqual(
      created.filter(log => log.entity === 'Hall' && 'ownerId' in log.patch).map(log => log.patch.ownerId),
      type === 'uuid' ? [null, seat] : [seat]
    );
    await ben.pull();
    assert.deepEqual(await ben.table('seats'), await halls.table('seats'));
    const mark = await halls.mark();
    await amy.edit(['seats', 'DELETE', seat], ['halls', 'DELETE', room]);
    await amy.push();
    // 大厅的座位数这台设备还没拉到，服务端多给它一条，内容相同
    const removed = (await halls.logs(mark)).map(log => `${log.type} ${log.entity}`);
    const wanted = ['DELETE Seat', 'DELETE Hall'];
    assert.deepEqual([...new Set(removed)], type === 'uuid' ? ['UPDATE Hall', ...wanted] : wanted);
    await ben.pull();
    assert.deepEqual(await ben.table('halls'), {});
    // 座位先建，再坐进后建的大厅。大厅的大小恰好跟座位的编号一样：整数的列只看名字，不会当成引用
    await amy.edit(
      ['seats', 'INSERT', lateSeat, { title: '座位' }],
      ['halls', 'INSERT', lateRoom, { title: '新大厅', size: 73 }],
      ['seats', 'UPDATE', lateSeat, { hallId: lateRoom }]
    );
    await amy.push();
    await ben.pull();
    assert.deepEqual(await ben.table('seats'), await halls.table('seats'));
  });
}

test('记录换到另一个分区：旧分区一条移除在前，新分区一条写入在后，历史里是一次修改', async () => {
  const amy = await synced(AMY);
  await amy.edit(['rooms', 'INSERT', id(70), { title: '会议室', rx_bucket: 'room:east' }]);
  await amy.push();
  const mark = await server.mark();
  await amy.edit(['rooms', 'UPDATE', id(70), { rx_bucket: 'room:west' }]);
  await amy.push();
  assert.deepEqual(
    (await server.logs(mark)).map(log => [lineOf(log), log.bucket]),
    [
      ['DELETE Room 70', 'room:east'],
      ['INSERT Room 70', 'room:west']
    ]
  );
  assert.deepEqual((await server.history(mark)).map(lineOf), ['UPDATE Room 70']);
});

test('推送途中业务触发器自己也调 rx_mutations：这次推送的每条写入仍各有一条日志', async () => {
  const [amy, ben] = [await synced(AMY), await synced(BEN)];
  const mark = await server.mark();
  await amy.edit(['tickets', 'INSERT', id(80), { title: '一' }], ['tickets', 'INSERT', id(81), { title: '二' }]);
  assert.deepEqual(outcomes(await amy.push()), { 80: 'applied', 81: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(log => log.entity).sort(), ['Link', 'Link', 'Ticket', 'Ticket']);
  assert.deepEqual(logs.filter(log => log.entity === 'Ticket').map(lineOf), ['INSERT Ticket 80', 'INSERT Ticket 81']);
  await converge([amy, ben], 'tickets', 'links');
});
