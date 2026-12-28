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

/** 新建时回执丢了的那一行：远端已经有了，本机看着像没推过 */
const pushUnheard = async (device: PushOrderDevice): Promise<void> => {
  const remote = await device.remote();
  remote.afterMerge = async () => {
    throw new Error('回执丢了');
  };
  expect((await device.push()).failures).toHaveLength(1);
  remote.afterMerge = undefined;
};

describe('挪动写成了新建、被远端拒绝：旧上级一样留下', { timeout: 60_000 }, () => {
  it('新建的回执丢了，接着挪走、删掉旧上级，远端已经不许改它', async () => {
    const mine = await open('甲');
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    await mine.push();
    const c = await mine.create('File', 'C', p);
    await pushUnheard(mine);
    await server.lock(c);
    await mine.move('File', c, q);
    await mine.remove('Folder', p);
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(rejected.sort()).toEqual([`File#${c} denied`, `Folder#${p} dependency`]);
    expect(await serverRows(server)).toEqual([`File ${c} C < ${p}`, `Folder ${p} P < -`, `Folder ${q} Q < -`].sort());
    await agree(mine);
  });

  it('新建的回执丢了，接着挪走、删掉旧上级，要挪进去的已被别人删掉', async () => {
    const mine = await open('甲');
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    await mine.push();
    const c = await mine.create('File', 'C', p);
    await pushUnheard(mine);
    const theirs = await open('乙');
    await theirs.pull();
    await theirs.remove('Folder', q);
    expect(await theirs.push()).toEqual(DONE);
    await mine.move('File', c, q);
    await mine.remove('Folder', p);
    const { rejected } = await mine.push();
    expect(rejected.sort()).toEqual([`File#${c} dependency`, `Folder#${p} dependency`]);
    expect(await serverRows(server)).toEqual([`File ${c} C < ${p}`, `Folder ${p} P < -`].sort());
    await expectAllAgree(server, [mine, theirs]);
  });

  it('删掉再用原来的 id 建到别处', async () => {
    const mine = await open('甲');
    const [old, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
    const f = await mine.create('File', '文件', old);
    await mine.push();
    await server.lock(f);
    await mine.remove('File', f);
    await mine.create('File', '文件', target, f);
    await mine.remove('Folder', old);
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(rejected.sort()).toEqual([`File#${f} denied`, `Folder#${old} dependency`]);
    expect(await serverRows(server)).toEqual(
      [`File ${f} 文件 < ${old}`, `Folder ${old} 旧 < -`, `Folder ${target} 新 < -`].sort()
    );
    await agree(mine);
  });

  it('连同上级一起删掉、再用原来的 id 建到别处，别人刚在它下面加了文件：都还在', async () => {
    const mine = await open('甲');
    const [h, n] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'N')];
    const x = await mine.create('Folder', 'x', h);
    await mine.push();
    const theirs = await open('乙');
    await theirs.pull();
    const t = await theirs.create('File', '乙的', x);
    expect(await theirs.push()).toEqual(DONE);
    await server.lock(x);
    await mine.remove('Folder', h);
    await mine.create('Folder', 'x', n, x);
    const { rejected } = await mine.push();
    expect(rejected.sort()).toEqual([`Folder#${x} denied`, `Folder#${h} dependency`].sort());
    expect(await serverRows(server)).toEqual(
      [`File ${t} 乙的 < ${x}`, `Folder ${h} H < -`, `Folder ${n} N < -`, `Folder ${x} x < ${h}`].sort()
    );
    await expectAllAgree(server, [mine, theirs]);
  });
});

