/**
 * @fileoverview 远端拒绝之后本机怎么退回：退回的行一条不少，后来的改动不丢，被拒的只报一次、不再重发。
 *
 * @remarks
 * 每个用例都让远端拒绝一部分写入：行被锁住，或要挪进去的上级已经被别的设备删掉。推送之后核对服务器、推的那台、
 * 刚拉完的另一台三方一致。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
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

const open = async (name: string): Promise<PushOrderDevice> => {
  const device = await PushOrderDevice.open(name, server);
  devices.push(device);
  return device;
};

/** 别的设备拉完之后删掉这一行，推上去 */
const removedElsewhere = async (entity: EntityName, id: string): Promise<void> => {
  const theirs = await open('乙');
  await theirs.pull();
  await theirs.remove(entity, id);
  expect(await theirs.push()).toEqual(DONE);
};

/** 第几次请求写完、回执还没送到时做一件事 */
const afterRequest = async (device: PushOrderDevice, steps: Readonly<Record<number, () => Promise<unknown>>>) => {
  const remote = await device.remote();
  let count = 0;
  remote.afterMerge = async () => {
    count += 1;
    await steps[count]?.();
  };
  return () => {
    remote.afterMerge = undefined;
  };
};

/** 没有待推的，再推一次也没有请求；拉取之后三方一致 */
const expectSettled = async (mine: PushOrderDevice): Promise<void> => {
  await expect.poll(() => mine.pendingCount()).toBe(0);
  const sent = server.requests.length;
  expect(await mine.push()).toEqual(DONE);
  expect(server.requests.slice(sent)).toEqual([]);
  await expectAllAgree(server, [mine, await open('核对')]);
};

describe('同一个 id 新建又删掉过，互相抵消：之后被拒照常落到本机，不再重发', { timeout: 60_000 }, () => {
  it('用同一个 id 再建，上级已被别人删掉', async () => {
    const mine = await open('甲');
    const p = await mine.create('Folder', 'P');
    await mine.push();
    const f = await mine.create('File', 'f', p);
    await mine.remove('File', f);
    await mine.push();
    await removedElsewhere('Folder', p);
    await mine.create('File', 'f2', p, f);
    expect((await mine.push()).rejected).toEqual([`File#${f} dependency`]);
    expect((await mine.rows()).filter(row => row.includes(f))).toEqual([]);
    await expectSettled(mine);
  });

  it('再建推上去之后，改名被拒', async () => {
    const mine = await open('甲');
    const f = await mine.create('File', 'f');
    await mine.remove('File', f);
    await mine.push();
    await mine.create('File', 'f2', null, f);
    expect(await mine.push()).toEqual(DONE);
    await server.lock(f);
    await mine.rename('File', f, 'f3');
    expect((await mine.push()).rejected).toEqual([`File#${f} denied`]);
    await expectSettled(mine);
  });

  it('再建推上去之后，挪进别人已删的文件夹被拒：退回原来的文件夹', async () => {
    const mine = await open('甲');
    const [h, k] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'K')];
    const f = await mine.create('File', 'f', h);
    await mine.remove('File', f);
    await mine.push();
    await mine.create('File', 'f', h, f);
    await mine.push();
    await removedElsewhere('Folder', k);
    await mine.move('File', f, k);
    expect((await mine.push()).rejected).toEqual([`File#${f} dependency`]);
    expect(await mine.rows()).toContain(`File ${f} f < ${h}`);
    await expectSettled(mine);
  });

  it('抵消的两条在前一段，后一段用原来的 id 重建被拒：一次推送就结清', async () => {
    const mine = await open('甲');
    const [old, t, q] = [
      await mine.create('Shelf', '历史'),
      await mine.create('Shelf', 'T'),
      await mine.create('Shelf', 'Q')
    ];
    const book = await mine.create('Book', '书', old);
    await mine.push();
    await removedElsewhere('Shelf', q);
    const x = await mine.create('Shelf', 'X');
    await mine.remove('Shelf', x);
    await mine.move('Book', book, t);
    await mine.remove('Shelf', old);
    await mine.create('Shelf', '历史');
    await mine.create('Shelf', 'X', q, x);
    expect((await mine.push()).rejected).toEqual([`Shelf#${x} dependency`]);
    await expectSettled(mine);
  });
});

