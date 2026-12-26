import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  AMY,
  BEN,
  createServer,
  id,
  lineOf,
  outcomes,
  payloadOf,
  sourceChange
} from './supabase-change-log.testkit.mjs';
import { postgresUrl } from './test-database.testkit.mjs';

// 推送的变更日志由服务端按真正落库的行来写（US-250）：两个会话同时推，以及一批 1,000 条要在 Supabase 的语句时限之内做完。
// 只在真 PostgreSQL 上跑（CI 的 sql job）：PGlite 只有一条连接，也没有语句时限。

const tables = `
  CREATE TABLE notes (id uuid PRIMARY KEY, title text, body text, size integer);
  CREATE TABLE lists (id uuid PRIMARY KEY, title text);
  CREATE TABLE entries (id uuid PRIMARY KEY, title text, "listId" uuid NOT NULL REFERENCES lists ON DELETE CASCADE);
`;

const entities = { notes: 'Note', lists: 'List', entries: 'Entry' };

const serverOnly = `
  -- 标题写着「等一等」的子记录，每查完一条的引用就停住，直到测试放行：用来让两边拿锁的次序一定交叉
  CREATE FUNCTION public.wait_here() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    PERFORM pg_advisory_xact_lock_shared(1);
    RETURN NULL;
  END $$;
  CREATE TRIGGER wait_here AFTER UPDATE ON public.entries
    FOR EACH ROW WHEN (NEW.title = '等一等') EXECUTE FUNCTION public.wait_here();
`;

/** 每个会话推几次 */
const ROUNDS = 200;

const skip = !postgresUrl && '要两条连接和语句时限，在真 PostgreSQL 上跑';

