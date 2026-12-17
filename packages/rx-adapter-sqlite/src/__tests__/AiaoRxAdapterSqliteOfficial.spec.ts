import type { AiaoRx } from '@aiao/rx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqliteOfficial.js';
import type { SqliteOptions } from '../sqlite-official.interface.js';

const createSqliteClientMock = vi.hoisted(() => vi.fn());

vi.mock('../create_sqlite_client.js', () => ({
  createSqliteClient: createSqliteClientMock
}));

class TestSqliteAdapter extends AiaoRxAdapterSqlite {
  createTestClient() {
    return this.createClient();
  }
}

describe('AiaoRxAdapterSqlite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('应该保留 options，并用 AiaoRX dbName 创建 client', async () => {
    const client = { id: 'client' };
    createSqliteClientMock.mockResolvedValue(client);
    const rx = { config: { dbName: 'adapter-db' } } as AiaoRx;
    const options: SqliteOptions = { batchTimeout: 4 };

    const adapter = new TestSqliteAdapter(rx, options);
    const result = await adapter.createTestClient();

    expect(adapter.name).toBe('sqlite');
    expect(adapter.options).toBe(options);
    expect(createSqliteClientMock).toHaveBeenCalledWith('adapter-db', options);
    expect(result).toBe(client);
  });
});