describe('挪进去的上级不在远端：原来的行一条不少', { timeout: 60_000 }, () => {
  it('别人删掉了要挪进去的文件夹，先拉再推：文件回到原来的文件夹', async () => {
    const mine = await open('甲');
    const [h, k] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'K')];
    const x = await mine.create('File', 'x', h);
    await mine.push();
    await removedElsewhere('Folder', k);
    await mine.move('File', x, k);
    await mine.pull();
    expect((await mine.push()).rejected).toEqual([`File#${x} dependency`]);
    expect(await mine.rows()).toEqual([`File ${x} x < ${h}`, `Folder ${h} H < -`].sort());
    await expectSettled(mine);
  });

  it.each(['File', 'Task', 'Note'] as const)('挪进一个被拒的新文件夹：%s 回到原来的文件夹', async entity => {
    const mine = await open('甲');
    const [p, h] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'H')];
    const x = await mine.create(entity, 'x', h);
    await mine.push();
    await removedElsewhere('Folder', p);
    const n = await mine.create('Folder', 'N', p);
    await mine.move(entity, x, n);
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(rejected.sort()).toEqual([`${entity}#${x} dependency`, `Folder#${n} dependency`].sort());
    await mine.pull();
    expect(await mine.rows()).toEqual([`${entity} ${x} x < ${h}`, `Folder ${h} H < -`].sort());
    await expectSettled(mine);
  });

  it('整个文件夹挪进被拒的新文件夹：里面没动过的文件也都在', async () => {
    const mine = await open('甲');
    const [p, h] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'H')];
    const x = await mine.create('Folder', 'x', h);
    const f = await mine.create('File', 'f', x);
    await mine.push();
    await removedElsewhere('Folder', p);
    await mine.move('Folder', x, await mine.create('Folder', 'N', p));
    await mine.push();
    const rows = await mine.rows();
    expect(rows).toContain(`Folder ${x} x < ${h}`);
    expect(rows).toContain(`File ${f} f < ${x}`);
    await expectSettled(mine);
  });

  it('途中又删掉了原来的文件夹：这一次先留着、不报错，下一次推送就结清', async () => {
    const mine = await open('甲');
    const [h, n] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'N')];
    const x = await mine.create('File', 'x', h);
    await mine.push();
    await server.lock(x);
    await mine.move('File', x, n);
    const stop = await afterRequest(mine, { 1: () => mine.remove('Folder', h) });
    expect(await mine.push()).toMatchObject({ failures: [], rejected: [`File#${x} denied`] });
    stop();
    expect((await mine.push()).rejected.sort()).toEqual([`File#${x} denied`, `Folder#${h} dependency`]);
    expect(await mine.rows()).toContain(`File ${x} x < ${h}`);
    await expectSettled(mine);
  });

  // 已知限制：拉取删掉 K 时本机级联删掉了 x 和里面的 f；远端只拒绝了 x，f 没有回执，补不回来
  it('先拉再推，挪的是整个文件夹：文件夹补得回来，里面没动过的文件补不回来（记下现在的结果）', async () => {
    const mine = await open('甲');
    const [h, k] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'K')];
    const x = await mine.create('Folder', 'x', h);
    const f = await mine.create('File', 'f', x);
    await mine.push();
    await removedElsewhere('Folder', k);
    await mine.move('Folder', x, k);
    await mine.pull();
    expect((await mine.push()).rejected).toEqual([`Folder#${x} dependency`]);
    await mine.pull();
    expect(await mine.rows()).toEqual([`Folder ${h} H < -`, `Folder ${x} x < ${h}`].sort());
    expect(await serverRows(server)).toContain(`File ${f} f < ${x}`);
  });

  it('旧书架改了名，名字给了被拒的新书架：两边的名字都退得回去', async () => {
    const mine = await open('甲');
    const [p, old] = [await mine.create('Shelf', 'P'), await mine.create('Shelf', '历史')];
    const book = await mine.create('Book', '书', old);
    await mine.push();
    await removedElsewhere('Shelf', p);
    await server.lock(old);
    await mine.rename('Shelf', old, '历史（旧）');
    const wrapper = await mine.create('Shelf', '新来的', p);
    await mine.move('Shelf', old, wrapper);
    await mine.rename('Shelf', wrapper, '历史');
    expect((await mine.push()).failures).toEqual([]);
    const rows = await mine.rows();
    expect(rows).toContain(`Shelf ${old} 历史 < -`);
    expect(rows).toContain(`Book ${book} 书 < ${old}`);
    await expectSettled(mine);
  });
});

