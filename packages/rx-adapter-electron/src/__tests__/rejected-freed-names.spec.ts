/**
 * @fileoverview 本机把一条记录放进别的文件夹的同时，别人把它改成旧文件夹里刚让出来的名字。
 *
 * 唯一约束是「文件夹 + 名字」。挪动被拒，这一条要退回旧文件夹、改成那个名字；本机还没拉取，让出名字的那一行看着还占着它。
 * 远端是装了真实参考 SQL 的 PGlite 库，本地 SQLite 与 PGlite 各跑一遍。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

/** 名字怎么让出来的 */
const FREED = ['改名', '删掉', '挪走'] as const;
type Freed = (typeof FREED)[number];

/** 挪动为什么被拒 */
const REFUSED = [
  ['文件夹已经被别人删掉', 'dependency'],
  ['没有权限改这一条', 'denied']
] as const;

describe.each(Object.entries(LOCAL_DATABASES))(
  '放进文件夹的同时，别人用旧文件夹刚让出来的名字给它改名（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];
    let mine: Device;
    let other: Device;
    let ids: Record<'from' | 'to' | 'spare' | 'card' | 'holder', string>;

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      for (const name of ['甲', '乙']) devices.push(await Device.open(name, server, local));
      [mine, other] = devices;
      const [from, to, spare] = [
        await mine.create('ReplayFolder', { title: '旧' }),
        await mine.create('ReplayFolder', { title: '新' }),
        await mine.create('ReplayFolder', { title: '别处' })
      ];
      const card = await mine.create('ReplayCard', { title: 'a', folderId: from });
      const holder = await mine.create('ReplayCard', { title: 'b', folderId: from });
      ids = { from, to, spare, card, holder };
      await mine.push();
      await other.pull();
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    const moveCard = () => mine.update('ReplayCard', ids.card, { folderId: ids.to });

    /** 别人让出名字，再把它给了 `card` */
    const handName = async (freed: Freed) => {
      if (freed === '改名') await other.update('ReplayCard', ids.holder, { title: 'c' });
      if (freed === '删掉') await other.remove('ReplayCard', ids.holder);
      if (freed === '挪走') await other.update('ReplayCard', ids.holder, { folderId: ids.spare });
      await other.update('ReplayCard', ids.card, { title: 'b' });
    };

    const holderAfter = (freed: Freed): string[] => {
      if (freed === '删掉') return [];
      return [freed === '改名' ? `${ids.holder} c - ${ids.from}` : `${ids.holder} b - ${ids.spare}`];
    };

    const foldersOf = (names: readonly ('from' | 'to' | 'spare')[]): string[] =>
      names.map(name => `${ids[name]} ${{ from: '旧', to: '新', spare: '别处' }[name]} - -`);

    /** 两台设备轮流拉取、推送都不出错；之后与服务端一致，没有待推 */
    const expectEverywhere = async (rows: readonly string[]) => {
      for (const device of [mine, other, mine]) {
        await device.pull();
        expect(await device.push()).toEqual([]);
      }
      const wanted = rows.toSorted();
      expect(await serverRows(server)).toEqual(wanted);
      for (const device of [mine, other]) {
        expect(await device.rows()).toEqual(wanted);
        expect(await device.pendingCount()).toBe(0);
      }
    };

    describe.each(REFUSED)('没拉取就推送，挪动被拒：%s', (_why, reason) => {
      /** 挪动推上去，被拒 */
      const pushRefusedMove = async () => {
        if (reason === 'dependency') await other.remove('ReplayFolder', ids.to);
        await other.push();
        if (reason === 'denied') await server.lock(ids.card);
        expect(await mine.push()).toEqual([`${ids.card} ${reason}`]);
      };
      const folders = () => foldersOf(reason === 'dependency' ? ['from', 'spare'] : ['from', 'to', 'spare']);

      it.each(FREED)('名字是%s让出来的：退回旧文件夹，用上那个名字', async freed => {
        await moveCard();
        await handName(freed);
        await pushRefusedMove();
        expect(await mine.rows()).toContain(`${ids.card} b - ${ids.from}`);
        await expectEverywhere([...folders(), `${ids.card} b - ${ids.from}`, ...holderAfter(freed)]);
      });

      it('让出名字的那一行，用的又是第三行刚让出来的：三行都照远端', async () => {
        const third = await mine.create('ReplayCard', { title: 'c', folderId: ids.from });
        await mine.push();
        await other.pull();
        await moveCard();
        await other.update('ReplayCard', third, { title: 'd' });
        await handName('改名');
        await pushRefusedMove();
        await expectEverywhere([
          ...folders(),
          `${ids.card} b - ${ids.from}`,
          `${third} d - ${ids.from}`,
          ...holderAfter('改名')
        ]);
      });

      it('停在子分支上推送：两条分支都退回，来回切换不变', async () => {
        await moveCard();
        await mine.fork('work');
        await handName('改名');
        await pushRefusedMove();
        const cards = [`${ids.card} b - ${ids.from}`, `${ids.holder} c - ${ids.from}`];
        for (const branch of ['main', 'work', 'main']) {
          await mine.switchTo(branch);
          expect(await mine.rows(), branch).toEqual(expect.arrayContaining(cards));
        }
        await expectEverywhere([...folders(), ...cards]);
      });
    });

    it('让出名字的那一行本机也改过、还没推：它的改动照推，两行都对得上', async () => {
      await mine.update('ReplayCard', ids.holder, { note: 'n' });
      await moveCard();
      await handName('改名');
      await other.push();
      await server.lock(ids.card);
      expect(await mine.push()).toEqual([`${ids.card} denied`]);
      await expectEverywhere([
        ...foldersOf(['from', 'to', 'spare']),
        `${ids.card} b - ${ids.from}`,
        `${ids.holder} c n ${ids.from}`
      ]);
    });

    describe.each(['先拉取', '先推送'])('挪动没有被拒（%s）', first => {
      it.each(FREED)('名字是%s让出来的：在新文件夹里，用上那个名字', async freed => {
        await moveCard();
        await handName(freed);
        await other.push();
        if (first === '先推送') expect(await mine.push()).toEqual([]);
        await expectEverywhere([
          ...foldersOf(['from', 'to', 'spare']),
          `${ids.card} b - ${ids.to}`,
          ...holderAfter(freed)
        ]);
      });

      it.each(FREED)('名字是%s让出来的，本机挪得比别人晚：结果一样', async freed => {
        await handName(freed);
        await other.push();
        await moveCard();
        if (first === '先推送') expect(await mine.push()).toEqual([]);
        await expectEverywhere([
          ...foldersOf(['from', 'to', 'spare']),
          `${ids.card} b - ${ids.to}`,
          ...holderAfter(freed)
        ]);
      });
    });
  }
);
