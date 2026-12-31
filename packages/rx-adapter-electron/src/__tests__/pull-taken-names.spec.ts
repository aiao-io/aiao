/**
 * @fileoverview 本机把一行挪进另一个文件夹，别人把它改了名，放哪边都重名：这一行原样不动，别的照常拉下来。
 *
 * 新文件夹里已经有这个名字；旧文件夹里的那个名字，本机腾出来之后又给了新建的一行。以前整次拉取都报唯一冲突，
 * 别的数据也跟着拉不下来。现在它留在用户放的位置、用原来的名字，推送照旧报错，用户改了名才推得上去；
 * 别人改的名字先放着，等得下了再写，两端对得齐。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite、不分区与按区的表各跑一遍。
 */
import { Entity, EntityBase, OnDeleteAction, PropertyType, RelationKind } from '@aiao/rx';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { describeRow, Device, pairCases } from './pulled-pair-fixture.js';
import { ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';

@Entity({
  name: 'TakenFolder',
  properties: [{ name: 'title', type: PropertyType.string, unique: true }],
  relations: [{ name: 'cards', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'TakenCard', mappedProperty: 'folder' }]
})
class TakenFolder extends EntityBase {}

/** 同一个文件夹里名字不能重 */
@Entity({
  name: 'TakenCard',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'TakenFolder',
      mappedProperty: 'cards',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ],
  indexes: [{ name: 'taken_card_title', properties: ['folderId', 'title'], unique: true }]
})
class TakenCard extends EntityBase {}

const ENTITIES = [TakenFolder, TakenCard];
type Table = 'TakenFolder' | 'TakenCard';

const TABLES = [
  { table: 'TakenFolder', columns: 'title text UNIQUE' },
  {
    table: 'TakenCard',
    columns: 'title text, "folderId" uuid REFERENCES public."TakenFolder" ON DELETE CASCADE, UNIQUE ("folderId", title)'
  }
];