describe('旧书架不让改名，名字给了中途待过已删上级、最后挪到别处的新书架', { timeout: 60_000 }, () => {
  const nameTaken = async () => {
    const mine = await open('甲');
    const [p, q, old] = [
      await mine.create('Shelf', 'P'),
      await mine.create('Shelf', 'Q'),
      await mine.create('Shelf', '历史')
    ];
    await mine.push();
    await removedElsewhere('Shelf', p);
    await server.lock(old);
    await mine.rename('Shelf', old, '历史（旧）');
    const fresh = await mine.create('Shelf', '新来的', p);
    await mine.move('Shelf', old, fresh);
    return { mine, q, old, fresh };
  };

  // 已知限制：名字让不出来，新书架又要用它，推送一直推不完
  it('先挪走、后用上名字：报唯一冲突，不丢，换个名字就推得完', async () => {
    const { mine, q, old, fresh } = await nameTaken();
    await mine.move('Shelf', fresh, q);
    await mine.rename('Shelf', fresh, '历史');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect((await mine.push()).failures.join()).toContain('unique');
      expect(await mine.rows()).toContain(`Shelf ${fresh} 历史 < ${q}`);
    }
    await mine.rename('Shelf', fresh, '新的历史');
    expect(await mine.push()).toMatchObject({ failures: [], rejected: [`Shelf#${old} denied`] });
    const settled = [`Shelf ${fresh} 新的历史 < ${q}`, `Shelf ${old} 历史 < -`];
    expect(await mine.rows()).toEqual(expect.arrayContaining(settled));
    expect(await serverRows(server)).toEqual(expect.arrayContaining(settled));
    await expectSettled(mine);
  });

  // 新书架两边都没有，是 `push-removed-parent.spec.ts` 里的那条限制
  it('先用上名字、后挪走：一次就结清，旧书架退回原名', async () => {
    const { mine, q, old, fresh } = await nameTaken();
    await mine.rename('Shelf', fresh, '历史');
    await mine.move('Shelf', fresh, q);
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(rejected).toEqual(expect.arrayContaining([`Shelf#${fresh} dependency`, `Shelf#${old} denied`]));
    expect(await mine.rows()).toContain(`Shelf ${old} 历史 < -`);
    await expectSettled(mine);
  });
});

