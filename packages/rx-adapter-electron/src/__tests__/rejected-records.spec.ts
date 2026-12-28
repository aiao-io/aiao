/**
 * @fileoverview 推送被拒、退回远端的那一步也进变更日志：来回切换之后，`main` 仍与远端一致。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite 各跑一遍。推送当场怎么退见
 * `rejected-alignment.spec.ts`，子分支自己写的内容怎么留见 `rejected-replay.spec.ts`。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

/** 装在文件夹里的：文件夹删掉时跟着删掉的，与还挂着就不让删的 */
const INSIDE = ['ReplayFile', 'ReplayTask'] as const;

describe.each(Object.entries(LOCAL_DATABASES))(
  '推送被拒，退回也进日志（本地 %s）',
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

    /** 从当前分支分出一条，不切过去 */
    const branch = (name: string) => mine.rx.versionManager.createBranch(name);

    /** 切到每一条再切回 `main`，走两遍：每次回来都和远端一样，也没有要再推的 */
    const expectSteadyMain = async (...others: readonly string[]): Promise<void> => {
      expect(await mine.rows(), '推送之后').toEqual(await serverRows(server));
      for (const away of [...others, ...others]) {
        await mine.switchTo(away);
        await mine.switchTo('main');
        expect(await mine.rows(), `${away} → main`).toEqual(await serverRows(server));
      }
      expect(await mine.push()).toEqual([]);
      expect(await mine.pendingCount()).toBe(0);
    };

    const rowsOn = async (name: string): Promise<string[]> => {
      await mine.switchTo(name);
      return mine.rows();
    };

    describe('停在 `main` 上推送，切到更早分出的分支再切回来', () => {
      it('改名、删除、新建都被拒：`main` 是远端的样子，更早的分支是分出时的样子', async () => {
        const [renamed, removed] = [
          await mine.create('ReplayFolder', { title: 'A' }),
          await mine.create('ReplayFolder', { title: 'B', note: 'n' })
        ];
        await mine.push();
        await branch('before');
        await mine.update('ReplayFolder', renamed, { title: 'A2' });
        await mine.remove('ReplayFolder', removed);
        const fresh = await mine.create('ReplayFolder', { title: 'C' });
        for (const id of [renamed, removed, fresh]) await server.lock(id);
        expect(await mine.push()).toHaveLength(3);
        await expectSteadyMain('before');
        expect(await rowsOn('before')).toEqual([`${renamed} A - -`, `${removed} B n -`].sort());
      });

      it('被拒之后别人又改了同一个字段，拉取之后来回切换：仍与远端一致', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await other.pull();
        await branch('before');
        await server.lock(folder);
        await mine.update('ReplayFolder', folder, { title: 'A2' });
        expect(await mine.push()).toEqual([`${folder} denied`]);
        await server.unlock(folder);
        await other.update('ReplayFolder', folder, { title: 'A9' });
        await other.push();
        await mine.pull();
        await expectSteadyMain('before');
      });

      it.each(INSIDE)('旧行挪进新建的文件夹、一起被拒（%s）：切得回来', async table => {
        const home = await mine.create('ReplayFolder', { title: 'H' });
        const row = await mine.create(table, { title: 'x', folderId: home });
        await mine.push();
        await branch('before');
        const fresh = await mine.create('ReplayFolder', { title: 'N' });
        await server.lock(fresh);
        await mine.update(table, row, { folderId: fresh });
        expect(await mine.push()).toHaveLength(2);
        await expectSteadyMain('before');
      });

      it.each(INSIDE)('旧行挪进的文件夹已被别人删掉、先拉取再推送（%s）：切得回来', async table => {
        const [home, gone] = [
          await mine.create('ReplayFolder', { title: 'H' }),
          await mine.create('ReplayFolder', { title: 'K' })
        ];
        const row = await mine.create(table, { title: 'x', folderId: home });
        await mine.push();
        await other.pull();
        await branch('before');
        await other.remove('ReplayFolder', gone);
        await other.push();
        await mine.update(table, row, { folderId: gone });
        expect(await mine.push()).toEqual([`${row} dependency`]);
        await mine.pull();
        await expectSteadyMain('before');
      });

      it.each(INSIDE)('在别人已经删掉的文件夹下新建（%s），没拉取就推送：切得回来', async table => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await other.pull();
        await branch('before');
        await other.remove('ReplayFolder', folder);
        await other.push();
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await mine.fork('work');
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${row} dependency`]);
        await mine.pull();
        await expectSteadyMain('before', 'work');
        expect(await rowsOn('work')).toEqual([]);
      });

      it.each(INSIDE)('在别人已经删掉的文件夹下新建（%s），先拉取再推送：文件夹留下，不会被拒', async table => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await other.pull();
        await branch('before');
        await other.remove('ReplayFolder', folder);
        await other.push();
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await mine.fork('work');
        await mine.switchTo('main');
        await mine.pull();
        expect(await mine.push()).toEqual([]);
        await expectSteadyMain('before', 'work');
        expect(await rowsOn('before')).toEqual([`${folder} K - -`]);
        expect(await rowsOn('work')).toEqual([`${folder} K - -`, `${row} x - ${folder}`].sort());
      });

      it('`RESTRICT`：先挪走子行、分出分支，再删旧文件夹，挪动被拒：切得回来', async () => {
        const [home, away] = [
          await mine.create('ReplayFolder', { title: 'K1' }),
          await mine.create('ReplayFolder', { title: 'K3' })
        ];
        const task = await mine.create('ReplayTask', { title: 'x', folderId: home });
        await mine.push();
        await mine.update('ReplayTask', task, { folderId: away });
        await branch('before');
        await mine.remove('ReplayFolder', home);
        await server.lock(task);
        expect(await mine.push()).toHaveLength(2);
        await expectSteadyMain('before');
      });
    });

    describe('被拒之后接着用同一个唯一值，或者删掉那次要挪去的文件夹', () => {
      it('新建被拒，同名重建、推送成功', async () => {
        await mine.create('ReplayShelf', { title: 'Z' });
        await mine.push();
        await branch('before');
        const refused = await mine.create('ReplayShelf', { title: 'S' });
        await server.lock(refused);
        expect(await mine.push()).toEqual([`${refused} denied`]);
        await mine.create('ReplayShelf', { title: 'S' });
        expect(await mine.push()).toEqual([]);
        await expectSteadyMain('before');
      });

      it('改名被拒，那个名字给了新行', async () => {
        const shelf = await mine.create('ReplayShelf', { title: 'S' });
        await mine.push();
        await branch('before');
        await server.lock(shelf);
        await mine.update('ReplayShelf', shelf, { title: 'S2' });
        expect(await mine.push()).toEqual([`${shelf} denied`]);
        await mine.create('ReplayShelf', { title: 'S2' });
        expect(await mine.push()).toEqual([]);
        await expectSteadyMain('before');
      });

      it.each(INSIDE)('挪动被拒，要挪去的文件夹又删掉（%s）', async table => {
        const home = await mine.create('ReplayFolder', { title: 'K1' });
        const row = await mine.create(table, { title: 'x', folderId: home });
        await mine.push();
        await branch('before');
        await server.lock(row);
        const away = await mine.create('ReplayFolder', { title: 'K2' });
        await mine.update(table, row, { folderId: away });
        expect(await mine.push()).toEqual([`${row} denied`]);
        await mine.remove('ReplayFolder', away);
        expect(await mine.push()).toEqual([]);
        await expectSteadyMain('before');
      });
    });

    describe('子分支也动过这一行', () => {
      it.each(['它', '它的文件夹'])('`main` 上改过名，子分支删掉了%s，改名被拒：`main` 退回远端的名字', async what => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
        await mine.push();
        await mine.update('ReplayFile', file, { title: 'x2' });
        await mine.fork('work');
        if (what === '它') await mine.remove('ReplayFile', file);
        else await mine.remove('ReplayFolder', folder);
        const onWork = await mine.rows();
        await mine.switchTo('main');
        await server.lock(file);
        expect(await mine.push()).toEqual([`${file} denied`]);
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual(onWork);
      });

      it.each(INSIDE)('`main` 挪进新建的文件夹、子分支又挪到别处，新文件夹被拒（%s）：来回都切得动', async table => {
        const [home, elsewhere] = [
          await mine.create('ReplayFolder', { title: 'K1' }),
          await mine.create('ReplayFolder', { title: 'K3' })
        ];
        const row = await mine.create(table, { title: 'x', folderId: home });
        await mine.push();
        const fresh = await mine.create('ReplayFolder', { title: 'K2' });
        await server.lock(fresh);
        await mine.update(table, row, { folderId: fresh });
        await mine.fork('work');
        await mine.update(table, row, { folderId: elsewhere });
        await mine.switchTo('main');
        expect(await mine.push()).toHaveLength(2);
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toContain(`${row} x - ${elsewhere}`);
      });

      it('删除被拒、名字已经在子分支上给了新行：来回都切得动', async () => {
        const old = await mine.create('ReplayShelf', { title: '甲' });
        await mine.push();
        await server.lock(old);
        await mine.remove('ReplayShelf', old);
        await mine.fork('work');
        const fresh = await mine.create('ReplayShelf', { title: '甲' });
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${old} denied`]);
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual([`${fresh} 甲 - -`]);
      });
    });

    describe('别人删掉的行', () => {
      it.each([true, false])('本机建的 %s：改它被拒，哪条分支上都不再有，切来切去也不回来', async isMine => {
        const owner = isMine ? mine : other;
        const folder = await owner.create('ReplayFolder', { title: 'K' });
        const file = await owner.create('ReplayFile', { title: 'x', folderId: folder });
        await owner.push();
        await (isMine ? other : mine).pull();
        const plain = await mine.create('ReplayFolder', { title: 'P' });
        await mine.push();
        await branch('before');
        await mine.update('ReplayFile', file, { title: 'x2' });
        await mine.fork('work');
        await mine.update('ReplayFile', file, { note: 'n2' });
        await mine.switchTo('main');
        await other.pull();
        await other.remove('ReplayFolder', folder);
        await other.push();
        expect(await mine.push()).toHaveLength(1);
        await mine.pull();
        await expectSteadyMain('before', 'work');
        for (const name of ['before', 'work']) expect(await rowsOn(name)).toEqual([`${plain} P - -`]);
      });

      /** 改了别人已经删掉的行再推送：没拉取就被拒，这一行跟着删掉；先拉取的，这一行留下、重新建到远端 */
      const pushEdit = async (folder: string, isPulled: boolean): Promise<void> => {
        await mine.update('ReplayFolder', folder, { note: 'n' });
        if (isPulled) await mine.pull();
        expect(await mine.push()).toEqual(isPulled ? [] : [`${folder} gone`]);
        await mine.pull();
        expect(await mine.rows()).toHaveLength(isPulled ? 1 : 0);
        await expectSteadyMain('before');
      };

      it.each([
        ['没拉取，改它被拒，照样删掉', false],
        ['先拉取，它留下', true]
      ])('远端没有这一行，日志里却是自己删掉的（别人用原来的 id 重建过）：%s', async (_result, isPulled) => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await branch('before');
        await mine.remove('ReplayFolder', folder);
        await mine.push();
        await other.create('ReplayFolder', { title: '重建' }, folder);
        await other.push();
        await mine.pull();
        await other.remove('ReplayFolder', folder);
        await other.push();
        await pushEdit(folder, isPulled);
      });

      it.each([
        ['没拉取，改它被拒，照样删掉', false],
        ['先拉取，它留下', true]
      ])('0.0.31 的库里删除被拒、没有补记，别人后来删掉了它：%s', async (_result, isPulled) => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await branch('before');
        await server.lock(folder);
        await mine.remove('ReplayFolder', folder);
        await mine.withoutPutBackLog(async () => expect(await mine.push()).toEqual([`${folder} denied`]));
        expect(await mine.rows()).toEqual([`${folder} K - -`]);
        await server.unlock(folder);
        await other.pull();
        await other.remove('ReplayFolder', folder);
        await other.push();
        await pushEdit(folder, isPulled);
      });

      it.each(INSIDE.flatMap(table => ['删掉', '挪走'].map(how => [table, how] as const)))(
        '里面的 %s 先被别人%s、本机拉取过，再改这个已经没有的文件夹：切得回来',
        async (table, how) => {
          await branch('before');
          const [folder, kept] = [
            await mine.create('ReplayFolder', { title: 'K' }),
            await mine.create('ReplayFolder', { title: 'G' })
          ];
          const row = await mine.create(table, { title: 'x', folderId: folder });
          await mine.push();
          await branch('work');
          await other.pull();
          if (how === '删掉') await other.remove(table, row);
          else await other.update(table, row, { folderId: kept });
          await other.push();
          await mine.pull();
          await other.remove('ReplayFolder', folder);
          await other.push();
          await mine.update('ReplayFolder', folder, { note: 'n' });
          expect(await mine.push()).toEqual([`${folder} gone`]);
          await expectSteadyMain('before', 'work');
          expect(await rowsOn('work')).toEqual(await serverRows(server));
          expect(await rowsOn('before')).toEqual([]);
        }
      );

      it.each(INSIDE)('里面的 %s 是别人建的、自己挪进来过，后来别人又挪走了：切得回来', async table => {
        const kept = await mine.create('ReplayFolder', { title: 'G' });
        await mine.push();
        await branch('before');
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await mine.push();
        await other.pull();
        const row = await other.create(table, { title: 'x', folderId: kept });
        await other.push();
        await mine.pull();
        await mine.update(table, row, { folderId: folder });
        await mine.push();
        await branch('work');
        await other.pull();
        await other.update(table, row, { folderId: kept });
        await other.push();
        await mine.pull();
        await other.remove('ReplayFolder', folder);
        await other.push();
        await mine.update('ReplayFolder', folder, { note: 'n' });
        expect(await mine.push()).toEqual([`${folder} gone`]);
        await expectSteadyMain('work');
        await expectSteadyMain('before', 'work');
        expect(await rowsOn('work')).toEqual(await serverRows(server));
      });

      it('往返期间用原来的 id 重建：重建的照常推上去，分支上也看得到', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
        await mine.push();
        await server.lock(file);
        await mine.remove('ReplayFile', file);
        await mine.remove('ReplayFolder', folder);
        const remote = await mine.remote();
        remote.beforeFind = async () => {
          remote.beforeFind = undefined;
          await server.unlock(file);
          await mine.create('ReplayFile', { title: '重建' }, file);
          await branch('work');
        };
        expect(await mine.push()).toEqual([`${file} denied`]);
        expect(await mine.push()).toEqual([]);
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual([`${file} 重建 - -`]);
      });
    });

    describe('`main` 上删掉子行、再删父行：子行的删除被拒，远端按外键把它带走了', () => {
      const setUp = async (): Promise<readonly [folder: string, file: string]> => {
        const folder = await mine.create('ReplayFolder', { title: 'F' });
        const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
        await mine.push();
        await branch('before');
        await mine.fork('work');
        await mine.update('ReplayFile', file, { title: 'w' });
        await mine.switchTo('main');
        await mine.remove('ReplayFile', file);
        await mine.remove('ReplayFolder', folder);
        await server.lock(file);
        return [folder, file];
      };

      it.each(['main', 'work'])('停在 %s 上推送：更早分出的分支上这两行都在，子分支改过的也在', async at => {
        const [folder, file] = await setUp();
        if (at === 'work') await mine.switchTo('work');
        expect(await mine.push()).toEqual([`${file} denied`]);
        const onWork = [`${folder} F - -`, `${file} w - ${folder}`].sort();
        if (at === 'work') expect(await mine.rows()).toEqual(onWork);
        await mine.switchTo(at === 'work' ? 'before' : 'work');
        await mine.switchTo('main');
        await expectSteadyMain('before', 'work');
        expect(await rowsOn('before')).toEqual([`${folder} F - -`, `${file} x - ${folder}`].sort());
        expect(await rowsOn('work')).toEqual(onWork);
      });

      it('删之前改过它、分支在两次之间分出：那条分支上也留着', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'F' });
        const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
        await mine.push();
        await mine.update('ReplayFile', file, { title: 'x2' });
        await branch('work');
        await mine.remove('ReplayFile', file);
        await mine.remove('ReplayFolder', folder);
        await server.lock(file);
        expect(await mine.push()).toEqual([`${file} denied`]);
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual([`${folder} F - -`, `${file} x2 - ${folder}`].sort());
      });
    });

    it('第一次被拒退不回去、只标记了，拉取之后改别的字段又被拒：两个字段都退，切回来也是', async () => {
      const home = await mine.create('ReplayFolder', { title: 'H' });
      const file = await mine.create('ReplayFile', { title: 'x', folderId: home });
      await mine.push();
      await branch('before');
      await other.pull();
      const fresh = await other.create('ReplayFolder', { title: 'P' });
      await other.update('ReplayFile', file, { folderId: fresh });
      await other.push();
      await server.lock(file);
      await mine.update('ReplayFile', file, { title: 'T1' });
      expect(await mine.push()).toEqual([`${file} denied`]);
      await mine.pull();
      expect(await mine.rows()).toContain(`${file} T1 - ${fresh}`);
      await mine.update('ReplayFile', file, { note: 'n1' });
      expect(await mine.push()).toEqual([`${file} denied`]);
      await expectSteadyMain('before');
    });

    describe('停在子分支上推送：`main` 上被拒的，切回 `main` 也是远端的样子', () => {
      it('分出子分支之前改的名、删的行、新建的行', async () => {
        const [renamed, removed] = [
          await mine.create('ReplayFolder', { title: 'A' }),
          await mine.create('ReplayFolder', { title: 'B' })
        ];
        await mine.push();
        await mine.update('ReplayFolder', renamed, { title: 'A2' });
        await mine.remove('ReplayFolder', removed);
        const fresh = await mine.create('ReplayFolder', { title: 'C' });
        await mine.fork('work');
        await mine.update('ReplayFolder', renamed, { note: 'w' });
        for (const id of [renamed, removed, fresh]) await server.lock(id);
        expect(await mine.push()).toHaveLength(3);
        const onWork = await mine.rows();
        await mine.switchTo('main');
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual(onWork);
      });

      it('分出子分支之后才在 `main` 上改的、新建的', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await branch('work');
        await mine.update('ReplayFolder', folder, { title: 'A2' });
        const fresh = await mine.create('ReplayFolder', { title: 'N' });
        await mine.switchTo('work');
        await mine.update('ReplayFolder', folder, { note: 'w' });
        for (const id of [folder, fresh]) await server.lock(id);
        expect(await mine.push()).toHaveLength(2);
        expect(await mine.rows()).toEqual([`${folder} A w -`]);
        await mine.switchTo('main');
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual([`${folder} A w -`]);
      });

      it('`main` 上要等下面那一行推完才删得掉的新文件夹：先留着，下一次一起结清', async () => {
        const home = await mine.create('ReplayFolder', { title: 'H' });
        const file = await mine.create('ReplayFile', { title: 'x', folderId: home });
        await mine.push();
        await branch('work');
        const fresh = await mine.create('ReplayFolder', { title: 'N' });
        await server.lock(fresh);
        await mine.update('ReplayFile', file, { folderId: fresh });
        await mine.switchTo('work');
        const remote = await mine.remote();
        let requests = 0;
        remote.beforeMerge = () => ((requests += 1) === 2 ? Promise.reject(new Error('断网')) : Promise.resolve());
        expect(await mine.tryPush()).toMatchObject({ failures: ['Error: 断网'] });
        expect(await mine.pendingCount(), '两条都还待推').toBe(2);
        remote.beforeMerge = undefined;
        expect(await mine.push()).toEqual([`${fresh} denied`, `${file} dependency`].sort());
        await mine.switchTo('main');
        await expectSteadyMain('work');
      });
    });

    it('几百行一起被拒、有几条子分支：每条都退对，日志查几次与行数、分支数无关', async () => {
      const titled = (prefix: string, count: number) =>
        Array.from({ length: count }, (_, index) => ({ title: `${prefix}${index}` }));
      const [single, ...folders] = await mine.createMany('ReplayFolder', titled('旧', 201));
      await mine.push();
      await mine.update('ReplayFolder', single, { note: '被拒' });
      await branch('b0');
      await server.lock(single);
      const forOne = await mine.logReadsDuring(async () => expect(await mine.push()).toHaveLength(1));

      await mine.updateMany('ReplayFolder', folders, { note: '被拒' });
      const fresh = await mine.createMany('ReplayFolder', titled('新', 100));
      for (const name of ['b1', 'b2', 'b3']) await branch(name);
      for (const id of [...folders, ...fresh]) await server.lock(id);
      const forMany = await mine.logReadsDuring(async () => expect(await mine.push()).toHaveLength(300));
      expect(forMany).toBe(forOne);
      await expectSteadyMain('b0', 'b1', 'b3');
      expect(await rowsOn('b2')).toEqual(await serverRows(server));
    });

    describe('没停在上面的子分支，继承了被拒的改动：一起退', () => {
      it('子分支自己没动过：切过去和 `main` 一样', async () => {
        const [renamed, removed] = [
          await mine.create('ReplayFolder', { title: 'A' }),
          await mine.create('ReplayFolder', { title: 'B' })
        ];
        await mine.push();
        await mine.update('ReplayFolder', renamed, { title: 'A2' });
        await mine.remove('ReplayFolder', removed);
        const fresh = await mine.create('ReplayFolder', { title: 'C' });
        await mine.fork('work');
        await mine.fork('leaf');
        await mine.switchTo('main');
        for (const id of [renamed, removed, fresh]) await server.lock(id);
        expect(await mine.push()).toHaveLength(3);
        await expectSteadyMain('work', 'leaf');
        for (const name of ['work', 'leaf']) expect(await rowsOn(name)).toEqual(await serverRows(server));
      });

      it('子分支写过的字段、新建的行不动，其余退掉；孙分支跟着子分支', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A', note: 'n' });
        await mine.push();
        await mine.update('ReplayFolder', folder, { title: 'A2', note: 'n2' });
        const fresh = await mine.create('ReplayFolder', { title: 'C' });
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { note: 'w' });
        const own = await mine.create('ReplayFolder', { title: 'W' });
        await mine.fork('leaf');
        await mine.switchTo('main');
        for (const id of [folder, fresh]) await server.lock(id);
        expect(await mine.push()).toHaveLength(2);
        await expectSteadyMain('work', 'leaf');
        for (const name of ['work', 'leaf']) {
          expect(await rowsOn(name)).toEqual([`${folder} A w -`, `${own} W - -`].sort());
        }
      });

      it('停在一条子分支上推送，另一条子分支也退', async () => {
        const folder = await mine.create('ReplayFolder', { title: 'A' });
        await mine.push();
        await mine.update('ReplayFolder', folder, { title: 'A2' });
        await branch('side');
        await mine.fork('work');
        await mine.update('ReplayFolder', folder, { note: 'w' });
        await server.lock(folder);
        expect(await mine.push()).toEqual([`${folder} denied`]);
        expect(await mine.rows()).toEqual([`${folder} A w -`]);
        expect(await rowsOn('side')).toEqual([`${folder} A - -`]);
        await mine.switchTo('main');
        await expectSteadyMain('side', 'work');
      });

      it.each(INSIDE)('子分支往被拒的新文件夹里放了东西（%s）：那条分支上整个留着', async table => {
        const home = await mine.create('ReplayFolder', { title: 'H' });
        const row = await mine.create(table, { title: 'x', folderId: home });
        await mine.push();
        const fresh = await mine.create('ReplayFolder', { title: 'N' });
        await mine.fork('work');
        await mine.update(table, row, { folderId: fresh });
        const onWork = await mine.rows();
        await mine.switchTo('main');
        await server.lock(fresh);
        expect(await mine.push()).toEqual([`${fresh} denied`]);
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual(onWork);
      });

      it('退回去要用的名字，子分支上已经给了新行：那条分支上不退，来回都切得动', async () => {
        const shelf = await mine.create('ReplayShelf', { title: '甲' });
        await mine.push();
        await mine.update('ReplayShelf', shelf, { title: '乙' });
        await mine.fork('work');
        const taken = await mine.create('ReplayShelf', { title: '甲' });
        await mine.switchTo('main');
        await server.lock(shelf);
        expect(await mine.push()).toEqual([`${shelf} denied`]);
        await expectSteadyMain('work');
        expect(await rowsOn('work')).toEqual([`${shelf} 乙 - -`, `${taken} 甲 - -`].sort());
      });
    });
  }
);
