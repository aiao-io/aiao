/**
 * @fileoverview 拉取往变更日志里补记的几条不算本机改动：切换、对比、合并分支都不照着它们改业务表。
 *
 * 别人删掉的行，本机还要用就留着，日志里补记一条新建，推上去它就回来；本地的行没有动过。
 * 远端是装了真实参考 SQL 的 PGlite 库，本地 SQLite 与 PGlite 各跑一遍。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

/** 装在文件夹里的：文件夹删掉时跟着删掉的，与还挂着就不让删的 */
const INSIDE = ['ReplayFile', 'ReplayTask'] as const;

describe.each(Object.entries(LOCAL_DATABASES))(
  '拉取补记的变更与分支（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];
    let mine: Device;
    let other: Device;

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      for (const name of ['甲', '乙']) devices.push(await Device.open(name, server, local));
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

    const versions = () => mine.rx.versionManager;

    /** 别人删了文件夹，本机往里面放了东西、分出 `work`，再拉取、推送：文件夹回到远端 */
    const keptFolder = async (table: (typeof INSIDE)[number]) => {
      const folder = await mine.create('ReplayFolder', { title: 'K' });
      await mine.push();
      await other.pull();
      await other.remove('ReplayFolder', folder);
      await other.push();
      const inside = await mine.create(table, { title: 'x', folderId: folder });
      await versions().createBranch('work');
      await mine.pull();
      expect(await mine.push()).toEqual([]);
      const rows = [`${folder} K - -`, `${inside} x - ${folder}`].sort();
      expect(await serverRows(server)).toEqual(rows);
      expect(await mine.rows()).toEqual(rows);
      return { folder, inside, rows };
    };

    it.each(INSIDE)('文件夹留下了（%s）：切到补记之前分出的分支再切回来，都还在', async table => {
      const { rows } = await keptFolder(table);
      for (const branch of ['work', 'main', 'work', 'main']) {
        await mine.switchTo(branch);
        expect(await mine.rows(), branch).toEqual(rows);
      }
      expect(await mine.push()).toEqual([]);
      expect(await mine.pendingCount()).toBe(0);
    });

    it.each(INSIDE)('文件夹留下了（%s）：两条分支对比没有差异，合并也没有要搬的', async table => {
      const { rows } = await keptFolder(table);
      expect((await versions().compareBranches('work', 'main')).entries).toEqual([]);
      expect((await versions().compareBranches('main', 'work')).entries).toEqual([]);
      await mine.switchTo('work');
      await versions().mergeBranch('main');
      expect(await mine.rows()).toEqual(rows);
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual(rows);
    });

    it('文件夹留下之后又改了名：那次改名仍是本机的改动，切走退回、切回来还在', async () => {
      const { folder, inside, rows } = await keptFolder('ReplayFile');
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await mine.switchTo('work');
      expect(await mine.rows()).toEqual(rows);
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([`${folder} K2 - -`, `${inside} x - ${folder}`].sort());
    });

    /** 别人删了这一行，本机之前改过它、还没推，分出 `work` 再拉取：行留下，本机的改动照抄在新建后面 */
    const keptEdit = async () => {
      const folder = await mine.create('ReplayFolder', { title: 'A' });
      await mine.push();
      await other.pull();
      await other.remove('ReplayFolder', folder);
      await other.push();
      await mine.update('ReplayFolder', folder, { title: 'A2' });
      await versions().createBranch('work');
      await mine.pull();
      expect(await mine.rows()).toEqual([`${folder} A2 - -`]);
      return folder;
    };

    it('改过的行留下了：照抄的那几条改动也不算两次，切到更早分出的分支仍是改过的', async () => {
      const folder = await keptEdit();
      expect(await mine.push()).toEqual([]);
      expect(await serverRows(server)).toEqual([`${folder} A2 - -`]);
      expect((await versions().compareBranches('work', 'main')).entries).toEqual([]);
      for (const branch of ['work', 'main']) {
        await mine.switchTo(branch);
        expect(await mine.rows(), branch).toEqual([`${folder} A2 - -`]);
      }
    });

    it('改过的行留下了：改之前分出的分支仍是改之前的样子，没推的改动不漏过去', async () => {
      const folder = await mine.create('ReplayFolder', { title: 'A' });
      await mine.push();
      await versions().createBranch('before');
      await other.pull();
      await other.remove('ReplayFolder', folder);
      await other.push();
      await mine.update('ReplayFolder', folder, { title: 'A2' });
      await versions().createBranch('after');
      await mine.pull();
      const seen = { before: 'A', main: 'A2', after: 'A2' };
      for (const [branch, title] of [...Object.entries(seen), ...Object.entries(seen)]) {
        await mine.switchTo(branch);
        expect(await mine.rows(), branch).toEqual([`${folder} ${title} - -`]);
      }
      await mine.switchTo('main');
      expect(await mine.push()).toEqual([]);
      expect(await serverRows(server)).toEqual([`${folder} A2 - -`]);
    });

    it.each(INSIDE)('文件夹留下了，重新建却被远端拒绝（%s）：`main` 退回远端的样子，来回都切得动', async table => {
      const folder = await mine.create('ReplayFolder', { title: 'K' });
      await mine.push();
      await other.pull();
      await other.remove('ReplayFolder', folder);
      await other.push();
      await mine.create(table, { title: 'x', folderId: folder });
      await versions().createBranch('work');
      await mine.pull();
      await server.lock(folder);
      expect((await mine.push()).length).toBeGreaterThan(0);
      expect(await mine.rows()).toEqual(await serverRows(server));
      for (const branch of ['work', 'main', 'work', 'main']) await mine.switchTo(branch);
      expect(await mine.rows()).toEqual(await serverRows(server));
      expect(await mine.push()).toEqual([]);
    });
  }
);
