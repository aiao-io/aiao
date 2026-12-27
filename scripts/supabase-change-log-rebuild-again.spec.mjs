import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AMY, BEN, createServer, id, lineOf } from './supabase-change-log.testkit.mjs';
import {
  announced,
  assertSynced,
  bucketed,
  completionOf,
  downgradeScripts,
  everything,
  bucketAccess as overrides,
  pullBucket,
  quietly,
  refusal,
  releasedPlatform,
  runBatch,
  upgradeScripts
} from './supabase-upgrade.testkit.mjs';

// 重做过日志的库，整条升级命令再跑一遍（US-250）：日志落到底跟业务表一样的，什么都不动；升级之后自己动过手、
// 日志跟不上的，再重做一次。不一样的地方从设备看出来：新设备从头拉一遍，原来的设备接着拉，都要跟数据库一样。

const released = await releasedPlatform('v0.0.31');
const skip = !released && 'git 里没有这个发布标签（浅克隆），旧库造不出来';

/** 编辑时间：某天八点过几分 */
const at = minute => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString();

const confirmed = { 'rx.change_log_confirmed': 'on' };
const NOTHING = 'NOTICE: rx: the change log has been rebuilt before, nothing to do';
const NO_SUCH_COLUMN = /public\.notes\.size: the change log has values for it, the table has no such column/;
const outdated = (...tables) =>
  `NOTICE: rx: the change log no longer matches ${tables.map(table => `public.${table}`).join(', ')}, it is rebuilt once more`;

/** 再跑一遍，什么都不变 */
const settle = async (server, scripts) => {
  const settled = await everything(server.db);
  assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING);
  assert.deepEqual(await everything(server.db), settled);
};

/** 再跑一遍，说出是哪几张表跟不上、又重做了一次；之后再跑就什么都不变 */
const rebuildAgain = async (server, scripts, ...tables) => {
  assert.ok(announced(await runBatch(server.db, scripts)).includes(outdated(...tables)));
  await settle(server, scripts);
};

