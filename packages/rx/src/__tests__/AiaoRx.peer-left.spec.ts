/**
 * @fileoverview 别的标签页离开（US-009）：看得到对方提交的适配器才派 `PEER_LEFT`，核心随后重读活查询。
 *
 * @remarks
 * 两个实例开在同一个库名上，走的是运行时真的 Web Locks 与 BroadcastChannel，与两个标签页一样。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../AiaoRx.js';
import { EntityBase } from '../entity/entity-base.js';
import { Entity } from '../entity/entity.decorator.js';
import { PropertyType, SyncType } from '../entity/metadata-options.interface.js';
import { PEER_LEFT_WINDOW_MS } from '../gateway/peer-presence.js';
import { PEER_LEFT_EVENT, PeerLeftEvent } from '../rx-events.js';
import { createMockAdapter, MockLocalAdapter } from './fixtures/test-db-setup.js';

const databases: AiaoRx[] = [];
let sequence = 0;

afterEach(async () => {
  for (const database of databases.splice(0)) await database.disconnectAll();
});

/** 看得到别的连接提交的适配器：几个标签页打开的是同一份存储 */
class SharedStorageAdapter extends MockLocalAdapter {
  override get seesPeerCommits(): boolean {
    return true;
  }
}

@Entity({ name: 'PeerLeftNote', properties: [{ name: 'title', type: PropertyType.string }] })
class PeerLeftNote extends EntityBase {
  title!: string;
}

const createDatabase = (dbName: string, createAdapter: (rx: AiaoRx) => MockLocalAdapter): AiaoRx => {
  const database = new AiaoRx({
    dbName,
    entities: [PeerLeftNote],
    sync: { local: { adapter: 'sqlite' }, type: SyncType.None }
  });
  database.adapter('sqlite', createAdapter);
  databases.push(database);
  return database;
};

/** 留着的一头连好之后，让另一个实例连上再离开；交回留着的一头收到的 `PEER_LEFT` 次数 */
const countPeerLeft = async (createAdapter: (rx: AiaoRx) => MockLocalAdapter): Promise<number> => {
  const dbName = `peer-left-${Date.now()}-${(sequence += 1)}`;
  const staying = createDatabase(dbName, createAdapter);
  const leaving = createDatabase(dbName, createAdapter);
  const listener = vi.fn();
  staying.addEventListener(PEER_LEFT_EVENT, listener);
  await staying.connect('sqlite');
  await leaving.connect('sqlite');
  await new Promise(resolve => setTimeout(resolve, 50));
  await leaving.disconnectAll();
  await new Promise(resolve => setTimeout(resolve, PEER_LEFT_WINDOW_MS + 150));
  return listener.mock.calls.length;
};

describe('PEER_LEFT 只在重读有用时派', () => {
  it('适配器声明看得到别的连接提交的内容：派一次', async () => {
    expect(await countPeerLeft(rx => new SharedStorageAdapter(rx))).toBe(1);
  });

  it('没有声明的适配器：不派。每个标签页各有一份数据时，重读会让转发来的行消失', async () => {
    expect(await countPeerLeft(createMockAdapter)).toBe(0);
  });
});

describe('PEER_LEFT 之后重读单行查询', () => {
  const ID = '00000000-0000-4000-8000-000000000001';

  it.each([
    ['get', (rx: AiaoRx) => rx.entityManager.getRepository(PeerLeftNote).get(ID)],
    [
      'findOneOrFail',
      (rx: AiaoRx) =>
        rx.entityManager
          .getRepository(PeerLeftNote)
          .findOneOrFail({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: ID }] } })
    ]
  ] as const)('%s：读失败保留那一行；那一行真的没了，与收到删除通知时一样报找不到', async (_type, query) => {
    const adapters: MockLocalAdapter[] = [];
    const rx = createDatabase(`peer-left-row-${Date.now()}-${(sequence += 1)}`, db => {
      adapters.push(new SharedStorageAdapter(db));
      return adapters[0];
    });
    await rx.connect('sqlite');
    const find = vi.mocked(adapters[0].getRepository(PeerLeftNote).find);
    const note = rx.entityManager.createEntityRef(PeerLeftNote, { id: ID, title: '看着的那一行' }, { local: true });
    find.mockResolvedValue([note]);
    const seen: string[] = [];
    const failures: string[] = [];
    query(rx).subscribe({ next: ({ title }) => seen.push(title), error: ({ message }) => failures.push(message) });
    await vi.waitFor(() => expect(seen).toEqual(['看着的那一行']));

    find.mockClear().mockRejectedValueOnce(new Error('读不出来'));
    rx.dispatchEvent(new PeerLeftEvent(['other-tab']));
    await vi.waitFor(() => expect(find).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(failures).toEqual([]);

    find.mockResolvedValue([]);
    rx.dispatchEvent(new PeerLeftEvent(['other-tab']));
    await vi.waitFor(() => expect(failures).toEqual([expect.stringContaining('not found')]));
  });
});
