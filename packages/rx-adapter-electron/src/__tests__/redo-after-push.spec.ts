/**
 * @fileoverview 推送越过了撤销掉的那次改动之后，再点重做。
 *
 * 重做沿用变更原来的编号，推送只挑水位线之后的：水位线越过了它，重做回来的改动就再也推不上去，也不算待推。这样的重做不许做，
 * 本机什么都不写，原因由 `redoBarrier$` 给出。做得成的，改动必须算待推，下一次推得上去。
 *
 * 撤销掉的改动会落在水位线后面，是因为可以按单条记录撤销：先改甲、再动乙，撤销甲，推送乙。
 */
import type { HistoryScopeAPI } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { NOTIFYING_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

const PASSED = { reason: 'passed_by_push' };

describe.each(Object.entries(NOTIFYING_DATABASES))(
  '推送越过之后重做（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    const tabs: Device[] = [];
    let dbName: string;
    let mine: Device;
    let a: string;
    let b: string;

    /** 同一个库的又一个标签页 */
    const openTab = async (): Promise<Device> => {
      const tab = await Device.open('甲', server, local, [], dbName);
      tabs.push(tab);
      return tab;
    };

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      dbName = `redo-after-push-${crypto.randomUUID()}`;
      mine = await openTab();
      a = await mine.create('ReplayFolder', { title: 'A' });
      b = await mine.create('ReplayFolder', { title: 'B' });
      await mine.push();
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of tabs.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    /** 一行的操作历史 */
    const historyOf = (id: string, tab = mine): HistoryScopeAPI =>
      tab.rx.versionManager.history({ type: 'entity', namespace: 'public', entity: 'ReplayFolder', entityId: id });

    /** 撤销这一行最后一次改动 */
    const undoLast = async (id: string, count: number, tab = mine): Promise<HistoryScopeAPI> => {
      const history = historyOf(id, tab);
      await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(count), 5000);
      await history.undo();
      expect(await firstValueFrom(history.redoCount$)).toBe(1);
      return history;
    };

    /** 改甲，做点别的，再只撤销甲的那一次 */
    const editThenUndo = async (between: () => Promise<unknown>, tab = mine): Promise<HistoryScopeAPI> => {
      await tab.update('ReplayFolder', a, { title: 'A2' });
      await between();
      return undoLast(a, 1, tab);
    };

    /** 建了又删：推送时互相抵消，没有东西可发，水位线照样前进 */
    const offset = async (): Promise<void> => {
      await mine.remove('ReplayFolder', await mine.create('ReplayFolder', { title: 'X' }));
    };

    const editOther = (): Promise<void> => mine.update('ReplayFolder', b, { title: 'B2' });

    /** 点了重做：本机什么都没写，也没有推不出去的改动 */
    const expectNothingRedone = async (history: HistoryScopeAPI, tab = mine): Promise<void> => {
      const rows = await tab.rows();
      await history.redo();
      expect(await tab.rows()).toEqual(rows);
      expect(await firstValueFrom(history.redoCount$)).toBe(0);
      expect(await tab.pendingCount()).toBe(0);
      expect(await tab.unanswered(['main', 'child'])).toEqual([]);
    };

    /** 重做不了，就自己把甲改成想要的值：算待推，推得上去 */
    const expectEditPushed = async (tab = mine): Promise<void> => {
      const accepted = await tab.acceptedChanges([a]);
      await tab.update('ReplayFolder', a, { title: 'A2' });
      expect(await tab.rows()).toContain(`${a} A2 - -`);
      expect(await tab.pendingCount()).toBe(1);
      expect(await tab.push()).toEqual([]);
      expect(await tab.acceptedChanges([a])).toEqual([...accepted, `${a} UPDATE`]);
      expect(await tab.pendingCount()).toBe(0);
    };

    /** 点了重做：做成了，算待推，推得上去 */
    const expectRedoneAndPushed = async (history: HistoryScopeAPI, id: string, pending: number): Promise<void> => {
      const accepted = await mine.acceptedChanges([id]);
      await history.redo();
      expect(await mine.pendingCount()).toBe(pending);
      expect(await mine.push()).toEqual([]);
      expect(await mine.acceptedChanges([id])).toHaveLength(accepted.length + 1);
      expect(await mine.pendingCount()).toBe(0);
    };

    describe.each(['main', 'child'])('在 %s 上', branch => {
      beforeEach(async () => {
        if (branch !== 'main') await mine.fork(branch);
      });

      it('推送的改动互相抵消：重做不了并给出原因，本机不写；自己再改推得上去', async () => {
        const history = await editThenUndo(offset);
        expect(await mine.push()).toEqual([]);
        await vi.waitFor(async () => expect(await firstValueFrom(history.redoBarrier$)).toEqual(PASSED), 5000);
        await expectNothingRedone(history);
        expect(await firstValueFrom(history.redoBarrier$)).toEqual(PASSED);
        await expectEditPushed();
      });

      it('请求已经发出、回执还没到：重做不了；自己再改推得上去', async () => {
        const history = await editThenUndo(editOther);
        const rows = await mine.rows();
        const remote = await mine.remote();
        const during: unknown[] = [];
        remote.afterMerge = async () => {
          remote.afterMerge = undefined;
          await history.redo();
          during.push(await mine.rows(), await firstValueFrom(history.redoBarrier$));
        };
        expect(await mine.push()).toEqual([]);
        expect(during).toEqual([rows, PASSED]);
        await expectNothingRedone(history);
        await expectEditPushed();
      });

      it('推送被拒、退回远端：没有可重做的；自己再改推得上去', async () => {
        const history = await editThenUndo(editOther);
        await server.lock(b);
        // 子分支的改动远端只记日志、不会拒绝
        expect(await mine.push()).toEqual(branch === 'main' ? [`${b} denied`] : []);
        await expectNothingRedone(history);
        expect(await firstValueFrom(history.redoBarrier$)).toBeNull();
        await expectEditPushed();
      });

      it('新建之后撤销，推送没有带上它：重做之后算待推，推得上去', async () => {
        const id = await mine.create('ReplayFolder', { title: 'N' });
        const history = await undoLast(id, 1);
        expect(await mine.push()).toEqual([]);
        await expectRedoneAndPushed(history, id, 1);
      });

      it.each([
        ['互相抵消', offset, false],
        ['被接受', editOther, false],
        ['被拒', editOther, true]
      ])('另一个标签页推送，%s：这边重做不了；自己再改推得上去', async (_kind, between, locked) => {
        const tab = await openTab();
        const history = await editThenUndo(between, tab);
        if (locked) await server.lock(b);
        await mine.push();
        await expectNothingRedone(history, tab);
        await expectEditPushed(tab);
      });
    });

    it('停在子分支上推送，祖先的改动被拒：没有可重做的', async () => {
      await editOther();
      await mine.fork('child');
      const history = await editThenUndo(offset);
      await server.lock(b);
      expect(await mine.push()).toEqual([`${b} denied`]);
      await expectNothingRedone(history);
      await expectEditPushed();
    });

    describe('推送读完文件、还没读文件夹时，重做「移走文件、删掉文件夹」', () => {
      it.each([
        ['一个事务里做的', 1],
        ['分两步做的', 2]
      ])('%s：重做不了并给出原因，文件在哪边都不丢；自己再做一次推得上去', async (_kind, steps) => {
        const file = await mine.create('ReplayFile', { title: 'F', folderId: a });
        const other = await mine.create('ReplayFile', { title: 'G' });
        await mine.push();
        const rows = [`${a} A - -`, `${b} B2 - -`, `${file} F - ${a}`, `${other} G2 - -`].sort();
        const emptyFolder = async (): Promise<void> => {
          if (steps === 1) return mine.emptyAndRemove(a, [file]);
          await mine.update('ReplayFile', file, { folderId: null });
          await mine.remove('ReplayFolder', a);
        };

        // 两张表各有一处不相干的改动等着推，编号都在撤销掉的那几条前面
        await mine.update('ReplayFile', other, { title: 'G2' });
        await editOther();
        await emptyFolder();
        const history = mine.rx.versionManager.history();
        await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(2 + steps), 5000);
        await history.undo(steps);
        expect(await mine.rows()).toEqual(rows);

        let during: unknown;
        await mine.beforePushReads('ReplayFolder', async () => {
          await history.redo(steps);
          during = await firstValueFrom(history.redoBarrier$);
        });
        expect(await mine.push()).toEqual([]);
        expect(await mine.push()).toEqual([]);
        expect(await mine.rows()).toEqual(rows);
        expect(await serverRows(server)).toEqual(rows);
        expect(during).toEqual(PASSED);

        await emptyFolder();
        expect(await mine.push()).toEqual([]);
        expect(await mine.rows()).toContain(`${file} F - -`);
        expect(await serverRows(server)).toEqual(await mine.rows());
      });

      it('这一轮没有东西可推：推送结束后重做恢复可用，两处一起推得上去', async () => {
        const file = await mine.create('ReplayFile', { title: 'F', folderId: a });
        await mine.push();
        await mine.emptyAndRemove(a, [file]);
        const history = mine.rx.versionManager.history();
        await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(1), 5000);
        await history.undo();
        const rows = await mine.rows();
        // 钩子没触发时这一条要红：下面几条断言在「途中根本没重做」时也成立
        let during: unknown;
        await mine.beforePushReads('ReplayFolder', async () => {
          await history.redo();
          during = await firstValueFrom(history.redoBarrier$);
        });
        expect(await mine.push()).toEqual([]);
        expect(during).toEqual(PASSED);
        expect(await mine.rows()).toEqual(rows);
        await vi.waitFor(async () => expect(await firstValueFrom(history.redoBarrier$)).toBeNull(), 5000);
        expect(await firstValueFrom(history.redoCount$)).toBe(1);
        await history.redo();
        expect(await mine.push()).toEqual([]);
        expect(await mine.rows()).toEqual([`${b} B - -`, `${file} F - -`].sort());
        expect(await serverRows(server)).toEqual(await mine.rows());
      });
    });

    it('推送失败、水位线没动：重做恢复可用，推得上去', async () => {
      const history = await editThenUndo(editOther);
      const remote = await mine.remote();
      remote.beforeMerge = async () => {
        remote.beforeMerge = undefined;
        await history.redo();
        throw new Error('断网');
      };
      expect((await mine.tryPush()).failures).toHaveLength(1);
      await vi.waitFor(async () => expect(await firstValueFrom(history.redoBarrier$)).toBeNull(), 5000);
      expect(await firstValueFrom(history.redoCount$)).toBe(1);
      await expectRedoneAndPushed(history, a, 2);
    });

    it('推送途中改了别的行，被拒的退回之后撤销它再重做：算待推，推得上去', async () => {
      await mine.update('ReplayFolder', a, { title: 'A2' });
      // 上一次推送清掉的撤销，要等这次改动的通知到了才重新可用；推送途中到的不算
      await vi.waitFor(async () => expect(await firstValueFrom(historyOf(a).undoCount$)).toBe(1), 5000);
      await server.lock(a);
      const remote = await mine.remote();
      remote.afterMerge = async () => {
        remote.afterMerge = undefined;
        await editOther();
      };
      expect(await mine.push()).toEqual([`${a} denied`]);
      await expectRedoneAndPushed(await undoLast(b, 1), b, 1);
    });

    it('同一行先被拒，另一个标签页推的：这边重做不了，切到更早的分支看不到重做的值', async () => {
      await mine.rx.versionManager.createBranch('before');
      const tab = await openTab();
      await tab.update('ReplayFolder', a, { title: 'A2' });
      await tab.update('ReplayFolder', a, { title: 'A3' });
      const history = await undoLast(a, 2, tab);
      await server.lock(a);
      expect(await mine.push()).toEqual([`${a} denied`]);
      await expectNothingRedone(history, tab);
      const rows = [`${a} A - -`, `${b} B - -`].sort();
      for (const branch of ['before', 'main']) {
        await tab.switchTo(branch);
        expect(await tab.rows()).toEqual(rows);
      }
      await server.unlock(a);
      await expectEditPushed(tab);
    });

    it.each(['本标签页', '另一个标签页'])(
      '被拒的是不相干的表，%s推的：之前撤销的一样重做不了，自己再改推得上去',
      async pusher => {
        const tab = pusher === '本标签页' ? mine : await openTab();
        const history = await editThenUndo(async () => {
          const shelf = await mine.create('ReplayShelf', { title: 'S' });
          await server.lock(shelf);
        }, tab);
        expect(await mine.push()).toEqual([expect.stringContaining('denied')]);
        await expectNothingRedone(history, tab);
        await expectEditPushed(tab);
      }
    );

    describe('另一个标签页正在推送时重做', () => {
      /** 重做在 `tab` 里点，推送的是 `mine`：做成了，这一次没带上它，之后仍算待推、推得上去 */
      const redoMidway = async (tab: Device, history: HistoryScopeAPI): Promise<void> => {
        const remote = await mine.remote();
        let redone = false;
        remote.afterMerge = async () => {
          remote.afterMerge = undefined;
          await history.redo();
          redone = true;
        };
        expect(await mine.push()).toEqual([]);
        expect(redone).toBe(true);
        expect(await tab.pendingCount()).toBeGreaterThan(0);
        expect(await tab.push()).toEqual([]);
        expect(await tab.pendingCount()).toBe(0);
        expect(await tab.rows()).toEqual(await serverRows(server));
      };

      it('改过的字段', async () => {
        const tab = await openTab();
        await redoMidway(tab, await editThenUndo(editOther, tab));
        expect(await serverRows(server)).toContain(`${a} A2 - -`);
      });

      it('新建的行', async () => {
        const tab = await openTab();
        const id = await tab.create('ReplayFolder', { title: 'N' });
        const history = await undoLast(id, 1, tab);
        await editOther();
        await redoMidway(tab, history);
        expect(await serverRows(server)).toContain(`${id} N - -`);
      });

      it('删掉的行', async () => {
        const tab = await openTab();
        await tab.remove('ReplayFolder', a);
        const history = await undoLast(a, 1, tab);
        await editOther();
        await redoMidway(tab, history);
        expect(await serverRows(server)).toEqual([`${b} B2 - -`]);
      });
    });

    // 已知限制：别的标签页在途的推送，撤销拦不住。补救办法与 collaboration/sync.md 写的一致
    describe('另一个标签页正在推送时撤销正在推的改动', () => {
      /** 撤销在 `tab` 里点，推送的是 `mine`：做成了，远端却收下了，两边对不上也不算待推 */
      const undoMidway = async (tab: Device, id: string): Promise<void> => {
        const history = historyOf(id, tab);
        await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(1), 5000);
        const remote = await mine.remote();
        remote.afterMerge = async () => {
          remote.afterMerge = undefined;
          await history.undo();
        };
        expect(await mine.push()).toEqual([]);
        await tab.pull();
        expect(await tab.pendingCount()).toBe(0);
        expect(await tab.rows()).not.toEqual(await serverRows(server));
      };

      /** 推送之后两边一致，远端正是这些行 */
      const expectPushed = async (tab: Device, rows: readonly string[]): Promise<void> => {
        expect(await tab.push()).toEqual([]);
        expect(await serverRows(server)).toEqual([...rows].sort());
        expect(await tab.rows()).toEqual(await serverRows(server));
      };

      it('改过的字段：换个值再改回来，推得上去', async () => {
        const tab = await openTab();
        await tab.update('ReplayFolder', a, { title: 'A2' });
        await undoMidway(tab, a);
        await tab.update('ReplayFolder', a, { title: 'A3' });
        await tab.update('ReplayFolder', a, { title: 'A' });
        await expectPushed(tab, [`${a} A - -`, `${b} B - -`]);
      });

      it('新建的行：用原来的 id 建回来推送，不想要再删', async () => {
        const tab = await openTab();
        const id = await tab.create('ReplayFolder', { title: 'N' });
        await undoMidway(tab, id);
        await tab.create('ReplayFolder', { title: 'N' }, id);
        await expectPushed(tab, [`${a} A - -`, `${b} B - -`, `${id} N - -`]);
        await tab.remove('ReplayFolder', id);
        await expectPushed(tab, [`${a} A - -`, `${b} B - -`]);
      });

      it('删掉的行：再删一次，要留着就用原来的 id 建回来', async () => {
        const tab = await openTab();
        await tab.remove('ReplayFolder', a);
        await undoMidway(tab, a);
        await tab.remove('ReplayFolder', a);
        await expectPushed(tab, [`${b} B - -`]);
        await tab.create('ReplayFolder', { title: 'A' }, a);
        await expectPushed(tab, [`${a} A - -`, `${b} B - -`]);
      });
    });

    describe.each(['main', 'child'])('在 %s 上，另一个标签页撤销了「移走文件、删掉文件夹」', branch => {
      let file: string;
      let other: string;

      beforeEach(async () => {
        file = await mine.create('ReplayFile', { title: 'F', folderId: a });
        other = await mine.create('ReplayFile', { title: 'G' });
        await mine.push();
      });

      const editOtherFile = (): Promise<void> => mine.update('ReplayFile', other, { title: 'G2' });

      /**
       * 在另一个标签页里移走文件、删掉文件夹，做点别的，再按行撤销这两步
       *
       * @returns 那个标签页，与把两步一起重做
       */
      const undoneInTab = async (after: () => Promise<unknown>) => {
        if (branch !== 'main') await mine.fork(branch);
        const tab = await openTab();
        await tab.update('ReplayFile', file, { folderId: null });
        await tab.remove('ReplayFolder', a);
        await after();
        const folderHistory = historyOf(a, tab);
        const fileHistory = tab.rx.versionManager.history({
          type: 'entity',
          namespace: 'public',
          entity: 'ReplayFile',
          entityId: file
        });
        for (const history of [folderHistory, fileHistory]) {
          await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBeGreaterThan(0), 5000);
          await history.undo();
        }
        const redo = vi.fn(async () => {
          await fileHistory.redo();
          await folderHistory.redo();
        });
        return { tab, redo };
      };

      /** 途中重做过了：下一次推送之后文件两边都在，移走与删除都有回执 */
      const expectBothKept = async (tab: Device, redo: () => Promise<void>): Promise<void> => {
        expect(redo).toHaveBeenCalledTimes(1);
        expect(await mine.push()).toEqual([]);
        expect(await tab.pendingCount()).toBe(0);
        expect(await tab.unanswered(['main', 'child'])).toEqual([]);
        expect(await tab.acceptedChanges([file, a])).toEqual(expect.arrayContaining([`${file} UPDATE`, `${a} DELETE`]));
        // 子分支的改动远端只记日志、不写业务表
        if (branch === 'main') {
          await mine.pull();
          expect(await serverRows(server)).toEqual(await tab.rows());
        }
        expect(await tab.rows()).toContain(`${file} F - -`);
        expect(await tab.rows()).not.toContain(`${a} A - -`);
      };

      /** 别的行只推一次 */
      const expectSentOnce = async (): Promise<void> => {
        expect(await mine.acceptedChanges([other])).toEqual([`${other} INSERT`, `${other} UPDATE`]);
      };

      it('推送读表途中重做', async () => {
        const { tab, redo } = await undoneInTab(editOtherFile);
        await mine.beforePushReads('ReplayFolder', redo);
        expect(await mine.push()).toEqual([]);
        await expectBothKept(tab, redo);
        await expectSentOnce();
      });

      it('远端往返途中重做：这一次没带上，仍算待推', async () => {
        const { tab, redo } = await undoneInTab(editOtherFile);
        const remote = await mine.remote();
        remote.afterMerge = async () => {
          remote.afterMerge = undefined;
          await redo();
        };
        expect(await mine.push()).toEqual([]);
        expect(await tab.pendingCount()).toBe(2);
        await expectBothKept(tab, redo);
        await expectSentOnce();
      });

      it('这张表整批互相抵消、什么都不发，读完之后重做', async () => {
        const { tab, redo } = await undoneInTab(async () => {
          await mine.remove('ReplayFile', await mine.create('ReplayFile', { title: 'X' }));
        });
        await mine.afterPushReads('ReplayFile', redo);
        expect(await mine.push()).toEqual([]);
        // 这张表的水位线没动，建了又删的那两条连同两步重做都还算待推，下一次推送一起结清
        expect(await tab.pendingCount()).toBe(4);
        await expectBothKept(tab, redo);
      });

      it('同一轮里还有别的行被拒', async () => {
        const { tab, redo } = await undoneInTab(async () => {
          await editOtherFile();
          await editOther();
          await server.lock(b);
        });
        const remote = await mine.remote();
        remote.afterMerge = async () => {
          remote.afterMerge = undefined;
          await redo();
        };
        // 子分支的改动远端只记日志、不会拒绝
        expect(await mine.push()).toEqual(branch === 'main' ? [`${b} denied`] : []);
        await expectBothKept(tab, redo);
        await expectSentOnce();
        expect(await tab.rows()).toContain(branch === 'main' ? `${b} B - -` : `${b} B2 - -`);
      });

      it('还有分叉之前没推送的改动：只推一次', async () => {
        await editOther();
        const { tab, redo } = await undoneInTab(editOtherFile);
        const remote = await mine.remote();
        remote.afterMerge = async () => {
          remote.afterMerge = undefined;
          await redo();
        };
        expect(await mine.push()).toEqual([]);
        await expectBothKept(tab, redo);
        await expectSentOnce();
        expect(await mine.acceptedChanges([b])).toEqual([`${b} INSERT`, `${b} UPDATE`]);
      });
    });

    it('刷新之后没有可重做的', async () => {
      await editThenUndo(offset);
      await mine.push();
      await mine.rx.disconnectAll();
      const reopened = await openTab();
      const history = historyOf(a, reopened);
      await expectNothingRedone(history, reopened);
      expect(await firstValueFrom(history.redoBarrier$)).toBeNull();
    });
  }
);