describe('推到一半停下，被拒的已经记到本机', { timeout: 60_000 }, () => {
  /** 删「锁住的」被拒，改「别的」没送到 */
  const refuseThenStop = async () => {
    const mine = await open('甲');
    const [other, locked] = [await mine.create('Folder', '别的'), await mine.create('Folder', '锁住的')];
    await mine.push();
    await server.lock(locked);
    await mine.rename('Folder', other, '别的（改）');
    await mine.remove('Folder', locked);
    const recover = await failRequest(mine, 2);
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual(['Folder: Error: 网络断了']);
    expect(rejected).toEqual([`Folder#${locked} denied`]);
    recover();
    return { mine, other, locked };
  };

  it('不能再撤销，跳过它撤销前一步；再推，两边一致', async () => {
    const { mine, other, locked } = await refuseThenStop();
    await expect.poll(() => mine.undoableCount()).toBe(1);
    await mine.undo();
    const kept = [`Folder ${locked} 锁住的 < -`, `Folder ${other} 别的 < -`].sort();
    expect(await mine.rows()).toEqual(kept);
    await mine.redo();
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toContain(`Folder ${locked} 锁住的 < -`);
    await agree(mine);
  });

  it('不算待推；推完之后归零', async () => {
    const { mine } = await refuseThenStop();
    expect(await mine.pendingCount()).toBe(1);
    expect(await mine.push()).toEqual(DONE);
    await expect.poll(() => mine.pendingCount()).toBe(0);
    await agree(mine);
  });

  it('被拒的修改也不能撤销再重做', async () => {
    const mine = await open('甲', { batchSize: 1 });
    const [locked, other] = [await mine.create('Folder', '锁住的'), await mine.create('Folder', '别的')];
    await mine.push();
    await server.lock(locked);
    await mine.rename('Folder', locked, '锁住的（改）');
    await mine.rename('Folder', other, '别的（改）');
    const recover = await failRequest(mine, 2);
    await mine.push();
    recover();
    await expect.poll(() => mine.undoableCount()).toBe(1);
    await mine.undo();
    await mine.undo();
    await mine.redo();
    await mine.redo();
    expect(await mine.push()).toEqual(DONE);
    expect(await mine.rows()).toEqual([`Folder ${locked} 锁住的 < -`, `Folder ${other} 别的（改） < -`].sort());
    await agree(mine);
  });

  it('删掉被拒、后面还有用原来的 id 重建的没推：本机不退回旧值，接着推得上去', async () => {
    const mine = await open('甲');
    const [h, t] = [await mine.create('Shelf', '历史'), await mine.create('Shelf', '其他')];
    const x = await mine.create('Shelf', 'X旧');
    const b = await mine.create('Book', '书', h);
    await mine.push();
    await server.lock(x);
    await mine.move('Book', b, t);
    await mine.remove('Shelf', x);
    await mine.remove('Shelf', h);
    await mine.create('Shelf', '历史');
    await mine.create('Shelf', 'X新', null, x);
    const recover = await failRequest(mine, 4);
    expect((await mine.push()).failures).toHaveLength(1);
    expect(await mine.rows()).toContain(`Shelf ${x} X新 < -`);
    recover();
    await server.unlock(x);
    await mine.push();
    expect(await titleOf('Shelf', x)).toBe('X新');
    await agree(mine);
  });

  it('留下的上级后面还有用原来的 id 重建的没推：本机不退回旧值，接着推得上去', async () => {
    const mine = await open('甲');
    const [h, t] = [await mine.create('Shelf', '历史'), await mine.create('Shelf', '其他')];
    const [x, b] = [await mine.create('Shelf', 'X旧'), await mine.create('Book', '书', h)];
    const c = await mine.create('Book', '锁住的', x);
    await mine.push();
    await server.lock(c);
    await mine.move('Book', b, t);
    await mine.move('Book', c, t);
    await mine.remove('Shelf', x);
    await mine.remove('Shelf', h);
    await mine.create('Shelf', '历史');
    await mine.create('Shelf', 'X新', null, x);
    const recover = await failRequest(mine, 3);
    expect((await mine.push()).failures).toHaveLength(1);
    expect(await mine.rows()).toContain(`Shelf ${x} X新 < -`);
    recover();
    await mine.push();
    const rows = await serverRows(server);
    expect(rows).toContain(`Shelf ${x} X新 < -`);
    expect(rows).toContain(`Book ${c} 锁住的 < ${x}`);
    await agree(mine);
  });
});

