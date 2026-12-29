/**
 * @fileoverview 推送被拒之后切换、合并分支：切得过去，行一条不少，子分支接着改过的内容都在。
 *
 * 退回的那一步也进变更日志，切走再切回来 `main` 仍与远端一致，见 `rejected-records.spec.ts`；这里看子分支自己写的内容。
 * 还做不到的见「写在文档里的限制」那一组。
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
      it('文件夹和里面的文件都被拒，子分支只改过文件：`main` 上都退掉，子分支上两条都在', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'X' });
        const file = await mine.create('ReplayFile', { title: 'y', folderId: folder });
        await server.lock(folder);
        await mine.fork('work');
        await mine.update('ReplayFile', file, { note: 'n2' });
        const own = await mine.create('ReplayFile', { title: 'w' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`, `${file} dependency`].sort());
        expect(await mine.rows()).toEqual([]);
        const onWork = [`${folder} X - -`, `${file} y n2 ${folder}`, `${own} w - -`];
        await expectTour([
          ['work', onWork],
          ['main', []],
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

      it.each(INSIDE)('子分支已经把它挪到还在的文件夹（%s）：上级被别人删掉，子分支上也留着', async table => {
        const [gone, kept] = [
          await mine.create('ReplayFolder', { title: 'K' }),
          await mine.create('ReplayFolder', { title: 'G' })
        ];
        await mine.push();
        await other.pull();
        await other.remove('ReplayFolder', gone);
        await other.push();
        const row = await mine.create(table, { title: 'x', folderId: gone });
        await mine.fork('work');
        await mine.update(table, row, { folderId: kept, note: 'w' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${row} dependency`]);
        await mine.pull();
        expect(await mine.rows()).toEqual([`${kept} G - -`]);
        await mine.switchTo('work');
        expect(await mine.rows()).toEqual([`${kept} G - -`, `${row} x w ${kept}`].sort());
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
        const onMain = [`${file} y - -`, `${task} t - -`];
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
          ['main', [`${folder} K - -`]],
          ['work', onWork]
        ]);
      });

      it.each(['squash', 'normal'] as const)('合并回 `main`（%s）：整行带过来，再推一次', async strategy => {
        const folder = await mine.create('ReplayFolder', { title: 'X' });
        await server.lock(folder);
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { note: '写了很多' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`]);
        const { merged } = await mine.rx.versionManager.mergeBranch('work', { strategy, deleteSource: true });
        expect(merged).toBe(strategy === 'squash' ? 1 : 2);
        expect(await mine.rows()).toEqual([`${folder} X 写了很多 -`]);
        await server.unlock(folder);
        expect(await mine.push()).toEqual([]);
        expect(await serverRows(server)).toEqual(await mine.rows());
      });
    });

    describe.each(['squash', 'normal'] as const)('退回远端之后合并（%s）', strategy => {
      it.each(INSIDE)('子分支往被拒的新文件夹里放了东西（%s）：文件夹一起带过去，再推一次', async table => {
        const [top, folder] = [
          await mine.create('ReplayFolder', { title: 'T' }),
          await mine.create('ReplayFolder', { title: 'N', note: 'n' })
        ];
        await server.lock(top);
        await server.lock(folder);
        await mine.fork('work');
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${top} denied`, `${folder} denied`].sort());
        expect(await mine.rows()).toEqual([]);
        const { entries, merged } = await mine.rx.versionManager.previewMerge('work', { strategy });
        expect(entries.map(({ entityId, operation }) => `${String(entityId)} ${operation}`).sort()).toEqual(
          [`${folder} INSERT`, `${row} INSERT`].sort()
        );
        expect(await mine.rx.versionManager.mergeBranch('work', { strategy })).toMatchObject({ merged });
        expect(await mine.rows()).toEqual([`${folder} N n -`, `${row} x - ${folder}`].sort());
        await server.unlock(folder);
        expect(await mine.push()).toEqual([]);
        expect(await serverRows(server)).toEqual(await mine.rows());
      });

      it('子分支上退掉的改名不当成新改动：别人后来改的名字留着，推上去的只有子分支写的', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await other.pull();
        await server.lock(folder);
        await mine.update('ReplayFolder', folder, { title: 'A2' });
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { note: '子分支写的' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`]);
        await server.unlock(folder);
        await other.update('ReplayFolder', folder, { title: 'A9' });
        await other.push();
        await mine.pull();
        const { entries } = await mine.rx.versionManager.compareBranches('main', 'work');
        expect(entries).toMatchObject([{ entityId: folder, operation: 'UPDATE', patch: { note: '子分支写的' } }]);
        await mine.rx.versionManager.mergeBranch('work', { strategy });
        expect(await mine.push()).toEqual([]);
        expect(await mine.rows()).toEqual([`${folder} A9 子分支写的 -`]);
        expect(await serverRows(server)).toEqual(await mine.rows());
      });

      /** 预览里每一行：操作、为什么要留意 */
      const previewOf = async (from: string): Promise<string[]> => {
        const { entries } = await mine.rx.versionManager.previewMerge(from, { strategy });
        return entries
          .map(({ entityId, operation, conflict }) => `${String(entityId)} ${operation} ${conflict?.kind ?? '-'}`)
          .sort();
      };

      /** 合进当前分支：条数与预览的一样 */
      const merge = async (from: string): Promise<void> => {
        const { merged } = await mine.rx.versionManager.previewMerge(from, { strategy });
        expect(await mine.rx.versionManager.mergeBranch(from, { strategy })).toMatchObject({ merged });
      };

      it.each(INSIDE)('被拒的新行两边都退掉了（%s）：不带，子分支别的内容照样合进来', async table => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await removedElsewhere(folder);
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await mine.fork('work');
        await mine.update(table, row, { note: 'w' });
        const own = await mine.create('ReplayFile', { title: 'w' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${row} dependency`]);
        await mine.pull();
        expect(await previewOf('work')).toEqual([`${own} INSERT -`]);
        await merge('work');
        expect(await mine.rows()).toEqual([`${own} w - -`]);
        expect(await mine.push()).toEqual([]);
        expect(await serverRows(server)).toEqual(await mine.rows());
      });

      it.each(INSIDE)('要带的行，文件夹已被别人删掉（%s）：它不合，预览里说明，别的照样合进来', async table => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await server.lock(row);
        await mine.fork('work');
        await mine.update(table, row, { note: 'w' });
        const inside = await mine.create(table, { title: 'y', folderId: folder });
        const own = await mine.create('ReplayFile', { title: 'w' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${row} denied`]);
        await removedElsewhere(folder);
        await mine.pull();
        expect(await previewOf('work')).toEqual(
          [`${row} INSERT missing_parent`, `${inside} INSERT missing_parent`, `${own} INSERT -`].sort()
        );
        await merge('work');
        expect(await mine.rows()).toEqual([`${own} w - -`]);
      });

      it('有行没合进来：要求合完删掉的源分支留着，说明原因', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        const row = await mine.create('ReplayFile', { title: 'x', folderId: folder });
        await server.lock(row);
        await mine.fork('work');
        await mine.update('ReplayFile', row, { note: 'w' });
        await mine.switchTo('main');
        await mine.push();
        await removedElsewhere(folder);
        await mine.pull();
        const result = await mine.rx.versionManager.mergeBranch('work', { strategy, deleteSource: true });
        expect(result).toMatchObject({ merged: 0, sourceDeleted: false });
        expect(result.sourceDeleteError?.message).toContain('work');
        expect((await mine.rx.versionManager.listBranches()).map(({ id }) => id)).toContain('work');
      });

      it('合并带过去、远端收下、又被别人删掉的行：再合并一次也不带，挂在它下面的不合', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'X' });
        await server.lock(folder);
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { note: 'w' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`]);
        await merge('work');
        await server.unlock(folder);
        expect(await mine.push()).toEqual([]);
        await removedElsewhere(folder);
        await mine.update('ReplayFolder', folder, { title: 'X2' });
        expect(await mine.push()).toEqual([`${folder} gone`]);
        await mine.switchTo('work');
        const own = await mine.create('ReplayFolder', { title: 'n' });
        const inside = await mine.create('ReplayFile', { title: 'f', folderId: folder });
        await mine.switchTo('main');
        expect(await previewOf('work')).toEqual(
          [`${folder} UPDATE update_deleted`, `${inside} INSERT missing_parent`, `${own} INSERT -`].sort()
        );
        await merge('work');
        expect(await mine.rows()).toEqual([`${own} n - -`]);
        expect(await mine.push()).toEqual([]);
        expect(await serverRows(server)).toEqual(await mine.rows());
      });

      it.each(INSIDE)('子分支已经把它从被拒的新文件夹里挪出来（%s）：文件夹不带', async table => {
        const folder = await mine.create('ReplayFolder', { title: 'F' });
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await server.lock(folder);
        await mine.fork('work');
        await mine.update(table, row, { folderId: null });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${folder} denied`, `${row} dependency`].sort());
        expect(await previewOf('work')).toEqual([`${row} INSERT revive_deleted`]);
        await merge('work');
        expect(await mine.rows()).toEqual([`${row} x - -`]);
        await server.unlock(folder);
        expect(await mine.push()).toEqual([]);
        expect(await serverRows(server)).toEqual(await mine.rows());
      });

      it.each(INSIDE)('`main` 合进子分支（%s）：`main` 上已经没有的行不搬', async table => {
        await mine.rx.versionManager.createBranch('child');
        const [folder, kept] = [
          await mine.create('ReplayFolder', { title: 'r' }),
          await mine.create('ReplayFolder', { title: 'p' })
        ];
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await mine.push();
        await other.pull();
        await other.update(table, row, { folderId: kept });
        await other.push();
        await mine.pull();
        await other.remove('ReplayFolder', folder);
        await other.push();
        await mine.update('ReplayFolder', folder, { note: 'n' });
        expect(await mine.push()).toEqual([`${folder} gone`]);
        const onMain = [`${kept} p - -`, `${row} x - ${kept}`].sort();
        await mine.pull();
        expect(await mine.rows()).toEqual(onMain);
        await mine.switchTo('child');
        await merge('main');
        expect(await mine.rows()).toEqual(onMain);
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

      /**
       * 0.0.32 留下的库：`main` 上的删除被拒，行退了回来、日志里没有那一步。
       * `none` 分在新建它之前，`before` 分在改它之前；三处的样子各不一样。
       */
      const refusedRemoval = async (): Promise<{ home: string; file: string }> => {
        const { versionManager } = mine.rx;
        const home = await mine.create('ReplayFolder', { title: 'K' });
        await versionManager.createBranch('none');
        const file = await mine.create('ReplayFile', { title: 'A', folderId: home });
        await mine.push();
        await versionManager.createBranch('before');
        await mine.update('ReplayFile', file, { title: 'B', note: 'n' });
        expect(await mine.push()).toEqual([]);
        await server.lock(file);
        await mine.remove('ReplayFile', file);
        await mine.withoutPutBackLog(async () => expect(await mine.push()).toHaveLength(1));
        expect(await mine.rows()).toContain(`${file} B n ${home}`);
        return { home, file };
      };

      it('0.0.32 留下的库：被拒的删除再改一次、推送成功，各分支来回切都是各自的样子', async () => {
        const { home, file } = await refusedRemoval();
        const folder = `${home} K - -`;
        await server.unlock(file);
        await mine.update('ReplayFile', file, { title: 'C' });
        expect(await mine.push()).toEqual([]);
        await expectTour([
          ['before', [folder, `${file} A - ${home}`]],
          ['main', [folder, `${file} C n ${home}`]],
          ['none', [folder]],
          ['main', [folder, `${file} C n ${home}`]]
        ]);
        expect(await mine.rows()).toEqual(await serverRows(server));
      });

      it('0.0.32 留下的库：被拒的删除再改一次、又被拒，各分支来回切都是各自的样子', async () => {
        const { home, file } = await refusedRemoval();
        const folder = `${home} K - -`;
        await mine.update('ReplayFile', file, { title: 'C' });
        expect(await mine.push()).toEqual([`${file} denied`]);
        await expectTour([
          ['before', [folder, `${file} A - ${home}`]],
          ['main', [folder, `${file} B n ${home}`]],
          ['none', [folder]],
          ['main', [folder, `${file} B n ${home}`]]
        ]);
        expect(await mine.rows()).toEqual(await serverRows(server));
      });

      it('0.0.32 留下的库：被拒的删除再改一次、合进别的分支，那边的不删，只搬改过的', async () => {
        const { home, file } = await refusedRemoval();
        await server.unlock(file);
        await mine.update('ReplayFile', file, { title: 'C' });
        expect(await mine.push()).toEqual([]);
        await mine.switchTo('before');
        await mine.rx.versionManager.mergeBranch('main');
        expect(await mine.rows()).toContain(`${file} C n ${home}`);
      });

      it('0.0.32 留下的库：没推的改名和删除一起被拒，再改别的字段，被拒的名字不回来', async () => {
        const { versionManager } = mine.rx;
        await versionManager.createBranch('none');
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await versionManager.createBranch('before');
        await server.lock(folder);
        await mine.update('ReplayFolder', folder, { title: 'B' });
        await mine.remove('ReplayFolder', folder);
        await mine.withoutPutBackLog(async () => expect(await mine.push()).toHaveLength(1));
        await server.unlock(folder);
        await mine.update('ReplayFolder', folder, { note: 'n' });
        expect(await mine.push()).toEqual([]);
        await expectTour([
          ['before', [`${folder} A - -`]],
          ['main', [`${folder} A n -`]],
          ['none', []],
          ['main', [`${folder} A n -`]]
        ]);
        expect(await mine.rows()).toEqual(await serverRows(server));
      });

      it('0.0.32 留下的库：被拒过删除的文件后来被别人连同文件夹删掉，来回切不卡住', async () => {
        const { file, home } = await refusedRemoval();
        await server.unlock(file);
        await mine.update('ReplayFile', file, { title: 'C' });
        expect(await mine.push()).toEqual([]);
        await other.pull();
        await other.remove('ReplayFile', file);
        await other.push();
        await mine.pull();
        await other.remove('ReplayFolder', home);
        await other.push();
        await mine.update('ReplayFolder', home, { note: 'n' });
        expect(await mine.push()).toHaveLength(1);
        await expectTour([
          ['none', []],
          ['main', []]
        ]);
      });

      it('0.0.31 留下的库：`main` 上被拒的值与子分支上收下的一样，切过去仍是子分支的', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A', note: 'todo' });
        await mine.push();
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { note: 'done' });
        expect(await mine.push()).toEqual([]);
        await mine.switchTo('main');
        await server.lock(folder);
        await mine.update('ReplayFolder', folder, { note: 'done' });
        await mine.withoutPutBackLog(async () => expect(await mine.push()).toEqual([`${folder} denied`]));
        expect(await mine.rows()).toEqual([`${folder} A todo -`]);
        await mine.switchTo('work');
        expect(await mine.rows()).toEqual([`${folder} A done -`]);
      });

      it('0.0.31 留下的库：`main` 上被拒的删除，子分支上收下了，切过去没有这一行', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await mine.fork('work');
        await mine.remove('ReplayFolder', folder);
        expect(await mine.push()).toEqual([]);
        await mine.switchTo('main');
        await server.lock(folder);
        await mine.remove('ReplayFolder', folder);
        await mine.withoutPutBackLog(async () => expect(await mine.push()).toHaveLength(1));
        expect(await mine.rows()).toEqual([`${folder} A - -`]);
        await mine.switchTo('work');
        expect(await mine.rows()).toEqual([]);
      });
    });

    describe('写在文档里的限制', () => {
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

      it('新建没有权限、子分支改过它，之后别人删掉它的文件夹：`main` 照常拉取，子分支切不过去', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        const task = await mine.create('ReplayTask', { title: 't', folderId: folder });
        await server.lock(task);
        await mine.fork('work');
        await mine.update('ReplayTask', task, { note: 'n2' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${task} denied`]);
        await removedElsewhere(folder);
        await mine.pull();
        expect(await mine.rows()).toEqual([]);
        await expect(mine.switchTo('work')).rejects.toThrow();
        expect(await mine.rows()).toEqual([]);
      });

      it('新建没有权限、子分支改过它，之后别人用了同一个名字：`main` 照常拉取，子分支切不过去', async () => {
        const shelf = await mine.create('ReplayShelf', { title: '甲' });
        await server.lock(shelf);
        await mine.fork('work');
        await mine.update('ReplayShelf', shelf, { note: 'n2' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${shelf} denied`]);
        const theirs = await other.create('ReplayShelf', { title: '甲' });
        await other.push();
        await mine.pull();
        expect(await mine.rows()).toEqual([`${theirs} 甲 - -`]);
        await expect(mine.switchTo('work')).rejects.toThrow();
        expect(await mine.rows()).toEqual([`${theirs} 甲 - -`]);
      });
    });
  }
);
