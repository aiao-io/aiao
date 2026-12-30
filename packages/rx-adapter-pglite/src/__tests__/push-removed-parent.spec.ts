/**
 * @fileoverview 新建的那一行挂过的上级，已经被别的设备删掉。
 *
 * @remarks
 * 远端是装了参考 SQL 的 PGlite（`reference-sql-remote-fixture.ts`）。换手时日志要切成几段，前一段的新建带的还是中途的上级，
 * 因此被拒；后一段的改动又因为远端没有这一行被拒。最后的上级还在也一样，这是写在文档里的限制。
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

describe('已知限制：新建之后挪走，原来的上级已被别人删掉，中间夹着书架换名', { timeout: 60_000 }, () => {
  it.each(['直接推送', '先拉取再推送'])('%s：新书架和它下面的书两边都没有，都在被拒清单里，不再重发', async order => {
    const { mine, k, l, handOver } = await openShelves();
    const fresh = await mine.create('Shelf', '新书架', k);
    const book = await mine.create('Book', '书', fresh);
    const history = await handOver();
    await mine.move('Shelf', fresh, l);
    if (order === '先拉取再推送') await mine.pull();
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(new Set(rejected.map(line => line.split(' ')[0]))).toEqual(new Set([`Shelf#${fresh}`, `Book#${book}`]));
    const rows = await serverRows(server);
    expect(rows.filter(row => row.includes(fresh) || row.includes(book))).toEqual([]);
    expect(rows).toContain(`Shelf ${history} 历史 < -`);
    await expectSettled(mine);
  });

  it('已同步的书删掉、用原来的 id 重建在那个书架里再挪走：书还在，重建时写的值退回远端原来的', async () => {
    const { mine, k, l, handOver } = await openShelves();
    const book = await mine.create('Book', '原名', l);
    await mine.push();
    await mine.remove('Book', book);
    await mine.create('Book', '新名', k, book);
    await handOver();
    await mine.move('Book', book, l);
    expect(await mine.push()).toEqual({ failures: [], rejected: [`Book#${book} dependency`] });
    expect(await serverRows(server)).toContain(`Book ${book} 原名 < ${l}`);
    await expectSettled(mine);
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

  it('先拉取再推送：上级留下、重新建到远端，新行推得上去', async () => {
    const { mine, k, l } = await openShelves();
    await mine.rename('Shelf', l, 'L（旧）');
    const fresh = await mine.create('Shelf', 'L', k);
    await mine.pull();
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual(
      expect.arrayContaining([`Shelf ${k} K < -`, `Shelf ${l} L（旧） < -`, `Shelf ${fresh} L < ${k}`])
    );
    await expectSettled(mine);
  });
});
