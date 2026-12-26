/**
 * @fileoverview 推送被拒、本机当场退回远端的样子：看不见的不退，后来改的留着，退不回去的不动，推送都不会卡住。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite 各跑一遍。随便改一通的对照见
 * `rejected-alignment-random.spec.ts`，切换分支时的重放见 `rejected-replay.spec.ts`。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

describe.each(Object.entries(LOCAL_DATABASES))(
  '推送被拒，本机当场退回（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];
    let mine: Device;
    let other: Device;

    const open = async (name: string): Promise<Device> => {
      const device = await Device.open(name, server, local);
      devices.push(device);
      return device;
    };

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      mine = await open('甲');
      other = await open('乙');
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    /** 没有剩下待推的，再推一次也没有新的被拒 */
    const expectSettled = async (): Promise<void> => {
      expect(await mine.push()).toEqual([]);
      expect(await mine.pendingCount()).toBe(0);
    };

    /** 切到那条分支再切回来，业务表不变 */
    const expectSteady = async (home: string, away: string): Promise<void> => {
      const rows = await mine.rows();
      await mine.switchTo(away);
      await mine.switchTo(home);
      expect(await mine.rows()).toEqual(rows);
    };

    it('被拒的那条在分叉点之后：停在子分支上推送，子分支的行不变', async () => {
      const a = await mine.create('ReplayFolder', { title: '旧', note: 'n' });
      await mine.push();
      await mine.rx.versionManager.createBranch('feature');
      await mine.update('ReplayFolder', a, { title: '我' });
      await other.pull();
      await other.update('ReplayFolder', a, { title: '远' });
      await other.push();
      await mine.switchTo('feature');
      await server.lock(a);
      expect(await mine.push()).toEqual([`${a} denied`]);
      expect(await mine.rows()).toEqual([`${a} 旧 n -`]);
      await expectSettled();
      await expectSteady('feature', 'main');
      await mine.switchTo('main');
      await mine.pull();
      expect(await mine.rows()).toEqual([`${a} 远 n -`]);
    });

    it('分叉点前后各有一条被拒：子分支只退看得见的那一条', async () => {
      const a = await mine.create('ReplayFolder', { title: '旧', note: 'n' });
      await mine.push();
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: '我' });
      await mine.rx.versionManager.createBranch('feature');
      await mine.update('ReplayFolder', a, { note: '我' });
      await mine.switchTo('feature');
      expect(await mine.rows()).toEqual([`${a} 我 n -`]);
      expect(await mine.push()).toEqual([`${a} denied`]);
      expect(await mine.rows()).toEqual([`${a} 旧 n -`]);
      await expectSteady('feature', 'main');
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual(await serverRows(server));
    });

    it('被拒之后又在子分支上改过：改过的字段留着，其余退回远端的值，来回切换都不变', async () => {
      const a = await mine.create('ReplayFolder', { title: '旧', note: 'n' });
      await mine.push();
      await server.lock(a);
      await mine.update('ReplayFolder', a, { title: '我', note: '我' });
      await mine.fork('feature');
      await mine.update('ReplayFolder', a, { note: 'n2' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      expect(await mine.rows()).toEqual([`${a} 旧 n2 -`]);
      await expectSteady('feature', 'main');
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual(await serverRows(server));
    });

    it('远端的唯一值被子分支上另一行占着：那一行不退，推送照样结清', async () => {
      const a = await mine.create('ReplayShelf', { title: '甲', note: 'n' });
      await mine.push();
      await server.lock(a);
      await mine.update('ReplayShelf', a, { title: '乙' });
      await mine.fork('feature');
      const b = await mine.create('ReplayShelf', { title: '甲', note: 'n' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      const rows = [`${a} 乙 n -`, `${b} 甲 n -`].sort();
      expect(await mine.rows()).toEqual(rows);
      await expectSettled();
      await expectSteady('feature', 'main');
    });

    it('远端的唯一值被占着、占着它的那一行也被拒：一起退回', async () => {
      const [a, b] = [
        await mine.create('ReplayShelf', { title: '甲', note: 'n' }),
        await mine.create('ReplayShelf', { title: '乙', note: 'n' })
      ];
      await mine.push();
      await server.lock(a);
      await server.lock(b);
      await mine.update('ReplayShelf', a, { title: '丙' });
      await mine.update('ReplayShelf', b, { title: '甲' });
      await mine.update('ReplayShelf', a, { title: '乙' });
      await mine.fork('feature');
      // 让出再用上，日志切成两段推：`a` 被拒两次
      expect(new Set(await mine.push())).toEqual(new Set([`${a} denied`, `${b} denied`]));
      expect(await mine.rows()).toEqual([`${a} 甲 n -`, `${b} 乙 n -`].sort());
      await expectSettled();
    });

    it('远端的上级已经在子分支上删掉：那一行不退，推送照样结清', async () => {
      const [from, to] = [
        await mine.create('ReplayFolder', { title: 'H' }),
        await mine.create('ReplayFolder', { title: 'N' })
      ];
      const file = await mine.create('ReplayFile', { title: 'x', folderId: from });
      await mine.push();
      await server.lock(file);
      await mine.update('ReplayFile', file, { folderId: to });
      await mine.fork('feature');
      await mine.remove('ReplayFolder', from);
      expect(await mine.push()).toEqual([`${file} denied`]);
      expect(await mine.rows()).toEqual([`${to} N - -`, `${file} x - ${to}`].sort());
      await expectSettled();
      await expectSteady('feature', 'main');
    });

    it('远端的上级不在本机、也没有没推的改动：那一行不退，推送照样结清', async () => {
      const folder = await other.create('ReplayFolder', { title: 'K' });
      const file = await other.create('ReplayFile', { title: 'x', folderId: folder });
      await other.push();
      await mine.pull();
      await mine.remove('ReplayFile', file);
      await mine.dropQuietly('ReplayFolder', folder);
      await server.lock(file);
      expect(await mine.push()).toEqual([`${file} denied`]);
      expect(await mine.rows()).toEqual([]);
      await expectSettled();
    });

    it.each(['ReplayTask', 'ReplayFile'] as const)(
      '被拒的新建下面，子分支上还挂着自己的行（%s）：不删它，推送照样结清',
      async table => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        await server.lock(folder);
        await mine.fork('feature');
        const child = await mine.create(table, { title: 'x', folderId: folder });
        expect(await mine.push()).toEqual([`${folder} denied`]);
        expect(await mine.rows()).toEqual([`${folder} K - -`, `${child} x - ${folder}`].sort());
        await expectSettled();
        await expectSteady('feature', 'main');
      }
    );

    it('子分支把已有的行挪进了被拒的新建：里面的都在，切回 main 回到原处', async () => {
      const home = await mine.create('ReplayFolder', { title: 'H' });
      const file = await mine.create('ReplayFile', { title: 'x', folderId: home });
      await mine.push();
      const fresh = await mine.create('ReplayFolder', { title: 'N' });
      await server.lock(fresh);
      await mine.fork('feature');
      await mine.update('ReplayFile', file, { folderId: fresh });
      expect(await mine.push()).toEqual([`${fresh} denied`]);
      expect(await mine.rows()).toEqual([`${home} H - -`, `${fresh} N - -`, `${file} x - ${fresh}`].sort());
      await expectSettled();
      await expectSteady('feature', 'main');
      await mine.switchTo('main');
      await mine.pull();
      expect(await mine.rows()).toEqual([...(await serverRows(server)), `${fresh} N - -`].sort());
    });

    it('被拒的是建了又删、用原来的 id 重建，子分支改过重建后的它：只退到重建为止', async () => {
      const a = await mine.create('ReplayFolder', { title: '甲', note: '一' });
      await mine.update('ReplayFolder', a, { note: '二' });
      await mine.remove('ReplayFolder', a);
      await mine.create('ReplayFolder', { title: '乙', note: '三' }, a);
      await server.lock(a);
      await mine.fork('feature');
      await mine.update('ReplayFolder', a, { title: '丙' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      expect(await mine.rows()).toEqual([`${a} 丙 三 -`]);
      await expectSettled();
      await expectSteady('feature', 'main');
    });

    it('被拒的新建，子分支上也改过它、下面还挂着行：来回切换都不变，切回 main 就没有了', async () => {
      const folder = await mine.create('ReplayFolder', { title: 'K' });
      await server.lock(folder);
      await mine.fork('feature');
      await mine.update('ReplayFolder', folder, { note: 'n2' });
      const child = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      expect(await mine.push()).toEqual([`${folder} denied`]);
      expect(await mine.rows()).toEqual([`${folder} K n2 -`, `${child} x - ${folder}`].sort());
      await expectSettled();
      await expectSteady('feature', 'main');
      await mine.switchTo('main');
      expect(await mine.rows()).toEqual([]);
    });

    describe('子分支早就写过、也推上去了的', () => {
      /** 一行推过之后分出子分支，在子分支上改它、推上去，停回 `main` */
      const editedOnFeature = async (edit: (id: string) => Promise<void>): Promise<string> => {
        const a = await mine.create('ReplayShelf', { title: '历史', note: 'n' });
        await mine.push();
        await mine.fork('feature');
        await edit(a);
        await mine.push();
        await mine.switchTo('main');
        await server.lock(a);
        return a;
      };

      it('子分支删掉了它、又用上了它的名字，`main` 后来的改名被拒：不补回来，推送照样结清', async () => {
        let fresh = '';
        const a = await editedOnFeature(async id => {
          await mine.remove('ReplayShelf', id);
          fresh = await mine.create('ReplayShelf', { title: '历史', note: 'n' });
        });
        const other = await mine.create('ReplayShelf', { title: 'P', note: 'n' });
        await mine.update('ReplayShelf', a, { title: '旧' });
        await mine.switchTo('feature');
        const rows = [`${fresh} 历史 n -`];
        expect(await mine.rows()).toEqual(rows);
        expect(await mine.push()).toEqual([`${a} denied`]);
        expect(await mine.rows()).toEqual(rows);
        expect(await mine.acceptedChanges([other])).toEqual([`${other} INSERT`]);
        await expectSettled();
        await expectSteady('feature', 'main');
      });

      it.each(['改名', '删掉'])('子分支改过的字段不动（`main` 后来的%s被拒）', async edit => {
        const a = await editedOnFeature(id => mine.update('ReplayShelf', id, { title: 'F' }));
        if (edit === '改名') await mine.update('ReplayShelf', a, { title: 'M' });
        else await mine.remove('ReplayShelf', a);
        await mine.switchTo('feature');
        expect(await mine.push()).toEqual([`${a} denied`]);
        expect(await mine.rows()).toEqual([`${a} F n -`]);
        await expectSettled();
        await expectSteady('feature', 'main');
        await mine.switchTo('main');
        expect(await mine.rows()).toEqual(await serverRows(server));
      });

      it.each(['往返期间又改了别的字段', '读被拒的行时断网'])(
        '和被拒的一起推、第二次才结清（%s）：不动',
        async cause => {
          const a = await mine.create('ReplayFolder', { title: '旧', note: 'n' });
          await mine.push();
          await server.lock(a);
          await mine.update('ReplayFolder', a, { title: 'M' });
          await mine.fork('feature');
          await mine.update('ReplayFolder', a, { title: 'F' });
          const remote = await mine.remote();
          const isOffline = cause === '读被拒的行时断网';
          if (isOffline) remote.beforeFind = () => Promise.reject(new Error('断网'));
          else {
            remote.afterMerge = async () => {
              remote.afterMerge = undefined;
              await mine.update('ReplayFolder', a, { note: 'n2' });
            };
          }
          expect((await mine.tryPush()).failures).toHaveLength(isOffline ? 1 : 0);
          remote.beforeFind = undefined;
          expect(await mine.push()).toEqual([`${a} denied`]);
          expect(await mine.rows()).toEqual([`${a} F ${isOffline ? 'n' : 'n2'} -`]);
          await expectSettled();
          await expectSteady('feature', 'main');
        }
      );
    });

    it('`main` 上删掉的被拒，名字已被子分支的新行用上：不补回来，推送照样结清', async () => {
      const a = await mine.create('ReplayShelf', { title: '历史', note: 'n' });
      await mine.push();
      await server.lock(a);
      await mine.remove('ReplayShelf', a);
      await mine.fork('feature');
      const fresh = await mine.create('ReplayShelf', { title: '历史', note: 'n' });
      expect(await mine.push()).toEqual([`${a} denied`]);
      expect(await mine.rows()).toEqual([`${fresh} 历史 n -`]);
      await expectSettled();
      await expectSteady('feature', 'main');
    });

    it.each(['ReplayTask', 'ReplayFile'] as const)(
      '文件夹看不到了，改它的名字被拒，下面还挂着行（%s）：不删它，推送照样结清',
      async table => {
        const [folder, plain] = [
          await mine.create('ReplayFolder', { title: 'x' }),
          await mine.create('ReplayFolder', { title: 'p' })
        ];
        const child = await mine.create(table, { title: 't', folderId: folder });
        await mine.push();
        for (const id of [folder, child]) await server.hide(id);
        await mine.update('ReplayFolder', folder, { title: 'x2' });
        await mine.update('ReplayFolder', plain, { title: 'A' });
        expect(await mine.push()).toHaveLength(1);
        expect(await mine.rows()).toEqual([`${folder} x2 - -`, `${plain} A - -`, `${child} t - ${folder}`].sort());
        expect(await mine.acceptedChanges([plain])).toEqual([`${plain} INSERT`, `${plain} UPDATE`]);
        await expectSettled();
      }
    );

    it.each(['另一张表的请求失败', '往返期间才挪进来'])(
      '被拒的新建下面还有要推的（%s）：先不删，里面的都在',
      async cause => {
        const home = await mine.create('ReplayFolder', { title: 'H' });
        const child = await mine.create('ReplayFile', { title: 'x', folderId: home });
        await mine.push();
        const fresh = await mine.create('ReplayFolder', { title: 'N' });
        await server.lock(fresh);
        const remote = await mine.remote();
        const move = (): Promise<void> => mine.update('ReplayFile', child, { folderId: fresh });
        let requests = 0;
        if (cause === '往返期间才挪进来')
          remote.afterMerge = async () => void ((requests += 1) === 1 && (await move()));
        else {
          await move();
          remote.beforeMerge = () => ((requests += 1) === 2 ? Promise.reject(new Error('断网')) : Promise.resolve());
        }
        await mine.tryPush();
        remote.beforeMerge = remote.afterMerge = undefined;
        expect(await mine.rows()).toEqual([`${home} H - -`, `${fresh} N - -`, `${child} x - ${fresh}`].sort());
        expect(await mine.push()).toEqual([`${fresh} denied`, `${child} dependency`].sort());
        expect(await mine.rows()).toEqual([`${home} H - -`, `${child} x - ${home}`].sort());
        await expectSettled();
      }
    );

    it.each([false, true])(
      '文件不让删、文件夹删成了，远端按外键把文件也删了：两边都没有，来回切换不变（切到子分支再推 %s）',
      async away => {
        const folder = await mine.create('ReplayFolder', { title: 'K' });
        const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
        await mine.push();
        await mine.rx.versionManager.createBranch('feature');
        await server.lock(file);
        await mine.remove('ReplayFile', file);
        await mine.remove('ReplayFolder', folder);
        if (away) await mine.switchTo('feature');
        expect(await mine.push()).toEqual([`${file} denied`]);
        // 远端已经没有它了，再推一次就算删成
        expect(await mine.push()).toEqual([]);
        await expectSettled();
        if (!away) await mine.switchTo('feature');
        await expectSteady('feature', 'main');
        await mine.switchTo('main');
        expect(await mine.rows()).toEqual([]);
        expect(await serverRows(server)).toEqual([]);
      }
    );

    it('写回执的事务没有提交：被接受的照样记下，下一次不重发、不盖掉别人后来的值', async () => {
      const [from, to, plain] = [
        await mine.create('ReplayFolder', { title: 'H' }),
        await mine.create('ReplayFolder', { title: 'N' }),
        await mine.create('ReplayFolder', { title: 'p' })
      ];
      const file = await mine.create('ReplayFile', { title: 'x', folderId: from });
      await mine.push();
      await server.lock(file);
      await mine.update('ReplayFolder', plain, { title: 'A' });
      await mine.update('ReplayFile', file, { folderId: to });
      const remote = await mine.remote();
      remote.afterMerge = async () => {
        remote.afterMerge = undefined;
        await mine.failNextCommit();
      };
      expect((await mine.tryPush()).failures).toEqual(['Error: 没有提交']);
      expect(await mine.acceptedChanges([plain])).toEqual([`${plain} INSERT`, `${plain} UPDATE`]);
      await other.pull();
      await other.update('ReplayFolder', plain, { title: 'B' });
      await other.push();
      await mine.update('ReplayFolder', plain, { note: 'n' });
      await mine.push();
      expect(await serverRows(server)).toContain(`${plain} B n -`);
    });
  }
);
