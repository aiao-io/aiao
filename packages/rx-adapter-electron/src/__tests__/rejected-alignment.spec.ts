/**
 * @fileoverview 推送被拒、本机当场退回远端的样子：看不见的不退，子分支自己改的留着，退不回去的不动，推送都不会卡住。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库；本地库 SQLite 与 PGlite 各跑一遍。随便改一通的对照见
 * `rejected-alignment-random.spec.ts`，之后切换与合并分支见 `rejected-replay.spec.ts`。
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
      await expectSettled();
      await expectSteady('feature', 'main');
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
      await expectSettled();
      await expectSteady('feature', 'main');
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
      expect(await mine.rows()).toEqual(await serverRows(server));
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

    it('被拒的新建，子分支上也改过它、下面还挂着行：子分支上留着，`main` 上删掉，来回切换都不变', async () => {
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
        await expectSettled();
        if (!away) await mine.switchTo('feature');
        await expectSteady('feature', 'main');
        await mine.switchTo('main');
        expect(await mine.rows()).toEqual([]);
        expect(await serverRows(server)).toEqual([]);
      }
    );

    describe('同一行被拒几条，或者别的分支也改过它', () => {
      it.each(['main', 'work'])(
        '子分支的改动夹在两条被拒的之间，远端没有这一行：子分支上留着，`main` 上删掉（停在 %s 上推送）',
        async at => {
          const a = await mine.create('ReplayFolder', { title: 'X' });
          await server.lock(a);
          await mine.fork('work');
          await mine.update('ReplayFolder', a, { note: 'n2' });
          await mine.switchTo('main');
          await mine.update('ReplayFolder', a, { title: 'X2' });
          await mine.switchTo(at);
          expect(await mine.push()).toEqual([`${a} denied`]);
          await expectSettled();
          for (const branch of ['main', 'work', 'main', 'work']) {
            await mine.switchTo(branch);
            expect(await mine.rows(), branch).toEqual(branch === 'main' ? [] : [`${a} X n2 -`]);
          }
        }
      );

      it('停在 `main` 上推送、子分支接着改过：整行退回，子分支改的切过去还在', async () => {
        const a = await mine.create('ReplayFolder', { title: '旧', note: 'n' });
        await mine.push();
        await mine.update('ReplayFolder', a, { title: '我' });
        await mine.fork('work');
        await mine.update('ReplayFolder', a, { note: 'n2' });
        await mine.switchTo('main');
        await server.lock(a);
        expect(await mine.push()).toEqual([`${a} denied`]);
        expect(await mine.rows()).toEqual(await serverRows(server));
        await mine.switchTo('work');
        expect(await mine.rows()).toEqual([`${a} 旧 n2 -`]);
        await expectSettled();
      });

      it('别人先删掉了它要挪进的文件夹、本机先拉取：文件夹留下，两条分支上的改动都推得上去', async () => {
        const [home, away] = [
          await mine.create('ReplayFolder', { title: 'H' }),
          await mine.create('ReplayFolder', { title: 'K' })
        ];
        const file = await mine.create('ReplayFile', { title: 'x', folderId: home });
        await mine.push();
        await mine.update('ReplayFile', file, { folderId: away });
        await mine.fork('work');
        await mine.update('ReplayFile', file, { note: 'n2' });
        await other.pull();
        await other.remove('ReplayFolder', away);
        await other.push();
        await mine.pull();
        const rows = [`${home} H - -`, `${away} K - -`, `${file} x n2 ${away}`].sort();
        expect(await mine.rows()).toEqual(rows);
        expect(await mine.push()).toEqual([]);
        expect(await mine.rows()).toEqual(rows);
        await expectSettled();
        await mine.switchTo('main');
        expect(await mine.rows()).toEqual(await serverRows(server));
      });
    });

    describe('下面挂着建了又删、互相抵消过的行：第一次推送就结清，不再重发', () => {
      it.each([
        ['ReplayFile', '本机'],
        ['ReplayTask', '本机'],
        ['ReplayFile', '别的设备']
      ] as const)('%s，由%s用原来的 id 再建', async (table, by) => {
        const folder = await mine.create('ReplayFolder', { title: 'P' });
        await mine.push();
        const child = await mine.create(table, { title: 'x', folderId: folder });
        await mine.remove(table, child);
        expect(await mine.push()).toEqual([]);
        const device = by === '本机' ? mine : other;
        if (device === other) await other.pull();
        await device.create(table, { title: 'x', folderId: folder }, child);
        await device.push();
        if (device === other) await mine.pull();
        expect(await mine.rows()).toContain(`${child} x - ${folder}`);
        await server.hide(folder);
        await mine.update('ReplayFolder', folder, { title: 'P2' });
        expect(await mine.push()).toHaveLength(1);
        await expectSettled();
        expect(await mine.rows()).toEqual([`${folder} P2 - -`, `${child} x - ${folder}`].sort());
      });
    });

    it.each(['ReplayFile', 'ReplayTask'] as const)(
      '`main` 上改过名、子分支挪进了被拒的新文件夹（%s）：两行都留着，推送照样结清',
      async table => {
        const [gone, home] = [
          await mine.create('ReplayFolder', { title: 'K' }),
          await mine.create('ReplayFolder', { title: 'H' })
        ];
        const row = await mine.create(table, { title: 'x', folderId: home });
        await mine.push();
        await other.pull();
        await other.remove('ReplayFolder', gone);
        await other.push();
        const fresh = await mine.create('ReplayFolder', { title: 'N' });
        await server.lock(fresh);
        await server.lock(row);
        await mine.update(table, row, { title: 'x2' });
        await mine.fork('work');
        await mine.update(table, row, { folderId: fresh });
        expect(await mine.push()).toEqual([`${fresh} denied`, `${row} denied`].sort());
        expect(await mine.rows()).toEqual(expect.arrayContaining([`${fresh} N - -`, `${row} x - ${fresh}`]));
        await expectSettled();
      }
    );

    it.each(['ReplayFile', 'ReplayTask'] as const)(
      '看不到的文件夹改了名，里面的行挪走也被拒（%s）：它留在挪去的地方，推送照样结清',
      async table => {
        const [folder, away] = [
          await mine.create('ReplayFolder', { title: 'P' }),
          await mine.create('ReplayFolder', { title: 'Q' })
        ];
        const row = await mine.create(table, { title: 'x', folderId: folder });
        await mine.push();
        await server.hide(folder);
        await server.lock(row);
        await mine.update('ReplayFolder', folder, { title: 'P2' });
        await mine.update(table, row, { folderId: away });
        expect(await mine.push()).toHaveLength(2);
        expect(await mine.rows()).toEqual([`${away} Q - -`, `${row} x - ${away}`].sort());
        await expectSettled();
      }
    );

    it('不在文件夹里的也不能重名：远端的名字被子分支的新行占着，那一行不退，推送照样结清', async () => {
      const card = await mine.create('ReplayCard', { title: '照片' });
      await mine.push();
      await server.lock(card);
      await mine.update('ReplayCard', card, { title: '旧照片' });
      await mine.fork('work');
      const fresh = await mine.create('ReplayCard', { title: '照片' });
      expect(await mine.push()).toEqual([`${card} denied`]);
      expect(await mine.rows()).toEqual([`${card} 旧照片 - -`, `${fresh} 照片 - -`].sort());
      await expectSettled();
    });

    it('界面上改了还没保存的不算：下面还挂着行的文件夹不删，占着的唯一值照样算占着', async () => {
      const [folder, shelf] = [
        await mine.create('ReplayFolder', { title: 'P' }),
        await mine.create('ReplayShelf', { title: '甲' })
      ];
      const file = await mine.create('ReplayFile', { title: 'x', folderId: folder });
      await mine.push();
      await server.hide(folder);
      await server.lock(shelf);
      await mine.update('ReplayFolder', folder, { title: 'P2' });
      await mine.update('ReplayShelf', shelf, { title: '乙' });
      await mine.fork('work');
      const fresh = await mine.create('ReplayShelf', { title: '甲' });
      await mine.editUnsaved('ReplayFile', file, { folderId: null });
      await mine.editUnsaved('ReplayShelf', fresh, { title: '正在输入' });
      expect(await mine.push()).toHaveLength(2);
      expect(await mine.rows()).toEqual(
        [`${folder} P2 - -`, `${file} x - ${folder}`, `${shelf} 乙 - -`, `${fresh} 甲 - -`].sort()
      );
      await expectSettled();
    });

    it('子分支更早的改动排在 `main` 推过的前面：一起推上去，被拒的第一次推送就结清', async () => {
      const [shelf, extra] = [
        await mine.create('ReplayShelf', { title: '甲' }),
        await mine.create('ReplayShelf', { title: '乙' })
      ];
      await mine.push();
      await mine.fork('work');
      await mine.remove('ReplayShelf', shelf);
      await mine.switchTo('main');
      await mine.update('ReplayShelf', extra, { note: 'v2' });
      expect(await mine.push()).toEqual([]);
      await server.lock(shelf);
      await mine.update('ReplayShelf', shelf, { note: 'v3' });
      await mine.switchTo('work');
      expect(await mine.push()).toEqual([`${shelf} denied`]);
      expect(await mine.acceptedChanges([shelf])).toEqual([`${shelf} INSERT`, `${shelf} DELETE`]);
      expect(await mine.push()).toEqual([]);
    });

    describe('写在文档里的限制', () => {
      it('远端的上级别人刚建、本机还没拉取：被拒的值留在本机；先拉取再推送就一致', async () => {
        const home = await mine.create('ReplayFolder', { title: 'H' });
        const [late, early] = [
          await mine.create('ReplayFile', { title: 'x', folderId: home }),
          await mine.create('ReplayFile', { title: 'y', folderId: home })
        ];
        await mine.push();
        await other.pull();
        const theirs = await other.create('ReplayFolder', { title: 'M' });
        for (const id of [late, early]) await other.update('ReplayFile', id, { folderId: theirs });
        await other.push();
        await server.lock(late);
        await server.lock(early);
        await mine.update('ReplayFile', late, { title: 'x2' });
        expect(await mine.push()).toEqual([`${late} denied`]);
        await mine.pull();
        expect(await mine.rows()).toContain(`${late} x2 - ${theirs}`);
        await mine.update('ReplayFile', early, { title: 'y2' });
        expect(await mine.push()).toEqual([`${early} denied`]);
        expect(await mine.rows()).toContain(`${early} y - ${theirs}`);
      });

      it('远端的名字与子分支上另一行只差大小写：推不完，给那一行改个名就推得完', async () => {
        const card = await mine.create('ReplayCard', { title: 'Photos' });
        await mine.push();
        await server.lock(card);
        await mine.update('ReplayCard', card, { title: 'old' });
        await mine.fork('work');
        const fresh = await mine.create('ReplayCard', { title: 'photos' });
        const rows = await mine.rows();
        for (let attempt = 0; attempt < 2; attempt++) expect((await mine.tryPush()).failures).toHaveLength(1);
        expect(await mine.rows()).toEqual(rows);
        await mine.update('ReplayCard', fresh, { title: 'new' });
        expect(await mine.push()).toEqual([`${card} denied`]);
        expect(await mine.rows()).toEqual([`${card} Photos - -`, `${fresh} new - -`].sort());
        await expectSettled();
      });

      it('几个字段一起受约束、子分支又改过其中一个：在子分支上推不完，切回 `main` 推得完', async () => {
        const span = await mine.create('ReplaySpan', { title: '5', note: '8' });
        await mine.push();
        await server.lock(span);
        await mine.update('ReplaySpan', span, { title: '1', note: '3' });
        await mine.fork('work');
        await mine.update('ReplaySpan', span, { note: '4' });
        for (let attempt = 0; attempt < 2; attempt++) expect((await mine.tryPush()).failures).toHaveLength(1);
        expect(await mine.rows()).toEqual([`${span} 1 4 -`]);
        await mine.switchTo('main');
        expect(await mine.push()).toEqual([`${span} denied`]);
        expect(await mine.rows()).toEqual([`${span} 5 8 -`]);
        await expectSettled();
      });
    });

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
