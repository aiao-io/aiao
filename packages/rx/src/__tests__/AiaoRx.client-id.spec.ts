/**
 * @fileoverview 客户端编号与本地库连接的关系：自动生成的编号只配一次本地库连接，重新连上就换新的。
 *
 * 服务端按「客户端编号 + 本机变更编号」给推送去重，本机变更编号从本地库里数。库可能在断开期间被删掉重建，
 * 编号从 1 重新数，所以重新连上本地库时必须换客户端编号，与刷新页面后的新实例一样。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../AiaoRx.js';
import { SyncType } from '../entity/metadata-options.interface.js';
import type { AiaoRxContext } from '../rx.interface.js';
import { createMockAdapter, type MockLocalAdapter } from './fixtures/test-db-setup.js';

const databases = new Set<AiaoRx>();
let databaseSequence = 0;

/** @param created - 本地适配器工厂每次产出的实例都追加到这里 */
const createDatabase = (context?: AiaoRxContext, created: MockLocalAdapter[] = []): AiaoRx => {
  databaseSequence += 1;
  const database = new AiaoRx({
    dbName: `rx-client-id-${databaseSequence}`,
    entities: [],
    sync: { local: { adapter: 'local' }, remote: { adapter: 'remote' }, type: SyncType.Full },
    ...(context ? { context } : {})
  });
  database.adapter('local', db => {
    const adapter = createMockAdapter(db);
    created.push(adapter);
    return adapter;
  });
  database.adapter('remote', db => createMockAdapter(db));
  databases.add(database);
  return database;
};

afterEach(async () => {
  const pending = Array.from(databases);
  databases.clear();
  try {
    await Promise.all(pending.map(database => database.disconnectAll()));
  } finally {
    vi.restoreAllMocks();
  }
});

describe('自动生成的客户端编号', () => {
  it('全部断开、再连上本地库时换一个新的', async () => {
    const database = createDatabase();
    await database.connect('local');
    const before = database.context.clientId;
    expect(before).toBeTruthy();

    await database.disconnectAll();
    await database.connect('local');

    expect(database.context.clientId).toBeTruthy();
    expect(database.context.clientId).not.toBe(before);
  });

  it('只断开本地库、远端一直连着，再连上时同样换新的', async () => {
    const database = createDatabase();
    await database.connect('local');
    await database.connect('remote');
    const before = database.context.clientId;

    await database.disconnect('local');
    await database.connect('local');

    expect(database.context.clientId).toBeTruthy();
    expect(database.context.clientId).not.toBe(before);
  });

  it('每次重新连上都换，应用替换过 context 也一样，其余字段不动', async () => {
    const database = createDatabase({ userId: 'first' });
    await database.connect('local');
    database.context = { ...database.context, userId: 'second' };
    const seen = new Set([database.context.clientId]);

    for (let round = 0; round < 2; round += 1) {
      await database.disconnectAll();
      await database.connect('local');
      seen.add(database.context.clientId);
    }

    expect(seen.size).toBe(3);
    expect(database.context.userId).toBe('second');
  });

  it('第一次连上本地库用的就是 init() 生成的那个，先连远端也不换', async () => {
    const database = createDatabase();
    database.init();
    const generated = database.context.clientId;
    expect(generated).toBeTruthy();

    await database.connect('remote');
    await database.connect('local');

    expect(database.context.clientId).toBe(generated);
  });

  it('只重连远端不换：本地库一直连着，本机变更编号接着数', async () => {
    const database = createDatabase();
    await database.connect('local');
    await database.connect('remote');
    const before = database.context.clientId;

    await database.disconnect('remote');
    await database.connect('remote');

    expect(database.context.clientId).toBe(before);
  });

  it('连着时再调一次 connect() 不换', async () => {
    const database = createDatabase();
    await database.connect('local');
    const before = database.context.clientId;

    await database.connect('local');

    expect(database.context.clientId).toBe(before);
  });

  it('第一次没连上、重试成功时不换：编号还没配过本地库', async () => {
    const created: MockLocalAdapter[] = [];
    const database = createDatabase(undefined, created);
    const adapter = (await database.getAdapter('local')) as MockLocalAdapter;
    adapter.connect.mockRejectedValueOnce(new Error('storage busy'));
    database.init();
    const generated = database.context.clientId;

    await expect(database.connect('local')).rejects.toThrow('storage busy');
    await database.connect('local');

    expect(created).toHaveLength(1);
    expect(database.context.clientId).toBe(generated);
  });
});

describe('应用自己指定的客户端编号', () => {
  it('构造时给的，重新连上本地库也不动', async () => {
    const database = createDatabase({ clientId: 'mine' });
    await database.connect('local');

    await database.disconnectAll();
    await database.connect('local');

    expect(database.context.clientId).toBe('mine');
  });

  it('运行时直接写进 context 的，重新连上本地库也不动', async () => {
    const database = createDatabase();
    await database.connect('local');
    database.context.clientId = 'mine';

    await database.disconnectAll();
    await database.connect('local');

    expect(database.context.clientId).toBe('mine');
  });
});
