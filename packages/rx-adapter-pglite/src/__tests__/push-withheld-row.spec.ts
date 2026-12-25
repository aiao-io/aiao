/**
 * @fileoverview 新建的那一行中途待过的上级已经不在远端：换手时日志要切成几段，前一段带的还是中途的上级。
 *
 * @remarks
 * 远端是装了参考 SQL 的 PGlite（`reference-sql-remote-fixture.ts`）。新建被拒之后，同一行后面的改动先不发，整行留到下一次：
 * 那时换手已经推完，几条合成一条新建，带的是最后的上级。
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
const BATCHES = [1, 2, 3, 1000];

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

/** 别的设备拉完之后删掉这一行，推上去 */
const removedElsewhere = async (entity: EntityName, id: string): Promise<void> => {
  const theirs = await open('乙', { firstChangeId: 1000 });
  await theirs.pull();
  await theirs.remove(entity, id);
  expect(await theirs.push()).toEqual(DONE);
};

/** 没有待推的了，再推一次什么都不发，三方一致 */
const expectSettled = async (mine: PushOrderDevice): Promise<void> => {
  await expect.poll(() => mine.pendingCount()).toBe(0);
  const sent = server.requests.length;
  expect(await mine.push()).toEqual(DONE);
  expect(server.requests.slice(sent)).toEqual([]);
  await expectAllAgree(server, [mine, await open('核对', { firstChangeId: 2000 })]);
};

/** 第一次推送说新建被拒、本机不动，第二次推完 */
const expectPushedInTwo = async (mine: PushOrderDevice, refused: readonly string[]): Promise<void> => {
  const kept = await mine.rows();
  const first = await mine.push();
  expect(first.failures).toEqual([]);
  expect(first.rejected.toSorted()).toEqual(refused.toSorted());
  expect(await mine.rows()).toEqual(kept);
  expect(await mine.push()).toEqual(DONE);
  expect(await mine.rows()).toEqual(kept);
  await expectSettled(mine);
};

/** 已同步的书架 K、L、历史，历史下一本旧书；K 已被别的设备删掉 */
const openShelves = async (batchSize = 1000) => {
  const mine = await open('甲', { batchSize });
  const [k, l, history] = [
    await mine.create('Shelf', 'K'),
    await mine.create('Shelf', 'L'),
    await mine.create('Shelf', '历史')
  ];
  const old = await mine.create('Book', '旧书', history);
  await mine.push();
  await removedElsewhere('Shelf', k);
  /** 书搬走，删掉「历史」，再建一个同名的：日志要在中间切开 */
  const handOver = async (): Promise<string> => {
    await mine.move('Book', old, l);
    await mine.remove('Shelf', history);
    return mine.create('Shelf', '历史');
  };
  return { mine, k, l, handOver };
};

