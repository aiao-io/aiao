/**
 * @fileoverview 拉取把没推的改动照抄到日志末尾，内容没有变：撤销停在哪里、提交能不能建分支，都与拉取之前一样。
 */
import { uuid } from '@aiao/rx';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { NOTIFYING_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, TABLES } from './rejected-replay-fixture.js';

describe.each(Object.entries(NOTIFYING_DATABASES))(
  '拉取照抄的改动与历史（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      devices.push(await Device.open('乙', server, local));
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    const open = async (name: string, plugins?: Parameters<typeof Device.open>[3]): Promise<Device> => {
      const device = await Device.open(name, server, local, plugins);
      devices.push(device);
      return device;
    };

    /** 另一台设备拉下来、删掉、推上去 */
    const removedElsewhere = async (folder: string) => {
      const [other] = devices;
      await other.pull();
      await other.remove('ReplayFolder', folder);
      await other.push();
    };

    it('改名已被子分支继承：拉取之后仍撤不了，子分支看到的不变', async () => {
      const mine = await open('甲');
      const folder = await mine.create('ReplayFolder', { title: 'K' });
      await mine.push();
      await removedElsewhere(folder);
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      await mine.rx.versionManager.createBranch('work');
      const history = mine.rx.versionManager.history({ type: 'database' });
      await mine.pull();
      await expect.poll(() => firstValueFrom(history.undoCount$)).toBe(0);
      await history.undo();
      expect(await mine.rows()).toEqual([`${folder} K2 - -`]);
      await mine.switchTo('work');
      expect(await mine.rows()).toEqual([`${folder} K2 - -`]);
    });

    it('改名已经提交：拉取之后照样能从那次提交建分支，内容是提交时的', async () => {
      const mine = await open('甲', [aiaoRxPluginWorkingTree]);
      const { workingTree } = mine.rx;
      await workingTree.enable();
      const commit = async (message: string): Promise<string> => {
        const { branchId, activationRevision, headRevision, workingTreeRevision } = await workingTree.status();
        const result = await workingTree.commit(message, {
          expectedBranch: { branchId, activationRevision },
          expectedHeadRevision: headRevision,
          expectedWorkingTreeRevision: workingTreeRevision,
          authorId: '甲',
          operationId: uuid()
        });
        expect(result).toMatchObject({ ok: true });
        return (await workingTree.listCommits()).headCommitId!;
      };
      const folder = await mine.create('ReplayFolder', { title: 'K' });
      await commit('新建');
      await mine.push();
      await removedElsewhere(folder);
      await mine.update('ReplayFolder', folder, { title: 'K2' });
      const renamed = await commit('改名');
      await mine.pull();
      expect(await workingTree.createBranchFromCommit('from-commit', renamed)).toMatchObject({ ok: true });
      await mine.switchTo('from-commit');
      expect(await mine.rows()).toEqual([`${folder} K2 - -`]);
    });
  }
);