describe('同一行后来的改动已经收下，过时的那一条不再重发', { timeout: 60_000 }, () => {
  /** r 先挪到 N、后挪到 H2，中间一次书架换手把日志切成两段：前一段的挪动被拒，后一段的收下 */
  const moveTwice = async () => {
    const mine = await open('甲');
    const [s, h, n, k] = [
      await mine.create('Shelf', 'S'),
      await mine.create('Shelf', '历史'),
      await mine.create('Shelf', 'N'),
      await mine.create('Shelf', 'K')
    ];
    const [r, b] = [await mine.create('Book', 'r', s), await mine.create('Book', 'b', h)];
    await mine.push();
    const change = async (): Promise<string> => {
      await mine.move('Book', r, n);
      await mine.move('Book', b, k);
      await mine.remove('Shelf', h);
      const h2 = await mine.create('Shelf', '历史');
      await mine.move('Book', r, h2);
      return h2;
    };
    return { mine, r, n, change };
  };

  it('途中改了名，拒绝的原因消失：不把旧位置写回去', async () => {
    const { mine, r, change } = await moveTwice();
    await server.lock(r);
    const h2 = await change();
    const stop = await afterRequest(mine, {
      1: () => server.unlock(r),
      4: () => mine.rename('Book', r, '新名')
    });
    expect((await mine.push()).rejected).toEqual([`Book#${r} denied`]);
    stop();
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toContain(`Book ${r} 新名 < ${h2}`);
    await expectSettled(mine);
  });

  it('途中改了名，拒绝的原因还在：改名保得住', async () => {
    const { mine, r, n, change } = await moveTwice();
    await removedElsewhere('Shelf', n);
    const h2 = await change();
    const stop = await afterRequest(mine, { 4: () => mine.rename('Book', r, '新名') });
    expect((await mine.push()).rejected).toEqual([`Book#${r} dependency`]);
    stop();
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toContain(`Book ${r} 新名 < ${h2}`);
    await expectSettled(mine);
  });

  it('前一段被拒的还改了别的字段：后来没再写过的字段退回远端的样子', async () => {
    const { mine, r, change } = await moveTwice();
    await server.lock(r);
    await mine.rename('Book', r, '被拒的名字');
    const h2 = await change();
    let k2 = '';
    const stop = await afterRequest(mine, {
      1: () => server.unlock(r),
      4: async () => {
        k2 = await mine.create('Shelf', 'K2');
        await mine.move('Book', r, k2);
      }
    });
    expect((await mine.push()).rejected).toEqual([`Book#${r} denied`]);
    stop();
    expect(await serverRows(server)).toContain(`Book ${r} r < ${h2}`);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toContain(`Book ${r} r < ${k2}`);
    await expectSettled(mine);
  });

  it('后面还有一段没送到：下次只推那一段', async () => {
    const { mine, r, n, change } = await moveTwice();
    const m = await mine.create('Shelf', '现在');
    const c = await mine.create('Book', 'c', m);
    await mine.push();
    await removedElsewhere('Shelf', n);
    const h2 = await change();
    await mine.move('Book', c, h2);
    await mine.remove('Shelf', m);
    const h3 = await mine.create('Shelf', '现在');
    await mine.move('Book', r, h3);
    await mine.rename('Book', r, '新名');
    const before = server.requests.length;
    const remote = await mine.remote();
    remote.beforeMerge = async () => {
      if (server.requests.slice(before).at(-1)?.includes(`建 Shelf#${h3}`)) throw new Error('网络断了');
    };
    const { failures, rejected } = await mine.push();
    remote.beforeMerge = undefined;
    expect(failures).toEqual(['Book: Error: 网络断了']);
    expect(rejected).toEqual([`Book#${r} dependency`]);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toContain(`Book ${r} 新名 < ${h3}`);
    await expectSettled(mine);
  });
});

it('同一行一次推送里被拒两次、前一次要等别的行：两次一起留着，下一次都推得上去', { timeout: 60_000 }, async () => {
  const mine = await open('甲');
  const [s, h, k, p] = [
    await mine.create('Shelf', 'S'),
    await mine.create('Shelf', '历史'),
    await mine.create('Shelf', 'K'),
    await mine.create('Shelf', 'P')
  ];
  const [r, b] = [await mine.create('Book', 'r', s), await mine.create('Book', 'b', h)];
  await mine.push();
  await removedElsewhere('Shelf', p);
  const x = await mine.create('Shelf', 'X', p);
  await mine.move('Book', r, x);
  await mine.move('Book', b, k);
  await mine.remove('Shelf', h);
  const h2 = await mine.create('Shelf', '历史');
  await mine.move('Book', r, h2);
  // X 途中挪出了已经没了的 P，留到下一次；书的第二次挪动这时才被锁住
  const stop = await afterRequest(mine, {
    1: () => mine.move('Shelf', x, null),
    2: () => server.lock(r)
  });
  const { failures, rejected } = await mine.push();
  stop();
  expect(failures).toEqual([]);
  expect(rejected.sort()).toEqual([`Book#${r} denied`, `Book#${r} dependency`, `Shelf#${x} dependency`]);
  expect(await mine.rows()).toContain(`Book ${r} r < ${h2}`);
  await server.unlock(r);
  expect(await mine.push()).toEqual(DONE);
  expect(await serverRows(server)).toContain(`Book ${r} r < ${h2}`);
  await expectSettled(mine);
});

