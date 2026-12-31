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

describe('删上级时置空的外键，空值也算重复：先删上级，远端自己置空', { timeout: 60_000 }, () => {
  it('删掉「照片」，里面也有一个「照片」：一次推完', async () => {
    const mine = await open('甲');
    const outer = await mine.create('Album', '照片');
    const inner = await mine.create('Album', '照片', outer);
    const leaf = await mine.create('Album', '春', inner);
    await mine.push();
    server.requests.length = 0;
    await mine.remove('Album', outer);
    await pushAndAgree(mine);
    expect(server.requests).toEqual([[`删 Album#${outer}`], [`改 Album#${inner}`]]);
    expect(await serverRows(server)).toEqual([`Album ${inner} 照片 < -`, `Album ${leaf} 春 < ${inner}`].sort());
  });

  it.each([true, false])('一个事务里删掉「资料」、再建同名的，里面的「说明」挪进新的：%s', async isMoved => {
    const mine = await open('甲');
    const old = await mine.create('Album', '资料');
    const inner = await mine.create('Album', '说明', old);
    await mine.push();
    const fresh = crypto.randomUUID();
    await mine.together([
      ['remove', 'Album', old, {}],
      ['create', 'Album', fresh, { title: '资料' }],
      ...(isMoved ? [['update', 'Album', inner, { parentId: fresh }] as const] : [])
    ]);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toContain(`Album ${inner} 说明 < ${isMoved ? fresh : '-'}`);
  });

  it('下面的卡片不许改：文件夹照样删得掉，只有卡片被拒', async () => {
    const mine = await open('甲');
    const folder = await mine.create('Folder', '资料');
    const card = await mine.create('Card', '说明', folder);
    await mine.push();
    await server.lock(card);
    await mine.remove('Folder', folder);
    expect(await mine.push()).toEqual({ failures: [], rejected: [`Card#${card} denied`] });
    await server.unlock(card);
    expect(await serverRows(server)).toEqual([`Card ${card} 说明 < -`]);
    await expectAllAgree(server, [mine, await open('乙')]);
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

  it.each(BATCHES)('一批 %s 条：原有的两个书架经过临时名字互换', async batchSize => {
    const mine = await open('甲', { batchSize });
    const [first, second] = [await mine.create('Shelf', '甲架'), await mine.create('Shelf', '乙架')];
    await mine.push();
    await mine.rename('Shelf', first, '临时');
    await mine.rename('Shelf', second, '甲架');
    await mine.rename('Shelf', first, '乙架');
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Shelf ${first} 乙架 < -`, `Shelf ${second} 甲架 < -`].sort());
  });

  it.each([1, 2, 3, 1000])('一批 %s 条：旧书架改名、挪进新书架，另一个新书架接手旧名字', async batchSize => {
    const mine = await open('甲', { batchSize });
    const old = await mine.create('Shelf', 'A');
    await mine.push();
    const outer = await mine.create('Shelf', 'X');
    await mine.rename('Shelf', old, 'B');
    await mine.move('Shelf', old, outer);
    const next = await mine.create('Shelf', 'A');
    const other = await mine.create('Shelf', 'K');
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual(
      [`Shelf ${outer} X < -`, `Shelf ${old} B < ${outer}`, `Shelf ${next} A < -`, `Shelf ${other} K < -`].sort()
    );
  });

  it('书先搬走，删旧书架与建同名书架在一个事务里：搬书单独推在前面', async () => {
    const mine = await open('甲');
    const [old, other] = [await mine.create('Shelf', '历史'), await mine.create('Shelf', '别处')];
    const book = await mine.create('Book', '书', old);
    await mine.push();
    await mine.move('Book', book, other);
    const next = crypto.randomUUID();
    await mine.replaceTogether('Shelf', old, { id: next, title: '历史' }, []);
    server.requests.length = 0;
    expect(await mine.push()).toEqual({ failures: [], rejected: [] });
    expect(server.requests).toEqual([[`改 Book#${book}`], [`删 Shelf#${old}`], [`建 Shelf#${next}`]]);
    await expectAllAgree(server, [mine]);
  });

  it.each([true, false])('一个事务里全部删掉、再照原样建回来（沿用原来的 id：%s）：推得完', async isSameId => {
    const mine = await open('甲');
    const [outer, inner] = [await mine.create('Shelf', '外'), await mine.create('Shelf', '里')];
    await mine.move('Shelf', inner, outer);
    const book = await mine.create('Book', '书', inner);
    await mine.push();
    const [newOuter, newInner, newBook] =
      isSameId ? [outer, inner, book] : [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await mine.together([
      ['remove', 'Book', book, {}],
      ['remove', 'Shelf', inner, {}],
      ['remove', 'Shelf', outer, {}],
      ['create', 'Shelf', newOuter, { title: '外' }],
      ['create', 'Shelf', newInner, { title: '里', parentId: newOuter }],
      ['create', 'Book', newBook, { title: '书（新）', parentId: newInner }]
    ]);
    expect(await mine.push()).toEqual({ failures: [], rejected: [] });
    expect(await serverRows(server)).toEqual(
      [
        `Book ${newBook} 书（新） < ${newInner}`,
        `Shelf ${newInner} 里 < ${newOuter}`,
        `Shelf ${newOuter} 外 < -`
      ].sort()
    );
    await expectAllAgree(server, [mine]);
  });

  it('搬书、删旧书架、建新书架在一个事务里，之后才改成旧名字：切在改名之前', async () => {
    const mine = await open('甲');
    const old = await mine.create('Shelf', '历史');
    const book = await mine.create('Book', '书', old);
    await mine.push();
    const fresh = crypto.randomUUID();
    await mine.replaceTogether('Shelf', old, { id: fresh, title: '历史（新）' }, [['Book', book]]);
    await mine.rename('Shelf', fresh, '历史');
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Book ${book} 书 < ${fresh}`, `Shelf ${fresh} 历史 < -`].sort());
  });

  it.each(BATCHES)('一批 %s 条：旧书架改名让出，收进占用旧名字的新书架', async batchSize => {
    const mine = await open('甲', { batchSize });
    const old = await mine.create('Shelf', '历史');
    await mine.push();
    await mine.rename('Shelf', old, '历史-旧');
    const fresh = await mine.create('Shelf', '历史');
    await mine.move('Shelf', old, fresh);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Shelf ${fresh} 历史 < -`, `Shelf ${old} 历史-旧 < ${fresh}`].sort());
  });

  describe.each(BATCHES)('一批 %s 条：要用的名字占在「删掉后用原来的 id 重建」的书架身上', batchSize => {
    it('重建在接手名字的那个下面', async () => {
      const mine = await open('甲', { batchSize });
      const outer = await mine.create('Shelf', 'H');
      const inner = await mine.create('Shelf', 'D', outer);
      await mine.push();
      await mine.remove('Shelf', outer);
      const next = await mine.create('Shelf', 'D');
      await mine.create('Shelf', 'E', next, inner);
      await pushAndAgree(mine);
      expect(await serverRows(server)).toEqual([`Shelf ${inner} E < ${next}`, `Shelf ${next} D < -`].sort());
    });

    it('重建时用的是接手者原来的名字', async () => {
      const mine = await open('甲', { batchSize });
      const outer = await mine.create('Shelf', 'H');
      const inner = await mine.create('Shelf', 'D', outer);
      const other = await mine.create('Shelf', 'Y');
      await mine.push();
      await mine.remove('Shelf', outer);
      await mine.rename('Shelf', other, 'D');
      await mine.create('Shelf', 'Y', null, inner);
      await pushAndAgree(mine);
      expect(await serverRows(server)).toEqual([`Shelf ${inner} Y < -`, `Shelf ${other} D < -`].sort());
    });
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

describe('没推送过的新行之间换名字：远端还没见过这些名字，上级照样在前', { timeout: 60_000 }, () => {
  it.each(BATCHES)('一批 %s 条：三层书架「1、2、3」，一次保存改成「2、3、4」', async batchSize => {
    const mine = await open('甲', { batchSize });
    const outer = await mine.create('Shelf', '1');
    const middle = await mine.create('Shelf', '2', outer);
    const inner = await mine.create('Shelf', '3', middle);
    const book = await mine.create('Book', '书', inner);
    await mine.together([
      ['update', 'Shelf', inner, { title: '4' }],
      ['update', 'Shelf', middle, { title: '3' }],
      ['update', 'Shelf', outer, { title: '2' }]
    ]);
    await pushAndAgree(mine);
    expect(server.requests.flat()).toEqual([
      ...[outer, middle, inner].map(shelf => `建 Shelf#${shelf}`),
      `建 Book#${book}`
    ]);
    expect(await serverRows(server)).toEqual(
      [
        `Book ${book} 书 < ${inner}`,
        `Shelf ${inner} 4 < ${middle}`,
        `Shelf ${middle} 3 < ${outer}`,
        `Shelf ${outer} 2 < -`
      ].sort()
    );
  });

  it.each(BATCHES)('一批 %s 条：里层改名、挪进外层，外层接手里层的名字，写在一个事务里', async batchSize => {
    const mine = await open('甲', { batchSize });
    const [outer, inner] = [await mine.create('Shelf', '新书架'), await mine.create('Shelf', '小说')];
    const book = await mine.create('Book', '书', inner);
    await mine.together([
      ['update', 'Shelf', inner, { title: '科幻', parentId: outer }],
      ['update', 'Shelf', outer, { title: '小说' }]
    ]);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual(
      [`Book ${book} 书 < ${inner}`, `Shelf ${inner} 科幻 < ${outer}`, `Shelf ${outer} 小说 < -`].sort()
    );
  });

  it('同一个上级下面不能重名的，也一样', async () => {
    const mine = await open('甲');
    const root = await mine.create('Tree', '根');
    await mine.push();
    const [outer, inner] = [await mine.create('Tree', '临时', root), await mine.create('Tree', '资料', root)];
    await mine.together([
      ['update', 'Tree', inner, { parentId: outer }],
      ['update', 'Tree', outer, { title: '资料' }]
    ]);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toContain(`Tree ${inner} 资料 < ${outer}`);
  });

  it('改过两次名，两个旧名字在一个事务里都被别的新行接手：一次推完，中间的名字不写到远端', async () => {
    const mine = await open('甲');
    const inner = await mine.create('Shelf', '无题');
    await mine.rename('Shelf', inner, '草稿');
    const [outer, middle] = [crypto.randomUUID(), crypto.randomUUID()];
    await mine.together([
      ['update', 'Shelf', inner, { title: '定稿' }],
      ['create', 'Shelf', outer, { title: '无题' }],
      ['create', 'Shelf', middle, { title: '草稿', parentId: outer }],
      ['update', 'Shelf', inner, { parentId: middle }]
    ]);
    await pushAndAgree(mine);
    expect(server.requests).toEqual([[outer, middle, inner].map(shelf => `建 Shelf#${shelf}`)]);
  });

  it('改名、再建一个用它原来名字的、挪进去，各存各的：请求不会多', async () => {
    const mine = await open('甲');
    const inner = await mine.create('Shelf', '无题');
    await mine.rename('Shelf', inner, '小说');
    const outer = await mine.create('Shelf', '无题');
    await mine.move('Shelf', inner, outer);
    await pushAndAgree(mine);
    expect(server.requests).toEqual([[outer, inner].map(shelf => `建 Shelf#${shelf}`)]);
  });
});

describe('生效的才不能重名', { timeout: 60_000 }, () => {
  /** 旧方案生效着，下面有一条；推上去 */
  const start = async (batchSize: number) => {
    const mine = await open('甲', { batchSize });
    const old = await mine.create('Plan', 'Pro', true);
    const item = await mine.create('Item', '条目', old);
    await mine.push();
    return { mine, old, item };
  };

  it.each(BATCHES)('一批 %s 条：旧方案先停用，新方案用它的名字，条目搬过去，删掉旧方案', async batchSize => {
    const { mine, old, item } = await start(batchSize);
    await mine.move('Plan', old, false);
    const fresh = await mine.create('Plan', 'Pro', true);
    await mine.move('Item', item, fresh);
    await mine.remove('Plan', old);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Item ${item} 条目 < ${fresh}`, `Plan ${fresh} Pro < true`].sort());
  });

  it.each(BATCHES)('一批 %s 条：条目不搬，跟着旧方案删掉，再用原来的 id 建在新方案下面', async batchSize => {
    const { mine, old, item } = await start(batchSize);
    await mine.move('Plan', old, false);
    const fresh = await mine.create('Plan', 'Pro', true);
    await mine.remove('Plan', old);
    await mine.create('Item', '条目', fresh, item);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Item ${item} 条目 < ${fresh}`, `Plan ${fresh} Pro < true`].sort());
  });

  it.each(['原有的', '新建的'])('旧方案删掉之后，%s草稿才生效', async kind => {
    const mine = await open('甲');
    const old = await mine.create('Plan', 'Pro', true);
    const item = await mine.create('Item', '条目', old);
    const ready = kind === '原有的' ? await mine.create('Plan', 'Pro', false) : undefined;
    await mine.push();
    const draft = ready ?? (await mine.create('Plan', 'Pro', false));
    await mine.move('Item', item, draft);
    await mine.remove('Plan', old);
    await mine.move('Plan', draft, true);
    await pushAndAgree(mine);
    expect(await serverRows(server)).toEqual([`Item ${item} 条目 < ${draft}`, `Plan ${draft} Pro < true`].sort());
  });
});

describe('同一个上级下面不能重名', { timeout: 60_000 }, () => {
  /** 一个项目，下面几个子目录，各有一个文件；推上去 */
  const start = async (names: readonly string[]) => {
    const mine = await open('甲');
    const project = await mine.create('Tree', '项目');
    const pairs = [];
    for (const [index, name] of names.entries()) {
      const child = await mine.create('Tree', `子目录${index}`, project);
      pairs.push({ child, file: await mine.create('Tree', name, child) });
    }
    await mine.push();
    server.requests.length = 0;
    return { mine, project, pairs };
  };

  it('文件逐个挪出子目录、子目录逐个删掉，没有重名：只要两次请求', async () => {
    const { mine, project, pairs } = await start(['文件0', '文件1', '文件2']);
    for (const { child, file } of pairs) {
      await mine.move('Tree', file, project);
      await mine.remove('Tree', child);
    }
    expect(await mine.push()).toEqual(DONE);
    expect(server.requests.map(({ length }) => length)).toEqual([3, 3]);
    await expectAllAgree(server, [mine, await open('乙')]);
  });

  it('文件和它原来的子目录同名：先放到别处，子目录删掉再挪过来', async () => {
    const { mine, project, pairs } = await start(['子目录0', '子目录1']);
    const aside = await mine.create('Tree', '暂放');
    for (const { child, file } of pairs) {
      await mine.move('Tree', file, aside);
      await mine.remove('Tree', child);
      await mine.move('Tree', file, project);
    }
    await pushAndAgree(mine);
    expect(await serverRows(server)).toContain(`Tree ${pairs[0].file} 子目录0 < ${project}`);
  });
});

describe('只在本机中途经过的文件夹', { timeout: 60_000 }, () => {
  it('挪动被拒时也留下：看不出远端到过没有，宁可多留；说明里只说可能还在它下面', async () => {
    const mine = await open('甲');
    const [a, b, c] = [
      await mine.create('Folder', 'A'),
      await mine.create('Folder', 'B'),
      await mine.create('Folder', 'C')
    ];
    const x = await mine.create('File', 'x', a);
    await mine.push();
    await server.lock(x);
    await mine.move('File', x, b);
    await mine.move('File', x, c);
    await mine.remove('Folder', b);
    expect((await mine.push()).rejected.sort()).toEqual([`File#${x} denied`, `Folder#${b} dependency`]);
    const { lastRejections } = mine.rx.syncState.snapshot;
    expect(lastRejections.find(({ entityId }) => entityId === b)?.message).toContain('may still be under it');
    expect(await serverRows(server)).toContain(`Folder ${b} B < -`);
    await expectAllAgree(server, [mine]);
  });
});

// 先删旧上级，远端会把里层一起删掉；只有这样才推得完时才先删，不然里层没写成就丢了
describe('用原来的 id 重建到别处的那一行没写成：旧上级不能已经先删了', { timeout: 60_000 }, () => {
  it('里层用原来的 id 重建到别处被拒，它的名字给了新书架：停下，里层和旧的外层都还在，给新书架换个名字就推完', async () => {
    const mine = await open('甲');
    const [outer, target] = [await mine.create('Shelf', '外'), await mine.create('Shelf', '别处')];
    const inner = await mine.create('Shelf', '里', outer);
    await mine.push();
    const before = await serverRows(server);
    await mine.remove('Shelf', outer);
    await mine.create('Shelf', '里（改）', target, inner);
    const fresh = await mine.create('Shelf', '里');
    await server.lock(inner);
    expect((await mine.push()).failures.join()).toMatch(/unique/i);
    expect(await serverRows(server)).toEqual(before);
    await mine.rename('Shelf', fresh, '新里');
    expect((await mine.push()).rejected.sort()).toEqual([`Shelf#${inner} denied`, `Shelf#${outer} dependency`].sort());
    await server.unlock(inner);
    expect(await serverRows(server)).toEqual([...before, `Shelf ${fresh} 新里 < -`].sort());
    await expectAllAgree(server, [mine]);
  });

  it('一个事务里把里层用原来的 id 重建到别处、又让两个书架互换名字：停下，旧的外层没有先删，里层还在', async () => {
    const mine = await open('甲');
    const [outer, target] = [await mine.create('Shelf', '外'), await mine.create('Shelf', '别处')];
    const inner = await mine.create('Shelf', '里', outer);
    const [first, second] = [await mine.create('Shelf', '一'), await mine.create('Shelf', '二')];
    await mine.push();
    const before = await serverRows(server);
    await mine.together([
      ['remove', 'Shelf', inner, {}],
      ['remove', 'Shelf', outer, {}],
      ['create', 'Shelf', inner, { title: '里', parentId: target }],
      ['update', 'Shelf', first, { title: '临时' }],
      ['update', 'Shelf', second, { title: '一' }],
      ['update', 'Shelf', first, { title: '二' }]
    ]);
    expect((await mine.push()).failures.join()).toMatch(/unique/i);
    expect(await serverRows(server)).toEqual(before);
    await mine.rename('Shelf', first, '三');
    await pushAndAgree(mine);
  });
});

// 都不是先推什么后推什么的事，这一版不改；改好了这里会红，连同 `website/docs/collaboration/sync.md` 的「已知限制」一起改
describe('已知限制：记下现在的结果', { timeout: 60_000 }, () => {
  it.each([
    ['没拉到：文件一起没了', false],
    ['拉到了：先挪走再删，文件还在', true]
  ])('同一行别人也挪了，再删掉远端所在的那个文件夹，本机%s', async (_name, isPulled) => {
    const [mine, theirs] = [await open('甲'), await open('乙')];
    const [h, n, k] = [
      await mine.create('Folder', 'H'),
      await mine.create('Folder', 'N'),
      await mine.create('Folder', 'K')
    ];
    const x = await mine.create('File', 'x', h);
    await mine.push();
    await theirs.pull();
    await theirs.move('File', x, k);
    await theirs.push();
    await mine.move('File', x, n);
    if (isPulled) await mine.pull();
    expect(await mine.rows()).toContain(`File ${x} x < ${n}`);
    await mine.remove('Folder', k);
    expect((await mine.push()).rejected).toEqual(isPulled ? [] : [`File#${x} gone`]);
    const kept = isPulled ? [`File ${x} x < ${n}`] : [];
    expect(await serverRows(server)).toEqual([...kept, `Folder ${h} H < -`, `Folder ${n} N < -`].sort());
    await expectAllAgree(server, [mine, theirs]);
  });

  it('挪动被拒，里层又随外层删掉、用原来的 id 重建，外层的名字给了新书架：外层照样先删，书跟着没了', async () => {
    const mine = await open('甲');
    const [outer, target] = [await mine.create('Shelf', '外'), await mine.create('Shelf', '别处')];
    const inner = await mine.create('Shelf', '里', outer);
    const book = await mine.create('Book', '书', inner);
    await mine.push();
    await mine.move('Book', book, target);
    await mine.together([
      ['remove', 'Shelf', inner, {}],
      ['remove', 'Shelf', outer, {}],
      ['create', 'Shelf', inner, { title: '里', parentId: null }],
      ['create', 'Shelf', crypto.randomUUID(), { title: '外', parentId: null }]
    ]);
    await server.lock(book);
    const { failures, rejected } = await mine.push();
    await server.unlock(book);
    expect({ failures, rejected }).toEqual({ failures: [], rejected: [`Book#${book} denied`] });
    expect((await serverRows(server)).filter(row => row.startsWith('Book'))).toEqual([]);
    await expectAllAgree(server, [mine, await open('乙')]);
  });

  it('书架和里层一起删掉、都用原来的 id 重建，外层接手里层的名字：一批装不下就停下，调大就推完', async () => {
    const mine = await open('甲', { batchSize: 1 });
    const outer = await mine.create('Shelf', '外');
    const inner = await mine.create('Shelf', '里', outer);
    await mine.push();
    await mine.together([
      ['remove', 'Shelf', inner, {}],
      ['remove', 'Shelf', outer, {}],
      ['create', 'Shelf', outer, { title: '里', parentId: null }]
    ]);
    await mine.create('Shelf', '新里', outer, inner);
    const kept = await mine.rows();
    expect((await mine.push()).failures.join()).toMatch(/unique/i);
    expect(await mine.rows()).toEqual(kept);
    expect(await mine.push(1000)).toEqual(DONE);
    expect(await serverRows(server)).toEqual(kept);
  });

  it.each(['挪走', '改名'])(
    '文件夹外面已经有一张同名的卡片，里面那张%s之后删文件夹：唯一冲突停下，先只推卡片再推就推完',
    async kind => {
      const mine = await open('甲');
      const [old, target] = [await mine.create('Folder', '旧'), await mine.create('Folder', '新')];
      await mine.create('Card', '说明');
      const card = await mine.create('Card', '说明', old);
      await mine.push();
      if (kind === '挪走') await mine.move('Card', card, target);
      else await mine.rename('Card', card, '说明二');
      await mine.remove('Folder', old);
      const kept = await mine.rows();
      expect((await mine.push()).failures.join()).toMatch(/unique/i);
      expect(await mine.rows()).toEqual(kept);
      expect(await mine.pushOnly('Card')).toEqual(DONE);
      await pushAndAgree(mine);
      expect(await mine.rows()).toEqual(kept);
    }
  );

  it('同上，相册套相册、挪去的也是新建的：单独推这张表就推完', async () => {
    const mine = await open('甲');
    const old = await mine.create('Album', '旧');
    await mine.create('Album', '说明');
    const moved = await mine.create('Album', '说明', old);
    await mine.push();
    await mine.move('Album', moved, await mine.create('Album', '新'));
    await mine.remove('Album', old);
    const kept = await mine.rows();
    expect((await mine.push()).failures.join()).toMatch(/unique/i);
    expect(await mine.pushOnly('Album')).toEqual(DONE);
    await pushAndAgree(mine);
    expect(await mine.rows()).toEqual(kept);
  });

  it('同上，卡片挪去的文件夹还没推送过：单独推卡片也推不完，撤销删除、推完再删就行', async () => {
    const mine = await open('甲');
    const old = await mine.create('Folder', '旧');
    await mine.create('Card', '说明');
    const card = await mine.create('Card', '说明', old);
    await mine.push();
    await mine.move('Card', card, await mine.create('Folder', '新'));
    await mine.remove('Folder', old);
    const kept = await mine.rows();
    expect((await mine.push()).failures.join()).toMatch(/unique/i);
    expect(await mine.pushOnly('Card')).toEqual({ failures: [], rejected: [`Card#${card} dependency`] });
    expect(await mine.rows()).toEqual(kept);
    await expect.poll(() => mine.undoableCount()).toBeGreaterThan(0);
    await mine.undo();
    expect(await mine.push()).toEqual(DONE);
    await mine.remove('Folder', old);
    await pushAndAgree(mine);
    expect(await mine.rows()).toEqual(kept);
  });

  it('互换名字的两个书架自己也挪进了被拒的新书架：唯一冲突停下，给其中一个换个名字就推完', async () => {
    const [mine, theirs] = [await open('甲'), await open('乙')];
    const [k, l] = [await mine.create('Shelf', 'K'), await mine.create('Shelf', 'L')];
    const [a, b] = [await mine.create('Shelf', 'A'), await mine.create('Shelf', 'B')];
    await mine.push();
    await theirs.pull();
    await theirs.remove('Shelf', k);
    await theirs.push();
    const fresh = await mine.create('Shelf', '新来的', k);
    for (const id of [a, b]) await mine.move('Shelf', id, fresh);
    await mine.rename('Shelf', a, '临时');
    await mine.rename('Shelf', b, 'A');
    await mine.rename('Shelf', a, 'B');
    await mine.move('Shelf', fresh, l);
    const kept = await mine.rows();
    expect((await mine.push()).failures.join()).toMatch(/unique/i);
    expect(await mine.rows()).toEqual(kept);
    await mine.rename('Shelf', a, '没人用的');
    expect(await mine.push()).toEqual(DONE);
    expect(await serverRows(server)).toEqual(
      [
        `Shelf ${l} L < -`,
        `Shelf ${fresh} 新来的 < ${l}`,
        `Shelf ${a} 没人用的 < ${fresh}`,
        `Shelf ${b} A < ${fresh}`
      ].sort()
    );
  });

  it('同一张表里两条新行互相引用：都被拒，本机都删掉', async () => {
    const mine = await open('甲');
    const one = await mine.create('Folder', '一');
    const two = await mine.create('Folder', '二', one);
    await mine.move('Folder', one, two);
    expect((await mine.push()).rejected.sort()).toEqual(
      [`Folder#${one} dependency`, `Folder#${two} dependency`].sort()
    );
    expect(await mine.rows()).toEqual([]);
    await expectAllAgree(server, [mine]);
  });

  it('新建已经写进远端、响应没收到，改名后旧名字给了要挪进去的新书架：唯一冲突停下，拉取一次再推就推完', async () => {
    const mine = await open('甲');
    const inner = await mine.create('Shelf', '里');
    const remote = await mine.remote();
    remote.afterMerge = async () => {
      throw new Error('回执丢了');
    };
    expect((await mine.push()).failures).toHaveLength(1);
    remote.afterMerge = undefined;
    await mine.rename('Shelf', inner, '里（旧）');
    const outer = await mine.create('Shelf', '里');
    await mine.move('Shelf', inner, outer);
    const kept = [`Shelf ${inner} 里（旧） < ${outer}`, `Shelf ${outer} 里 < -`].sort();
    expect((await mine.push()).failures.join()).toContain('Shelf_title_key');
    expect(await mine.rows()).toEqual(kept);
    await mine.pull();
    expect(await mine.push()).toEqual({ failures: [], rejected: [] });
    expect(await serverRows(server)).toEqual(kept);
    await expectAllAgree(server, [mine]);
  });

  it('挪动已经写进远端、响应没收到，撤销这次挪动再删掉目标文件夹：文件一起没了', async () => {
    const mine = await open('甲');
    const [p, q] = [await mine.create('Folder', 'P'), await mine.create('Folder', 'Q')];
    const c = await mine.create('File', 'C', p);
    await mine.push();
    await mine.move('File', c, q);
    const remote = await mine.remote();
    remote.afterMerge = async () => {
      throw new Error('回执丢了');
    };
    expect((await mine.push()).failures).toHaveLength(1);
    remote.afterMerge = undefined;
    await expect.poll(() => mine.undoableCount()).toBe(1);
    await mine.undo();
    expect(await mine.rows()).toContain(`File ${c} C < ${p}`);
    await mine.remove('Folder', q);
    expect(await mine.push()).toEqual({ failures: [], rejected: [] });
    expect(await serverRows(server)).toEqual([`Folder ${p} P < -`]);
    await expectAllAgree(server, [mine]);
  });
});