describe.each(pairCases(TABLES))(
  '挪了文件夹又被别人改名，放哪边都重名（本地 $local，$kind）',
  { timeout: PGLITE_TEST_TIMEOUT },
  ({ kind, database, tables, Remote }) => {
    const server = new ReferenceServer(tables);
    const devices: Device<Table>[] = [];

    const open = async (name: string): Promise<Device<Table>> => {
      const device = await Device.open<Table>(name, server, database, Remote, ENTITIES);
      devices.push(device);
      return device;
    };

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    }, PGLITE_TEST_TIMEOUT);
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    }, PGLITE_TEST_TIMEOUT);

    /**
     * 旧文件夹里有「a」（甲）与「b」（乙），新文件夹里也有「b」。
     * 本机：乙改名、用腾出的「b」新建丙、把甲放进新文件夹；别人：乙改名、甲改成「b」，已经推了
     */
    const stick = async () => {
      const [mine, theirs] = [await open('甲机'), await open('乙机')];
      const [from, into] = [await mine.create('TakenFolder', '旧'), await mine.create('TakenFolder', '新')];
      const moved = await mine.create('TakenCard', 'a', { folderId: from });
      const freed = await mine.create('TakenCard', 'b', { folderId: from });
      const rival = await mine.create('TakenCard', 'b', { folderId: into });
      await mine.push();
      await mine.pull();
      await theirs.pull();
      await theirs.update('TakenCard', freed, { title: 'c' });
      await theirs.update('TakenCard', moved, { title: 'b' });
      await theirs.push();
      await mine.update('TakenCard', freed, { title: 'd' });
      const fresh = await mine.create('TakenCard', 'b', { folderId: from });
      await mine.update('TakenCard', moved, { folderId: into });
      return { mine, theirs, from, into, moved, freed, rival, fresh };
    };

    const serverRows = async (table: Table): Promise<string[]> => (await server.rows(table)).map(describeRow).sort();

    /** 推了又拉几遍之后，远端、两台设备都是这几行 */
    const expectEverywhere = async (mine: Device<Table>, theirs: Device<Table>, cards: string[]): Promise<void> => {
      await theirs.pull();
      await mine.pull();
      await mine.push();
      await theirs.pull();
      const wanted = [...cards].sort();
      expect(await serverRows('TakenCard')).toEqual(wanted);
      expect(await mine.rows('TakenCard')).toEqual(wanted);
      expect(await theirs.rows('TakenCard')).toEqual(wanted);
    };

    const pushFailures = async (device: Device<Table>): Promise<string> =>
      (await device.rx.syncManager.push()).failures.map(({ error }) => String(error)).join();

    it('这一行原样不动，别的照常拉下来，报一次冲突；用户改名之前推送一直报错', async () => {
      const { mine, theirs, from, into } = await stick();
      await theirs.create('TakenCard', '别的', { folderId: into });
      await theirs.push();

      const { conflictsResolved } = await mine.pull();
      const rows = [`a ${into}`, `b ${into}`, `b ${from}`, `d ${from}`, `别的 ${into}`].sort();
      expect(await mine.rows('TakenCard')).toEqual(rows);
      // 乙的名字两边都改过，也算一条
      expect(conflictsResolved).toBe(2);
      expect(mine.events).toHaveLength(1);
      expect(await pushFailures(mine)).toContain('duplicate key');

      // 再拉再推还是这样，没有新的就不再报
      await theirs.create('TakenCard', '又一个', { folderId: into });
      await theirs.push();
      expect((await mine.pull()).conflictsResolved).toBe(0);
      expect(mine.events).toHaveLength(1);
      expect(await mine.rows('TakenCard')).toEqual([...rows, `又一个 ${into}`].sort());
      expect(await pushFailures(mine)).toContain('duplicate key');
    });

    it('用户给它改了名：推得上去，两端都是用户改的名字', async () => {
      const { mine, theirs, from, into, moved } = await stick();
      await mine.pull();
      await mine.update('TakenCard', moved, { title: 'e' });
      await mine.pull();
      await mine.push();
      await expectEverywhere(mine, theirs, [`e ${into}`, `b ${into}`, `b ${from}`, `d ${from}`]);
    });

    it('改的是新文件夹里重名的那一行：别人改的名字这时写进来，两端一致', async () => {
      const { mine, theirs, from, into, rival } = await stick();
      await mine.pull();
      await mine.update('TakenCard', rival, { title: 'e' });
      await mine.pull();
      await mine.push();
      await expectEverywhere(mine, theirs, [`b ${into}`, `e ${into}`, `b ${from}`, `d ${from}`]);
    });

    it('改完没有先拉取就推：下一次拉取写进来，两端一致', async () => {
      const { mine, theirs, from, into, moved, rival } = await stick();
      await mine.pull();
      await mine.update('TakenCard', rival, { title: 'e' });
      await mine.push();
      // 先放着的名字不是本机改的，不推
      const log = await server.log();
      const pushed = log
        .filter(({ entityId }) => entityId === moved)
        .map(({ clientId, type }) => `${clientId} ${type}`);
      expect(pushed).toEqual(['甲机 INSERT', '乙机 UPDATE', '甲机 UPDATE']);
      await expectEverywhere(mine, theirs, [`b ${into}`, `e ${into}`, `b ${from}`, `d ${from}`]);
    });

    it('别人又改了它的名字：听后来的，不用本机动手', async () => {
      const { mine, theirs, from, into, moved } = await stick();
      await mine.pull();
      await theirs.pull();
      await theirs.update('TakenCard', moved, { title: 'f' });
      await theirs.push();
      await mine.pull();
      expect(await mine.rows('TakenCard')).toEqual([`b ${into}`, `f ${into}`, `b ${from}`, `d ${from}`].sort());
      await mine.push();
      await expectEverywhere(mine, theirs, [`f ${into}`, `b ${into}`, `b ${from}`, `d ${from}`]);
    });

    it('只拉这一张表也一样', async () => {
      const { mine, theirs, from, into, rival } = await stick();
      const pullCards = async (): Promise<string[]> => {
        const { failures } = await mine.rx.syncManager.pullRepository('public', 'TakenCard', { fetchAll: true });
        return failures.map(({ error }) => String(error));
      };
      expect(await pullCards()).toEqual([]);
      expect(await mine.rows('TakenCard')).toEqual([`a ${into}`, `b ${into}`, `b ${from}`, `d ${from}`].sort());
      await mine.update('TakenCard', rival, { title: 'e' });
      expect(await pullCards()).toEqual([]);
      await mine.push();
      expect(await pullCards()).toEqual([]);
      await expectEverywhere(mine, theirs, [`b ${into}`, `e ${into}`, `b ${from}`, `d ${from}`]);
    });

    it('来回切换分支，放着的名字不会冒出来；之后照样写得进来', async () => {
      const { mine, theirs, from, into, rival } = await stick();
      await mine.pull();
      const rows = [`a ${into}`, `b ${into}`, `b ${from}`, `d ${from}`].sort();
      await mine.rx.versionManager.createBranch('work');
      await mine.rx.versionManager.switchBranch('work');
      expect(await mine.rows('TakenCard')).toEqual(rows);
      await mine.rx.versionManager.switchBranch('main');
      expect(await mine.rows('TakenCard')).toEqual(rows);
      await mine.update('TakenCard', rival, { title: 'e' });
      await mine.pull();
      await mine.push();
      await expectEverywhere(mine, theirs, [`b ${into}`, `e ${into}`, `b ${from}`, `d ${from}`]);
    });

    describe('在子分支上', () => {
      const fork = async (mine: Device<Table>): Promise<void> => {
        await mine.rx.versionManager.createBranch('work');
        await mine.rx.versionManager.switchBranch('work');
      };

      it('分出来之前就放着的名字：等得下了，在子分支上也写进来', async () => {
        const { mine, from, into, rival } = await stick();
        await mine.pull();
        await fork(mine);
        await mine.pull();
        expect(await mine.rows('TakenCard')).toEqual([`a ${into}`, `b ${into}`, `b ${from}`, `d ${from}`].sort());
        await mine.update('TakenCard', rival, { title: 'e' });
        await mine.pull();
        expect(await mine.rows('TakenCard')).toEqual([`b ${into}`, `e ${into}`, `b ${from}`, `d ${from}`].sort());
      });

      it('子分支上拉过之后，父分支上放着的还在：等得下了照样写，两端一致', async () => {
        const { mine, theirs, from, into, rival } = await stick();
        await mine.pull();
        await fork(mine);
        await mine.pull();
        await mine.rx.versionManager.switchBranch('main');
        await mine.update('TakenCard', rival, { title: 'e' });
        await mine.pull();
        await mine.push();
        await expectEverywhere(mine, theirs, [`b ${into}`, `e ${into}`, `b ${from}`, `d ${from}`]);
      });

      it('放着之后父分支上本机又改过名：子分支听后来的', async () => {
        const { mine, from, into, moved, rival } = await stick();
        await mine.pull();
        await mine.update('TakenCard', moved, { title: 'h' });
        await fork(mine);
        await mine.update('TakenCard', rival, { title: 'e' });
        await mine.pull();
        expect(await mine.rows('TakenCard')).toEqual([`e ${into}`, `h ${into}`, `b ${from}`, `d ${from}`].sort());
      });

      it('父分支上改的还没推，在子分支上才拉到：一样原样不动，等得下了再写', async () => {
        const { mine, from, into, rival } = await stick();
        await fork(mine);
        await mine.pull();
        expect(await mine.rows('TakenCard')).toEqual([`a ${into}`, `b ${into}`, `b ${from}`, `d ${from}`].sort());
        await mine.update('TakenCard', rival, { title: 'e' });
        await mine.pull();
        expect(await mine.rows('TakenCard')).toEqual([`b ${into}`, `e ${into}`, `b ${from}`, `d ${from}`].sort());
      });
    });

    /** 新文件夹也被别人删掉、名字给了别的：它留不下，甲挪回旧处 */
    const loseTarget = async () => {
      const stuck = await stick();
      await stuck.theirs.remove('TakenFolder', stuck.into);
      await stuck.theirs.create('TakenFolder', '新');
      await stuck.theirs.push();
      return stuck;
    };

    // 按区的一张表一个事务：先挪回旧处、改动就此作废，拉到改名时这一行没有本机的改动了，与没动过的行一样由数据库报错
    it.skipIf(kind === '按区')('新文件夹也被别人删掉：挪回旧处、用原来的名字，别的照常拉下来', async () => {
      const { mine, from } = await loseTarget();
      await mine.pull();
      expect(await mine.rows('TakenFolder')).toEqual(['新 -', '旧 -'].sort());
      expect(await mine.rows('TakenCard')).toEqual([`a ${from}`, `b ${from}`, `d ${from}`]);
      expect(await pushFailures(mine)).toContain('duplicate key');
    });

    it('新文件夹也被别人删掉，丙改了名：别人改的名字写进来，两端一致', async () => {
      const { mine, theirs, from, fresh } = await loseTarget();
      await mine.rx.syncManager.pull({ fetchAll: true });
      expect(await mine.rows('TakenFolder')).toEqual(['新 -', '旧 -'].sort());
      expect(await mine.rows('TakenCard')).toEqual([`a ${from}`, `b ${from}`, `d ${from}`]);
      await mine.update('TakenCard', fresh, { title: 'g' });
      await mine.pull();
      await mine.push();
      await expectEverywhere(mine, theirs, [`b ${from}`, `d ${from}`, `g ${from}`]);
    });

    // 已知限制，见 sync.md「合出来的行写不进去时」
    it('合并之后两行等于在远端互换了名字：推送一直报错；先改成临时名字推送，再改回来，两端一致', async () => {
      const [mine, theirs] = [await open('甲机'), await open('乙机')];
      const [from, into] = [await mine.create('TakenFolder', '旧'), await mine.create('TakenFolder', '新')];
      const out = await mine.create('TakenCard', 'a', { folderId: from });
      const back = await mine.create('TakenCard', 'b', { folderId: into });
      await mine.push();
      await theirs.pull();
      await theirs.update('TakenCard', out, { title: 'b' });
      await theirs.push();
      await mine.update('TakenCard', out, { folderId: into });
      await mine.update('TakenCard', back, { folderId: from });
      await mine.pull();
      const rows = [`b ${from}`, `b ${into}`].sort();
      expect(await mine.rows('TakenCard')).toEqual(rows);
      expect(await pushFailures(mine)).toContain('duplicate key');
      expect(await mine.rows('TakenCard')).toEqual(rows);

      await mine.update('TakenCard', out, { title: '临时' });
      await mine.push();
      await mine.update('TakenCard', out, { title: 'b' });
      await expectEverywhere(mine, theirs, rows);
    });
  }
);
