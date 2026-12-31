/**
 * @fileoverview 启用了提交能力，推送被拒之后每条分支的工作树：HEAD 加上没提交的条目，就是切过去看到的数据。
 *
 * 没停在上面的分支也退回远端，只进变更日志、不动业务表；工作树里也要有这一步，不然切过去之后表和 HEAD 不一样，
 * `status()` 却说没有改动，`commit()` 还会把被拒的值存进去。
 */
import { uuid } from '@aiao/rx';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, TABLES } from './rejected-replay-fixture.js';

describe.each(Object.entries(LOCAL_DATABASES))(
  '推送被拒之后的工作树（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    let mine: Device;
    let kept: string;
    let removed: string;
    let added: string;

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      mine = await Device.open('甲', server, local, [aiaoRxPluginWorkingTree]);
      await mine.rx.workingTree.enable();
      kept = await mine.create('ReplayFolder', { title: 'K', note: 'old' });
      removed = await mine.create('ReplayFolder', { title: 'D' });
      await commit('原来的');
      expect(await mine.push()).toEqual([]);
      await mine.rx.versionManager.createBranch('before');
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      await mine.rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    const credentials = async () => {
      const { branchId, activationRevision, headRevision, workingTreeRevision } = await mine.rx.workingTree.status();
      return {
        expectedBranch: { branchId, activationRevision },
        expectedHeadRevision: headRevision,
        expectedWorkingTreeRevision: workingTreeRevision,
        authorId: '甲',
        operationId: uuid()
      };
    };
    const commit = async (message: string): Promise<void> => {
      expect(await mine.rx.workingTree.commit(message, await credentials())).toMatchObject({ ok: true });
    };
    const discard = async (): Promise<void> => {
      await mine.rx.workingTree.discard(await credentials());
    };
    /** 某个提交里的数据：恢复过去看一眼，再放弃 */
    const rowsAt = async (commitId: string): Promise<string[]> => {
      expect(await mine.rx.workingTree.restore({ commitId }, await credentials())).toMatchObject({ ok: true });
      const rows = await mine.rows();
      await discard();
      return rows;
    };
    const head = async (): Promise<string> => (await mine.rx.workingTree.listCommits()).headCommitId!;

    /** 没提交的条目：`行 操作 来源 标题 备注`；计数与条目一致 */
    const entries = async (): Promise<string[]> => {
      const { entries: found } = await mine.rx.workingTree.diff();
      expect(await mine.rx.workingTree.status()).toMatchObject({
        clean: found.length === 0,
        entryCount: found.length
      });
      return found
        .map(({ entityId, operation, origin, patch }) =>
          [entityId, operation, origin, patch?.['title'] ?? '-', patch?.['note'] ?? '-'].join(' ')
        )
        .sort();
    };

    /** 改一行、删一行、建一行，都会被拒 */
    const edit = async (): Promise<void> => {
      await mine.update('ReplayFolder', kept, { title: 'K2', note: 'refused' });
      await mine.remove('ReplayFolder', removed);
      added = await mine.create('ReplayFolder', { title: 'N' });
    };
    const pushRefused = async (): Promise<void> => {
      for (const id of [kept, removed, added]) await server.lock(id);
      expect(await mine.push()).toHaveLength(3);
      expect(await mine.rows()).toEqual(await serverRows(server));
    };
    const switchThrough = async (route: readonly string[]): Promise<void> => {
      for (const name of route) await mine.switchTo(name);
    };

    describe.each([
      ['直接切过去', ['work']],
      ['绕一条更早的分支', ['before', 'work']]
    ])('%s', (_route, route) => {
      it('被拒的已经提交过：子分支上也是没提交的远端改动，放弃就回到 HEAD，提交就与表一致', async () => {
        await edit();
        const committed = await mine.rows();
        await commit('被拒的');
        await mine.rx.versionManager.createBranch('work');
        await pushRefused();
        const onMain = await entries();
        expect(onMain).toEqual(
          [
            `${kept} update remote_sync K old`,
            `${removed} insert remote_sync D -`,
            `${added} delete remote_sync - -`
          ].sort()
        );
        const refusedCommit = await head();
        await switchThrough(route);
        const rows = await mine.rows();
        expect(rows).toEqual(await serverRows(server));
        expect(await entries()).toEqual(onMain);
        await commit('退回的');
        expect(await entries()).toEqual([]);
        expect(await rowsAt(refusedCommit)).toEqual(committed);
        expect(await mine.rows()).toEqual(rows);
        await mine.switchTo('main');
        expect(await entries()).toEqual(onMain);
        await mine.switchTo('work');
        expect(await entries()).toEqual([]);
      });

      it('子分支带着没提交的一起分出去：条目跟着退，提交里没有被拒的值', async () => {
        await edit();
        await mine.rx.versionManager.createBranch('work');
        const before = await head();
        await pushRefused();
        const onMain = await entries();
        await switchThrough(route);
        expect(await mine.rows()).toEqual(await serverRows(server));
        expect(await entries()).toEqual(onMain);
        await commit('退回的');
        expect(await entries()).toEqual([]);
        expect(await rowsAt(before)).toEqual(await serverRows(server));
        expect(await mine.rows()).toEqual(await serverRows(server));
        await expect.poll(() => mine.pendingCount()).toBe(0);
      });

      it('放弃子分支上的条目：回到 HEAD，别的分支不动', async () => {
        await edit();
        const committed = await mine.rows();
        await commit('被拒的');
        await mine.rx.versionManager.createBranch('work');
        await pushRefused();
        const onMain = await entries();
        await switchThrough(route);
        await discard();
        expect(await mine.rows()).toEqual(committed);
        expect(await entries()).toEqual([]);
        await mine.switchTo('main');
        expect(await entries()).toEqual(onMain);
        expect(await mine.rows()).toEqual(await serverRows(server));
      });
    });

    it('子分支自己改过的字段留着：条目里也留着，其余的退', async () => {
      await mine.update('ReplayFolder', kept, { title: 'K2', note: 'refused' });
      await commit('被拒的');
      await mine.fork('work');
      await mine.update('ReplayFolder', kept, { note: '子分支' });
      await mine.switchTo('main');
      await server.lock(kept);
      expect(await mine.push()).toEqual([`${kept} denied`]);
      await mine.switchTo('work');
      expect(await mine.rows()).toEqual([`${kept} K 子分支 -`, `${removed} D - -`].sort());
      expect(await entries()).toEqual([`${kept} update remote_sync K 子分支`]);
    });
  }
);