describe('被拒的新文件夹留到下一次再推，它下面的也一起留着', { timeout: 60_000 }, () => {
  it('途中把它挪到了别处：文件夹、里层文件夹与文件都推得上去', async () => {
    const mine = await open('甲');
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    await mine.push();
    await removedElsewhere('Folder', p);
    const r = await mine.create('Folder', 'R', p);
    const inner = await mine.create('Folder', '里', r);
    const f = await mine.create('File', 'f', inner);
    const stop = await afterRequest(mine, { 1: () => mine.move('Folder', r, q) });
    await mine.push();
    stop();
    expect(await mine.rows()).toContain(`File ${f} f < ${inner}`);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual(
      [`File ${f} f < ${inner}`, `Folder ${inner} 里 < ${r}`, `Folder ${q} Q < -`, `Folder ${r} R < ${q}`].sort()
    );
    await expectSettled(mine);
  });

  it('途中只改了名：再推还是被拒，都退回，不会一直重发', async () => {
    const mine = await open('甲');
    const p = await mine.create('Folder', 'P');
    await mine.push();
    await removedElsewhere('Folder', p);
    const r = await mine.create('Folder', 'R', p);
    const f = await mine.create('File', 'f', r);
    const stop = await afterRequest(mine, { 1: () => mine.rename('Folder', r, 'R2') });
    await mine.push();
    stop();
    expect((await mine.push()).rejected.sort()).toEqual([`File#${f} dependency`, `Folder#${r} dependency`]);
    expect((await mine.rows()).filter(row => row.includes(f) || row.includes(r))).toEqual([]);
    await expectSettled(mine);
  });
});

describe('挪动被拒，子分支也改过这一行', { timeout: 60_000 }, () => {
  it('没改过的字段退回远端的样子：切回主分支，文件在原来的文件夹里，再删那个文件夹之前看得见它', async () => {
    const mine = await open('甲');
    const [h, n] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'N')];
    const x = await mine.create('File', 'x', h);
    await mine.push();
    await server.lock(x);
    await mine.move('File', x, n);
    await mine.remove('Folder', h);
    await mine.fork('feature');
    await mine.rename('File', x, 'x2');
    expect((await mine.push()).rejected.sort()).toEqual([`File#${x} denied`, `Folder#${h} dependency`]);
    expect(await mine.rows()).toContain(`File ${x} x2 < ${h}`);
    await mine.switchTo('main');
    expect(await mine.rows()).toEqual(await serverRows(server));
    await expectSettled(mine);
  });

  it('改的是同一个字段：子分支的不动，切走再切回来还是子分支的', async () => {
    const mine = await open('甲');
    const x = await mine.create('File', 'x');
    await mine.push();
    await server.lock(x);
    await mine.rename('File', x, '主分支的');
    await mine.fork('feature');
    await mine.rename('File', x, '子分支的');
    expect((await mine.push()).rejected).toEqual([`File#${x} denied`]);
    expect(await mine.rows()).toEqual([`File ${x} 子分支的 < -`]);
    await mine.switchTo('main');
    await mine.switchTo('feature');
    expect(await mine.rows()).toEqual([`File ${x} 子分支的 < -`]);
  });

  it.each([true, false])('子分支上又删掉了它原来的文件夹（这一行也改过：%s）：推送不会卡住', async isTouched => {
    const mine = await open('甲');
    const [h, k] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'K')];
    const x = await mine.create('File', 'x', h);
    await mine.push();
    await server.lock(x);
    await mine.move('File', x, k);
    await mine.fork('feature');
    if (isTouched) await mine.rename('File', x, 'x2');
    await mine.remove('Folder', h);
    expect((await mine.push()).failures).toEqual([]);
    expect(await mine.push()).toEqual(DONE);
  });
});
