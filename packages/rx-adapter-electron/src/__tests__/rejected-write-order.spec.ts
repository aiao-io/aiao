/**
 * @fileoverview 几行一起退回时写入的先后：下级刚写好的外键，不能又被还没改号的上级带走；拦着上级改号的下级要先让开。
 *
 * @remarks
 * 先后由适配器排，见 `rejected-cascades-fixture.ts` 的表。
 */
import type { EntityType } from '@aiao/rx';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import {
  Bolt,
  type Device,
  expectReplayable,
  openDevice,
  Parcel,
  Place,
  serverRows,
  serverTablesOf
} from './rejected-cascades-fixture.js';

const CLASSES = [Place, Parcel, Bolt] as unknown as EntityType[];

describe.each(Object.entries(LOCAL_DATABASES))(
  '几行一起被拒，退回时写入的先后（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(serverTablesOf(CLASSES));
    const devices: Device[] = [];
    const device = async () => {
      const opened = await openDevice(server, local, CLASSES);
      devices.push(opened);
      return opened;
    };
    /** 推送之后与远端一致，来回切分支也不变 */
    const expectSettled = async (d: Device) => {
      expect(await d.rows()).toEqual(await serverRows(server, CLASSES));
      expect(await d.pending()).toEqual({});
      await expectReplayable(d, 'before');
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

    it('接力改号与删下级一起被拒：下级补回原来的上级', async () => {
      const d = await device();
      const first = await d.create('Place', { label: '一', slot: 'a' });
      const second = await d.create('Place', { label: '二', slot: 'b' });
      const parcel = await d.create('Parcel', { label: 'p', slot: 'a' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      for (const id of [first, second, parcel]) await server.lock(id);
      await d.remove('Parcel', parcel);
      await d.update('Place', first, { slot: 'c' });
      await d.update('Place', second, { slot: 'a' });
      await d.push();

      await expectSettled(d);
    });

    it('新上级接了旧号，一起被拒：远端还在的下级，来回切分支也不丢', async () => {
      const d = await device();
      const old = await d.create('Place', { label: '旧', slot: 'a' });
      await d.create('Place', { label: '旁边', slot: 'b' });
      const kept = await d.create('Parcel', { label: '下级', slot: 'a' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      await d.update('Parcel', kept, { slot: 'b' });
      await d.update('Place', old, { slot: 'c' });
      const fresh = await d.create('Place', { label: '新', slot: 'a' });
      await d.update('Parcel', kept, { slot: 'a', label: '改过' });
      for (const id of [old, fresh, kept]) await server.lock(id);
      await d.push();

      expect((await d.rows()).filter(row => row.includes(kept))).toEqual([`Parcel ${kept} 下级 a`]);
      await expectReplayable(d, 'before');
    });

    it('拦着上级改号的下级挪了过来，一起被拒：退得回去', async () => {
      const d = await device();
      const place = await d.create('Place', { label: 'P', slot: 'a' });
      await d.create('Place', { label: 'Q', slot: 'b' });
      const bolt = await d.create('Bolt', { label: 'k', slot: 'b' });
      await d.push();
      await d.rx.versionManager.createBranch('before');
      await server.lock(place);
      await d.update('Place', place, { slot: 'z' });
      await d.update('Bolt', bolt, { slot: 'z' });
      await d.push();

      await expectSettled(d);
    });
  }
);
