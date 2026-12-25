/**
 * @fileoverview 推送的先后：移走、删掉旧上级、移进新上级，一起推上去不丢行。
 *
 * @remarks
 * 远端是装了参考 SQL 的 PGlite（`reference-sql-remote-fixture.ts`）：外键动作、拒绝与唯一冲突都由数据库当场判定。
 * 每个用例推完都核对三方：服务器、推的那台、另一台刚拉完的设备。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type DeviceOptions,
  ENTITY_NAMES,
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

/** 推完，三方一致 */
const pushAndAgree = async (mine: PushOrderDevice): Promise<void> => {
  expect(await mine.push()).toEqual(DONE);
  expect(await serverRows(server)).toEqual(await mine.rows());
  await expectAllAgree(server, [mine, await open('乙')]);
};

/** 一批 1 条、2 条、3 条与默认的 1,000 条，切批的位置各不相同 */
const BATCHES = [1, 2, 3, 1000];

describe('移走之后删掉旧的上级', { timeout: 60_000 }, () => {
  const CHILDREN: readonly EntityName[] = ['File', 'Task', 'Note', 'Folder'];

  for (const batchSize of BATCHES) {
    it.each(CHILDREN)(`一批 ${batchSize} 条：%s 移到别的文件夹，删掉旧文件夹`, async child => {
      const mine = await open('甲', { batchSize });
      const [old, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
      const moved = await mine.create(child, '要留下的', old);
      await mine.push();
      await mine.move(child, moved, target);
      await mine.remove('Folder', old);
      await pushAndAgree(mine);
      expect(await serverRows(server)).toContain(`${child} ${moved} 要留下的 < ${target}`);
    });
  }

  it.each(BATCHES)('一批 %s 条：从里层移走，外层连同里层一起删掉', async batchSize => {
    const mine = await open('甲', { batchSize });
    const outer = await mine.create('Folder', '外层');
    const middle = await mine.create('Folder', '中层', outer);
    const inner = await mine.create('Folder', '里层', middle);
    const [kept, dropped] = [await mine.create('File', '留下', inner), await mine.create('File', '一起删', inner)];
    await mine.push();
    await mine.move('File', kept, null);
    await mine.remove('Folder', outer);
    await pushAndAgree(mine);
    const rows = await serverRows(server);
    expect(rows).toEqual([`File ${kept} 留下 < -`]);
    expect(rows.join()).not.toContain(dropped);
  });

  it('里层先挪到别处再删：服务器上它还挂在外层下面，外层也要等', async () => {
    const mine = await open('甲');
    const [outer, elsewhere] = [await mine.create('Folder', '外层'), await mine.create('Folder', '别处')];
    const inner = await mine.create('Folder', '里层', outer);
    const kept = await mine.create('File', '留下', inner);
    await mine.push();
    await mine.move('Folder', inner, elsewhere);
    await mine.move('File', kept, elsewhere);
    await mine.remove('Folder', inner);
    await mine.remove('Folder', outer);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toContain(`File ${kept} 留下 < ${elsewhere}`);
  });

  it('挪了两次：中间那个文件夹也删掉', async () => {
    const mine = await open('甲');
    const [first, second, third] = [
      await mine.create('Folder', '一'),
      await mine.create('Folder', '二'),
      await mine.create('Folder', '三')
    ];
    const moved = await mine.create('File', '文件', first);
    await mine.push();
    await mine.move('File', moved, second);
    await mine.move('File', moved, third);
    for (const id of [first, second]) await mine.remove('Folder', id);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toContain(`File ${moved} 文件 < ${third}`);
  });

  it('只推文件夹这一张表（includeRelated: false）：里层挪走、外层删掉，也不丢', async () => {
    const mine = await open('甲');
    const outer = await mine.create('Folder', '外层');
    const inner = await mine.create('Folder', '里层', outer);
    await mine.push();
    await mine.move('Folder', inner, null);
    await mine.remove('Folder', outer);
    await mine.rx.syncManager.pushRepository('public', 'Folder', { includeRelated: false });
    expect(await serverRows(server)).toEqual([`Folder ${inner} 里层 < -`]);
  });

  it('没有行要离开的删除照旧先推，请求数不变', async () => {
    const mine = await open('甲');
    const [folder, other] = [await mine.create('Folder', '旧'), await mine.create('Folder', '另一个')];
    const [file, moved] = [await mine.create('File', '一起删', folder), await mine.create('Note', '便签', folder)];
    await mine.push();
    server.requests.length = 0;
    await mine.move('Note', moved, other);
    await mine.remove('Folder', folder);
    await mine.create('Folder', '再建一个');
    expect(await mine.push()).toEqual(DONE);
    expect(server.requests.map(request => request.map(line => line.split('#')[0]))).toEqual([
      ['删 File'],
      ['删 Folder'],
      ['建 Folder'],
      ['改 Note']
    ]);
    expect(server.requests[0]).toEqual([`删 File#${file}`]);
  });
});

describe('移进新建的上级', { timeout: 60_000 }, () => {
  it.each(BATCHES)('一批 %s 条：先建甲（里面有文件），再建乙，把甲移进乙', async batchSize => {
    const mine = await open('甲', { batchSize });
    const first = await mine.create('Folder', '甲');
    const file = await mine.create('File', '文件', first);
    const second = await mine.create('Folder', '乙');
    await mine.move('Folder', first, second);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual(
      [`File ${file} 文件 < ${first}`, `Folder ${first} 甲 < ${second}`, `Folder ${second} 乙 < -`].sort()
    );
  });

  it.each(BATCHES)('一批 %s 条：原有的几个文件夹移进一串新建的', async batchSize => {
    const mine = await open('甲', { batchSize });
    const existing = [];
    for (const title of ['一', '二', '三', '四']) existing.push(await mine.create('Folder', title));
    await mine.push();
    const outer = await mine.create('Folder', '新外层');
    const inner = await mine.create('Folder', '新里层');
    await mine.move('Folder', outer, inner);
    for (const id of existing) await mine.move('Folder', id, outer);
    await pushAndAgree(mine);
    expect((await serverRows(server)).filter(row => row.endsWith(`< ${outer}`))).toHaveLength(4);
  });

  it('移动 1,001 条到新建的上级，一批装不下', async () => {
    const mine = await open('甲');
    const ids = Array.from({ length: 1001 }, () => crypto.randomUUID());
    await mine.createTogether(ids.map((id, index) => ['Folder', id, `原有${index}`, null] as const));
    await mine.push();
    const target = await mine.create('Folder', '新上级');
    await mine.moveTogether('Folder', ids, target);
    expect(await mine.push()).toEqual(DONE);
    expect((await serverRows(server)).filter(row => row.endsWith(`< ${target}`))).toHaveLength(1001);
    expect(await serverRows(server)).toEqual(await mine.rows());
  }, 180_000);
});

describe('两张表互相引用', { timeout: 60_000 }, () => {
  it.each(BATCHES)('一批 %s 条：先写旧小组的新成员，再写新小组和它的成员', async batchSize => {
    const mine = await open('甲', { batchSize });
    const team = await mine.create('Team', '老组');
    await mine.push();
    const lead = await mine.create('Member', '老组新来的', team);
    await mine.move('Team', team, lead);
    const [fresh, member] = [crypto.randomUUID(), crypto.randomUUID()];
    await mine.createTogether([
      ['Team', fresh, '新组', member],
      ['Member', member, '新组组长', fresh]
    ]);
    const later = await mine.create('Member', '新组组员', fresh);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual(
      [
        `Member ${lead} 老组新来的 < ${team}`,
        `Member ${member} 新组组长 < ${fresh}`,
        `Member ${later} 新组组员 < ${fresh}`,
        `Team ${team} 老组 < ${lead}`,
        `Team ${fresh} 新组 < ${member}`
      ].sort()
    );
  });

  it.each(BATCHES)('一批 %s 条：成员换到新小组，删掉老组', async batchSize => {
    const mine = await open('甲', { batchSize });
    const team = await mine.create('Team', '老组');
    const [lead, member] = [await mine.create('Member', '组长', team), await mine.create('Member', '组员', team)];
    await mine.move('Team', team, lead);
    await mine.push();
    const fresh = await mine.create('Team', '新组');
    for (const id of [lead, member]) await mine.move('Member', id, fresh);
    await mine.move('Team', fresh, lead);
    await mine.remove('Team', team);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toHaveLength(3);
  });
});

describe('移动被服务器拒绝', { timeout: 60_000 }, () => {
  it.each(BATCHES)('一批 %s 条：旧文件夹也不删，两样一起退回本机', async batchSize => {
    const mine = await open('甲', { batchSize });
    const [outer, target] = [await mine.create('Folder', '外层'), await mine.create('Folder', '新')];
    const old = await mine.create('Folder', '旧', outer);
    const [stuck, free] = [await mine.create('File', '锁住的', old), await mine.create('File', '没锁的', old)];
    await mine.push();
    await server.lock(stuck);
    for (const id of [stuck, free]) await mine.move('File', id, target);
    await mine.remove('Folder', outer);
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(rejected.sort()).toEqual(
      [`File#${stuck} denied`, `Folder#${old} dependency`, `Folder#${outer} dependency`].sort()
    );
    expect(await serverRows(server)).toEqual(
      [
        `File ${free} 没锁的 < ${target}`,
        `File ${stuck} 锁住的 < ${old}`,
        `Folder ${old} 旧 < ${outer}`,
        `Folder ${outer} 外层 < -`,
        `Folder ${target} 新 < -`
      ].sort()
    );
    await expectAllAgree(server, [mine, await open('乙')]);
    // 被拒是终态：再推没有东西可推
    server.requests.length = 0;
    expect(await mine.push()).toEqual(DONE);
    expect(server.requests).toEqual([]);
  });

  it('要移的那一行服务器上已经没有了：旧文件夹照删', async () => {
    const mine = await open('甲');
    const [old, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
    const gone = await mine.create('File', '别人删了的', old);
    await mine.push();
    const other = await open('乙');
    await other.pull();
    await other.remove('File', gone);
    await other.push();
    await mine.move('File', gone, target);
    await mine.remove('Folder', old);
    expect(await mine.push()).toEqual({ failures: [], rejected: [`File#${gone} gone`] });
    expect(await serverRows(server)).toEqual([`Folder ${target} 新 < -`]);
    await expectAllAgree(server, [mine, other]);
  });
});

describe('同步途中还在改', { timeout: 60_000 }, () => {
  it.each([1, 2, 3])('第 %s 次请求发出之前，又把文件移走、把文件夹删掉', async at => {
    const mine = await open('甲');
    const [old, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
    const [moved, doomed] = [await mine.create('File', '要留下的', old), await mine.create('File', '先删的', old)];
    await mine.push();
    await mine.remove('File', doomed);
    await mine.rename('Folder', target, '改了名');
    await mine.rename('File', moved, '也改了名');
    const remote = await mine.remote();
    let requests = 0;
    remote.beforeMerge = async () => {
      requests += 1;
      if (requests !== at) return;
      await mine.move('File', moved, target);
      await mine.remove('Folder', old);
    };
    expect(await mine.push()).toEqual(DONE);
    remote.beforeMerge = undefined;
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual(
      [`File ${moved} 也改了名 < ${target}`, `Folder ${target} 改了名 < -`].sort()
    );
  });

  it('规划到一半时移走并删掉：这一轮要么两样都推，要么都不推', async () => {
    const mine = await open('甲');
    const [old, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
    const moved = await mine.create('File', '要留下的', old);
    await mine.push();
    await mine.rename('Folder', target, '改了名');
    const { syncManager } = mine.rx;
    const readBranch = syncManager.getCurrentBranch.bind(syncManager);
    let isFirst = true;
    // 第一张表查完待推变更之前，用户又改了两步
    syncManager.getCurrentBranch = async () => {
      const branch = await readBranch();
      if (!isFirst) return branch;
      isFirst = false;
      await mine.move('File', moved, target);
      await mine.remove('Folder', old);
      return branch;
    };
    expect(await mine.push()).toEqual(DONE);
    syncManager.getCurrentBranch = readBranch;
    await pushAndAgree(mine);
    expect(await serverRows(server)).toContain(`File ${moved} 要留下的 < ${target}`);
  });

  // 各表查到的分支不一样：先查的带着一条子分支的变更，后查的带着另一条的
  it.each([6, 8])('第 %s 次读当前分支之前切到另一条子分支：查到的都推得上去', async at => {
    const mine = await open('甲', { firstChangeId: 1001 });
    for (const entity of ENTITY_NAMES) await mine.create(entity, 'main 上建的');
    for (const branchId of ['side', 'work']) {
      await mine.switchTo('main');
      await mine.fork(branchId);
      for (const entity of ENTITY_NAMES) await mine.create(entity, `${branchId} 上建的`);
    }
    const { syncManager } = mine.rx;
    const readBranch = syncManager.getCurrentBranch.bind(syncManager);
    let reads = 0;
    syncManager.getCurrentBranch = async () => {
      reads += 1;
      if (reads === at) await mine.switchTo('side');
      return readBranch();
    };
    expect(await mine.push()).toEqual(DONE);
    syncManager.getCurrentBranch = readBranch;
    const branches = Object.groupBy(await server.log(), ({ branchId }) => String(branchId));
    expect(branches['main']).toHaveLength(ENTITY_NAMES.length);
    expect((branches['side']?.length ?? 0) + (branches['work']?.length ?? 0)).toBe(ENTITY_NAMES.length);
    expect(Object.keys(branches).sort()).toEqual(['main', 'side', 'work']);
  });
});

describe('名字唯一，又把旧名字用回来', { timeout: 60_000 }, () => {
  it.each(BATCHES)('一批 %s 条：书移到别的书架，删掉旧书架，再建一个同名的', async batchSize => {
    const mine = await open('甲', { batchSize });
    const [old, target] = [await mine.create('Shelf', '历史'), await mine.create('Shelf', '其他')];
    const book = await mine.create('Book', '书', old);
    await mine.push();
    await mine.move('Book', book, target);
    await mine.remove('Shelf', old);
    await mine.create('Shelf', '历史');
    await pushAndAgree(mine);
    expect(await serverRows(server)).toContain(`Book ${book} 书 < ${target}`);
  });

  it.each(BATCHES)('一批 %s 条：新书架顶替旧书架，书搬过去，再改成旧名字', async batchSize => {
    const mine = await open('甲', { batchSize });
    const old = await mine.create('Shelf', '历史');
    const [first, second] = [await mine.create('Book', '书一', old), await mine.create('Book', '书二', old)];
    await mine.push();
    const fresh = await mine.create('Shelf', '历史（新）');
    for (const id of [first, second]) await mine.move('Book', id, fresh);
    await mine.remove('Shelf', old);
    await mine.rename('Shelf', fresh, '历史');
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual(
      [`Book ${first} 书一 < ${fresh}`, `Book ${second} 书二 < ${fresh}`, `Shelf ${fresh} 历史 < -`].sort()
    );
  });

  it('接连顶替两次', async () => {
    const mine = await open('甲');
    let current = await mine.create('Shelf', '历史');
    const book = await mine.create('Book', '书', current);
    await mine.push();
    for (let round = 0; round < 2; round += 1) {
      const next = await mine.create('Shelf', '临时');
      await mine.move('Book', book, next);
      await mine.remove('Shelf', current);
      await mine.rename('Shelf', next, '历史');
      current = next;
    }
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Book ${book} 书 < ${current}`, `Shelf ${current} 历史 < -`].sort());
  });

  it('书移不走，旧书架删不掉，新书架又要它的名字：停下报错，什么都不丢；新书架换个名字就推得完', async () => {
    const mine = await open('甲');
    const old = await mine.create('Shelf', '历史');
    const book = await mine.create('Book', '锁住的', old);
    await mine.push();
    await server.lock(book);
    const fresh = await mine.create('Shelf', '历史（新）');
    await mine.move('Book', book, fresh);
    await mine.remove('Shelf', old);
    await mine.rename('Shelf', fresh, '历史');
    const kept = await mine.rows();

    const { failures } = await mine.push();
    expect(failures.join('\n')).toContain('Shelf');
    expect(failures.join('\n')).toContain(old);
    expect(failures.join('\n')).toContain(fresh);
    expect(await mine.rows()).toEqual(kept);
    expect(await serverRows(server)).toContain(`Book ${book} 锁住的 < ${old}`);

    await mine.rename('Shelf', fresh, '新历史');
    const { failures: none, rejected } = await mine.push();
    expect(none).toEqual([]);
    expect(rejected.sort()).toEqual([`Book#${book} denied`, `Shelf#${old} dependency`].sort());
    expect(await serverRows(server)).toEqual(
      [`Book ${book} 锁住的 < ${old}`, `Shelf ${fresh} 新历史 < -`, `Shelf ${old} 历史 < -`].sort()
    );
    await expectAllAgree(server, [mine]);
  });

  it('搬书、删旧书架、建同名书架在一个事务里：不拆成两半推，停下报错，什么都不丢；换个名字就推得完', async () => {
    const mine = await open('甲');
    const old = await mine.create('Shelf', '历史');
    const book = await mine.create('Book', '书', old);
    await mine.push();
    const before = await serverRows(server);
    const fresh = crypto.randomUUID();
    await mine.replaceTogether('Shelf', old, { id: fresh, title: '历史' }, [['Book', book]]);
    const kept = await mine.rows();
    expect(kept).toEqual([`Book ${book} 书 < ${fresh}`, `Shelf ${fresh} 历史 < -`].sort());

    const { failures } = await mine.push();
    for (const part of [old, fresh, 'title', 'push again']) expect(failures.join('\n')).toContain(part);
    expect(await mine.rows()).toEqual(kept);
    expect(await serverRows(server)).toEqual(before);

    await mine.rename('Shelf', fresh, '新历史');
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Book ${book} 书 < ${fresh}`, `Shelf ${fresh} 新历史 < -`].sort());
  });

  it('顶替写在一个事务里，之前已经让出过名字：切在这个事务前面，事务里的改动一起推', async () => {
    const mine = await open('甲', { batchSize: 1000 });
    const old = await mine.create('Shelf', '历史');
    const middle = await mine.create('Shelf', '中间');
    const [first, second] = [await mine.create('Book', '书一', old), await mine.create('Book', '书二', middle)];
    await mine.push();
    server.requests.length = 0;
    await mine.move('Book', first, middle);
    await mine.remove('Shelf', old);
    const fresh = crypto.randomUUID();
    await mine.replaceTogether('Shelf', middle, { id: fresh, title: '历史' }, [
      ['Book', first],
      ['Book', second]
    ]);
    expect(await mine.push()).toEqual(DONE);
    expect(server.requests).toEqual([
      [`改 Book#${first}`],
      [`删 Shelf#${old}`],
      [`建 Shelf#${fresh}`],
      [`改 Book#${first}`, `改 Book#${second}`],
      [`删 Shelf#${middle}`]
    ]);
    await expectAllAgree(server, [mine, await open('乙')]);
  });

  // 修改之间排不出先后：两条都要对方现在的名字。日志里经过的临时名字压缩之后就没有了，这种不在这里解决
  it('原有的两个书架互换名字：停下报错，什么都不丢；其中一个先换成别的名字推一次，就换得过来', async () => {
    const mine = await open('甲');
    const [first, second] = [await mine.create('Shelf', '甲架'), await mine.create('Shelf', '乙架')];
    await mine.push();
    const before = await serverRows(server);
    await mine.rename('Shelf', first, '临时');
    await mine.rename('Shelf', second, '甲架');
    await mine.rename('Shelf', first, '乙架');
    const kept = await mine.rows();
    expect((await mine.push()).failures).toHaveLength(1);
    expect(await mine.rows()).toEqual(kept);
    expect(await serverRows(server)).toEqual(before);

    await mine.rename('Shelf', first, '临时');
    expect(await mine.push()).toEqual(DONE);
    await mine.rename('Shelf', first, '乙架');
    await pushAndAgree(mine);
    expect(await mine.rows()).toEqual(kept);
  });

  it('书移不走，旧书架先让出名字再删：移动与删除分在两段里推，旧书架照样留着', async () => {
    const mine = await open('甲');
    const outer = await mine.create('Shelf', '外层');
    const old = await mine.create('Shelf', '历史', outer);
    const target = await mine.create('Shelf', '其他');
    const book = await mine.create('Book', '锁住的', old);
    await mine.push();
    await server.lock(book);
    await mine.move('Book', book, target);
    await mine.rename('Shelf', old, '旧历史');
    const fresh = await mine.create('Shelf', '历史');
    await mine.remove('Shelf', outer);
    const { failures, rejected } = await mine.push();
    expect(failures).toEqual([]);
    expect(rejected.sort()).toEqual(
      [`Book#${book} denied`, `Shelf#${old} dependency`, `Shelf#${outer} dependency`].sort()
    );
    expect(await serverRows(server)).toEqual(
      [
        `Book ${book} 锁住的 < ${old}`,
        `Shelf ${fresh} 历史 < -`,
        `Shelf ${old} 旧历史 < ${outer}`,
        `Shelf ${outer} 外层 < -`,
        `Shelf ${target} 其他 < -`
      ].sort()
    );
    await expectAllAgree(server, [mine]);
  });
});

describe('先推再拉，拉回来的与刚推的对得上', { timeout: 60_000 }, () => {
  it('推完没拉过的文件夹：移走文件再删它，里面有删不掉的文件，别人又往里加了便签', async () => {
    const mine = await open('甲');
    const [folder, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
    const moved = await mine.create('File', '要留下的', folder);
    const locked = await mine.create('File', '不许删的', folder);
    await mine.push();
    const theirs = await open('丁');
    await theirs.pull();
    const note = await theirs.create('Note', '别人加的', folder);
    expect(await theirs.push()).toEqual(DONE);
    await server.lock(locked);

    await mine.move('File', moved, target);
    await mine.remove('Folder', folder);
    expect(await mine.push()).toEqual({ failures: [], rejected: [`File#${locked} denied`] });
    // 删不掉的那个跟着文件夹被服务器级联带走；文件夹的新建、删除与指着它的便签在同一批里拉回来
    expect(await serverRows(server)).toEqual(
      [`File ${moved} 要留下的 < ${target}`, `Folder ${target} 新 < -`, `Note ${note} 别人加的 < -`].sort()
    );
    await expectAllAgree(server, [mine, theirs, await open('丙')]);
    await mine.rename('File', moved, '还能接着改');
    await pushAndAgree(mine);
  });
});

describe('在 main 上改了没推，分出子分支接着改，一起推送', { timeout: 60_000 }, () => {
  it('main 上新建、子分支上删掉：远端日志里先建后删', async () => {
    const mine = await open('甲', { firstChangeId: 1001 });
    const folder = await mine.create('Folder', '新建的');
    await mine.fork('work');
    await mine.remove('Folder', folder);
    expect(await mine.push()).toEqual(DONE);
    expect((await server.log()).map(({ type, branchId }) => [type, branchId])).toEqual([
      ['INSERT', 'main'],
      ['DELETE', 'work']
    ]);
  });

  it('main 上移走、删旧文件夹，子分支上又删了新文件夹：main 的数据不丢', async () => {
    const mine = await open('甲', { firstChangeId: 1001 });
    const [old, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
    const moved = await mine.create('File', '文件', old);
    await mine.push();
    await mine.move('File', moved, target);
    await mine.remove('Folder', old);
    await mine.fork('work');
    await mine.remove('Folder', target);
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual([`File ${moved} 文件 < ${target}`, `Folder ${target} 新 < -`].sort());
  });
});
