/**
 * @fileoverview 在子分支上拉取：父分支上没推的改动、早先补记的几条，结局与在父分支上拉取一样；子分支独有的内容不带进父分支。
 *
 * 远端是装了真实参考 SQL 的 PGlite 库，`main` 以外的分支只记日志；本地 SQLite 与 PGlite 各跑一遍，整表拉取与按区拉取各跑一遍。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { BUCKET_COLUMN, BucketedRemote } from './bucketed-remote-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

const BUCKETED_TABLES = TABLES.map(({ table, columns }) => ({ table, columns: `${BUCKET_COLUMN}, ${columns}` }));

const SETUPS = Object.entries(LOCAL_DATABASES).flatMap(([name, local]) => [
  [name, '整表', local] as const,
  [name, '按区', local] as const
]);

describe.each(SETUPS)('在子分支上拉取（本地 %s，%s拉取）', { timeout: PGLITE_TEST_TIMEOUT }, (_name, pull, local) => {
  const isBucketed = pull === '按区';
  const server = new ReferenceServer(isBucketed ? BUCKETED_TABLES : TABLES);
  const openDevice = (name: string) =>
    isBucketed ?
      Device.open(name, server, local, [], undefined, db => new BucketedRemote(db, server))
    : Device.open(name, server, local);
  const devices: Device[] = [];
  let mine: Device;
  let other: Device;

  beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
  beforeEach(async () => {
    for (const name of ['甲', '乙']) devices.push(await openDevice(name));
    [mine, other] = devices;
  }, PGLITE_TEST_TIMEOUT);
  afterEach(async () => {
    for (const { rx } of devices.splice(0)) await rx.disconnectAll();
    await server.reset();
  });
  afterAll(async () => {
    await server.close();
    await stopLocalDatabases();
  });

  /** 两台设备都有的文件夹；各拉过一次，按区拉取的第一次只收快照 */
  const sharedFolder = async () => {
    const folder = await mine.create('ReplayFolder', { title: 'K', note: 'n' });
    await mine.push();
    await mine.pull();
    await other.pull();
    return folder;
  };

  /** 分出一条、切过去并拉一次：之后收到的才是改动，不是快照 */
  const forkAndPull = async (branchId: string) => {
    await mine.fork(branchId);
    await mine.pull();
  };

  /** 别人离线时做的这时才推上去，本机再拉 */
  const pullOthers = async () => {
    expect(await other.push()).toEqual([]);
    await mine.pull();
  };

  /** 推完，再回到 `main` 上与远端对一遍；另一台也一样 */
  const expectSettled = async (rows: string[]) => {
    expect(await mine.push()).toEqual([]);
    expect(await serverRows(server)).toEqual(rows);
    await mine.switchTo('main');
    await mine.pull();
    expect(await mine.push()).toEqual([]);
    expect(await mine.rows(), 'main').toEqual(rows);
    expect(await mine.pendingCount()).toBe(0);
    await other.pull();
    expect(await other.rows(), '另一台').toEqual(rows);
    expect(await serverRows(server)).toEqual(rows);
  };

  describe('在 main 上留下、推完的行，切到更早分出的分支再拉，还在', () => {
    it('里面放了新文件的文件夹', async () => {
      const folder = await sharedFolder();
      await other.remove('ReplayFolder', folder);
      const inside = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      await mine.rx.versionManager.createBranch('work');
      await pullOthers();
      expect(await mine.push()).toEqual([]);
      const rows = [`${folder} K n -`, `${inside} x - ${folder}`].sort();
      await mine.switchTo('work');
      await mine.pull();
      expect(await mine.rows()).toEqual(rows);
      await expectSettled(rows);
    });

    it('改过名的文件夹', async () => {
      const folder = await sharedFolder();
      await other.remove('ReplayFolder', folder);
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await mine.rx.versionManager.createBranch('work');
      await pullOthers();
      expect(await mine.push()).toEqual([]);
      await mine.switchTo('work');
      await mine.pull();
      expect(await mine.rows()).toEqual([`${folder} K2 n -`]);
      await expectSettled([`${folder} K2 n -`]);
    });
  });

  describe('在 main 上改过、没推，分出 work 之后才拉', () => {
    it('往别人删掉的文件夹里放了新文件：文件夹留下，文件推得上去', async () => {
      const folder = await sharedFolder();
      await other.remove('ReplayFolder', folder);
      const inside = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      await forkAndPull('work');
      await pullOthers();
      const rows = [`${folder} K n -`, `${inside} x - ${folder}`].sort();
      expect(await mine.rows()).toEqual(rows);
      await expectSettled(rows);
    });

    it('改过别人删掉的文件夹：后改的留下', async () => {
      const folder = await sharedFolder();
      await other.remove('ReplayFolder', folder);
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await forkAndPull('work');
      await pullOthers();
      expect(await mine.rows()).toEqual([`${folder} K2 n -`]);
      await expectSettled([`${folder} K2 n -`]);
    });

    it('两边改了同一个字段，别人后改：听别人的，本机的不再推', async () => {
      const folder = await sharedFolder();
      await mine.update('ReplayFolder', folder, { title: '我的' });
      await forkAndPull('work');
      await other.update('ReplayFolder', folder, { title: '别人后改的' });
      await pullOthers();
      expect(await mine.rows()).toEqual([`${folder} 别人后改的 n -`]);
      await expectSettled([`${folder} 别人后改的 n -`]);
    });

    it('删了文件夹，别人往里面放了文件：文件夹补回来，拉取不会卡住', async () => {
      const folder = await sharedFolder();
      await mine.remove('ReplayFolder', folder);
      await forkAndPull('work');
      const inside = await other.create('ReplayFile', { title: 'x', folderId: folder });
      await pullOthers();
      const rows = [`${folder} K n -`, `${inside} x - ${folder}`].sort();
      expect(await mine.rows()).toEqual(rows);
      await expectSettled(rows);
    });

    it('分出来之后又在 main 上改过：照抄在重新建的后面，推上去是最后改的', async () => {
      const folder = await sharedFolder();
      await other.remove('ReplayFolder', folder);
      const inside = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      await forkAndPull('work');
      await mine.switchTo('main');
      await mine.update('ReplayFolder', folder, { title: 'K9' });
      await mine.switchTo('work');
      await pullOthers();
      expect(await mine.rows()).toEqual([`${folder} K n -`, `${inside} x - ${folder}`].sort());
      expect(await mine.push()).toEqual([]);
      expect(await serverRows(server)).toEqual([`${folder} K9 n -`, `${inside} x - ${folder}`].sort());
    });
  });

  describe('子分支独有的内容不带进 main', () => {
    it('两条分支都改了同一个字段，别人改在中间：work 是自己的，main 听别人的', async () => {
      const folder = await sharedFolder();
      await mine.update('ReplayFolder', folder, { title: 'main 先改' });
      await forkAndPull('work');
      await other.update('ReplayFolder', folder, { title: '别人' });
      await mine.update('ReplayFolder', folder, { title: 'work 后改' });
      await pullOthers();
      expect(await mine.rows()).toEqual([`${folder} work 后改 n -`]);
      expect(await mine.push()).toEqual([]);
      expect(await serverRows(server)).toEqual([`${folder} 别人 n -`]);
      await mine.switchTo('main');
      await mine.pull();
      expect(await mine.rows()).toEqual([`${folder} 别人 n -`]);
      await mine.switchTo('work');
      expect(await mine.rows()).toEqual([`${folder} work 后改 n -`]);
    });

    it('文件夹在 work 上改过名、还没推，因为 main 上放的文件留下：main 上还是原名', async () => {
      const folder = await sharedFolder();
      const inside = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      await forkAndPull('work');
      await other.remove('ReplayFolder', folder);
      await mine.update('ReplayFolder', folder, { title: 'work 的' });
      await pullOthers();
      expect(await mine.rows()).toEqual([`${folder} work 的 n -`, `${inside} x - ${folder}`].sort());
      expect(await mine.push()).toEqual([]);
      expect(await serverRows(server)).toEqual([`${folder} K n -`, `${inside} x - ${folder}`].sort());
    });

    it('main 上放进文件夹的，在 work 上又挪走了：文件夹照样留下，main 上的文件推得上去', async () => {
      const folder = await sharedFolder();
      const inside = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      await forkAndPull('work');
      await other.remove('ReplayFolder', folder);
      await mine.update('ReplayFile', inside, { folderId: null });
      await pullOthers();
      expect(await mine.push()).toEqual([]);
      expect(await serverRows(server)).toEqual([`${folder} K n -`, `${inside} x - ${folder}`].sort());
    });

    it('main 上改过名的，在 work 上又删了，别人早就删了：work 上没有它，main 上留下改过的', async () => {
      const folder = await sharedFolder();
      await other.remove('ReplayFolder', folder);
      await mine.update('ReplayFolder', folder, { title: 'main 后改' });
      await forkAndPull('work');
      await mine.remove('ReplayFolder', folder);
      await pullOthers();
      expect(await mine.rows()).toEqual([]);
      expect(await mine.push()).toEqual([]);
      expect(await serverRows(server)).toEqual([`${folder} main 后改 n -`]);
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([`${folder} main 后改 n -`]);
    });

    it('别人删掉的文件夹只在 work 上改过：work 上留下，main 上照删', async () => {
      const folder = await sharedFolder();
      await forkAndPull('work');
      await other.remove('ReplayFolder', folder);
      await mine.update('ReplayFolder', folder, { title: 'work 后改' });
      await pullOthers();
      expect(await mine.rows()).toEqual([`${folder} work 后改 n -`]);
      // 用例里的分区列是远端算出来的：`main` 上已经没有这一行，分支上重新建的认不出属于哪个区
      expect(await mine.push()).toEqual(isBucketed ? [`${folder} gone`] : []);
      expect(await serverRows(server)).toEqual([]);
    });
  });

  it.each(['没动过', '改过名'])('留下几十个文件夹，查日志的次数和留下一个一样（在 work 上%s）', async how => {
    const titled = Array.from({ length: 31 }, (_, index) => ({ title: `${index}`, note: 'n' }));
    const [single, ...rest] = await mine.createMany('ReplayFolder', titled);
    await mine.push();
    await mine.pull();
    await other.pull();
    const readsToKeep = async (branchId: string, folders: readonly string[]) => {
      for (const id of folders) {
        await other.remove('ReplayFolder', id);
        await mine.create('ReplayFile', { title: 'x', folderId: id });
      }
      await forkAndPull(branchId);
      if (how === '改过名') await mine.updateMany('ReplayFolder', folders, { note: branchId });
      const reads = await mine.logReadsDuring(pullOthers);
      expect(await mine.push()).toEqual([]);
      await mine.switchTo('main');
      return reads;
    };
    const forOne = await readsToKeep('one', [single]);
    expect(await readsToKeep('many', rest)).toBe(forOne);
    expect(await serverRows(server)).toHaveLength(62);
  });
});
