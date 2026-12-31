/**
 * @fileoverview 推送被拒、退回远端的那一步进了变更日志之后，操作历史与撤销、重做。
 *
 * 退回的那一步不是用户的改动：不出现在操作历史里，也不让撤销重新可用。有拒绝的那一轮推送落库之后重做栈清空，
 * 与推送成功时一样：重做沿用变更原来的编号，排在退回的那一条前面，切换分支照日志重放就会得出另一种结果。
 */
import type { HistoryScopeAPI } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { NOTIFYING_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

const after = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

describe.each(Object.entries(NOTIFYING_DATABASES))(
  '推送被拒之后的操作历史（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];
    let mine: Device;
    let other: Device;
    let history: HistoryScopeAPI;

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      for (const name of ['甲', '乙']) devices.push(await Device.open(name, server, local));
      [mine, other] = devices;
      history = mine.rx.versionManager.history();
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    /** 撤销最后一次，等它进了重做栈 */
    const undoLast = async (count: number): Promise<void> => {
      await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(count), 5000);
      await history.undo();
      expect(await firstValueFrom(history.redoCount$)).toBe(1);
    };

    /** 文件挪进别人已经删掉的文件夹，再删掉（或再挪走）它，撤销后一步 */
    const moveThenUndo = async (next: 'remove' | 'move', fork?: string): Promise<string[]> => {
      const [home, gone, away] = [
        await mine.create('ReplayFolder', { title: 'K' }),
        await mine.create('ReplayFolder', { title: 'N' }),
        await mine.create('ReplayFolder', { title: 'M' })
      ];
      const file = await mine.create('ReplayFile', { title: 'f', folderId: home });
      await mine.push();
      await mine.rx.versionManager.createBranch('before');
      await other.pull();
      await other.remove('ReplayFolder', gone);
      await other.push();
      await mine.update('ReplayFile', file, { folderId: gone });
      if (fork) await mine.fork(fork);
      if (next === 'remove') await mine.remove('ReplayFile', file);
      else await mine.update('ReplayFile', file, { folderId: away });
      await undoLast(fork ? 1 : 2);
      return [`${home} K - -`, `${away} M - -`, `${file} f - ${home}`].sort();
    };

    describe.each(['remove', 'move'] as const)('撤销掉的那一步（%s）', next => {
      it.each([
        ['马上', 0],
        ['过一会儿', 400]
      ])('推送被拒之后%s重做：没有可重做的，切走再切回来仍与远端一致', async (_, wait) => {
        const rows = await moveThenUndo(next);
        expect(await mine.push()).toHaveLength(1);
        await after(wait);
        expect(await firstValueFrom(history.redoCount$)).toBe(0);
        await history.redo();
        await mine.pull();
        expect(await mine.push()).toEqual([]);
        for (const branch of ['main', 'before', 'main']) {
          await mine.switchTo(branch);
          if (branch === 'main') expect(await mine.rows()).toEqual(rows);
        }
        expect(await serverRows(server)).toEqual(rows);
        expect(await mine.pendingCount()).toBe(0);
      });

      it.each([0, 300])('停在子分支上，分支行推得慢，过 %i 毫秒：没有可重做的', async wait => {
        const rows = await moveThenUndo(next, 'child');
        (await mine.remote()).beforePushBranches = () => after(40);
        expect(await mine.push()).toHaveLength(1);
        await after(wait);
        expect(await firstValueFrom(history.redoCount$)).toBe(0);
        await history.redo();
        expect(await mine.rows()).toEqual(expect.arrayContaining(rows));
        await mine.switchTo('before');
        await mine.switchTo('child');
        expect(await mine.rows()).toEqual(expect.arrayContaining(rows));
        expect(await mine.push()).toEqual([]);
      });
    });

    it('退回的那一步不出现在操作历史里，也不让清掉的撤销重新可用', async () => {
      const [refused, accepted] = [
        await mine.create('ReplayFolder', { title: 'A' }),
        await mine.create('ReplayFolder', { title: 'B' })
      ];
      await mine.push();
      await mine.update('ReplayFolder', refused, { title: 'A2' });
      await mine.update('ReplayFolder', accepted, { title: 'B2' });
      await vi.waitFor(async () => expect(await firstValueFrom(history.count$)).toBe(4), 5000);
      await server.lock(refused);
      expect(await mine.push()).toEqual([`${refused} denied`]);
      expect(await mine.lastChange()).toMatchObject({ remoteId: 0, entityId: refused });
      await after(300);
      const histories = await firstValueFrom(history.histories$);
      expect(histories.flatMap(({ changes }) => changes.map(({ remoteId }) => remoteId))).not.toContain(0);
      expect(histories).toHaveLength(4);
      expect(await firstValueFrom(history.count$)).toBe(4);
      expect(await firstValueFrom(history.undoCount$)).toBe(0);
    });

    it('全部被拒的一轮：还没推的撤销照旧', async () => {
      const folder = await mine.create('ReplayFolder', { title: 'A' });
      await mine.push();
      await server.lock(folder);
      await mine.update('ReplayFolder', folder, { title: 'A2' });
      expect(await mine.push()).toEqual([`${folder} denied`]);
      await mine.create('ReplayFolder', { title: 'B' }, '00000000-0000-4000-8000-00000000000b');
      await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(1), 5000);
      await history.undo();
      expect(await mine.rows()).toEqual([`${folder} A - -`]);
      await history.redo();
      expect(await mine.rows()).toHaveLength(2);
    });
  }
);