describe('挪动被拒，途中又改过这一行', { timeout: 60_000 }, () => {
  /** x 从 H 挪到 N 被拒；请求往返途中又执行了 `meanwhile` */
  const refuseMove = async (meanwhile: (mine: PushOrderDevice, x: string, h: string) => Promise<void>) => {
    const mine = await open('甲');
    const [h, n] = [await mine.create('Folder', 'H'), await mine.create('Folder', 'N')];
    const x = await mine.create('File', 'x', h);
    await mine.push();
    await server.lock(x);
    await mine.move('File', x, n);
    await mine.remove('Folder', h);
    const remote = await mine.remote();
    remote.afterMerge = async () => {
      remote.afterMerge = undefined;
      await meanwhile(mine, x, h);
    };
    expect((await mine.push()).rejected.sort()).toEqual([`File#${x} denied`, `Folder#${h} dependency`]);
    return { mine, h, n, x };
  };

  it('改的是别的字段：两处改动留着，再推一次；这时再删一次恢复的旧上级，不丢', async () => {
    const { mine, h, n, x } = await refuseMove((device, id) => device.rename('File', id, 'x2'));
    expect(await mine.rows()).toEqual([`File ${x} x2 < ${n}`, `Folder ${h} H < -`, `Folder ${n} N < -`].sort());
    await mine.remove('Folder', h);
    expect((await mine.push()).rejected.sort()).toEqual([`File#${x} denied`, `Folder#${h} dependency`]);
    expect(await serverRows(server)).toEqual([`File ${x} x < ${h}`, `Folder ${h} H < -`, `Folder ${n} N < -`].sort());
    await agree(mine);
  });

  it('改的是别的字段，之后远端又许改了：两处改动一起推得上去', async () => {
    const { mine, h, n, x } = await refuseMove((device, id) => device.rename('File', id, 'x2'));
    await server.unlock(x);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual([`File ${x} x2 < ${n}`, `Folder ${h} H < -`, `Folder ${n} N < -`].sort());
    await expect.poll(() => mine.pendingCount()).toBe(0);
    await agree(mine);
  });

  it('又挪到别处，再删一次恢复的旧上级：不丢', async () => {
    let k = '';
    const { mine, h, x } = await refuseMove(async (device, id) => {
      k = await device.create('Folder', 'K');
      await device.move('File', id, k);
    });
    expect(await mine.rows()).toContain(`File ${x} x < ${k}`);
    await mine.remove('Folder', h);
    expect((await mine.push()).rejected.sort()).toEqual([`File#${x} denied`, `Folder#${h} dependency`]);
    expect(await serverRows(server)).toContain(`File ${x} x < ${h}`);
    await agree(mine);
  });

  it('又把它删掉：删除再被拒，就退回远端的样子', async () => {
    const { mine, h, x } = await refuseMove((device, id) => device.remove('File', id));
    expect((await mine.push()).rejected).toEqual([`File#${x} denied`]);
    expect(await mine.rows()).toContain(`File ${x} x < ${h}`);
    await agree(mine);
  });

  it('旧上级也用原来的 id 建了回来：新建的内容不被盖掉，接着推得上去', async () => {
    const { mine, h, x } = await refuseMove(async (device, _, old) => {
      await device.create('Folder', 'H2', null, old);
    });
    expect(await mine.rows()).toContain(`Folder ${h} H2 < -`);
    expect(await mine.push()).toEqual(DONE);
    const rows = await serverRows(server);
    expect(rows).toContain(`Folder ${h} H2 < -`);
    expect(rows).toContain(`File ${x} x < ${h}`);
    await agree(mine);
  });
});

describe('上级那张表失败了，已经推完的下级不算失败', { timeout: 60_000 }, () => {
  it('子分支上改的上级没送到：主分支上改的下级照常算推完', async () => {
    const mine = await open('甲');
    const folder = await mine.create('Folder', 'F');
    const file = await mine.create('File', 'E', folder);
    await mine.push();
    await mine.rename('File', file, 'E2');
    await mine.fork('feature');
    await mine.rename('Folder', folder, 'F2');
    const recover = await failRequest(mine, 2);
    expect((await mine.push()).failures).toEqual(['Folder: Error: 网络断了']);
    recover();
    expect(await mine.push()).toEqual(DONE);
  });

  it('下级只有删除、上级的新建没送到', async () => {
    const mine = await open('甲');
    const file = await mine.create('File', 'E');
    await mine.push();
    await mine.remove('File', file);
    const folder = await mine.create('Folder', 'F');
    const recover = await failRequest(mine, 2);
    expect((await mine.push()).failures).toEqual(['Folder: Error: 网络断了']);
    recover();
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual([`Folder ${folder} F < -`]);
    await agree(mine);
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
