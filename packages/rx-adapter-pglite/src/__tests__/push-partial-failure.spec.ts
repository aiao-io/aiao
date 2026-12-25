/**
 * @fileoverview 推到一半停下：已经推上去的算数，没推上去的下次接着推，移动与旧上级的删除同进同退。
 *
 * @remarks
 * 旧上级等下面的行挪走之后才删，「前面几步成功、最后一步失败」于是成了常见的中间状态。每个用例都让某一次请求送不到
 * （或回执丢了），用户接着改，再推一次，核对服务器、推的那台、另一台设备三方一致。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type DeviceOptions,
  type EntityName,
  expectAllAgree,
  openPushOrderServer,
  PushOrderDevice,
  serverRows
} from './push-order-fixture.js';
import type { ReferenceServer } from './reference-sql-remote-fixture.js';

const DONE = { failures: [], rejected: [] };

let server: ReferenceServer;
const devices: PushOrderDevice[] = [];

beforeAll(async () => {
  server = await openPushOrderServer();
}, 120_000);
afterAll(() => server.close());
beforeEach(() => server.reset());
afterEach(async () => {
  for (const device of devices.splice(0)) await device.close();
});

const open = async (name: string, options?: DeviceOptions): Promise<PushOrderDevice> => {
  const device = await PushOrderDevice.open(name, server, options);
  devices.push(device);
  return device;
};

/** 第几次请求送不到；交回恢复网络的函数 */
const failRequest = async (device: PushOrderDevice, at: number): Promise<() => void> => {
  const remote = await device.remote();
  let count = 0;
  remote.beforeMerge = async () => {
    count += 1;
    if (count === at) throw new Error('网络断了');
  };
  return () => {
    remote.beforeMerge = undefined;
  };
};

const agree = async (mine: PushOrderDevice): Promise<void> => {
  expect(await mine.rows()).toEqual(await serverRows(server));
  await expectAllAgree(server, [mine, await open('核对')]);
};

const titleOf = async (entity: EntityName, id: string): Promise<unknown> =>
  (await server.rows(entity)).find(row => row['id'] === id)?.['title'];

describe('推到一半停下，下次接着推', { timeout: 60_000 }, () => {
  it('新建的已经在服务器上，接着把它挪走、删掉旧上级：先挪后删', async () => {
    const mine = await open('甲');
    const [x, p, q] = [
      await mine.create('Folder', 'X'),
      await mine.create('Folder', 'P'),
      await mine.create('Folder', 'Q')
    ];
    const e = await mine.create('File', 'E', x);
    await mine.push();
    const c = await mine.create('Folder', 'C', p);
    const d = await mine.create('File', 'D', c);
    await mine.move('File', e, q);
    await mine.remove('Folder', x);
    const recover = await failRequest(mine, 3);
    expect((await mine.push()).failures).toEqual(['Folder: Error: 网络断了']);
    recover();
    await mine.move('Folder', c, q);
    await mine.remove('Folder', p);
    expect(await mine.push()).toEqual(DONE);
    const rows = await serverRows(server);
    expect(rows).toEqual(
      [`File ${d} D < ${c}`, `File ${e} E < ${q}`, `Folder ${c} C < ${q}`, `Folder ${q} Q < -`].sort()
    );
    await agree(mine);
  });

  it('新建的回执丢了，接着把它挪走、删掉旧上级：照样先挪后删', async () => {
    const mine = await open('甲');
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    await mine.push();
    const c = await mine.create('Folder', 'C', p);
    const remote = await mine.remote();
    remote.afterMerge = async () => {
      throw new Error('回执丢了');
    };
    expect((await mine.push()).failures).toHaveLength(1);
    remote.afterMerge = undefined;
    await mine.move('Folder', c, q);
    await mine.remove('Folder', p);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual([`Folder ${c} C < ${q}`, `Folder ${q} Q < -`].sort());
    await agree(mine);
  });

  it('最后的删除没送到，别人改了同一行：再推不把旧值写回去', async () => {
    const mine = await open('甲');
    const [p, q, f] = [
      await mine.create('Folder', 'P'),
      await mine.create('Folder', 'Q'),
      await mine.create('Folder', 'F')
    ];
    const c = await mine.create('File', 'C', p);
    await mine.push();
    const theirs = await open('乙');
    await theirs.pull();
    await mine.rename('Folder', f, 'a');
    await mine.move('File', c, q);
    await mine.remove('Folder', p);
    const recover = await failRequest(mine, 3);
    expect((await mine.push()).failures).toHaveLength(1);
    recover();
    await theirs.pull();
    await theirs.rename('Folder', f, 'b');
    expect(await theirs.push()).toEqual(DONE);
    await mine.move('Folder', f, q);
    expect(await mine.push()).toEqual(DONE);
    expect(await titleOf('Folder', f)).toBe('b');
    await expectAllAgree(server, [mine, theirs]);
  });

  it('新建推上去了、后面没送到，接着又删掉它：服务器上也删掉', async () => {
    const mine = await open('甲');
    const [p, r] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'R')];
    const c = await mine.create('File', 'C', p);
    await mine.push();
    const q = await mine.create('Folder', 'Q');
    await mine.move('File', c, q);
    await mine.remove('Folder', p);
    const recover = await failRequest(mine, 2);
    expect((await mine.push()).failures).not.toEqual([]);
    recover();
    await mine.move('File', c, r);
    await mine.remove('Folder', q);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual([`File ${c} C < ${r}`, `Folder ${r} R < -`].sort());
    await agree(mine);
  });

  it('分两段推，第二段撞上别人抢先用掉的名字：改个名字接着推，第一段的临时书架也删得掉', async () => {
    const mine = await open('甲');
    const p = await mine.create('Shelf', '历史');
    const b = await mine.create('Book', '书', p);
    await mine.push();
    const theirs = await open('乙');
    await theirs.pull();
    const temporary = await mine.create('Shelf', '临时');
    await mine.move('Book', b, temporary);
    await mine.remove('Shelf', p);
    const next = await mine.create('Shelf', '历史');
    await mine.move('Book', b, next);
    await mine.remove('Shelf', temporary);
    // 第一段删掉「历史」之后、第二段新建「历史」之前，乙抢先建了一个
    const remote = await mine.remote();
    let stolen = '';
    remote.beforeMerge = async () => {
      if (stolen || (await titleOf('Shelf', p)) !== undefined) return;
      await theirs.pull();
      stolen = await theirs.create('Shelf', '历史');
      expect(await theirs.push()).toEqual(DONE);
    };
    expect((await mine.push()).failures.join()).toContain('Shelf');
    remote.beforeMerge = undefined;
    await mine.rename('Shelf', next, '历史（二）');
    expect(await mine.push()).toEqual(DONE);
    const rows = await serverRows(server);
    expect(rows).toEqual([`Book ${b} 书 < ${next}`, `Shelf ${next} 历史（二） < -`, `Shelf ${stolen} 历史 < -`].sort());
    await expectAllAgree(server, [mine, theirs]);
  });

  it.each([1, 2, 3, 4, 5])('分两段推，第 %s 次请求没送到：下次接着推，结果一样', async at => {
    const mine = await open('甲');
    const old = await mine.create('Shelf', '历史');
    const book = await mine.create('Book', '书', old);
    await mine.push();
    const next = await mine.create('Shelf', '临时');
    await mine.move('Book', book, next);
    await mine.remove('Shelf', old);
    await mine.rename('Shelf', next, '历史');
    const recover = await failRequest(mine, at);
    await mine.push();
    recover();
    await mine.push();
    expect(await serverRows(server)).toEqual([`Book ${book} 书 < ${next}`, `Shelf ${next} 历史 < -`].sort());
    await agree(mine);
  });
});

