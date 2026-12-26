import { afterEach, describe, expect, it, vi } from 'vitest';
import { PEER_LEFT_WINDOW_MS, PeerPresence } from '../../gateway/peer-presence.js';

/** 在场锁用的是运行时真的 Web Locks：同一进程里的两个实例与两个标签页走同一套排队 */
interface Tab {
  readonly presence: PeerPresence;
  /** 每次报「离开」各带了哪几个 */
  readonly left: string[][];
}

const started: PeerPresence[] = [];
let sequence = 0;

afterEach(() => {
  vi.unstubAllGlobals();
  for (const presence of started.splice(0)) presence.stop(Promise.resolve());
});

/** 一个库上的几个标签页：谁宣布在场，其余的都收到，与广播通道的投递一样 */
const room = (dbName = `peer-${Date.now()}-${(sequence += 1)}`) => {
  const tabs = new Map<string, PeerPresence>();
  return {
    dbName,
    join: (clientId: string): Tab => {
      const left: string[][] = [];
      const presence = new PeerPresence(dbName, clientId, {
        present: () => {
          for (const [other, tab] of tabs) if (other !== clientId) tab.watch(clientId);
        },
        left: ids => left.push([...ids].sort())
      });
      tabs.set(clientId, presence);
      started.push(presence);
      presence.start();
      return { presence, left };
    },
    leave: (clientId: string, closed: Promise<unknown> = Promise.resolve()) => {
      tabs.get(clientId)?.stop(closed);
      tabs.delete(clientId);
    }
  };
};

const lockNames = async (dbName: string): Promise<string[]> => {
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].map(({ name = '' }) => name).filter(name => name.includes(JSON.stringify(dbName)));
};

/** 比合并的间隔长：等这么久还没报离开，就是不会报了 */
const settled = () => new Promise(resolve => setTimeout(resolve, PEER_LEFT_WINDOW_MS + 50));

describe('PeerPresence', () => {
  it('后来的与先来的互相都等得到：谁离开，另一个都知道一次', async () => {
    const { join, leave } = room();
    const first = join('first');
    await settled();
    const second = join('second');
    await settled();
    expect([first.left, second.left]).toEqual([[], []]);

    leave('second');
    await expect.poll(() => first.left).toEqual([['second']]);

    const third = join('third');
    await settled();
    leave('first');
    await expect.poll(() => third.left).toEqual([['first']]);
    expect(first.left).toEqual([['second']]);
  });

  it('同时进来的几个也不漏', async () => {
    const { join, leave } = room();
    const tabs = ['a', 'b', 'c'].map(join);
    await settled();
    leave('b');
    await expect.poll(() => [tabs[0].left, tabs[2].left]).toEqual([[['b']], [['b']]]);
    expect(tabs[1].left).toEqual([]);
  });

  it('一次关掉很多个：只报一次，带上全部编号；之后再走的另报一次', async () => {
    const { join, leave } = room();
    const staying = join('staying');
    const others = Array.from({ length: 10 }, (_, index) => `tab-${index}`);
    for (const id of [...others, 'later']) join(id);
    await settled();

    for (const id of others) leave(id);
    await settled();
    expect(staying.left).toEqual([others]);

    leave('later');
    await expect.poll(() => staying.left).toEqual([others, ['later']]);
  });

  it('陆续离开、一直不停：按间隔报，不等到停下来', async () => {
    const { join, leave } = room();
    const staying = join('staying');
    const others = Array.from({ length: 8 }, (_, index) => `tab-${index}`);
    for (const id of others) join(id);
    await settled();

    let reportedWhileLeaving = 0;
    for (const id of others) {
      leave(id);
      await new Promise(resolve => setTimeout(resolve, PEER_LEFT_WINDOW_MS / 2));
      reportedWhileLeaving = staying.left.length;
    }
    expect(reportedWhileLeaving).toBeGreaterThan(1);
    await settled();
    expect(staying.left.flat().sort()).toEqual(others);
    expect(staying.left.length).toBeLessThan(others.length);
  });

  it('有的离开了、还没报，自己就停下：不再报', async () => {
    const { join, leave } = room();
    const stopping = join('stopping');
    join('other');
    await settled();
    leave('other');
    // 锁已经放开、合并的间隔还没到
    await new Promise(resolve => setTimeout(resolve, PEER_LEFT_WINDOW_MS / 4));
    leave('stopping');
    await settled();
    expect(stopping.left).toEqual([]);
  });

  it('连接关掉之前不算离开：停机途中提交的写入，别人重查时才读得到', async () => {
    const { join, leave } = room();
    const staying = join('staying');
    join('leaving');
    await settled();

    let close!: () => void;
    leave('leaving', new Promise<void>(resolve => (close = resolve)));
    await settled();
    expect(staying.left).toEqual([]);

    close();
    await expect.poll(() => staying.left).toEqual([['leaving']]);
  });

  it('同一个编号离开之后又回来，再离开时照样知道', async () => {
    const { join, leave } = room();
    const staying = join('staying');
    for (const times of [1, 2]) {
      join('returning');
      await settled();
      leave('returning');
      await expect.poll(() => staying.left).toHaveLength(times);
    }
  });

  it('只管自己这个库，名字互相包含的库也分得开', async () => {
    const outer = room();
    const inner = room(`${outer.dbName}":"x`);
    const staying = outer.join('staying');
    inner.join('other-database');
    await settled();
    inner.leave('other-database');
    await settled();
    expect(staying.left).toEqual([]);
  });

  it('自己停下之后不再报别人离开，也不留下排着队的锁', async () => {
    const { dbName, join, leave } = room();
    const stopped = join('stopped');
    join('other');
    await settled();
    leave('stopped');
    leave('other');
    await expect.poll(() => lockNames(dbName)).toEqual([]);
    expect(stopped.left).toEqual([]);
  });

  it('刚开始就停下：锁还没批下来，之后也不会占着', async () => {
    const { dbName, join, leave } = room();
    join('brief');
    leave('brief');
    await settled();
    expect(await lockNames(dbName)).toEqual([]);
  });

  it('环境里没有 Web Locks：什么都不做，也不报错', () => {
    vi.stubGlobal('navigator', {});
    const { join, leave } = room();
    const tab = join('alone');
    tab.presence.watch('someone');
    leave('alone');
    expect(tab.left).toEqual([]);
  });
});
