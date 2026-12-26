/**
 * @fileoverview 子分支还没推过、`main` 已经推到更大的变更号：子分支更早的改动照样推得上去。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite 各跑一遍。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

describe.each(Object.entries(LOCAL_DATABASES))(
  '子分支推送自己更早的改动（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];
    let mine: Device;
    let other: Device;
    let folder: string;

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      for (const name of ['甲', '乙']) devices.push(await Device.open(name, server, local));
      [mine, other] = devices;
      folder = await mine.create('ReplayFolder', { title: 'K' });
      expect(await mine.push()).toEqual([]);
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    }, PGLITE_TEST_TIMEOUT);
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    }, PGLITE_TEST_TIMEOUT);

    /** 远端日志：`分支 类型 行`，照写进去的先后 */
    const logged = async (): Promise<string[]> =>
      (await server.log()).map(({ branchId, type, entityId }) => `${branchId} ${type} ${entityId}`);

    it('在子分支上新建、修改，切回 `main` 改了再推，之后推子分支：别的设备看得到', async () => {
      await mine.fork('work');
      const fresh = await mine.create('ReplayFolder', { title: 'X' });
      await mine.update('ReplayFolder', folder, { note: 'work 改' });
      await mine.switchTo('main');
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      expect(await mine.push()).toEqual([]);
      await mine.switchTo('work');
      expect(await mine.push()).toEqual([]);
      await expect.poll(() => mine.pendingCount()).toBe(0);
      expect(await logged()).toEqual([
        `main INSERT ${folder}`,
        `main UPDATE ${folder}`,
        `work INSERT ${fresh}`,
        `work UPDATE ${folder}`
      ]);
      expect(await serverRows(server)).toEqual([`${folder} K2 - -`]);

      await other.pull();
      await other.fork('work');
      await other.pull();
      expect(await other.rows()).toEqual([`${folder} K2 work 改 -`, `${fresh} X - -`].sort());
    });

    it.each(['ReplayFile', 'ReplayTask'] as const)(
      '在子分支上新建文件夹和里面的 %s，`main` 上先推过文件夹那张表：别的设备在子分支上拉得下来',
      async table => {
        await mine.fork('work');
        const fresh = await mine.create('ReplayFolder', { title: 'N' });
        const inside = await mine.create(table, { title: 'x', folderId: fresh });
        await mine.switchTo('main');
        await mine.update('ReplayFolder', folder, { title: 'K2' });
        await mine.push();
        await mine.switchTo('work');
        expect(await mine.push()).toEqual([]);

        await other.pull();
        await other.fork('work');
        await other.pull();
        expect(await other.rows()).toEqual([`${folder} K2 - -`, `${fresh} N - -`, `${inside} x - ${fresh}`].sort());
      }
    );

    it('推过一次之后不再重发', async () => {
      await mine.fork('work');
      await mine.create('ReplayFolder', { title: 'X' });
      await mine.switchTo('main');
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await mine.push();
      await mine.switchTo('work');
      await mine.push();
      const before = await logged();
      expect(before).toHaveLength(3);
      expect(await mine.push()).toEqual([]);
      expect(await logged()).toEqual(before);
    });

    it('从没推过的子分支再分一条：两条的改动都推得上去', async () => {
      await mine.fork('work');
      const first = await mine.create('ReplayFolder', { title: 'X' });
      await mine.fork('deep');
      const second = await mine.create('ReplayFolder', { title: 'Y' });
      await mine.switchTo('main');
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await mine.push();
      await mine.switchTo('deep');
      expect(await mine.push()).toEqual([]);
      expect((await logged()).slice(2).sort()).toEqual([`deep INSERT ${second}`, `work INSERT ${first}`]);
    });

    it.each(['work', 'deep'])('在子分支上新建又删掉，两条抵消：停在 %s 上再推，也不会单独发出那条删除', async at => {
      await mine.fork('work');
      const gone = await mine.create('ReplayFolder', { title: 'X' });
      await mine.switchTo('main');
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await mine.push();
      await mine.switchTo('work');
      await mine.remove('ReplayFolder', gone);
      expect(await mine.push()).toEqual([]);
      if (at === 'deep') await mine.fork('deep');
      expect(await mine.push()).toEqual([]);
      expect(await logged()).toEqual([`main INSERT ${folder}`, `main UPDATE ${folder}`]);
    });

    it('`main` 上夹着一对没推的新建和删除：在子分支上连推几次，什么都不发，也没有待推的', async () => {
      await mine.fork('work');
      const gone = await mine.create('ReplayFolder', { title: 'Q' });
      await mine.switchTo('main');
      await mine.remove('ReplayFolder', await mine.create('ReplayFolder', { title: 'P' }));
      await mine.switchTo('work');
      await mine.remove('ReplayFolder', gone);
      for (let round = 0; round < 4; round += 1) {
        expect(await mine.push()).toEqual([]);
        await expect.poll(() => mine.pendingCount()).toBe(0);
      }
      expect(await logged()).toEqual([`main INSERT ${folder}`]);
    });

    describe('报给远端的分叉点', () => {
      /** 推一次；交回先后报给远端的分叉点 */
      const pushedForkPoints = async (): Promise<unknown[]> => {
        const remote = await mine.remote();
        const pushBranches = vi.spyOn(remote, 'pushBranches');
        await mine.push();
        return pushBranches.mock.calls.map(([[branch]]) => branch['fromChangeId']);
      };
      /** `main` 上远端收下的最后一条 */
      const lastAccepted = async (): Promise<unknown> =>
        (await server.log()).findLast(({ branchId }) => branchId === 'main')?.['id'];

      it('`main` 上退回被拒的改动之后才分出去：是远端收下的最后一条', async () => {
        await server.lock(folder);
        await mine.update('ReplayFolder', folder, { note: '被拒' });
        await mine.create('ReplayFolder', { title: '收下的' });
        expect(await mine.push()).toEqual([`${folder} denied`]);
        await mine.fork('work');
        await mine.create('ReplayFolder', { title: 'X' });
        expect(await pushedForkPoints()).toEqual([await lastAccepted()]);
      });

      it('退回的那一步前面还有没推的：先报空的，推完补上', async () => {
        await server.lock(folder);
        await mine.update('ReplayFolder', folder, { note: '被拒' });
        const remote = await mine.remote();
        remote.afterMerge = async () => {
          remote.afterMerge = undefined;
          await mine.create('ReplayFolder', { title: '请求途中建的' });
        };
        expect(await mine.push()).toEqual([`${folder} denied`]);
        await mine.fork('work');
        expect(await pushedForkPoints()).toEqual([null, await lastAccepted()]);
      });

      it('停在被拒的那一条上：这次推送推完就补上它之前收下的', async () => {
        await server.lock(folder);
        await mine.update('ReplayFolder', folder, { note: '被拒' });
        await mine.fork('work');
        expect(await pushedForkPoints()).toEqual([null, await lastAccepted()]);
      });
    });

    it('只有子分支自己的从头挑，`main` 推过的那一段不再翻出来', async () => {
      const gone = await mine.create('ReplayFolder', { title: 'Z' });
      await mine.remove('ReplayFolder', gone);
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await mine.push();
      await mine.fork('work');
      const fresh = await mine.create('ReplayFolder', { title: 'X' });
      await mine.switchTo('main');
      await mine.update('ReplayFolder', folder, { title: 'K3' });
      await mine.push();
      await mine.switchTo('work');
      const { originalCount, pushed } = await mine.rx.syncManager.push();
      expect({ originalCount, pushed }).toEqual({ originalCount: 1, pushed: 1 });
      expect((await logged()).at(-1)).toBe(`work INSERT ${fresh}`);
    });
  }
);