describe('移动被拒：旧上级的删除同进同退', { timeout: 60_000 }, () => {
  it('另一条删除没送到、途中又改了被拒的那一行：下次不删旧上级', async () => {
    const mine = await open('甲');
    const [p, p2, q] = [
      await mine.create('Folder', 'P'),
      await mine.create('Folder', 'P2'),
      await mine.create('Folder', 'Q')
    ];
    const [c, c2] = [await mine.create('File', 'C', p), await mine.create('File', 'C2', p2)];
    await mine.push();
    await server.lock(c);
    await mine.move('File', c, q);
    await mine.move('File', c2, q);
    await mine.remove('Folder', p);
    await mine.remove('Folder', p2);
    const remote = await mine.remote();
    let count = 0;
    remote.beforeMerge = async () => {
      count += 1;
      if (count === 1) await mine.rename('File', c, 'C（改）');
      if (count === 2) throw new Error('网络断了');
    };
    expect((await mine.push()).failures).toEqual(['Folder: Error: 网络断了']);
    remote.beforeMerge = undefined;
    await mine.push();
    await mine.push();
    expect(await serverRows(server)).toEqual(
      [`File ${c} C < ${p}`, `File ${c2} C2 < ${q}`, `Folder ${p} P < -`, `Folder ${q} Q < -`].sort()
    );
    await agree(mine);
  });

  it('移动被拒之后，上级所在的表先失败了：旧上级照样留下、恢复到本机', async () => {
    const mine = await open('甲', { batchSize: 1 });
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    const [c, c2] = [await mine.create('File', 'C', p), await mine.create('File', 'C2', p)];
    await mine.push();
    await server.lock(c);
    await mine.move('File', c, q);
    await mine.move('File', c2, q);
    await mine.remove('Folder', p);
    // 第一次请求拒了 C，第二次没送到：轮不到删旧上级那一步
    const recover = await failRequest(mine, 2);
    expect((await mine.push()).failures).not.toEqual([]);
    recover();
    await mine.push();
    expect(await serverRows(server)).toEqual(
      [`File ${c} C < ${p}`, `File ${c2} C2 < ${q}`, `Folder ${p} P < -`, `Folder ${q} Q < -`].sort()
    );
    await agree(mine);
  });

  it('另一条删除没送到：不相干的表照常记下推完了', async () => {
    const mine = await open('甲');
    const [p, p2, q] = [
      await mine.create('Folder', 'P'),
      await mine.create('Folder', 'P2'),
      await mine.create('Folder', 'Q')
    ];
    const [c, c2] = [await mine.create('File', 'C', p), await mine.create('File', 'C2', p2)];
    await mine.push();
    await server.lock(c);
    await mine.move('File', c, q);
    await mine.move('File', c2, q);
    await mine.remove('Folder', p);
    await mine.remove('Folder', p2);
    await mine.create('Team', '小组');
    const recover = await failRequest(mine, 3);
    expect((await mine.push()).failures).toEqual(['Folder: Error: 网络断了']);
    recover();
    server.requests.length = 0;
    await mine.push();
    expect(server.requests).toEqual([[`删 Folder#${p2}`]]);
    await agree(mine);
  });

  it('收到拒绝、还没记到本机就关掉应用：重开再推，文件还在', async () => {
    const dbName = `push-order-crash-${crypto.randomUUID()}`;
    const mine = await open('甲', { dbName });
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    const c = await mine.create('File', 'C', p);
    await mine.push();
    await server.lock(c);
    await mine.move('File', c, q);
    await mine.remove('Folder', p);
    const remote = await mine.remote();
    remote.beforeFind = async () => {
      throw new Error('应用关了');
    };
    await mine.push();
    await devices.pop()!.close();
    // 重开之后客户端编号换了新的
    const reopened = await open('甲二', { dbName });
    expect(await reopened.rows()).toContain(`File ${c} C < ${q}`);
    await reopened.push();
    const kept = [`File ${c} C < ${p}`, `Folder ${p} P < -`, `Folder ${q} Q < -`].sort();
    expect(await serverRows(server)).toEqual(kept);
    expect(await reopened.rows()).toEqual(kept);
  });

  it('行还在、但用户看不到：服务器按被拒答复，不是已不存在，旧上级不删', async () => {
    const mine = await open('甲');
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    const c = await mine.create('File', 'C', p);
    await mine.push();
    await server.hide(c);
    await mine.move('File', c, q);
    await mine.remove('Folder', p);
    expect(await mine.push()).toEqual({
      failures: [],
      rejected: [`Folder#${p} dependency`, `File#${c} denied`]
    });
    expect(await serverRows(server)).toEqual([`File ${c} C < ${p}`, `Folder ${p} P < -`, `Folder ${q} Q < -`].sort());
  });
});