describe('新建之后挪走，原来的上级已被别人删掉，中间夹着书架换名', { timeout: 60_000 }, () => {
  it.each(BATCHES)('一批 %s 条：新书架和它下面的书推两次，两边都在', async batchSize => {
    const { mine, k, l, handOver } = await openShelves(batchSize);
    const fresh = await mine.create('Shelf', '新书架', k);
    const books = [await mine.create('Book', '书1', fresh), await mine.create('Book', '书2', fresh)];
    await handOver();
    await mine.move('Shelf', fresh, l);
    await expectPushedInTwo(mine, [`Shelf#${fresh} dependency`, ...books.map(id => `Book#${id} dependency`)]);
    expect(await serverRows(server)).toEqual(
      expect.arrayContaining([`Shelf ${fresh} 新书架 < ${l}`, ...books.map(id => expect.stringContaining(id))])
    );
  });

  it('先拉取再推送：一样', async () => {
    const { mine, k, l, handOver } = await openShelves();
    const fresh = await mine.create('Shelf', '新书架', k);
    const book = await mine.create('Book', '书', fresh);
    await handOver();
    await mine.move('Shelf', fresh, l);
    await mine.pull();
    await expectPushedInTwo(mine, [`Shelf#${fresh} dependency`, `Book#${book} dependency`]);
  });

  it('让出名字的书架里那本旧书也挪进了它：唯一冲突停下，什么都不丢，照报错说的改个名字就推完', async () => {
    const { mine, k, l } = await openShelves();
    const [old, target] = [await mine.create('Shelf', '往年'), await mine.create('Shelf', 'M')];
    const book = await mine.create('Book', '旧书', old);
    await mine.push();
    const fresh = await mine.create('Shelf', '新书架', k);
    await mine.move('Book', book, fresh);
    await mine.remove('Shelf', old);
    const claimant = await mine.create('Shelf', '往年');
    await mine.move('Shelf', fresh, target);
    const kept = await mine.rows();
    const { failures } = await mine.push();
    expect(failures.join()).toContain(`give ${claimant} another value`);
    expect(await mine.rows()).toEqual(kept);
    await mine.rename('Shelf', claimant, '往年（二）');
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual(
      expect.arrayContaining([`Shelf ${fresh} 新书架 < ${target}`, `Book ${book} 旧书 < ${fresh}`, `Shelf ${l} L < -`])
    );
    await expectSettled(mine);
  });

  it('只是一本新书：一样', async () => {
    const { mine, k, l, handOver } = await openShelves();
    const fresh = await mine.create('Book', '新书', k);
    await handOver();
    await mine.move('Book', fresh, l);
    await expectPushedInTwo(mine, [`Book#${fresh} dependency`]);
  });

  it('两个书架经临时名互换名字：一样', async () => {
    const { mine, k, l } = await openShelves();
    const other = await mine.create('Shelf', 'M');
    await mine.push();
    const fresh = await mine.create('Book', '新书', k);
    for (const [id, title] of [
      [l, '临时'],
      [other, 'L'],
      [l, 'M']
    ] as const)
      await mine.rename('Shelf', id, title);
    await mine.move('Book', fresh, l);
    await expectPushedInTwo(mine, [`Book#${fresh} dependency`]);
  });

  it('只推书架这一张表：一样', async () => {
    const { mine, k, l } = await openShelves();
    const other = await mine.create('Shelf', 'M');
    await mine.push();
    const fresh = await mine.create('Shelf', '新书架', k);
    for (const [id, title] of [
      [l, '临时'],
      [other, 'L'],
      [l, 'M']
    ] as const)
      await mine.rename('Shelf', id, title);
    await mine.move('Shelf', fresh, l);
    expect(await mine.pushOnly('Shelf')).toEqual({ failures: [], rejected: [`Shelf#${fresh} dependency`] });
    expect(await mine.pushOnly('Shelf')).toEqual(DONE);
    expect(await serverRows(server)).toContain(`Shelf ${fresh} 新书架 < ${l}`);
    await expectSettled(mine);
  });

  it('两张表互相引用的新成员：一样', async () => {
    const { mine, handOver } = await openShelves();
    const [gone, team] = [await mine.create('Team', '甲组'), await mine.create('Team', '乙组')];
    await mine.push();
    const theirs = devices[1];
    await theirs.pull();
    await theirs.remove('Team', gone);
    expect(await theirs.push()).toEqual(DONE);
    const member = await mine.create('Member', '新成员', gone);
    await handOver();
    await mine.move('Member', member, team);
    await expectPushedInTwo(mine, [`Member#${member} dependency`]);
    expect(await serverRows(server)).toContain(`Member ${member} 新成员 < ${team}`);
  });

  it('删掉之后又用原来的 id 建在别处：不用留，一次就推完', async () => {
    const { mine, k, l, handOver } = await openShelves();
    const fresh = await mine.create('Book', '新书', k);
    await handOver();
    await mine.remove('Book', fresh);
    await mine.create('Book', '新书', l, fresh);
    expect(await mine.push()).toEqual({ failures: [], rejected: [`Book#${fresh} dependency`] });
    expect(await serverRows(server)).toContain(`Book ${fresh} 新书 < ${l}`);
    await expectSettled(mine);
  });

  it('后来又删掉了它：什么都不用再发', async () => {
    const { mine, k, handOver } = await openShelves();
    const fresh = await mine.create('Shelf', '新书架', k);
    await handOver();
    await mine.remove('Shelf', fresh);
    expect(await mine.push()).toEqual({ failures: [], rejected: [`Shelf#${fresh} dependency`] });
    await expectSettled(mine);
  });

  it('最后挪去的书架也被删掉了：第二次照常被拒，本机退回，不会一直重发', async () => {
    const { mine, k, handOver } = await openShelves();
    const last = await mine.create('Shelf', '最后');
    await mine.push();
    const theirs = devices[1];
    await theirs.pull();
    await theirs.remove('Shelf', last);
    expect(await theirs.push()).toEqual(DONE);
    const fresh = await mine.create('Shelf', '新书架', k);
    const book = await mine.create('Book', '书', fresh);
    await handOver();
    await mine.move('Shelf', fresh, last);
    const refused = [`Shelf#${fresh} dependency`, `Book#${book} dependency`];
    expect((await mine.push()).rejected).toEqual(refused);
    expect((await mine.push()).rejected).toEqual(refused);
    expect((await mine.rows()).filter(row => row.includes(fresh))).toEqual([]);
    await expectSettled(mine);
  });

  it('子分支上又改过它：跟着留到下一次，别的设备打开子分支看到的是最后的样子', async () => {
    const { mine, k, l, handOver } = await openShelves();
    const fresh = await mine.create('Shelf', '新书架', k);
    await handOver();
    await mine.move('Shelf', fresh, l);
    await mine.fork('子分支');
    await mine.rename('Shelf', fresh, '新书架（子）');
    const rows = await mine.rows();
    expect(await mine.push()).toEqual({ failures: [], rejected: [`Shelf#${fresh} dependency`] });
    expect(await mine.push()).toEqual(DONE);
    expect(await mine.rows()).toEqual(rows);
    expect(await serverRows(server)).toContain(`Shelf ${fresh} 新书架 < ${l}`);
    const log = (await server.log(0)).filter(({ entityId }) => entityId === fresh);
    expect(log.map(({ type, branchId }) => `${branchId} ${type}`)).toEqual([
      'main INSERT',
      'main UPDATE',
      '子分支 UPDATE'
    ]);
  });
});