describe('自己登记的表、停着触发器改的行', { skip }, () => {
  test('自己登记的表，登记之前就有的行没有日志；停着触发器加的、删的也没有：再重做一次，新设备、原设备都跟数据库一样', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE teams (id uuid PRIMARY KEY, name text);
        CREATE TABLE people (id uuid PRIMARY KEY, nick text, "teamId" uuid NOT NULL REFERENCES teams (id));
        CREATE TABLE marks (id uuid PRIMARY KEY, label text);
      `,
      serverOnly: `DROP TRIGGER rx_sync_trigger ON public.teams; DELETE FROM public.rx_sync_entity WHERE entity = 'Team'`,
      entities: { teams: 'Team', people: 'Person', marks: 'Mark' },
      platform: released
    });
    t.after(() => server.close());
    const ben = await server.device(BEN);
    await server.db.exec(`INSERT INTO public.marks VALUES ('${id(1)}', '急'), ('${id(2)}', '缓')`);
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts);
    await ben.pull();
    await settle(server, scripts);

    await server.db.exec(`
      INSERT INTO public.teams VALUES ('${id(1)}', '东');
      INSERT INTO public.people VALUES ('${id(1)}', '甲', '${id(1)}');
      SELECT public.rx_enable_sync_for_table('teams', 'public', 'Team');
    `);
    await quietly(
      server,
      'marks',
      `DELETE FROM public.marks WHERE id = '${id(1)}'; INSERT INTO public.marks VALUES ('${id(3)}', '悄悄加的')`
    );

    await rebuildAgain(server, scripts, 'marks', 'teams');
    for (const device of [ben, await server.device(AMY)]) {
      await device.pull();
      await assertSynced(device, 'teams', 'people', 'marks');
    }
  });

  test('自己登记的表，登记之前就有的行后来改过，日志里只有修改；设备以前用过、行已经删光：再重做一次，都跟数据库一样', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE marks (id uuid PRIMARY KEY, label text);
        CREATE TABLE notes (id uuid PRIMARY KEY, text text);
      `,
      serverOnly: `
        DROP TRIGGER rx_sync_trigger ON public.marks; DROP TRIGGER rx_sync_trigger ON public.notes;
        DELETE FROM public.rx_sync_entity`,
      entities: { marks: 'Mark', notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    await server.db.exec(`INSERT INTO public.marks VALUES ('${id(1)}', '急')`);
    await amy.edit(['notes', 'INSERT', id(1), { text: '一' }, at(1)]);
    await amy.push();
    await ben.pull();
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts, confirmed);
    await server.db.exec(`
      DELETE FROM public.notes;
      SELECT public.rx_enable_sync_for_table('marks', 'public', 'Mark'), public.rx_enable_sync_for_table('notes', 'public', 'Note');
      UPDATE public.marks SET label = '缓';
    `);

    await rebuildAgain(server, scripts, 'marks', 'notes');
    for (const device of [amy, ben, await server.device(AMY)]) {
      await device.pull();
      await assertSynced(device, 'marks', 'notes');
    }
  });

  test('停着触发器改过的行、删掉照原样重建又登记过的表：再重做一次，新设备、原设备都跟数据库一样', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE marks (id uuid PRIMARY KEY, label text);
        CREATE TABLE notes (id uuid PRIMARY KEY, text text);
      `,
      entities: { marks: 'Mark', notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(
      `INSERT INTO public.marks VALUES ('${id(1)}', '急'); INSERT INTO public.notes VALUES ('${id(1)}', '一'), ('${id(2)}', '二')`
    );
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts);
    const amy = await server.device(AMY);
    await amy.pull();
    await quietly(server, 'marks', `UPDATE public.marks SET label = '缓'`);
    await server.db.exec(`
      DROP TABLE public.notes;
      CREATE TABLE public.notes (id uuid PRIMARY KEY, text text);
      INSERT INTO public.notes VALUES ('${id(1)}', '新的一'), ('${id(2)}', '二');
      GRANT SELECT ON public.notes TO authenticated;
      SELECT public.rx_enable_sync_for_table('notes', 'public', 'Note')`);

    await rebuildAgain(server, scripts, 'marks', 'notes');
    for (const device of [amy, await server.device(BEN)]) {
      await device.pull();
      await assertSynced(device, 'marks', 'notes');
    }
  });

  test('以前有分区、后来不分区的表：日志都写着分区，不按分区拉的收不到；再重做一次就收得到', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text)',
      serverOnly: `${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`INSERT INTO public.cards (id, title) VALUES ('${id(1)}', '一'), ('${id(2)}', '二')`);
    await runBatch(server.db, await upgradeScripts({ overrides }));
    await server.db.exec(`
      ALTER TABLE public.cards DROP COLUMN rx_bucket;
      SELECT public.rx_enable_sync_for_table('cards', 'public', 'Card');
      UPDATE public.cards SET title = '改过' WHERE id = '${id(2)}'`);

    const completion = completionOf({ cards: { entity: 'Card', columns: [['title', 'text']] } });
    await rebuildAgain(server, await upgradeScripts({ overrides, completion }), 'cards');
    const device = await server.device(BEN);
    await device.pull();
    await assertSynced(device, 'cards');
  });

  test('有分区的表，停着触发器加的、改的、换分区的、删的行：只补这几条，别的行不发；上次重做时补过、后来又删掉的也认得出', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, team text)',
      serverOnly: `${bucketed('cards', 'Card', `'team:' || team`)} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    const card = (n, team = 'east') => ['cards', 'INSERT', id(n), { title: `第${n}张`, team }, at(n)];
    await amy.edit(...[1, 2, 3, 4].map(n => card(n)));
    await amy.push();
    // 升级之前就停着触发器插过一行，升级时补一条
    await quietly(server, 'cards', `INSERT INTO public.cards (id, title, team) VALUES ('${id(5)}', '第5张', 'east')`);
    const scripts = await upgradeScripts({ overrides });
    await runBatch(server.db, scripts);
    await amy.edit(card(6), card(7));
    await amy.push();
    await server.db.exec(`UPDATE public.cards SET title = '照常改' WHERE id = '${id(7)}'`);
    await pullBucket(amy, 'cards', 'team:east', 0);
    await settle(server, scripts);

    const seen = await server.mark();
    await quietly(
      server,
      'cards',
      `UPDATE public.cards SET title = '悄悄改' WHERE id IN ('${id(1)}', '${id(6)}');
      UPDATE public.cards SET team = 'west' WHERE id = '${id(2)}';
      DELETE FROM public.cards WHERE id IN ('${id(3)}', '${id(5)}');
      INSERT INTO public.cards (id, title, team) VALUES ('${id(8)}', '第8张', 'east')`
    );
    await rebuildAgain(server, scripts, 'cards');
    assert.deepEqual((await server.logs(seen)).map(log => `${lineOf(log)} ${log.bucket}`).sort(), [
      'DELETE Card 2 team:east',
      'DELETE Card 3 team:east',
      'DELETE Card 5 team:east',
      'INSERT Card 2 team:west',
      'INSERT Card 8 team:east',
      'UPDATE Card 1 team:east',
      'UPDATE Card 6 team:east'
    ]);
    for (const [device, since] of [
      [amy, seen],
      [await server.device(BEN), 0]
    ]) {
      for (const bucket of ['team:east', 'team:west']) await pullBucket(device, 'cards', bucket, since);
      await assertSynced(device, 'cards');
    }
  });

  for (const [moment, early] of [
    ['第一次升级之前', true],
    ['升级之后', false]
  ]) {
    test(`有分区的表，${moment}停着触发器换过分区、随后又照常改过：旧分区的设备收到移除，新分区的收到整行`, async t => {
      const server = await createServer({
        tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, team text)',
        serverOnly: `${bucketed('cards', 'Card', `'team:' || team`)} ${overrides}`,
        entities: { cards: 'Card' },
        platform: released
      });
      t.after(() => server.close());
      await server.db.exec(
        `INSERT INTO public.cards (id, title, team) VALUES ('${id(1)}', '一', 'east'), ('${id(2)}', '二', 'east')`
      );
      const scripts = await upgradeScripts({ overrides });
      if (!early) await runBatch(server.db, scripts);
      const [east, west] = [await server.device(AMY), await server.device(BEN)];
      await pullBucket(east, 'cards', 'team:east', 0);
      const seen = await server.mark();
      await quietly(server, 'cards', `UPDATE public.cards SET team = 'west' WHERE id = '${id(1)}'`);
      await server.db.exec(`UPDATE public.cards SET title = '一，改过' WHERE id = '${id(1)}'`);

      if (early) {
        await runBatch(server.db, scripts);
        await settle(server, scripts);
      } else {
        await rebuildAgain(server, scripts, 'cards');
      }
      assert.deepEqual((await server.logs(seen)).map(log => `${lineOf(log)} ${log.bucket}`).sort(), [
        'DELETE Card 1 team:east',
        'INSERT Card 1 team:west',
        'UPDATE Card 1 team:west'
      ]);
      await pullBucket(east, 'cards', 'team:east', seen);
      assert.deepEqual(Object.keys(await east.table('cards')), ['2']);
      await pullBucket(west, 'cards', 'team:west', seen);
      assert.equal((await west.table('cards'))['1'].title, '一，改过');
    });
  }

  test('有分区的表，停着触发器换过分区、随后又照常换走或删掉：原来那个分区的设备也收到移除', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, team text)',
      serverOnly: `${bucketed('cards', 'Card', `'team:' || team`)} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const scripts = await upgradeScripts({ overrides });
    await runBatch(server.db, scripts);
    await server.db.exec(
      `INSERT INTO public.cards (id, title, team) SELECT id, '卡', 'east' FROM unnest('{${[1, 2, 3].map(id)}}'::uuid[]) AS part(id)`
    );
    const east = await server.device(AMY);
    await pullBucket(east, 'cards', 'team:east', 0);
    const seen = await server.mark();
    await quietly(server, 'cards', `UPDATE public.cards SET team = 'west' WHERE id <> '${id(3)}'`);
    await server.db.exec(`
      UPDATE public.cards SET team = 'north' WHERE id = '${id(1)}';
      DELETE FROM public.cards WHERE id = '${id(2)}'`);
    await rebuildAgain(server, scripts, 'cards');
    await pullBucket(east, 'cards', 'team:east', seen);
    assert.deepEqual(Object.keys(await east.table('cards')), ['3']);
  });

  for (const [title, platform] of [
    ['这一版新装的库', undefined],
    ['升级之后才登记的', released]
  ]) {
    test(`有分区的表，${title}：设备打开过分区以后，停着触发器导入的几行也认得出，补给它`, async t => {
      const server = await createServer({
        tables:
          'CREATE TABLE notes (id uuid PRIMARY KEY, body text); CREATE TABLE cards (id uuid PRIMARY KEY, title text)',
        serverOnly: `${bucketed('cards', 'Card')} ${overrides}
          ${platform ? `DROP TRIGGER rx_sync_trigger ON public.cards; DELETE FROM public.rx_sync_entity WHERE entity = 'Card'` : ''}`,
        entities: { notes: 'Note', cards: 'Card' },
        platform
      });
      t.after(() => server.close());
      const scripts = await upgradeScripts({ overrides });
      await runBatch(server.db, scripts);
      await server.db.exec(`
        INSERT INTO public.cards (id, title) VALUES ('${id(1)}', '登记之前就有');
        SELECT public.rx_enable_sync_for_table('cards', 'public', 'Card');
        INSERT INTO public.cards (id, title) VALUES ('${id(2)}', '登记之后加的')`);
      await settle(server, scripts);

      const seen = await server.mark();
      const amy = await server.device(AMY);
      await amy.restore(['cards']);
      await quietly(
        server,
        'cards',
        `INSERT INTO public.cards (id, title) VALUES ('${id(3)}', '导入的'), ('${id(4)}', '导入的')`
      );
      await rebuildAgain(server, scripts, 'cards');
      const sent = (await server.logs(seen)).map(lineOf);
      assert.ok(['INSERT Card 3', 'INSERT Card 4'].every(line => sent.includes(line)));
      await pullBucket(amy, 'cards', 'team:east', seen);
      await assertSynced(amy, 'cards');
    });
  }

  test('有分区的表，不用重做的：重做之后才登记、登记之前就有的行，设备第一次打开分区就取得到；清理过历史的看不出内容，也不误报', async t => {
    const server = await createServer({
      tables: ['cards', 'plans'].map(table => `CREATE TABLE ${table} (id uuid PRIMARY KEY, title text);`).join(''),
      serverOnly: `${bucketed('cards', 'Card')} ${overrides}
        DROP TRIGGER rx_sync_trigger ON public.plans; DELETE FROM public.rx_sync_entity WHERE entity = 'Plan'`,
      entities: { cards: 'Card', plans: 'Plan' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    await amy.edit(...[1, 2].map(n => ['cards', 'INSERT', id(n), { title: `第${n}张` }, at(n)]));
    await amy.push();
    const scripts = await upgradeScripts({ overrides });
    await runBatch(server.db, scripts);
    await server.db.exec(`
      INSERT INTO public.plans (id, title) VALUES ('${id(1)}', '登记之前就有');
      ${bucketed('plans', 'Plan')}
      INSERT INTO public.plans (id, title) VALUES ('${id(2)}', '登记之后加的');
      UPDATE public.plans SET title = title || '，又改过';
      UPDATE public.cards SET title = '改过' WHERE id = '${id(1)}'`);
    await settle(server, scripts);
    await server.db.exec('DELETE FROM public.rx_change_history');
    await settle(server, scripts);
  });

  for (const [title, platform] of [
    ['这一版新装的库', undefined],
    ['升级时表还空着的库', released]
  ]) {
    test(`有分区的表，${title}，照文档清理过旧历史：再跑一遍不重做`, async t => {
      const server = await createServer({
        tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, note text)',
        serverOnly: `${bucketed('cards', 'Card')} ${overrides}`,
        entities: { cards: 'Card' },
        platform
      });
      t.after(() => server.close());
      const scripts = await upgradeScripts({ overrides });
      await runBatch(server.db, scripts);
      const amy = await server.device(AMY);
      await amy.edit(...[1, 2].map(n => ['cards', 'INSERT', id(n), { title: `第${n}条`, note: '备注' }, at(n)]));
      await amy.push();
      await server.db.exec(`DELETE FROM public.rx_change_history WHERE "entityId" = '${id(1)}'`);
      await settle(server, scripts);
    });
  }

  test('有分区的表，升级之后才新建、登记的，照文档清理过旧历史：再跑一遍不重做', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, body text)',
      entities: { notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`INSERT INTO public.notes VALUES ('${id(1)}', '旧的')`);
    await runBatch(server.db, await upgradeScripts());
    server.tables += '; CREATE TABLE cards (id uuid PRIMARY KEY, title text, note text)';
    server.entities = { ...server.entities, cards: 'Card' };
    await server.db.exec(`
      CREATE TABLE public.cards (id uuid PRIMARY KEY, title text, note text);
      GRANT ALL ON public.cards TO authenticated;
      ${bucketed('cards', 'Card')} ${overrides}`);
    const amy = await server.device(AMY);
    await amy.edit(...[1, 2].map(n => ['cards', 'INSERT', id(n), { title: `第${n}条`, note: '备注' }, at(n)]));
    await amy.push();
    await server.db.exec(`DELETE FROM public.rx_change_history WHERE "entityId" = '${id(1)}'`);
    await settle(server, await upgradeScripts({ overrides }));
  });

  // 从 0.1.0 起，新增的历史记的是整行，设备没写过的列也在里面
  test('有分区的表，有几列只在服务端才有：设备新建过，再跑一遍不重做', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text)',
      serverOnly: `
        ALTER TABLE public.cards ADD COLUMN stars integer NOT NULL DEFAULT 5, ADD COLUMN owner text,
          ADD COLUMN shout text GENERATED ALWAYS AS (upper(title)) STORED;
        CREATE FUNCTION public.fill_owner() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.owner := 'team'; RETURN NEW; END $$;
        CREATE TRIGGER fill_owner BEFORE INSERT ON public.cards FOR EACH ROW EXECUTE FUNCTION public.fill_owner();
        ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const completion = completionOf({ cards: { entity: 'Card', columns: [['title', 'text']] } });
    const scripts = await upgradeScripts({ overrides, completion });
    await runBatch(server.db, scripts);
    const amy = await server.device(AMY);
    for (const n of [1, 2]) {
      await amy.edit(['cards', 'INSERT', id(n), { title: `第${n}条` }, at(n)]);
      await amy.push();
      await settle(server, scripts);
    }
  });

  test('继承别的表的（INHERITS）：每一行只算它自己那张表的，不再多出一份上级实体的', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE notes (id uuid PRIMARY KEY, body text);
        CREATE TABLE memos (PRIMARY KEY (id), extra text) INHERITS (notes);`,
      entities: { notes: 'Note', memos: 'Memo' },
      platform: released
    });
    t.after(() => server.close());
    // 设备上没有继承
    server.tables = `
      CREATE TABLE notes (id uuid PRIMARY KEY, body text);
      CREATE TABLE memos (id uuid PRIMARY KEY, body text, extra text);`;
    const amy = await server.device(AMY);
    await amy.edit(
      ['notes', 'INSERT', id(1), { body: '笔记' }, at(1)],
      ['memos', 'INSERT', id(2), { body: '便签', extra: '附' }, at(2)]
    );
    await amy.push();
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts);
    assert.deepEqual((await server.logs()).map(lineOf), ['INSERT Note 1', 'INSERT Memo 2']);
    await settle(server, scripts);

    const ben = await server.device(BEN);
    await ben.pull();
    assert.deepEqual(Object.keys(await ben.table('notes')), ['1']);
    assert.deepEqual(await ben.table('memos'), await server.table('memos'));
  });

  test('再跑时才登记、又限制了谁能读的空表：不用重做，也先问一次；确认过，以后不再问', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, owner text)',
      serverOnly: `
        DROP TRIGGER rx_sync_trigger ON public.notes; DELETE FROM public.rx_sync_entity;
        ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
        CREATE POLICY own ON public.notes FOR SELECT TO authenticated USING (owner = (SELECT auth.uid())::text)`,
      entities: { notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    await runBatch(server.db, await upgradeScripts());

    const scripts = await upgradeScripts({
      completion: completionOf({ notes: { entity: 'Note', columns: [['owner', 'text']] } })
    });
    assert.match(await refusal(server.db, scripts), /public\.notes: its read policies do not open every row/);
    const messages = announced(await runBatch(server.db, scripts, confirmed));
    assert.ok(messages.includes('NOTICE: rx: registered public.notes as Note'));
    assert.equal(messages.at(-1), NOTHING);
    await settle(server, scripts);
  });

  test('限制了谁能读的表，确认过以后：没有要重做的，再跑不问；别的表要重做，再问一次', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE notes (id uuid PRIMARY KEY, owner text);
        CREATE TABLE marks (id uuid PRIMARY KEY, label text);
      `,
      serverOnly: `
        ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
        CREATE POLICY own ON public.notes FOR SELECT TO authenticated USING (owner = (SELECT auth.uid())::text)`,
      entities: { notes: 'Note', marks: 'Mark' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`
      INSERT INTO public.notes VALUES ('${id(1)}', '甲');
      INSERT INTO public.marks VALUES ('${id(1)}', '急')`);
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts, confirmed);
    await settle(server, scripts);

    await quietly(server, 'marks', `UPDATE public.marks SET label = '悄悄改的'`);
    assert.match(await refusal(server.db, scripts), /public\.notes: its read policies do not open every row/);
    assert.ok(announced(await runBatch(server.db, scripts, confirmed)).includes(outdated('marks')));
    await settle(server, scripts);
  });

  test('日志里有、表里没有的列，确认过以后：别的表要重做，不再问', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE notes (id uuid PRIMARY KEY, body text, size integer);
        CREATE TABLE marks (id uuid PRIMARY KEY, label text);
      `,
      serverOnly: 'ALTER TABLE public.notes DROP COLUMN size',
      entities: { notes: 'Note', marks: 'Mark' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    await amy.edit(
      ['notes', 'INSERT', id(1), { body: '一', size: 3 }, at(1)],
      ['marks', 'INSERT', id(1), { label: '急' }, at(2)]
    );
    await amy.push();
    const scripts = await upgradeScripts();
    assert.match(await refusal(server.db, scripts), NO_SUCH_COLUMN);
    await runBatch(server.db, scripts, confirmed);
    await settle(server, scripts);

    await quietly(server, 'marks', `UPDATE public.marks SET label = '悄悄改的'`);
    await rebuildAgain(server, scripts, 'marks');
  });

  test('上次重做以后才登记的表，日志里有、表里没有的列：没问过，照样先问', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, body text, size integer)',
      serverOnly: 'ALTER TABLE public.notes DROP COLUMN size',
      entities: { notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    await amy.edit(['notes', 'INSERT', id(1), { body: '一', size: 3 }, at(1)]);
    await amy.push();
    await server.db.exec('DROP TRIGGER rx_sync_trigger ON public.notes; DELETE FROM public.rx_sync_entity');
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts, confirmed);

    await server.db.exec(`SELECT public.rx_enable_sync_for_table('notes', 'public', 'Note')`);
    assert.match(await refusal(server.db, scripts), NO_SUCH_COLUMN);
    assert.ok(announced(await runBatch(server.db, scripts, confirmed)).includes(outdated('notes')));
    await settle(server, scripts);
  });
});

