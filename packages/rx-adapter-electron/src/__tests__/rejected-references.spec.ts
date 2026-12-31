/**
 * @fileoverview 远端拒绝改号、退回时按编号引用着它的下级：跟得上的跟着改，跟不上的不丢、也不让分支切不过去。
 *
 * @remarks
 * 只看数据库会顺手改到的那几种，见 `rejected-cascades.spec.ts`；表见 `rejected-cascades-fixture.ts`。
 */
import type { EntityType } from '@aiao/rx';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import {
  Bolt,
  Dept,
  type Device,
  Emp,
  expectReplayable,
  Memo,
  Node,
  openDevice,
  Parcel,
  Place,
  Seal,
  serverRows,
  serverTablesOf,
  Slip,
  Tenant,
  Ticket
} from './rejected-cascades-fixture.js';

const CLASSES = [Place, Parcel, Seal, Slip, Memo, Ticket, Bolt, Node, Tenant, Dept, Emp] as unknown as EntityType[];

describe.each(Object.entries(LOCAL_DATABASES))(
  '改号被拒，按编号引用着它的下级（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(serverTablesOf(CLASSES));
    const devices: Device[] = [];
    const device = async () => {
      const opened = await openDevice(server, local, CLASSES);
      devices.push(opened);
      return opened;
    };
    const rowsOf = async (d: Device, id: string) => (await d.rows()).filter(row => row.includes(id));
    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    /** 推上去过、还没改号的一个货位 */
    const placeAt = async (d: Device, label: string, slot: string) => {
      const id = await d.create('Place', { label, slot });
      await d.push();
      return id;
    };

    /** 在新建的子分支上做几件事，再回到主分支 */
    const onFeature = async (d: Device, work: () => Promise<void>) => {
      await d.rx.versionManager.createBranch('feature');
      await d.switchTo('feature');
      await work();
      await d.switchTo('main');
    };

    describe('下级跟着改', () => {
      it('两张表互相引用、又都跟着同一个上级：推送有个完，两边都跟着退回', async () => {
        const d = await device();
        const tenant = await d.create('Tenant', { label: '租户', site: 't1' });
        await d.push();
        await server.lock(tenant);
        await d.update('Tenant', tenant, { site: 't2' });
        let [dept, emp] = ['', ''];
        await onFeature(d, async () => {
          dept = await d.create('Dept', { label: '部门', site: 't2', slot: 'd1' });
          emp = await d.create('Emp', { label: '员工', site: 't2', slot: 'e1', upper: 'd1' });
          await d.update('Dept', dept, { upper: 'e1' });
        });
        await d.push();

        await d.switchTo('feature');
        expect(await d.rows()).toEqual(
          [`Dept ${dept} 部门 d1 @t1 ^e1`, `Emp ${emp} 员工 e1 @t1 ^d1`, `Tenant ${tenant} 租户 - @t1`].sort()
        );
      });

      it('上级也有一列与下级的外键同名、值又恰好相同：照样跟着上级走', async () => {
        const d = await device();
        await d.create('Tenant', { label: '租户' });
        await d.create('Emp', { label: '主管', slot: 'x' });
        const dept = await d.create('Dept', { label: '部门', slot: 'd', upper: 'x' });
        await d.push();
        await server.lock(dept);
        await d.update('Dept', dept, { slot: 'x' });
        let emp = '';
        await onFeature(d, async () => {
          emp = await d.create('Emp', { label: '员工', slot: 'e', upper: 'x' });
        });
        await d.push();
        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));

        await d.switchTo('feature');
        expect(await rowsOf(d, emp)).toEqual([`Emp ${emp} 员工 e ^d`]);
      });

      it('同一张表里接力改号，连同挂在下面的一起被拒：下级退回原来的上级', async () => {
        const d = await device();
        const giver = await d.create('Node', { label: '让出', slot: 'v' });
        const taker = await d.create('Node', { label: '接手', slot: 'w' });
        const child = await d.create('Node', { label: '下级', slot: 'k', upper: 'v' });
        await d.push();
        await d.rx.versionManager.createBranch('before');
        for (const id of [giver, taker, child]) await server.lock(id);
        await d.update('Node', giver, { slot: 'v2' });
        await d.update('Node', taker, { slot: 'v' });
        await d.push();

        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));
        expect(await d.pending()).toEqual({});
        await expectReplayable(d, 'before');
      });

      it('不记日志的下级：退回之后切得到更早的分支', async () => {
        const d = await device();
        const place = await placeAt(d, '货位', 'a');
        const memo = await d.create('Memo', { label: '便条', slot: 'a' });
        await d.rx.versionManager.createBranch('before');
        await server.lock(place);
        await d.update('Place', place, { slot: 'z' });
        await d.push();

        await expectReplayable(d, 'before');
        expect(await rowsOf(d, memo)).toEqual([`Memo ${memo} 便条 a`]);
      });
    });

    describe('新上级接了旧号，一起被拒', () => {
      /** 旧货位让出 a，新货位接手，下级又挂回 a；三行的改动都会被拒 */
      const inherited = async (child: 'Parcel' | 'Slip' | 'Ticket', onBranch?: (d: Device) => Promise<void>) => {
        const d = await device();
        const old = await d.create('Place', { label: '旧', slot: 'a' });
        await d.create('Place', { label: '旁边', slot: 'b' });
        const kept = await d.create(child, { label: '下级', slot: 'a' });
        await d.push();
        await d.rx.versionManager.createBranch('before');
        await d.update(child, kept, { slot: 'b' });
        await d.update('Place', old, { slot: 'c' });
        const fresh = await d.create('Place', { label: '新', slot: 'a' });
        await d.update(child, kept, { slot: 'a', label: '改过' });
        for (const id of [old, fresh, kept]) await server.lock(id);
        if (onBranch) await onFeature(d, () => onBranch(d));
        await d.push();
        return { d, old, fresh, kept };
      };

      it('上级一删、下级跟着删的：远端还在的下级不丢', async () => {
        const { d, kept } = await inherited('Parcel');

        expect(await rowsOf(d, kept)).toEqual([`Parcel ${kept} 下级 a`]);
        expect(await d.pending()).toEqual({});
      });

      it('同一张表里，上级一删、下级跟着删的：远端还在的下级不丢', async () => {
        const d = await device();
        const old = await d.create('Node', { label: '旧', slot: 'a' });
        await d.create('Node', { label: '旁边', slot: 'b' });
        const kept = await d.create('Node', { label: '下级', slot: 'k', upper: 'a' });
        await d.push();
        await d.update('Node', kept, { upper: 'b' });
        await d.update('Node', old, { slot: 'c' });
        const fresh = await d.create('Node', { label: '新', slot: 'a' });
        await d.update('Node', kept, { upper: 'a', label: '改过' });
        for (const id of [old, fresh, kept]) await server.lock(id);
        await d.push();

        expect(await rowsOf(d, kept)).toEqual([`Node ${kept} 下级 k ^a`]);
        expect(await d.pending()).toEqual({});
      });

      it.each(['Ticket', 'Slip'] as const)('上级一删、下级不会跟着没的（%s）：三行都退回远端的样子', async child => {
        const { d } = await inherited(child);

        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));
        await expectReplayable(d, 'before');
      });

      it('旧上级在别的分支上退不回去、接不回旧号：那条分支上新上级也不删，切得过去', async () => {
        const { d, old, fresh, kept } = await inherited('Ticket', async on => {
          await on.create('Ticket', { label: '分支上', slot: 'c' });
        });
        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));

        await d.switchTo('feature');
        expect(await rowsOf(d, old)).toEqual([`Place ${old} 旧 c`]);
        expect(await rowsOf(d, fresh)).toEqual([`Place ${fresh} 新 a`]);
        expect(await rowsOf(d, kept)).toEqual([`Ticket ${kept} 下级 a`]);
      });
    });

    describe('下级不跟着改号', () => {
      /** 一个改号会被拒的货位，已经从 a 改到 z */
      const movedPlace = async () => {
        const d = await device();
        const place = await placeAt(d, '货位', 'a');
        await d.rx.versionManager.createBranch('before');
        await server.lock(place);
        await d.update('Place', place, { slot: 'z' });
        return { d, place };
      };

      it.each(['Ticket', 'Bolt'] as const)(
        '别的分支上还挂着它（%s）：主分支退回去，那条分支留在新号上，来回切都不报错',
        async child => {
          const { d, place } = await movedPlace();
          let hung = '';
          await onFeature(d, async () => {
            hung = await d.create(child, { label: '分支上', slot: 'z' });
          });
          await d.push();
          expect(await d.rows()).toEqual(await serverRows(server, CLASSES));
          expect(await d.pending()).toEqual({});

          for (const away of ['feature', 'before', 'feature']) {
            await d.switchTo(away);
            await d.switchTo('main');
            expect(await d.rows()).toEqual(await serverRows(server, CLASSES));
          }
          await d.switchTo('feature');
          expect(await d.rows()).toEqual([`Place ${place} 货位 z`, `${child} ${hung} 分支上 z`].sort());
          expect(await d.pending()).toEqual({ [child]: 1 });
        }
      );

      it('隔着一级也一样：中间的跟着改，最下面的不跟', async () => {
        const { d, place } = await movedPlace();
        let [parcel, seal] = ['', ''];
        await onFeature(d, async () => {
          parcel = await d.create('Parcel', { label: '分支上', slot: 'z' });
          seal = await d.create('Seal', { label: '分支上', slot: 'z' });
        });
        await d.push();
        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));

        await d.switchTo('feature');
        expect(await d.rows()).toEqual([`Parcel ${parcel} 分支上 z`, `Place ${place} 货位 z`, `Seal ${seal} 分支上 z`]);
      });

      it('上级在那条分支上退不回去，等它让回原号的下级也不退', async () => {
        const d = await device();
        const place = await d.create('Place', { label: '货位', slot: 'a' });
        await d.create('Place', { label: '旁边', slot: 'b' });
        const moved = await d.create('Ticket', { label: '挪过', slot: 'a' });
        await d.push();
        await server.lock(place);
        await server.lock(moved);
        await d.update('Ticket', moved, { slot: 'b' });
        await d.update('Place', place, { slot: 'z' });
        await onFeature(d, async () => {
          await d.create('Ticket', { label: '分支上', slot: 'z' });
        });
        await d.push();
        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));

        await d.switchTo('feature');
        expect(await rowsOf(d, moved)).toEqual([`Ticket ${moved} 挪过 b`]);
        await d.switchTo('main');
        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));
      });

      it('让出来的号由别人接手：照样退', async () => {
        const d = await device();
        const place = await d.create('Place', { label: '货位', slot: 'a' });
        const other = await d.create('Place', { label: '让位', slot: 'z' });
        await d.push();
        await server.lock(place);
        await server.lock(other);
        await d.update('Place', other, { slot: 'y' });
        await d.update('Place', place, { slot: 'z' });
        await onFeature(d, async () => {
          await d.create('Ticket', { label: '分支上', slot: 'z' });
        });
        await d.push();

        await d.switchTo('feature');
        expect(await rowsOf(d, place)).toEqual([`Place ${place} 货位 a`]);
      });

      it('推送途中挂上来：等它推完再一起结清', async () => {
        const { d } = await movedPlace();
        const remote = await d.remote();
        let ticket = '';
        remote.beforeMerge = async () => {
          remote.beforeMerge = undefined;
          ticket = await d.create('Ticket', { label: '途中', slot: 'z' });
        };
        await d.push();
        expect(await rowsOf(d, ticket)).toEqual([`Ticket ${ticket} 途中 z`]);
        expect(await d.pending()).toEqual({ Place: 1, Ticket: 1 });
        await expectReplayable(d, 'before');

        await d.push();
        expect(await d.rows()).toEqual(await serverRows(server, CLASSES));
        expect(await d.pending()).toEqual({});
        await expectReplayable(d, 'before');
      });
    });
  }
);
