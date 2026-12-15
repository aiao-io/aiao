import { describe, expect, it, vi } from 'vitest';
import type { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { PgliteKeyringStorage } from '../../keyring/pglite-keyring-storage.js';

/** 建表前那一次探测：旧名表不在、现名表也不在。 */
const NO_KEYRING_TABLES = { rows: [{ legacySchema: null, current: false }], fields: [], affectedRows: 0 };

/** 只探测、不读行的适配器替身：写路径的用例只走到建表那一步。 */
const probeOnly = () => vi.fn().mockResolvedValueOnce(NO_KEYRING_TABLES);

describe('PgliteKeyringStorage residual', () => {
  it('maps empty/nullish rows to null and only maps unique violations as singleton conflicts', async () => {
    const uniqueViolation = new Error('unique violation');
    Reflect.set(uniqueViolation, 'code', '23505');
    const internalQuery = vi
      .fn()
      .mockResolvedValueOnce(NO_KEYRING_TABLES)
      .mockResolvedValueOnce({ rows: undefined, fields: [], affectedRows: 0 });
    const writeQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [], fields: [], affectedRows: 0 })
      .mockRejectedValueOnce(uniqueViolation);

    const adapter = { internalQuery, writeQuery } as unknown as AiaoRxAdapterPGlite;
    const storage = new PgliteKeyringStorage(adapter);

    await expect(storage.readSingleton()).resolves.toBeNull();

    await expect(
      storage.writeSingleton({
        id: 'singleton',
        createdAt: 1,
        kdf: 'argon2id',
        salt: 's',
        kid: 'k',
        verifier: 'v'
      } as never)
    ).rejects.toMatchObject({ code: 'keyring_singleton_conflict', cause: uniqueViolation });

    // 探测一次 + 读一次；建表那一步只做一次，写入时不再探测
    expect(internalQuery).toHaveBeenCalledTimes(2);
    expect(writeQuery).toHaveBeenCalledTimes(2);
  });

  it('preserves non-unique write failures', async () => {
    const connectionFailure = new Error('connection lost');
    Reflect.set(connectionFailure, 'code', '08006');
    const writeQuery = vi.fn().mockResolvedValueOnce({ rows: [], fields: [], affectedRows: 0 });
    writeQuery.mockRejectedValueOnce(connectionFailure);
    const storage = new PgliteKeyringStorage({
      internalQuery: probeOnly(),
      writeQuery
    } as unknown as AiaoRxAdapterPGlite);

    await expect(
      storage.writeSingleton({
        id: 'singleton',
        createdAt: 1,
        kdf: 'argon2id',
        salt: 's',
        kid: 'k',
        verifier: 'v'
      } as never)
    ).rejects.toBe(connectionFailure);
  });

  it('`.code` 没透出来时，靠 PG 的消息文本仍判成单例冲突', async () => {
    // PGlite 把错误跨 worker 回传、或上层再包一层之后，`.code` 会掉。只认 23505 的那一版
    // 于是把一次主键冲突当成普通写失败原样上抛——而「keyring 里已经有一行了」与
    // 「这一行写不进去」的处置完全不同：前者要去读已有的那行拿 kid/salt，后者要重试或报错。
    const wrapped = new Error('error: duplicate key value violates unique constraint "rx_db_keyring_pkey"');
    const writeQuery = vi.fn().mockResolvedValueOnce({ rows: [], fields: [], affectedRows: 0 });
    writeQuery.mockRejectedValueOnce(wrapped);
    const storage = new PgliteKeyringStorage({
      internalQuery: probeOnly(),
      writeQuery
    } as unknown as AiaoRxAdapterPGlite);

    await expect(
      storage.writeSingleton({
        id: 'singleton',
        createdAt: 1,
        kdf: 'argon2id',
        salt: 's',
        kid: 'k',
        verifier: 'v'
      } as never)
    ).rejects.toMatchObject({ code: 'keyring_singleton_conflict', cause: wrapped });
  });
});