describe('两个会话同时推、一批 1,000 条的时限', { skip }, () => {
  /** @type {import('./supabase-change-log.testkit.mjs').Server} */
  let server;
  /** 另开的三个会话：两个推，一个在旁边一直拉 */
  let sessions;

  before(async () => {
    server = await createServer({ tables, serverOnly, entities });
    sessions = [await server.session(), await server.session(), await server.session()];
    // 互相死等时早点发现，不用每次等满 1 秒
    for (const session of sessions) await session.db.exec(`SET deadlock_timeout = '20ms'`);
  });
  after(async () => {
    for (const session of sessions) await session.close();
    await server.close();
  });

  /** 三台设备，各在自己的会话里，都刚做完首次同步 */
  const devices = async () => {
    const opened = await Promise.all([AMY, BEN, BEN].map((user, index) => sessions[index].device(user)));
    for (const device of opened) await device.restore();
    return opened;
  };

  /** 照客户端的规矩推：两边互相死等时数据库会退掉一边，隔 150 毫秒再推，最多三次；`waits` 记下退了几次 */
  const push = async (device, waits, tries = 3) => {
    try {
      return await device.push();
    } catch (error) {
      if (error.code !== '40P01' || tries === 1) throw error;
      waits.push(error.code);
      await sleep(150);
      return push(device, waits, tries - 1);
    }
  };

  /** 等到另外开的会话里有 `count` 个在等锁；`pushing` 没等锁就推完了的话，也不再等 */
  const blocked = async (count, pushing) => {
    let done = false;
    const finish = () => (done = true);
    pushing.then(finish, finish);
    const waiting = `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    while (!done && (await server.rows(waiting))[0].n < count) await sleep(5);
  };

  /** 两边推着的时候一直在旁边拉，推完再拉最后一次；交回拉到过的日志号 */
  const watch = async (device, ...pushing) => {
    const seen = [];
    let working = true;
    const pull = async () => seen.push(...(await device.pull()).map(log => log.id));
    const watching = async () => {
      while (working) await pull();
    };
    await Promise.all([Promise.all(pushing).finally(() => (working = false)), watching()]);
    await pull();
    return seen;
  };

  test('两边各推各的记录：先记日志的那边提交之前，后一边等着；旁边在拉的那台一条都不漏', async () => {
    const [amy, ben, carl] = await devices();
    const mark = await server.mark();
    await amy.edit(['notes', 'INSERT', id(201), { title: '先记的' }]);
    await ben.edit(['notes', 'INSERT', id(202), { title: '后记的' }]);
    const logged = Promise.withResolvers();
    const commit = Promise.withResolvers();
    const beforeCommit = () => {
      logged.resolve();
      return commit.promise;
    };

    const first = amy.push({ beforeCommit });
    await logged.promise;
    const second = ben.push();
    await blocked(1, second);
    // 这时候拉一次：后一边要是已经提交，游标就越过了前一边那条，以后再也拉不到它
    const seen = await carl.pull();
    commit.resolve();
    await Promise.all([first, second]);
    seen.push(...(await carl.pull()));

    assert.deepEqual(seen.map(lineOf), ['INSERT Note 201', 'INSERT Note 202']);
    assert.deepEqual((await server.logs(mark)).map(lineOf), seen.map(lineOf));
    assert.deepEqual(await carl.table('notes'), await server.table('notes'));
  });

  test(`同一条记录，两边各改 ${ROUNDS} 次：一次都不丢，日志先后就是落库先后`, async t => {
    await server.db.exec(`INSERT INTO public.notes VALUES ('${id(1)}', '题', '文', 0)`);
    const [amy, ben, carl] = await devices();
    const mark = await server.mark();
    const waits = [];
    // 各改各的一列，另有一列两边都改
    const scribble = async (device, column) => {
      for (let n = 1; n <= ROUNDS; n++) {
        await device.edit(['notes', 'UPDATE', id(1), { [column]: `${column} ${n}`, size: n }]);
        assert.deepEqual(outcomes(await push(device, waits)), { 1: 'applied' });
      }
    };
    const seen = await watch(carl, scribble(amy, 'title'), scribble(ben, 'body'));

    const history = await server.history(mark);
    assert.equal(history.length, 2 * ROUNDS);
    for (const [index, entry] of history.entries()) {
      if (index > 0) assert.deepEqual(entry.beforeData, history[index - 1].afterData);
    }
    // 旁边那台按日志号往后拉，一条都没漏过
    const logs = await server.logs(mark);
    assert.deepEqual(
      seen,
      logs.map(log => log.id)
    );
    assert.deepEqual(waits, []);
    const stored = await server.table('notes');
    assert.deepEqual([stored[1].title, stored[1].body], [`title ${ROUNDS}`, `body ${ROUNDS}`]);
    for (const device of [amy, ben, carl]) {
      await device.pull();
      assert.deepEqual(await device.table('notes'), stored);
    }
    t.diagnostic(`日志 ${logs.length} 条`);
  });

  // 排在父子那条前面：两张表这时还是空的，行的先后就是编号的先后，两边拿锁的次序才一定交叉
  test('两边互相等锁：数据库退掉一边，那边再推就成功，每条仍只记一次', async () => {
    const [amy, ben, carl] = await devices();
    // 让删的那边不来得及发现，退掉的总是改的那边，结果才是确定的
    await sessions[1].db.exec(`SET deadlock_timeout = '1min'`);
    const lists = [3, 4].map(n => ['lists', 'INSERT', id(n), { title: `清单 ${n}` }]);
    const entries = [5, 6].map(n => ['entries', 'INSERT', id(n), { title: '等一等', listId: id(n - 2) }]);
    await amy.edit(...lists, ...entries);
    await amy.push();
    for (const device of [ben, carl]) await device.pull();
    const mark = await server.mark();
    const waits = [];

    await server.db.exec('SELECT pg_advisory_lock(1)');
    // 一边把两条子记录对调，查完头一条的引用停住；另一边删这两个清单，删到一半等着它
    await amy.edit(['entries', 'UPDATE', id(5), { listId: id(4) }], ['entries', 'UPDATE', id(6), { listId: id(3) }]);
    const moving = push(amy, waits);
    await blocked(1, moving);
    await ben.edit(...lists.map(([table, , entityId]) => [table, 'DELETE', entityId]));
    const removing = push(ben, waits);
    await blocked(2, removing);
    await server.db.exec('SELECT pg_advisory_unlock(1)');

    const answers = await Promise.all([moving, removing]);
    await sessions[1].db.exec(`SET deadlock_timeout = '20ms'`);
    assert.deepEqual(waits, ['40P01']);
    assert.deepEqual(answers.map(outcomes), [
      { 5: 'gone', 6: 'gone' },
      { 3: 'applied', 4: 'applied' }
    ]);
    assert.deepEqual((await server.logs(mark)).map(lineOf).sort(), [
      'DELETE Entry 5',
      'DELETE Entry 6',
      'DELETE List 3',
      'DELETE List 4'
    ]);
    await carl.pull();
    for (const name of ['lists', 'entries']) assert.deepEqual(await carl.table(name), await server.table(name));
  });

  test(`同一对父子，一边增删、移动子记录，一边删掉又重建父记录，各推 ${ROUNDS} 次：停在哪一条之后引用都指得到`, async t => {
    const lists = [1, 2].map(n => ['lists', 'INSERT', id(n), { title: `清单 ${n}` }]);
    const [amy, ben, carl] = await devices();
    await amy.edit(...lists);
    await amy.push();
    for (const device of [ben, carl]) await device.pull();
    const mark = await server.mark();
    const waits = [];
    const answers = {};
    const count = result => {
      for (const answer of Object.values(outcomes(result))) answers[answer] = (answers[answer] ?? 0) + 1;
    };
    // 六条子记录分在两个清单里：新建、整批对调、再对调回来、删掉。对调时两个清单都要引用，跟删清单的那边互相等锁
    const children = async () => {
      for (let n = 1; n <= ROUNDS; n++) {
        const kind = ['DELETE', 'INSERT', 'UPDATE', 'UPDATE'][n % 4];
        const steps = [0, 1, 2, 3, 4, 5].map(place => {
          const patch = { listId: id(1 + ((place + n) % 2)) };
          return ['entries', kind, id(1000 + 10 * Math.ceil(n / 4) + place), kind === 'DELETE' ? undefined : patch];
        });
        await amy.edit(...steps);
        count(await push(amy, waits));
      }
    };
    const parents = async () => {
      for (let n = 1; n <= ROUNDS; n++) {
        await ben.edit(...(n % 2 === 0 ? lists : lists.map(([table, , entityId]) => [table, 'DELETE', entityId])));
        count(await push(ben, waits));
      }
    };
    const seen = await watch(carl, children(), parents());

    const logs = await server.logs(mark);
    assert.deepEqual(
      seen,
      logs.map(log => log.id)
    );
    for (const name of ['lists', 'entries']) assert.deepEqual(await carl.table(name), await server.table(name));
    t.diagnostic(`日志 ${logs.length} 条，回执 ${JSON.stringify(answers)}，互相死等 ${waits.length} 次，重推都成功`);
  });

  test('一行都没改到的推送不排队：别人写完日志还没提交，也当场答复', async () => {
    const [amy, ben] = await devices();
    await amy.edit(['notes', 'INSERT', id(211), { title: '先记的' }]);
    const logged = Promise.withResolvers();
    const commit = Promise.withResolvers();
    const first = amy.push({
      beforeCommit: () => {
        logged.resolve();
        return commit.promise;
      }
    });
    await logged.promise;
    try {
      // 三条都不在：删除算成功，修改报已经不在
      const change = (type, n) =>
        sourceChange({ type, entity: 'Note', table: 'notes', entityId: id(n), patch: { title: '改' }, localId: n });
      const changes = [change('DELETE', 212), change('UPDATE', 213), change('DELETE', 214)];
      const answer = await ben.server.call(BEN, { ...payloadOf(changes), changes, timeout: '8s' });
      assert.deepEqual(outcomes(answer), { 212: 'applied', 213: 'gone', 214: 'applied' });
    } finally {
      commit.resolve();
      await first;
    }
  });

  test('同一批同时推两遍（前一次还没答复就重发）：两次都收下，每条只记一次', async () => {
    const mark = await server.mark();
    const numbers = Array.from({ length: 50 }, (_, index) => 100 + index);
    for (const n of numbers) {
      const fields = { entity: 'Note', table: 'notes', entityId: id(n), clientId: 'resend-client' };
      const changes = [
        sourceChange({ ...fields, patch: { id: id(n), title: '一', body: null, size: null }, localId: 2 * n }),
        sourceChange({
          ...fields,
          type: 'UPDATE',
          patch: { title: '二' },
          inversePatch: { title: '一' },
          localId: 2 * n + 1
        })
      ];
      const payload = { ...payloadOf(changes), changes };
      const answers = await Promise.all(sessions.slice(0, 2).map(session => session.call(AMY, payload)));
      for (const answer of answers) assert.deepEqual(outcomes(answer), { [n]: 'applied' });
    }
    const expected = numbers.map(n => `INSERT Note ${n}`);
    assert.deepEqual((await server.logs(mark)).map(lineOf), expected);
    assert.deepEqual((await server.history(mark)).map(lineOf), expected);
  });

  test('没等到答复就重推，开头那条这时已经在本机撤掉了：等上一次结束，认得出推过的，排在中间的别人的修改留着', async () => {
    await server.db.exec(`INSERT INTO public.notes VALUES ('${id(221)}', '原来的')`);
    const mark = await server.mark();
    const change = (clientId, localId, title, inverse) =>
      sourceChange({
        ...{ entity: 'Note', table: 'notes', entityId: id(221), type: 'UPDATE' },
        ...{ patch: { title }, inversePatch: { title: inverse }, clientId, localId }
      });
    const created = sourceChange({
      ...{ entity: 'Note', table: 'notes', entityId: id(222) },
      ...{ patch: { id: id(222), title: '新建的' }, clientId: 'retry-client', localId: 1 }
    });
    const send = (index, user, changes, beforeCommit) =>
      sessions[index].call(user, { ...payloadOf(changes), changes, beforeCommit });
    const edited = change('retry-client', 2, '先改的', '原来的');
    const written = Promise.withResolvers();
    const commit = Promise.withResolvers();
    const first = send(0, AMY, [created, edited], () => {
      written.resolve();
      return commit.promise;
    });
    await written.promise;
    const other = send(1, BEN, [change('other-client', 1, '后改的', '先改的')]);
    await blocked(1, other);
    const again = send(2, AMY, [edited]);
    await blocked(2, again);
    commit.resolve();
    const [sent, , resent] = await Promise.all([first, other, again]);

    assert.equal((await server.table('notes'))[221].title, '后改的');
    assert.deepEqual(resent.change_id_mapping, [sent.change_id_mapping[1]]);
    const edits = (await server.logs(mark)).filter(log => log.entityId === id(221));
    assert.deepEqual(
      edits.map(log => log.patch.title),
      ['先改的', '后改的']
    );
  });

  test('先直接改表、再不带源变更地写，别人同时也这样写：都写得成', async () => {
    await server.db.exec(`INSERT INTO public.notes (id) VALUES ('${id(223)}'), ('${id(224)}'), ('${id(225)}')`);
    const write = (tx, n) =>
      tx.query('SELECT public.rx_mutations(p_updates => $1::jsonb, p_skip_sync => false)', [
        JSON.stringify([{ schema: 'public', table: 'notes', data: [{ id: id(n), title: '写了' }] }])
      ]);
    let second;
    await sessions[0].as(AMY, async tx => {
      await tx.query(`UPDATE public.notes SET title = '改了' WHERE id = $1`, [id(223)]);
      second = sessions[1].as(AMY, other => write(other, 224));
      await blocked(1, second);
      await write(tx, 225);
    });
    await second;
    const { 223: changed, 224: theirs, 225: own } = await server.table('notes');
    assert.deepEqual([changed.title, theirs.title, own.title], ['改了', '写了', '写了']);
  });

  test('推送到一半有人清空日志表：清空的等它推完，两边都成功', async () => {
    const [amy] = await devices();
    await amy.edit(...[7, 8].map(n => ['lists', 'INSERT', id(n), { title: `清单 ${n}` }]), [
      'entries',
      'INSERT',
      id(9),
      { title: '等一等', listId: id(7) }
    ]);
    await amy.push();
    await server.db.exec('SELECT pg_advisory_lock(1)');
    await amy.edit(['entries', 'UPDATE', id(9), { listId: id(8) }]);
    const pushing = amy.push();
    await blocked(1, pushing);
    const clearing = sessions[1].db.exec('TRUNCATE public.rx_change');
    await blocked(2, clearing);
    await server.db.exec('SELECT pg_advisory_unlock(1)');
    const [answer] = await Promise.all([pushing, clearing]);
    assert.deepEqual(outcomes(answer), { 9: 'applied' });
    assert.deepEqual(await server.logs(), []);
  });

  // 目标是每批 3 秒以内。机器有快有慢，这里只断言做得完，耗时打出来看
  test('一批 1,000 条、每条约 1 KB：新建、修改、删除都在 8 秒的语句时限之内', async t => {
    const mark = await server.mark();
    const rows = Array.from({ length: 1000 }, (_, index) => id(10_000 + index));
    const texts = ['一', '二'].map(letter => letter.repeat(340));
    const steps = [
      ['INSERT', { title: '题', body: texts[0], size: 1 }, null],
      ['UPDATE', { body: texts[1] }, { body: texts[0] }],
      ['DELETE', null, { title: '题', body: texts[1], size: 1 }]
    ];
    for (const [step, [type, patch, inversePatch]] of steps.entries()) {
      const changes = rows.map((entityId, index) =>
        sourceChange({
          ...{ entity: 'Note', table: 'notes', entityId, type, patch, inversePatch },
          ...{ clientId: 'bulk-client', localId: 1000 * step + index + 1 }
        })
      );
      const started = performance.now();
      const result = await server.call(AMY, { ...payloadOf(changes), changes, timeout: '8s' });
      t.diagnostic(`${type} ${((performance.now() - started) / 1000).toFixed(1)} 秒`);
      assert.deepEqual(new Set(Object.values(outcomes(result))), new Set(['applied']));
    }
    const counted = Map.groupBy(await server.logs(mark), log => log.type);
    assert.deepEqual(
      steps.map(([type]) => counted.get(type).length),
      [1000, 1000, 1000]
    );
  });
});