describe('接手旧名的新行挂在别人已删的上级下面：旧名已经让出来，只拒这一行', { timeout: 60_000 }, () => {
  it.each(BATCHES)('一批 %s 条：改名与书的修改照常推上去', async batchSize => {
    const { mine, k, l } = await openShelves(batchSize);
    const book = await mine.create('Book', '另一本', l);
    await mine.push();
    await mine.rename('Shelf', l, 'L（旧）');
    const fresh = await mine.create('Shelf', 'L', k);
    await mine.rename('Book', book, '另一本（改）');
    expect(await mine.push()).toEqual({ failures: [], rejected: [`Shelf#${fresh} dependency`] });
    expect(await serverRows(server)).toEqual(
      expect.arrayContaining([`Shelf ${l} L（旧） < -`, `Book ${book} 另一本（改） < ${l}`])
    );
    await expectSettled(mine);
  });

  it('先拉取再推送：一样', async () => {
    const { mine, k, l } = await openShelves();
    await mine.rename('Shelf', l, 'L（旧）');
    const fresh = await mine.create('Shelf', 'L', k);
    await mine.pull();
    expect(await mine.push()).toEqual({ failures: [], rejected: [`Shelf#${fresh} dependency`] });
    await expectSettled(mine);
  });
});

describe('同一张表里还有几条先不发，别的被拒照样结清：下次不再原样重发', { timeout: 60_000 }, () => {
  /** 同一个名字让出来又绕回来：K 改名，新书架接手 K，K 再挪进它；日志每次都要在 K 那里切开 */
  const swallow = async (mine: PushOrderDevice, k: string, fresh: string): Promise<void> => {
    await mine.rename('Shelf', fresh, 'K');
    await mine.move('Shelf', fresh, null);
    await mine.move('Shelf', k, fresh);
  };

  it.each(BATCHES)('一批 %s 条：接手 K 的新书架推两次就上去，K 从本机移除', async batchSize => {
    const { mine, k, l } = await openShelves(batchSize);
    await mine.rename('Shelf', k, 'K（旧）');
    const fresh = await mine.create('Shelf', '新书架', k);
    const book = await mine.create('Book', '书', fresh);
    await swallow(mine, k, fresh);
    await mine.rename('Shelf', l, 'L（改）');
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(new Set(rejected)).toEqual(
      new Set([`Shelf#${k} gone`, `Shelf#${fresh} dependency`, `Book#${book} dependency`])
    );
    expect((await mine.rows()).filter(row => row.includes(`Shelf ${k} `))).toEqual([]);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual(
      expect.arrayContaining([`Shelf ${fresh} K < -`, `Book ${book} 书 < ${fresh}`, `Shelf ${l} L（改） < -`])
    );
    await expectSettled(mine);
  });

  it.each(BATCHES)('一批 %s 条：被拒之后又删掉的不再建回来，它的名字别的新书架用得上', async batchSize => {
    const { mine, k, l, handOver } = await openShelves(batchSize);
    const fresh = await mine.create('Shelf', '新书架', k);
    const dropped = await mine.create('Shelf', '草稿', k);
    await handOver();
    await mine.remove('Shelf', dropped);
    const again = await mine.create('Shelf', '草稿');
    await mine.move('Shelf', fresh, l);
    await expectPushedInTwo(mine, [`Shelf#${fresh} dependency`, `Shelf#${dropped} dependency`]);
    expect(await serverRows(server)).toEqual(
      expect.arrayContaining([`Shelf ${fresh} 新书架 < ${l}`, `Shelf ${again} 草稿 < -`])
    );
  });

  it.each(BATCHES)('一批 %s 条：先不发的最后也挂在 K 下面：跟着 K 一起退回，三次之内推完', async batchSize => {
    const { mine, k } = await openShelves(batchSize);
    const gone = await mine.create('Shelf', '别处');
    await mine.push();
    const theirs = devices[1];
    await theirs.pull();
    await theirs.remove('Shelf', gone);
    expect(await theirs.push()).toEqual(DONE);
    await mine.rename('Shelf', k, 'K（旧）');
    const fresh = await mine.create('Shelf', '新书架', k);
    const under = await mine.create('Shelf', '里层', gone);
    const book = await mine.create('Book', '书', gone);
    await swallow(mine, k, fresh);
    await mine.move('Shelf', under, k);
    await mine.move('Book', book, k);
    for (let round = 0; round < 3; round++) expect((await mine.push()).failures).toEqual([]);
    expect(await serverRows(server)).toContain(`Shelf ${fresh} K < -`);
    await expectSettled(mine);
  });
});
