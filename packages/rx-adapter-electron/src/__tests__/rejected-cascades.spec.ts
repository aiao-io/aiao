/**
 * @fileoverview 远端拒绝改号、退回时数据库顺手改到的下级：退回清单与变更日志要和业务表一致。
 *
 * @remarks
 * 远端是装了真实参考 SQL 的 PGlite 库，本地库 SQLite 与 PGlite 各一种，见 `reference-server-fixture.ts`。
 */
import type { EntityType } from '@aiao/rx';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import {
  type Device,
  expectReplayable,
  openDevice,
  Parcel,
  Place,
  serverRows as rowsOnServer,
  serverTablesOf,
  Slip,
  Tag
} from './rejected-cascades-fixture.js';

const CLASSES = [Place, Parcel, Tag, Slip] as unknown as EntityType[];

const serverRows = (server: ReferenceServer): Promise<string[]> => rowsOnServer(server, CLASSES);

describe.each(Object.entries(LOCAL_DATABASES))(
  '改号被拒，退回时数据库顺手改到的下级（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(serverTablesOf(CLASSES));
    const devices: Device[] = [];
    const device = async () => {
      const opened = await openDevice(server, local, CLASSES);
      devices.push(opened);
      return opened;
    };
    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    /** 一个推上去过、改号会被拒的货位 */
    const lockedPlace = async () => {
      const d = await device();
      const place = await d.create('Place', { label: '货位', slot: 'a' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      await server.lock(place);
      return { d, place };
    };

    it('推送途中挂上来的下级，连同它下面的：切走再切得回来', async () => {
      const { d, place } = await lockedPlace();
      await d.update('Place', place, { slot: 'z' });
      const remote = await d.remote();
      remote.beforeMerge = async () => {
        remote.beforeMerge = undefined;
        const parcel = { label: '途中', slot: 'z' };
        await d.create('Parcel', parcel);
        await d.create('Tag', parcel);
        await d.create('Slip', { label: '清空', slot: 'z' });
      };
      await d.push();

      await expectReplayable(d, 'before');
      await d.push();
      await expectReplayable(d, 'before');
    });

    it('别的分支上挂在被拒号下面的下级：切过去不撞外键', async () => {
      const { d, place } = await lockedPlace();
      await d.update('Place', place, { slot: 'z' });
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      const parcel = await d.create('Parcel', { label: '分支上', slot: 'z' });
      const tag = await d.create('Tag', { label: '分支上', slot: 'z' });
      await d.switchTo('main');
      await d.push();

      await d.switchTo('feature');
      expect((await d.rows()).filter(row => row.includes('分支上'))).toEqual([
        `Parcel ${parcel} 分支上 a`,
        `Tag ${tag} 分支上 a`
      ]);
    });

    /** 改号会被拒的货位，下面有一个跟着它一起被拒的新包裹；子分支改过这个包裹 */
    const rejectedParcel = async () => {
      const { d, place } = await lockedPlace();
      await d.update('Place', place, { slot: 'z' });
      const parcel = await d.create('Parcel', { label: '新包裹', slot: 'z' });
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      await d.update('Parcel', parcel, { label: '改过' });
      await d.switchTo('main');
      await d.push();
      expect(await d.rows()).toEqual(await serverRows(server));
      return { d, parcel };
    };

    it('一起被拒、已经退掉的新下级：去一次留着它的子分支再回来，主分支上没有它', async () => {
      const { d } = await rejectedParcel();

      await expectReplayable(d, 'feature');
    });

    it('一起被拒的新下级，子分支改过它：合并回来时跟着退回原号的上级', async () => {
      const { d, parcel } = await rejectedParcel();

      expect(await d.rx.versionManager.mergeBranch('feature')).toMatchObject({ merged: 1 });
      expect((await d.rows()).filter(row => row.startsWith('Parcel'))).toEqual([`Parcel ${parcel} 改过 a`]);
    });

    it('接力改号被拒：远端收下了的下级留在原号上，不跟着旧上级走', async () => {
      const d = await device();
      const first = await d.create('Place', { label: '一', slot: 'a' });
      const second = await d.create('Place', { label: '二', slot: 'b' });
      await d.create('Parcel', { label: 'p', slot: 'a' });
      const q = await d.create('Parcel', { label: 'q', slot: 'b' });
      await d.create('Tag', { label: 'q', slot: 'b' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      await server.lock(first);
      await server.lock(second);
      await d.update('Place', first, { slot: 'c' });
      await d.update('Place', second, { slot: 'a' });
      await d.push();

      expect((await d.rows()).filter(row => row.includes(q))).toEqual([`Parcel ${q} q a`]);
      expect(await d.rows()).toEqual(await serverRows(server));
      await expectReplayable(d, 'before');
    });

    it('接力改号被拒、别的分支上又挂了下级：跟着它原来的上级走', async () => {
      const d = await device();
      const first = await d.create('Place', { label: '一', slot: 'a' });
      const second = await d.create('Place', { label: '二', slot: 'b' });
      await d.push();
      await server.lock(first);
      await server.lock(second);
      await d.update('Place', first, { slot: 'c' });
      await d.update('Place', second, { slot: 'a' });
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      const parcel = await d.create('Parcel', { label: '分支上', slot: 'a' });
      await d.switchTo('main');
      await d.push();

      await d.switchTo('feature');
      expect((await d.rows()).filter(row => row.includes(parcel))).toEqual([`Parcel ${parcel} 分支上 b`]);
    });

    /** 经临时值互换两个货位号，下面各挂一个包裹与标签；推上去过，两个货位的改动会被拒 */
    const swappedPlaces = async (lockChildren = false) => {
      const d = await device();
      const first = await d.create('Place', { label: '一', slot: 'a' });
      const second = await d.create('Place', { label: '二', slot: 'b' });
      const p = await d.create('Parcel', { label: 'p', slot: 'a' });
      const q = await d.create('Parcel', { label: 'q', slot: 'b' });
      const tag = await d.create('Tag', { label: 'q', slot: 'b' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      const pushed = await d.rows();
      for (const id of [first, second, ...(lockChildren ? [p, q, tag] : [])]) await server.lock(id);
      await d.update('Place', first, { slot: 'tmp' });
      await d.update('Place', second, { slot: 'a' });
      await d.update('Place', first, { slot: 'b' });
      return { d, p, q, tag, pushed };
    };

    it('互换货位号被拒、下级被收下了：本机与远端一致', async () => {
      const { d } = await swappedPlaces();
      await d.push();

      expect(await d.rows()).toEqual(await serverRows(server));
      await expectReplayable(d, 'before');
    });

    it('互换货位号被拒、下级一起被拒：退回推送前的样子', async () => {
      const { d, pushed } = await swappedPlaces(true);
      await d.push();

      expect(await d.rows()).toEqual(pushed);
      expect(await serverRows(server)).toEqual(pushed);
      await expectReplayable(d, 'before');
    });

    it('互换货位号被拒、途中又挂上来一个下级：跟着它原来的上级走', async () => {
      const { d } = await swappedPlaces();
      const remote = await d.remote();
      let parcel = '';
      remote.beforeMerge = async () => {
        remote.beforeMerge = undefined;
        parcel = await d.create('Parcel', { label: '途中', slot: 'a' });
      };
      await d.push();

      expect((await d.rows()).filter(row => row.includes(parcel))).toEqual([`Parcel ${parcel} 途中 b`]);
      await expectReplayable(d, 'before');
    });

    it('互换货位号被拒、别的分支上又挂了下级：切过去对得上', async () => {
      const { d } = await swappedPlaces();
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      const parcel = await d.create('Parcel', { label: '分支上', slot: 'a' });
      await d.switchTo('main');
      await d.push();

      await d.switchTo('feature');
      expect((await d.rows()).filter(row => row.includes(parcel))).toEqual([`Parcel ${parcel} 分支上 b`]);
      await d.switchTo('main');
      expect(await d.rows()).toEqual(await serverRows(server));
    });
  }
);