describe('只推一张表', { timeout: 60_000 }, () => {
  it('分两段推，同一行两段都改了：两处修改都在', async () => {
    const mine = await open('甲');
    const old = await mine.create('Shelf', '历史');
    const child = await mine.create('Shelf', '里层', old);
    await mine.push();
    await mine.rename('Shelf', child, '里层（改）');
    await mine.rename('Shelf', old, '历史（旧）');
    const next = await mine.create('Shelf', '历史');
    await mine.move('Shelf', child, next);
    await mine.remove('Shelf', old);
    expect(await mine.pushOnly('Shelf')).toEqual(DONE);
    expect(await serverRows(server)).toEqual([`Shelf ${child} 里层（改） < ${next}`, `Shelf ${next} 历史 < -`].sort());
    await agree(mine);
  });

  it('分两段推，新建的在第二段又改了：推得上去', async () => {
    const mine = await open('甲');
    const old = await mine.create('Shelf', '历史');
    const child = await mine.create('Shelf', '里层', old);
    await mine.push();
    const fresh = await mine.create('Shelf', '新来的');
    await mine.rename('Shelf', old, '历史（旧）');
    const next = await mine.create('Shelf', '历史');
    await mine.move('Shelf', child, next);
    await mine.rename('Shelf', fresh, '新来的（改）');
    await mine.remove('Shelf', old);
    expect(await mine.pushOnly('Shelf')).toEqual(DONE);
    expect(await titleOf('Shelf', fresh)).toBe('新来的（改）');
    await agree(mine);
  });
});

describe('本机还没有写过东西', { timeout: 60_000 }, () => {
  // 每张表查待推变更之前读一次当前分支：逐个时刻都插一遍
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('读第 %s 张表之前移走并删掉：这一轮要么两样都推，要么都不推', async at => {
    const theirs = await open('乙');
    const [old, target] = [await theirs.create('Folder', '旧'), await theirs.create('Folder', '新')];
    const moved = await theirs.create('File', '要留下的', old);
    await theirs.push();
    const mine = await open('甲');
    await mine.pull();
    const { syncManager } = mine.rx;
    const readBranch = syncManager.getCurrentBranch.bind(syncManager);
    let count = 0;
    syncManager.getCurrentBranch = async () => {
      count += 1;
      if (count === at) {
        await mine.move('File', moved, target);
        await mine.remove('Folder', old);
      }
      return readBranch();
    };
    expect(await mine.push()).toEqual(DONE);
    syncManager.getCurrentBranch = readBranch;
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual([`File ${moved} 要留下的 < ${target}`, `Folder ${target} 新 < -`].sort());
    await agree(mine);
  });
});
