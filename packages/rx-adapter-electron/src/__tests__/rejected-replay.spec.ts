/**
 * @fileoverview 推送被拒之后切换、合并分支：切得过去，行一条不少，子分支接着改过的内容都在。
 *
 * 被拒的变更还留在变更日志里，本机退回远端的样子却只改业务表。切换与合并照日志原样重放，所以切走再切回来，
 * 被拒的值可能又出现，见「写在文档里的限制」那一组。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite 各跑一遍。推送当场怎么退见
 * `rejected-alignment.spec.ts`。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

/** 装在文件夹里的：文件夹删掉时跟着删掉的，与还挂着就不让删的 */
const INSIDE = ['ReplayFile', 'ReplayTask'] as const;

describe.each(Object.entries(LOCAL_DATABASES))(
  '推送被拒之后切换与合并分支（本地 %s）',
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

    /** 依次切过去，每条分支上都是给出的行 */
    const expectTour = async (stops: readonly (readonly [branch: string, rows: readonly string[]])[]) => {
      for (const [branch, rows] of stops) {
        await mine.switchTo(branch);
        expect(await mine.rows(), branch).toEqual([...rows].sort());
      }
    };

    const removedElsewhere = async (folder: string): Promise<void> => {
      await other.pull();
      await other.remove('ReplayFolder', folder);
      await other.push();
    };

    describe('`main` 上的新建被拒，子分支接着改过它', () => {
      it('文件夹和里面的文件都被拒，子分支只改过文件：两条都留着，切得过去', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'X' });
        const file = await mine.create('ReplayFile', { title: 'y', folderId: folder });
        await server.lock(folder);
        await mine.fork('work');
        await mine.update('ReplayFile', file, { note: 'n2' });
        const own = await mine.create('ReplayFile', { title: 'w' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`, `${file} dependency`].sort());
        const onMain = [`${folder} X - -`, `${file} y - ${folder}`];
        expect(await mine.rows()).toEqual([...onMain].sort());
        const onWork = [`${folder} X - -`, `${file} y n2 ${folder}`, `${own} w - -`];
        await expectTour([
          ['work', onWork],
          ['main', onMain],
          ['work', onWork]
        ]);
      });

      it.each(INSIDE)('上级文件夹已被别人删掉（%s）：推送、拉取之后切得过去，子分支别的内容都在', async table => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await removedElsewhere(folder);
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await mine.fork('work');
        await mine.update(table, row, { note: 'n2' });
        const own = await mine.create('ReplayFile', { title: 'w' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${row} dependency`]);
        await mine.pull();
        await expectTour([
          ['main', []],
          ['work', [`${own} w - -`]],
          ['main', []]
        ]);
      });

      it('两条子分支都改过这个新文件夹、都把远端已有的文件挪进去：互相切换，文件一直在', async () => {
        const [file, task] = [
          await mine.create('ReplayFile', { title: 'y' }),
          await mine.create('ReplayTask', { title: 't' })
        ];
        await mine.push();
        const folder = await mine.create('ReplayFolder', { title: 'X' });
        await server.lock(folder);
        const rowsWith = (note: string): string[] => [
          `${folder} X ${note} -`,
          `${file} y - ${folder}`,
          `${task} t - ${folder}`
        ];
        for (const note of ['1', '2']) {
          await mine.switchTo('main');
          await mine.fork(`w${note}`);
          await mine.update('ReplayFolder', folder, { note });
          await mine.update('ReplayFile', file, { folderId: folder });
          await mine.update('ReplayTask', task, { folderId: folder });
        }
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`]);
        const onMain = [`${folder} X - -`, `${file} y - -`, `${task} t - -`];
        await expectTour([
          ['main', onMain],
          ['w1', rowsWith('1')],
          ['w2', rowsWith('2')],
          ['w1', rowsWith('1')],
          ['main', onMain]
        ]);
      });

      it.each(['main', 'work'])('新建之后改过名、挪过位置，停在 %s 上推送：子分支上的内容和离开时一样', async at => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        const file = await mine.create('ReplayFile', { title: 'x' });
        await mine.update('ReplayFile', file, { title: '改过的' });
        await mine.update('ReplayFile', file, { folderId: folder });
        await mine.fork('work');
        await mine.update('ReplayFile', file, { note: 'n2' });
        const onWork = [`${folder} K - -`, `${file} 改过的 n2 ${folder}`];
        await server.lock(file);
        await mine.switchTo(at);
        expect(await mine.push()).toEqual([`${file} denied`]);
        await expectTour([
          ['work', onWork],
          ['main', [`${folder} K - -`, `${file} 改过的 - ${folder}`]],
          ['work', onWork]
        ]);
      });

      it.each(['squash', 'normal'] as const)('合并回 `main`（%s）：子分支写的内容都合过来', async strategy => {
        const folder = await mine.create('ReplayFolder', { title: 'X' });
        await server.lock(folder);
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { note: '写了很多' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`]);
        const { merged } = await mine.rx.versionManager.mergeBranch('work', { strategy, deleteSource: true });
        expect(merged).toBe(1);
        expect(await mine.rows()).toEqual([`${folder} X 写了很多 -`]);
      });
    });

    describe('被拒的挪动、改名没有退回去：切到更早的分支', () => {
      it.each(INSIDE)(
        '远端的上级是别人刚建的、本机还没有（%s）：更早的分支上它在原处，拉取之后到新的上级',
        async table => {
          const [home, away] = [
            await mine.create('ReplayFolder', { title: 'K1' }),
            await mine.create('ReplayFolder', { title: 'K2' })
          ];
          const row = await mine.create(table, { title: 't', folderId: home });
          await mine.push();
          await mine.rx.versionManager.createBranch('before');
          await other.pull();
          const theirs = await other.create('ReplayFolder', { title: 'K9' });
          await other.update(table, row, { folderId: theirs });
          await other.push();
          await server.lock(row);
          await mine.update(table, row, { folderId: away });
          expect(await mine.push()).toEqual([`${row} denied`]);
          const folders = [`${home} K1 - -`, `${away} K2 - -`];
          await expectTour([
            ['before', [...folders, `${row} t - ${home}`]],
            ['main', [...folders, `${row} t - ${away}`]]
          ]);
          await mine.pull();
          expect(await mine.rows()).toEqual(await serverRows(server));
        }
      );

      it.each(INSIDE)('自己又挪回原处、推送成功（%s）：更早的分支照样切得过去', async table => {
        const home = await mine.create('ReplayFolder', { title: 'K1' });
        const row = await mine.create(table, { title: 't', folderId: home });
        await mine.push();
        await mine.rx.versionManager.createBranch('before');
        await other.pull();
        await other.update(table, row, { folderId: await other.create('ReplayFolder', { title: 'K9' }) });
        await other.push();
        const away = await mine.create('ReplayFolder', { title: 'K2' });
        await mine.update(table, row, { folderId: away });
        await server.lock(row);
        expect(await mine.push()).toEqual([`${row} denied`]);
        await server.unlock(row);
        await mine.update(table, row, { folderId: home });
        expect(await mine.push()).toEqual([]);
        await expectTour([['before', [`${home} K1 - -`, `${row} t - ${home}`]]]);
      });

      it('远端的名字被子分支的新行占着：更早的分支上还是原来的名字', async () => {
        const shelf = await mine.create('ReplayShelf', { title: '甲' });
        await mine.push();
        await mine.rx.versionManager.createBranch('before');
        await server.lock(shelf);
        await mine.update('ReplayShelf', shelf, { title: '乙' });
        await mine.fork('work');
        const taken = await mine.create('ReplayShelf', { title: '甲' });
        expect(await mine.push()).toEqual([`${shelf} denied`]);
        await expectTour([
          ['before', [`${shelf} 甲 - -`]],
          ['work', [`${shelf} 乙 - -`, `${taken} 甲 - -`]],
          ['before', [`${shelf} 甲 - -`]]
        ]);
      });

      it('0.0.31 留下的、没有对齐过的库：再改名推送成功，更早的分支上还是原来的名字', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await mine.rx.versionManager.createBranch('before');
        await mine.update('ReplayFolder', folder, { title: 'A2' });
        await mine.markRejected(await mine.lastChange());
        await mine.update('ReplayFolder', folder, { title: 'A4' });
        expect(await mine.push()).toEqual([]);
        await expectTour([
          ['before', [`${folder} A - -`]],
          ['main', [`${folder} A4 - -`]]
        ]);
      });
    });

    describe('写在文档里的限制', () => {
      it('切走再切回来，被拒的改动又出现；再推送不会发出去', async () => {
        const [renamed, removed] = [
          await mine.create('ReplayFolder', { title: 'A' }),
          await mine.create('ReplayFolder', { title: 'B' })
        ];
        await mine.push();
        await mine.rx.versionManager.createBranch('before');
        await server.lock(renamed);
        await server.lock(removed);
        await mine.update('ReplayFolder', renamed, { title: 'A2' });
        await mine.remove('ReplayFolder', removed);
        expect(await mine.push()).toEqual([`${renamed} denied`, `${removed} denied`].sort());
        expect(await mine.rows()).toEqual(await serverRows(server));
        await expectTour([
          ['before', [`${renamed} A - -`, `${removed} B - -`]],
          ['main', [`${renamed} A2 - -`]]
        ]);
        await server.unlock(renamed);
        await server.unlock(removed);
        expect(await mine.push()).toEqual([]);
        expect(await serverRows(server)).toEqual([`${renamed} A - -`, `${removed} B - -`].sort());
      });

      it('在子分支上撤销更晚的那次改动：被拒的值回到子分支', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await mine.update('ReplayFolder', folder, { title: 'A2' });
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { title: 'A3' });
        await mine.switchTo('main');
        await server.lock(folder);
        expect(await mine.push()).toEqual([`${folder} denied`]);
        expect(await mine.rows()).toEqual([`${folder} A - -`]);
        await mine.switchTo('work');
        await mine.rx.versionManager.history().undo();
        expect(await mine.rows()).toEqual([`${folder} A2 - -`]);
      });

      it('删除被拒的任务切走切回又没了，再删它的文件夹：推送停住，别人删掉那个任务就推得完', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        const task = await mine.create('ReplayTask', { title: 'x', folderId: folder });
        await mine.push();
        await other.pull();
        await mine.rx.versionManager.createBranch('before');
        await server.lock(task);
        await mine.remove('ReplayTask', task);
        expect(await mine.push()).toEqual([`${task} denied`]);
        await mine.switchTo('before');
        await mine.switchTo('main');
        expect(await mine.rows()).toEqual([`${folder} K - -`]);
        await server.unlock(task);
        await mine.remove('ReplayFolder', folder);
        expect((await mine.tryPush()).failures).toEqual([expect.stringMatching(/foreign key/i)]);
        await other.remove('ReplayTask', task);
        await other.push();
        expect(await mine.push()).toEqual([]);
        expect(await serverRows(server)).toEqual([]);
      });

      it('在别人已经删掉的文件夹下新建、被拒：切走之后切不回来，留在原来的分支上', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await mine.rx.versionManager.createBranch('before');
        await removedElsewhere(folder);
        const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
        expect(await mine.push()).toEqual([`${file} dependency`]);
        await mine.pull();
        expect(await mine.rows()).toEqual([]);
        await mine.switchTo('before');
        await expect(mine.switchTo('main')).rejects.toThrow();
        expect(await mine.rows()).toEqual([]);
      });

      it('删除被拒、名字已经在子分支上给了新行：切不到子分支，在 `main` 上改名再合并回来，新行就到了', async () => {
        const old = await mine.create('ReplayShelf', { title: '甲' });
        await mine.push();
        await server.lock(old);
        await mine.remove('ReplayShelf', old);
        await mine.fork('work');
        const fresh = await mine.create('ReplayShelf', { title: '甲' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${old} denied`]);
        expect(await mine.rows()).toEqual([`${old} 甲 - -`]);
        await expect(mine.switchTo('work')).rejects.toThrow();
        expect(await mine.rows()).toEqual([`${old} 甲 - -`]);
        await mine.update('ReplayShelf', old, { title: '旧甲' });
        await mine.rx.versionManager.mergeBranch('work', { strategy: 'squash', deleteSource: false });
        expect(await mine.rows()).toEqual([`${old} 旧甲 - -`, `${fresh} 甲 - -`].sort());
      });

      it('新建没有权限、子分支改过它，之后别人删掉它的文件夹：拉取报错，在 `main` 上挪走再拉取就好', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        const task = await mine.create('ReplayTask', { title: 't', folderId: folder });
        await server.lock(task);
        await mine.fork('work');
        await mine.update('ReplayTask', task, { note: 'n2' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${task} denied`]);
        await removedElsewhere(folder);
        await expect(mine.pull()).rejects.toThrow();
        await mine.update('ReplayTask', task, { folderId: null });
        await mine.pull();
        await mine.push();
        await expectTour([
          ['work', []],
          ['main', []]
        ]);
      });

      it('新建没有权限、子分支改过它，之后别人用了同一个名字：拉取报错，在 `main` 上改名再拉取就好', async () => {
        const shelf = await mine.create('ReplayShelf', { title: '甲' });
        await server.lock(shelf);
        await mine.fork('work');
        await mine.update('ReplayShelf', shelf, { note: 'n2' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${shelf} denied`]);
        const theirs = await other.create('ReplayShelf', { title: '甲' });
        await other.push();
        await expect(mine.pull()).rejects.toThrow();
        await mine.update('ReplayShelf', shelf, { title: '让名' });
        await mine.pull();
        await mine.push();
        await expectTour([
          ['work', [`${theirs} 甲 - -`]],
          ['main', [`${theirs} 甲 - -`]]
        ]);
      });
    });
  }
);