describe('自己加的列', { skip }, () => {
  for (const declared of [true, false]) {
    const outcome = declared ? '命令里带着补齐脚本' : '命令里没有补齐脚本';

    test(`带着默认值，表里有值、日志里没有：再重做一次，新设备就跟数据库一样（${outcome}）`, async t => {
      const server = await createServer({
        tables: ['todos', 'cards']
          .map(table => `CREATE TABLE ${table} (id uuid PRIMARY KEY, title text, level integer NOT NULL, color text);`)
          .join(''),
        serverOnly: `
          ALTER TABLE public.todos DROP COLUMN level, DROP COLUMN color; ALTER TABLE public.cards DROP COLUMN level, DROP COLUMN color;
          ${bucketed('cards', 'Card')} ${overrides}`,
        entities: { todos: 'Todo', cards: 'Card' },
        platform: released
      });
      t.after(() => server.close());
      await runBatch(server.db, await upgradeScripts({ overrides }));
      for (const table of ['todos', 'cards']) {
        await server.db.exec(`
          INSERT INTO public.${table} (id, title) VALUES ('${id(1)}', '一');
          ALTER TABLE public.${table} ADD level integer NOT NULL DEFAULT 3, ADD color text DEFAULT 'red';
          INSERT INTO public.${table} (id, title, level) VALUES ('${id(2)}', '二', 4)`);
      }

      const columns = [
        ['title', 'text'],
        ['level', 'integer', { required: true }],
        ['color', 'text']
      ];
      const completion = completionOf({ todos: { entity: 'Todo', columns }, cards: { entity: 'Card', columns } });
      const scripts = await upgradeScripts({ overrides, completion: declared ? completion : '' });
      // 有分区的表，不知道设备上有没有这一列，就没有什么要补的
      await rebuildAgain(server, scripts, ...(declared ? ['cards', 'todos'] : ['todos']));
      const device = await server.device(BEN);
      await device.pull();
      await pullBucket(device, 'cards', 'team:east', 0);
      await assertSynced(device, 'todos', 'cards');
    });

    test(`先空着、填好才改成必填：日志里的新增没有它，新设备存不下；再重做一次就存得下（${outcome}）`, async t => {
      const server = await createServer({
        tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text, owner text NOT NULL)',
        serverOnly: 'ALTER TABLE public.todos DROP COLUMN owner',
        entities: { todos: 'Todo' },
        platform: released
      });
      t.after(() => server.close());
      await server.db.exec(`INSERT INTO public.todos VALUES ('${id(1)}', '一')`);
      await runBatch(server.db, await upgradeScripts());
      await server.db.exec(`
        ALTER TABLE public.todos ADD owner text;
        UPDATE public.todos SET owner = 'amy';
        ALTER TABLE public.todos ALTER owner SET NOT NULL`);

      const columns = [
        ['title', 'text'],
        ['owner', 'text', { required: true }]
      ];
      const completion = completionOf({ todos: { entity: 'Todo', columns } });
      await rebuildAgain(server, await upgradeScripts({ completion: declared ? completion : '' }), 'todos');
      const device = await server.device(BEN);
      await device.pull();
      await assertSynced(device, 'todos');
    });
  }

  test('自己给列改了名字，应用跟着改：再重做一次，旧名字的不再发，新设备就跟数据库一样', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text, level integer)',
      entities: { todos: 'Todo' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    await amy.edit(...[1, 2].map(n => ['todos', 'INSERT', id(n), { title: `第${n}条`, level: n }, at(n)]));
    await amy.push();
    const scripts = name => {
      const columns = [
        ['title', 'text'],
        [name, 'integer']
      ];
      return upgradeScripts({ completion: completionOf({ todos: { entity: 'Todo', columns } }) });
    };
    await runBatch(server.db, await scripts('level'));
    await server.db.exec('ALTER TABLE public.todos RENAME COLUMN level TO priority');
    server.tables = 'CREATE TABLE todos (id uuid PRIMARY KEY, title text, priority integer)';

    await rebuildAgain(server, await scripts('priority'), 'todos');
    const device = await server.device(BEN);
    await device.pull();
    await assertSynced(device, 'todos');
  });

  test('表空着的时候加了应用要求必填的列，后台随后写进没有值的行：停下来，说出是哪一行', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text)',
      entities: { todos: 'Todo' },
      platform: released
    });
    t.after(() => server.close());
    const columns = [
      ['title', 'text'],
      ['owner', 'text', { required: true }]
    ];
    const scripts = await upgradeScripts({ completion: completionOf({ todos: { entity: 'Todo', columns } }) });
    await runBatch(server.db, scripts);
    await server.db.exec(`INSERT INTO public.todos (id, title) VALUES ('${id(1)}', '一')`);
    const line = `public.todos.owner: required by the application, 1 of 1 rows have no value, for example id ${id(1)}`;
    assert.ok((await refusal(server.db, scripts)).includes(line));
    await server.db.exec(`UPDATE public.todos SET owner = 'amy'`);
    await runBatch(server.db, scripts);
    await settle(server, scripts);
  });

  test('有分区的表，带着默认值：设备手里的旧行没有这个值，补给它；加列之后写过的不用补', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, color text)',
      serverOnly: `ALTER TABLE public.cards DROP COLUMN color; ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    await runBatch(server.db, await upgradeScripts({ overrides }));
    await server.db.exec(`INSERT INTO public.cards (id, title) VALUES ('${id(1)}', '一'), ('${id(2)}', '二')`);
    const amy = await server.device(AMY);
    await pullBucket(amy, 'cards', 'team:east', 0);
    const pulled = await server.mark();
    await server.db.exec(`
      ALTER TABLE public.cards ADD color text DEFAULT 'red';
      UPDATE public.cards SET title = '改过' WHERE id = '${id(2)}';
      INSERT INTO public.cards (id, title) VALUES ('${id(3)}', '三')`);
    const seen = await server.mark();

    const columns = [
      ['title', 'text'],
      ['color', 'text']
    ];
    const completion = completionOf({ cards: { entity: 'Card', columns } });
    await rebuildAgain(server, await upgradeScripts({ overrides, completion }), 'cards');
    assert.deepEqual((await server.logs(seen)).map(lineOf), ['UPDATE Card 1']);
    await pullBucket(amy, 'cards', 'team:east', pulled);
    await assertSynced(amy, 'cards');
  });

  test('以前不许登录用户读、后来放开的列，后来才加的生成列：旧行的日志里没有，再重做一次', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text, note text, size integer)',
      serverOnly: `
        ALTER TABLE public.todos DROP COLUMN size;
        REVOKE SELECT ON public.todos FROM authenticated; GRANT SELECT (id, title) ON public.todos TO authenticated`,
      entities: { todos: 'Todo' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`INSERT INTO public.todos VALUES ('${id(1)}', '第一条', '只有后台看得到')`);
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts);
    await settle(server, scripts);

    await server.db.exec('GRANT SELECT ON public.todos TO authenticated');
    await rebuildAgain(server, scripts, 'todos');
    await server.db.exec('ALTER TABLE public.todos ADD size integer GENERATED ALWAYS AS (length(title)) STORED');
    await rebuildAgain(server, scripts, 'todos');
    const device = await server.device(BEN);
    await device.pull();
    await assertSynced(device, 'todos');
  });

  for (const kept of [true, false]) {
    const outcome = kept ? '点名就填上' : '确认按数据库的，设备也换成数据库里的样子';
    test(`自己加的列是空的，设备以前写过值：再跑一遍列出来，${outcome}`, async t => {
      const tables = ['notes', 'cards'];
      const server = await createServer({
        tables: tables.map(table => `CREATE TABLE ${table} (id uuid PRIMARY KEY, text text, size integer);`).join(''),
        serverOnly: `
          ALTER TABLE public.notes DROP COLUMN size; ALTER TABLE public.cards DROP COLUMN size;
          ${bucketed('cards', 'Card')} ${overrides}`,
        entities: { notes: 'Note', cards: 'Card' },
        platform: released
      });
      t.after(() => server.close());
      const amy = await server.device(AMY);
      const insert = (table, n) => [table, 'INSERT', id(n), { text: `第${n}条`, size: n }, at(n)];
      await amy.edit(...tables.flatMap(table => [1, 2, 3].map(n => insert(table, n))));
      await amy.push();
      const scripts = await upgradeScripts({ overrides });
      await runBatch(server.db, scripts, confirmed);
      await server.db.exec(
        'ALTER TABLE public.notes ADD size integer; ALTER TABLE public.cards ADD size integer DEFAULT 0'
      );
      // 加列之后写过的，以写的为准
      await amy.edit(...tables.map(table => [table, 'UPDATE', id(2), { size: 7 }, at(5)]));
      await amy.push();
      const seen = await server.mark();
      for (const table of tables) await server.db.exec(`UPDATE public.${table} SET size = 8 WHERE id = '${id(3)}'`);

      const stopped = await refusal(server.db, scripts);
      for (const table of tables) {
        assert.match(stopped, new RegExp(`public\\.${table}\\.size: .* in 1 rows .* for example id ${id(1)}`));
      }
      assert.match(stopped, /SET rx\.change_log_fill = 'public\.cards\.size, public\.notes\.size'/);
      const fill = { 'rx.change_log_fill': 'public.cards.size, public.notes.size' };
      await runBatch(server.db, scripts, kept ? fill : confirmed);
      const sizes = async table => Object.values(await server.table(table)).map(({ size }) => size);
      assert.deepEqual(
        [await sizes('notes'), await sizes('cards')],
        kept ?
          [
            [1, 7, 8],
            [1, 7, 8]
          ]
        : [
            [null, 7, 8],
            [0, 7, 8]
          ]
      );
      for (const [device, since] of [
        [amy, seen],
        [await server.device(BEN), 0]
      ]) {
        await device.pull();
        await pullBucket(device, 'cards', 'team:east', since);
        await assertSynced(device, 'notes', 'cards');
      }
      await settle(server, scripts);
      // 以后为别的事再重做，答过的不再问
      await quietly(server, 'notes', `INSERT INTO public.notes VALUES ('${id(4)}', '悄悄加的')`);
      await runBatch(server.db, scripts);
      await settle(server, scripts);
    });
  }
});

// 上次重做时有哪些列，记在留底表的说明里。看库的人顺手改掉它，再跑时不能停在看不懂的报错上，也不能不问就当没事
test('留底表的说明被人改过：读不懂的当没记过，自己加的列照样列出来问', { skip }, async t => {
  const server = await createServer({
    tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, text text, size integer);',
    serverOnly: 'ALTER TABLE public.notes DROP COLUMN size',
    entities: { notes: 'Note' },
    platform: released
  });
  t.after(() => server.close());
  const amy = await server.device(AMY);
  await amy.edit(['notes', 'INSERT', id(1), { text: '一', size: 1 }, at(1)]);
  await amy.push();
  const scripts = await upgradeScripts();
  await runBatch(server.db, scripts, confirmed);
  await server.db.exec('ALTER TABLE public.notes ADD size integer');
  for (const comment of [
    `'State at that time: see the wiki'`,
    `'State at that time: {"columns"'`,
    `'旧日志，先别删'`,
    'NULL'
  ]) {
    await server.db.exec(`COMMENT ON TABLE public.rx_change_before_rebuild IS ${comment}`);
    assert.match(await refusal(server.db, scripts), /public\.notes\.size: .* in 1 rows/, comment);
  }
  await runBatch(server.db, scripts, { 'rx.change_log_fill': 'public.notes.size' });
  assert.equal((await server.table('notes'))[1].size, 1);
  await settle(server, scripts);
});

test('编号以前用大写写过的记录，自己加的列空着：跟表里的是同一条，一样列出来问', { skip }, async t => {
  const tables = ['notes', 'cards'];
  const server = await createServer({
    tables: tables.map(table => `CREATE TABLE ${table} (id uuid PRIMARY KEY, text text, size integer);`).join(''),
    serverOnly: `
      ALTER TABLE public.notes DROP COLUMN size; ALTER TABLE public.cards DROP COLUMN size;
      ${bucketed('cards', 'Card')} ${overrides}`,
    entities: { notes: 'Note', cards: 'Card' },
    platform: released
  });
  t.after(() => server.close());
  const amy = await server.device(AMY);
  const upper = 'ABCDEF01-1111-4111-8111-111111111111';
  await amy.edit(...tables.map(table => [table, 'INSERT', upper, { text: '一', size: 1 }, at(1)]));
  await amy.push();
  const scripts = await upgradeScripts({ overrides });
  await runBatch(server.db, scripts, confirmed);
  await server.db.exec('ALTER TABLE public.notes ADD size integer; ALTER TABLE public.cards ADD size integer');

  const stopped = await refusal(server.db, scripts);
  for (const table of tables) assert.match(stopped, new RegExp(`public\\.${table}\\.size: .* in 1 rows`));
  await runBatch(server.db, scripts, { 'rx.change_log_fill': 'public.cards.size, public.notes.size' });
  for (const table of tables) {
    assert.deepEqual(
      Object.values(await server.table(table)).map(({ size }) => size),
      [1]
    );
  }
  await settle(server, scripts);
});

test('域类型、枚举、数组、金额、日期、时间间隔：日志里的写法跟表里的对得上，再跑一遍什么都不变', { skip }, async t => {
  const columns = (kind, mail, state) =>
    `id uuid PRIMARY KEY, kind ${kind}, mail ${mail}, state ${state}, tags text[], price numeric(10,2), due timestamp, seen timestamptz, day date, span interval`;
  const [stored, plain] = [columns('kind_name', 'mail_address', 'progress'), columns('text', 'text', 'text')];
  const server = await createServer({
    tables: '',
    serverOnly: `
      CREATE DOMAIN public.kind_name AS text NOT NULL;
      CREATE DOMAIN public.mail_address AS varchar(40) CHECK (VALUE LIKE '%@%');
      CREATE TYPE public.progress AS ENUM ('open', 'done');
      CREATE TABLE public.things (${stored}); CREATE TABLE public.cards (${stored});
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.things, public.cards TO authenticated;
      SELECT public.rx_enable_sync_for_table('things', 'public', 'Thing');
      ${bucketed('cards', 'Card')} ${overrides}`,
    entities: {},
    platform: released
  });
  t.after(() => server.close());
  // 设备上的表照客户端建：没有域类型和枚举
  server.tables = `CREATE TABLE things (${plain}); CREATE TABLE cards (${plain});`;
  server.entities = { things: 'Thing', cards: 'Card' };
  const amy = await server.device(AMY);
  const whole = {
    kind: '甲',
    mail: 'a@b',
    state: 'open',
    tags: ['x', 'y'],
    price: '12.50',
    due: '2026-12-01T08:00:00',
    seen: '2026-12-01T08:00:00.000Z',
    day: '2026-12-01',
    span: '1 day'
  };
  for (const table of ['things', 'cards']) {
    await amy.edit(
      [table, 'INSERT', id(1), whole, at(1)],
      [table, 'UPDATE', id(1), { state: 'done', mail: 'b@c' }, at(2)],
      [table, 'INSERT', id(2), { kind: '乙' }, at(3)]
    );
    await amy.push();
    await server.db.exec(`INSERT INTO public.${table} (id, kind) VALUES ('${id(3)}', '丙')`);
    // 带微秒的时间：日志只到毫秒，再跑一遍不能当成对不上
    await quietly(
      server,
      table,
      `UPDATE public.${table} SET state = 'open', price = 3, seen = '2026-12-01T09:00:00.123456Z' WHERE id = '${id(1)}'`
    );
  }
  const scripts = await upgradeScripts({ overrides });
  await runBatch(server.db, scripts);
  await settle(server, scripts);
  // 执行升级的连接自己设过时间间隔的写法、小数位数，也一样
  const session = { intervalstyle: 'iso_8601', extra_float_digits: '0' };
  assert.equal(announced(await runBatch(server.db, scripts, session)).at(-1), NOTHING);
  const device = await server.device(BEN);
  await device.pull();
  await pullBucket(device, 'cards', 'team:east', 0);
  // 拉到的时间只到毫秒：比之前把库里的也截到毫秒
  for (const table of ['things', 'cards']) {
    await quietly(server, table, `UPDATE public.${table} SET seen = date_trunc('milliseconds', seen)`);
  }
  await assertSynced(device, 'things', 'cards');
});

test('引用在库里允许为空、应用要求必填：一次推送里先空着、随后就补上的那条不算缺值，不用重做', { skip }, async t => {
  const server = await createServer({
    tables: `
      CREATE TABLE lists (id uuid PRIMARY KEY, name text UNIQUE DEFERRABLE INITIALLY DEFERRED);
      CREATE TABLE tasks (id uuid PRIMARY KEY, title text, "listId" uuid REFERENCES lists (id) DEFERRABLE INITIALLY DEFERRED);
    `,
    entities: { lists: 'List', tasks: 'Task' },
    platform: released
  });
  t.after(() => server.close());
  const scripts = await upgradeScripts({
    completion: completionOf({
      lists: { entity: 'List', columns: [['name', 'text']] },
      tasks: {
        entity: 'Task',
        columns: [
          ['title', 'text'],
          ['listId', 'uuid', { required: true }]
        ]
      }
    })
  });
  await runBatch(server.db, scripts);
  const amy = await server.device(AMY);
  await amy.edit(
    ['lists', 'INSERT', id(1), { name: '收件箱' }, at(1)],
    ['tasks', 'INSERT', id(11), { title: '买菜', listId: id(1) }, at(1)]
  );
  await amy.push();
  // 同名的清单换成新的一张，任务挪过去：新清单等旧清单让出名字，旧清单等任务挪走，任务等新清单建好
  await amy.edit(
    ['lists', 'UPDATE', id(1), { name: '旧的' }, at(2)],
    ['lists', 'INSERT', id(2), { name: '收件箱' }, at(3)],
    ['tasks', 'UPDATE', id(11), { listId: id(2) }, at(4)],
    ['lists', 'DELETE', id(1), null, at(5)]
  );
  await amy.push();
  const emptied = (await server.logs()).filter(log => log.type === 'UPDATE' && log.patch.listId === null);
  assert.deepEqual(emptied.map(lineOf), ['UPDATE Task 11']);
  await settle(server, scripts);
});

describe('补齐脚本', { skip }, () => {
  test('两个应用各带各的补齐脚本，轮流部署：有分区的表这次没声明的，不当成刚加了列，不再每次都重做', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE shops (id uuid PRIMARY KEY, name text);
        CREATE TABLE films (id uuid PRIMARY KEY, name text);
        CREATE TABLE notes (id uuid PRIMARY KEY, body text);
      `,
      serverOnly: `${overrides} ${bucketed('shops', 'Shop', `'public'`)} ${bucketed('films', 'Film', `'public'`)}`,
      entities: { shops: 'Shop', films: 'Film', notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`
      INSERT INTO public.shops (id, name) VALUES ('${id(1)}', '东店');
      INSERT INTO public.films (id, name) VALUES ('${id(1)}', '片一');
      INSERT INTO public.notes VALUES ('${id(1)}', '甲')`);
    const shop = completionOf({
      shops: { entity: 'Shop', columns: [['name', 'text']] },
      notes: { entity: 'Note', columns: [['body', 'text']] }
    });
    const cinema = completionOf({ films: { entity: 'Film', columns: [['name', 'text']] } });
    await runBatch(server.db, await upgradeScripts({ overrides, completion: `${shop}\n${cinema}` }));
    const [ofShop, ofCinema] = [
      await upgradeScripts({ overrides, completion: shop }),
      await upgradeScripts({ overrides, completion: cinema })
    ];
    // 为别的表重做的那一次，只带了一边的声明
    await quietly(server, 'notes', `UPDATE public.notes SET body = '悄悄改的'`);
    await rebuildAgain(server, ofShop, 'notes');
    for (const scripts of [ofCinema, ofShop, ofCinema]) await settle(server, scripts);
  });

  test('每个版本给有分区的表多加一列，设备平常写它，历史定期清理：每次部署都再跑一遍，不会每个版本重做一次', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, color text, size text)',
      serverOnly: `
        ALTER TABLE public.cards DROP COLUMN color, DROP COLUMN size; ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    await amy.edit(['cards', 'INSERT', id(1), { title: '一' }]);
    await amy.push();
    const columns = [['title', 'text']];
    const release = () =>
      upgradeScripts({ overrides, completion: completionOf({ cards: { entity: 'Card', columns } }) });
    await runBatch(server.db, await release());

    for (const name of ['color', 'size']) {
      columns.push([name, 'text']);
      const scripts = await release();
      assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING);
      await amy.edit(['cards', 'UPDATE', id(1), { [name]: '设备写的' }]);
      await amy.push();
      await server.db.exec('DELETE FROM public.rx_change_history');
      await settle(server, scripts);
    }

    // 清理之后才由部署方自己加的，日志没说过：还是要补
    await server.db.exec(`ALTER TABLE public.cards ADD mark text DEFAULT '新'`);
    columns.push(['mark', 'text']);
    await rebuildAgain(server, await release(), 'cards');
  });

  test('没带补齐脚本，有分区的表，设备每次只写几列：没写过的列不当成刚加的，不再每次都重做', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, color text)',
      serverOnly: `${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(
      `INSERT INTO public.cards (id, title, color) VALUES ('${id(1)}', '一', '红'), ('${id(2)}', '二', '蓝')`
    );
    const scripts = await upgradeScripts({ overrides });
    await runBatch(server.db, scripts);
    const amy = await server.device(AMY);
    await amy.restore();
    for (const patch of [{ title: '改了标题' }, { color: '绿' }, { title: '又改标题' }]) {
      await amy.edit(['cards', 'UPDATE', id(1), patch]);
      await amy.push();
      await settle(server, scripts);
    }
  });

  test('声明的默认值后来改了：以前加的列，旧行还是当时的值，再重做一次，新设备不会填成现在的默认值', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text, level integer DEFAULT 5)',
      serverOnly: 'ALTER TABLE public.todos DROP COLUMN level',
      entities: { todos: 'Todo' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`INSERT INTO public.todos (id, title) VALUES ('${id(1)}', '一')`);
    const scriptsWith = value => {
      const columns = [
        ['title', 'text'],
        ['level', 'integer', { default: value }]
      ];
      return upgradeScripts({ completion: completionOf({ todos: { entity: 'Todo', columns } }) });
    };
    await runBatch(server.db, await upgradeScripts());
    // 只多了带默认值的列：设备自己填的就是它，不用重做
    assert.equal(announced(await runBatch(server.db, await scriptsWith(3))).at(-1), NOTHING);

    await rebuildAgain(server, await scriptsWith(5), 'todos');
    const device = await server.device(BEN);
    await device.pull();
    assert.equal((await device.table('todos'))[1].level, 3);
    await assertSynced(device, 'todos');
  });

  test('后来才声明成必填、又没有默认值的列，有行空着：停下来，确认也不放行；填好再跑，新设备存得下', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text NOT NULL, owner text NOT NULL)',
      serverOnly: 'ALTER TABLE public.todos ALTER owner DROP NOT NULL',
      entities: { todos: 'Todo' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`INSERT INTO public.todos VALUES ('${id(1)}', '一', 'amy'), ('${id(2)}', '二', NULL)`);
    await runBatch(server.db, await upgradeScripts());

    const columns = ['title', 'owner'].map(name => [name, 'text', { required: true }]);
    const scripts = await upgradeScripts({ completion: completionOf({ todos: { entity: 'Todo', columns } }) });
    const line = `  public.todos.owner: required by the application, 1 of 2 rows have no value, for example id ${id(2)}`;
    for (const settings of [{}, confirmed]) {
      assert.equal((await refusal(server.db, scripts, settings)).split('\n')[1], line);
    }
    await server.db.exec(`UPDATE public.todos SET owner = 'ben' WHERE owner IS NULL`);
    await rebuildAgain(server, scripts, 'todos');
    const device = await server.device(BEN);
    await device.pull();
    await assertSynced(device, 'todos');
  });

  test('升级之后单独跑过、没接着重做：填回来的值日志里没有，整条命令再跑一遍，新设备、原设备都跟数据库一样', async t => {
    const tables = ['notes', 'cards'];
    const server = await createServer({
      tables: tables.map(table => `CREATE TABLE ${table} (id uuid PRIMARY KEY, text text, size integer);`).join(''),
      serverOnly: `
        ALTER TABLE public.notes DROP COLUMN size; ALTER TABLE public.cards DROP COLUMN size;
        ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { notes: 'Note', cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    await amy.edit(...tables.map(table => [table, 'INSERT', id(1), { text: '一', size: 1 }, at(1)]));
    await amy.push();
    await runBatch(server.db, await upgradeScripts({ overrides }), confirmed);
    await ben.pull();
    await pullBucket(ben, 'cards', 'team:east', 0);
    const seen = await server.mark();

    const columns = [
      ['text', 'text'],
      ['size', 'integer']
    ];
    const completion = completionOf({ notes: { entity: 'Note', columns }, cards: { entity: 'Card', columns } });
    await runBatch(server.db, [completion]);
    await rebuildAgain(server, await upgradeScripts({ overrides, completion }), 'cards', 'notes');
    for (const [device, since] of [
      [ben, seen],
      [await server.device(AMY), 0]
    ]) {
      await device.pull();
      await pullBucket(device, 'cards', 'team:east', since);
      await assertSynced(device, 'notes', 'cards');
      assert.equal((await device.table('cards'))[1].size, 1);
    }
  });

  test('编号以前用大写写过的记录：重做时给旧写法补的删除不算删过，以后补上的列照样填得回来', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, text text, size integer)',
      serverOnly: 'ALTER TABLE public.notes DROP COLUMN size',
      entities: { notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    const upper = 'ABCDEF01-1111-4111-8111-111111111111';
    await amy.edit(['notes', 'INSERT', upper, { text: '一', size: 1 }, at(1)]);
    await amy.push();
    await runBatch(server.db, await upgradeScripts(), confirmed);

    const columns = [
      ['text', 'text'],
      ['size', 'integer']
    ];
    const scripts = await upgradeScripts({ completion: completionOf({ notes: { entity: 'Note', columns } }) });
    const messages = announced(await runBatch(server.db, scripts));
    assert.equal(messages[0], 'NOTICE: rx: added public.notes.size as integer, 1 of 1 rows filled from the change log');
    const device = await server.device(BEN);
    await device.pull();
    await assertSynced(device, 'notes');
    // 写日志的时间也还认得：设备以后推的修改跟它比先后
    const [log] = await server.rows(`SELECT "createdAt" FROM public.rx_change WHERE type = 'INSERT'`);
    assert.equal(new Date(log.createdAt).toISOString(), at(1));
    await settle(server, scripts);
  });
});

describe('覆盖脚本里声明分区', { skip }, () => {
  const LIMITED = 'its read policies do not open every row to every signed-in user, the change log does';
  // 只有本人读得到
  const tables = `
    CREATE TABLE notes (id uuid PRIMARY KEY, body text, owner uuid, color text);
    CREATE TABLE marks (id uuid PRIMARY KEY, label text);
  `;
  const own = `
    ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY notes_own ON public.notes TO authenticated USING (owner = auth.uid()) WITH CHECK (owner = auth.uid());`;
  const column = `
    ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS rx_bucket text GENERATED ALWAYS AS (COALESCE('user:' || owner, 'none')) STORED;
    DROP POLICY IF EXISTS notes_own ON public.notes;
    DROP POLICY IF EXISTS notes_bucket ON public.notes;
    CREATE POLICY notes_bucket ON public.notes TO authenticated
      USING (rx_bucket = ANY (public.rx_caller_buckets())) WITH CHECK (rx_bucket = ANY (public.rx_caller_buckets()));`;
  const register = `SELECT public.rx_enable_sync_for_table('notes', 'public', 'Note');`;
  const columns = ['body', 'color'].map(name => [name, 'text']);
  const completion = completionOf({
    notes: { entity: 'Note', columns: [...columns, ['owner', 'uuid']] },
    marks: { entity: 'Mark', columns: [['label', 'text']] }
  });
  const mine = `user:${AMY}`;
  /** 没写分区的日志，登录用户都读得到 */
  const exposed = async server =>
    (await server.logs()).filter(log => log.entity === 'Note' && log.bucket === null).map(lineOf);

  const create = async (t, options) => {
    const server = await createServer({
      tables,
      entities: { notes: 'Note', marks: 'Mark' },
      ...options
    });
    t.after(() => server.close());
    return server;
  };

  for (const registered of [true, false]) {
    const how = registered ? '连登记一起写了' : '只加了列、没写登记';
    test(`第一次升级就声明，${how}：旧日志里的值照样填回来，推过的认得出来，日志不再给别人看`, async t => {
      const server = await create(t, {
        serverOnly: `ALTER TABLE public.notes DROP COLUMN color; ${own}`,
        platform: released
      });
      const amy = await server.device(AMY);
      await amy.edit(['notes', 'INSERT', id(1), { body: '第一稿', owner: AMY, color: 'red' }, at(1)]);
      await amy.push({ lost: true });
      const tablet = await server.device(AMY);
      await tablet.pull();
      await tablet.edit(['notes', 'UPDATE', id(1), { body: '后来改的' }, at(2)]);
      await tablet.push();
      assert.match(
        await refusal(server.db, await upgradeScripts({ completion })),
        new RegExp(`public\\.notes: ${LIMITED}`)
      );

      const scripts = await upgradeScripts({ overrides: registered ? column + register : column, completion });
      await runBatch(server.db, scripts);
      assert.deepEqual(await exposed(server), []);
      assert.equal((await server.table('notes'))[1].color, 'red');
      await amy.push();
      assert.equal((await server.table('notes'))[1].body, '后来改的');
      const fresh = await server.device(AMY);
      await pullBucket(fresh, 'notes', mine, 0);
      await assertSynced(fresh, 'notes');
      await settle(server, scripts);
    });

    test(`重做过之后才声明，${how}：没写分区的日志移去留底，按分区拉得到，以后的修改也收得到`, async t => {
      const server = await create(t, { platform: released });
      await runBatch(server.db, await upgradeScripts());
      const amy = await server.device(AMY);
      await amy.edit(
        ['notes', 'INSERT', id(1), { body: '一', owner: AMY }, at(1)],
        ['marks', 'INSERT', id(1), { label: '急' }, at(1)]
      );
      await amy.push();
      await server.db.exec(own);
      const seen = await server.mark();

      const overrides = registered ? column + register : column;
      const missed = announced(await runBatch(server.db, await upgradeScripts({ overrides, rebuild: false })));
      assert.ok(missed.includes('WARNING: rx: the change log written before this upgrade has not been rebuilt yet'));
      const scripts = await upgradeScripts({ overrides });
      await rebuildAgain(server, scripts, 'notes');
      assert.deepEqual(await exposed(server), []);
      assert.deepEqual(
        (await server.rows(`SELECT type, "entityId" FROM public.rx_change_before_rebuild WHERE entity = 'Note'`)).map(
          Object.values
        ),
        [['INSERT', id(1)]]
      );
      await pullBucket(amy, 'notes', mine, seen);
      const fresh = await server.device(AMY);
      await pullBucket(fresh, 'notes', mine, 0);
      for (const device of [amy, fresh]) await assertSynced(device, 'notes');
      await amy.edit(['notes', 'UPDATE', id(1), { body: '二' }, at(3)]);
      await amy.push();
      await pullBucket(fresh, 'notes', mine, seen);
      await assertSynced(fresh, 'notes');
    });
  }
});

test('改名之前建的分区表，又加了新名字的分区列：停下来，说只能留一列', { skip }, async t => {
  const column = name =>
    `ALTER TABLE public.cards ADD COLUMN IF NOT EXISTS ${name} text GENERATED ALWAYS AS ('team:east') STORED;`;
  const server = await createServer({
    tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text)',
    serverOnly: `${column('rxdb_bucket')} SELECT public.rx_enable_sync_for_table('cards', 'public', 'Card'); ${overrides}`,
    entities: { cards: 'Card' },
    platform: released
  });
  t.after(() => server.close());
  const scripts = await upgradeScripts({ overrides: overrides + column('rx_bucket') });
  assert.match(
    await refusal(server.db, scripts),
    /public\.cards has both rx_bucket and rxdb_bucket, keep a single bucket column/
  );
});

describe('旧日志不止一份', { skip }, () => {
  test('清空过日志、编号从头数起：编号接着换下来的旧日志往下数，再跑一遍照样重做', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text)',
      entities: { todos: 'Todo' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`INSERT INTO public.todos VALUES ('${id(1)}', '一'), ('${id(2)}', '二')`);
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts);
    await server.db.exec(`
      TRUNCATE public.rx_change RESTART IDENTITY;
      INSERT INTO public.todos VALUES ('${id(3)}', '三')`);

    await rebuildAgain(server, scripts, 'todos');
    const device = await server.device(BEN);
    await device.pull();
    await assertSynced(device, 'todos');
  });

  test('退回过旧版再升级：设备写过的值、记下的删除只在第一份里，照样填得回来、发得出去；上次答过的不再问', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE notes (id uuid PRIMARY KEY, text text, size integer, color text);
        CREATE TABLE memos (id uuid PRIMARY KEY, body text);`,
      // 另一个应用的表，忘了登记
      serverOnly: `
        ALTER TABLE public.notes DROP COLUMN size, DROP COLUMN color;
        DROP TRIGGER rx_sync_trigger ON public.memos; DELETE FROM public.rx_sync_entity WHERE entity = 'Memo'`,
      entities: { notes: 'Note', memos: 'Memo' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, cat] = [await server.device(AMY), await server.device(BEN)];
    await amy.edit(
      ['notes', 'INSERT', id(1), { text: '一', size: 1, color: 'red' }, at(1)],
      ['memos', 'INSERT', id(1), { body: '甲' }, at(1)],
      ['memos', 'INSERT', id(2), { body: '乙' }, at(1)]
    );
    await amy.push();
    await cat.pull();
    await amy.edit(['memos', 'DELETE', id(2)]);
    await amy.push();
    const plain = await upgradeScripts();
    await runBatch(server.db, plain, confirmed);
    // 自己加的列照数据库的，空着就空着
    await server.db.exec('ALTER TABLE public.notes ADD color text');
    await runBatch(server.db, plain, confirmed);
    await runBatch(server.db, await downgradeScripts(released));

    const columns = [
      ['text', 'text'],
      ['size', 'integer'],
      ['color', 'text']
    ];
    const completion = completionOf({
      notes: { entity: 'Note', columns },
      memos: { entity: 'Memo', columns: [['body', 'text']] }
    });
    const scripts = await upgradeScripts({ completion });
    const messages = announced(await runBatch(server.db, scripts));
    assert.equal(messages[0], 'NOTICE: rx: added public.notes.size as integer, 1 of 1 rows filled from the change log');
    const { 1: note } = await server.table('notes');
    assert.deepEqual([note.size, note.color], [1, null]);
    for (const device of [amy, cat, await server.device(BEN)]) {
      await device.pull();
      await assertSynced(device, 'notes', 'memos');
    }
    await settle(server, scripts);
  });

  for (const [how, back] of [
    ['误跑了旧版的 02、04', ([, syncFunctions, utilsFunctions, grants]) => [syncFunctions, utilsFunctions, grants]],
    ['退回过旧版', platform => downgradeScripts(platform)]
  ]) {
    test(`${how}，上次点名填过列的那条命令原样再跑：不算写错；没有这一列的照样停下`, async t => {
      const server = await createServer({
        tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, text text, color text)',
        serverOnly: 'ALTER TABLE public.notes DROP COLUMN color',
        entities: { notes: 'Note' },
        platform: released
      });
      t.after(() => server.close());
      const amy = await server.device(AMY);
      await amy.edit(['notes', 'INSERT', id(1), { text: '一', color: 'red' }, at(1)]);
      await amy.push();
      await server.db.exec('ALTER TABLE public.notes ADD color text');
      const scripts = await upgradeScripts();
      const fill = { 'rx.change_log_fill': 'public.notes.color' };
      await runBatch(server.db, scripts, fill);
      await runBatch(server.db, await back(released));

      assert.match(
        await refusal(server.db, scripts, { 'rx.change_log_fill': 'public.notes.colour' }),
        /public\.notes\.colour: named in rx\.change_log_fill, but there is nothing to fill/
      );
      await runBatch(server.db, scripts, fill);
      const device = await server.device(BEN);
      await device.pull();
      await assertSynced(device, 'notes');
      await settle(server, scripts);
    });
  }

  test('退回期间清空过日志、编号从头数起，先写的是有分区的表：编号跟以前那份重了，不拿来一起读，照样升得上去', async t => {
    const server = await createServer({
      tables:
        'CREATE TABLE todos (id uuid PRIMARY KEY, title text); CREATE TABLE cards (id uuid PRIMARY KEY, title text)',
      serverOnly: `${bucketed('cards', 'Card')} ${overrides}`,
      entities: { todos: 'Todo', cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const add = (table, ...rows) =>
      server.db.exec(rows.map(n => `INSERT INTO public.${table} VALUES ('${id(n)}', '第${n}条')`).join(';'));
    await add('todos', 1, 2, 3);
    const scripts = await upgradeScripts({ overrides });
    await runBatch(server.db, scripts);
    await runBatch(server.db, await downgradeScripts(released, { overrides }));
    await server.db.exec('TRUNCATE public.rx_change RESTART IDENTITY');
    await add('cards', 1, 2, 3);
    await add('todos', 4);

    await runBatch(server.db, scripts);
    const device = await server.device(BEN);
    await device.pull();
    await pullBucket(device, 'cards', 'team:east', 0);
    await assertSynced(device, 'todos', 'cards');
    await settle(server, scripts);
  });

  test('用这一版新装的库：没动过手的什么都不变，有的列空着、写过又清空的也一样；自己加的列带着默认值就重做', async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text, note text, level integer)',
      serverOnly: 'ALTER TABLE public.todos DROP COLUMN level',
      entities: { todos: 'Todo' }
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    await amy.edit(['todos', 'INSERT', id(1), { title: '一', note: '备注' }, at(1)]);
    await amy.push();
    await amy.edit(['todos', 'UPDATE', id(1), { note: null }, at(2)]);
    await amy.push();
    await server.db.exec(`INSERT INTO public.todos (id, title) VALUES ('${id(2)}', '二')`);
    const scripts = await upgradeScripts();
    await settle(server, scripts);

    await server.db.exec('ALTER TABLE public.todos ADD level integer DEFAULT 3');
    await rebuildAgain(server, scripts, 'todos');
    for (const device of [amy, await server.device(BEN)]) {
      await device.pull();
      await assertSynced(device, 'todos');
    }
  });
});

test('升级之后加的时间列，默认值带微秒：填了默认值的新行日志只到毫秒，再跑一遍不当成对不上', { skip }, async t => {
  const server = await createServer({
    tables: 'CREATE TABLE marks (id uuid PRIMARY KEY, label text)',
    entities: { marks: 'Mark' },
    platform: released
  });
  t.after(() => server.close());
  const scripts = await upgradeScripts();
  await runBatch(server.db, scripts);
  await server.db.exec(`
    ALTER TABLE public.marks ADD seen timestamptz DEFAULT '2026-12-01T08:00:00.123456Z';
    INSERT INTO public.marks (id, label) VALUES ('${id(1)}', '急');
  `);

  assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING);
});
