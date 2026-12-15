import { AiaoRx } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFailureArchiveApi } from './failure-archive-api';

const { createSecondary } = vi.hoisted(() => ({ createSecondary: vi.fn() }));

vi.mock('./demo-rx-config', async importOriginal => ({
  ...(await importOriginal<typeof import('./demo-rx-config')>()),
  createMainThreadIdbAiaoRx: createSecondary
}));

const REQUEST = { deadlineMs: 5_000, lockTimeoutMs: 1_000, maxBytes: 1024 };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

// 第二实例连接即失败：本组只关心它何时被建出来，不走到备份
function failingSecondary(): AiaoRx {
  return {
    connect: () => Promise.reject(new Error('secondary connect stub')),
    destroy: () => Promise.resolve()
  } as unknown as AiaoRx;
}

function installWithPrimary(connecting: Promise<unknown>, startupReady: Promise<unknown> = Promise.resolve()) {
  const primary = { connect: vi.fn(() => connecting) } as unknown as AiaoRx;
  const options = { dbName: 'db', baseHref: '/', startupReady };
  installFailureArchiveApi(primary, options);
  const api = window.__rxFailureArchive;
  if (!api) throw new Error('failure archive api not installed');
  return api;
}

describe('installFailureArchiveApi archive()', () => {
  afterEach(() => {
    createSecondary.mockReset();
    delete window.__rxFailureArchive;
  });

  it('完整应用初始化还在进行时不建第二实例，避免 i18n 启动事务占用迁移锁', async () => {
    createSecondary.mockImplementation(failingSecondary);
    const startup = deferred<unknown>();
    const api = installWithPrimary(Promise.resolve({}), startup.promise);

    const archiving = api.archive(REQUEST);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(createSecondary).not.toHaveBeenCalled();

    startup.resolve(undefined);
    const result = await archiving;
    expect(createSecondary).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, reason: { stage: 'connect', message: 'Error: secondary connect stub' } });
  });

  it('应用初始化失败也照常尝试归档，不把原来的启动错误当成归档失败', async () => {
    createSecondary.mockImplementation(failingSecondary);
    const startup = deferred<unknown>();
    const api = installWithPrimary(Promise.resolve({}), startup.promise);

    const archiving = api.archive(REQUEST);
    startup.reject(new Error('i18n startup failed'));
    const result = await archiving;
    expect(createSecondary).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, reason: { stage: 'connect', message: 'Error: secondary connect stub' } });
  });

  it('等待应用初始化也受归档截止约束，超时不建第二实例', async () => {
    createSecondary.mockImplementation(failingSecondary);
    const api = installWithPrimary(Promise.resolve({}), new Promise(() => undefined));

    const result = await api.archive({ ...REQUEST, deadlineMs: 20 });
    expect(createSecondary).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, reason: { stage: 'connect', code: 'timeout' } });
  });

  it('主实例的 connect() 还在进行时不建第二实例（两边同时建触发器会撞 database is locked）', async () => {
    createSecondary.mockImplementation(failingSecondary);
    const primaryConnect = deferred<unknown>();
    const api = installWithPrimary(primaryConnect.promise);

    const archiving = api.archive(REQUEST);
    await Promise.resolve();
    await Promise.resolve();
    expect(createSecondary).not.toHaveBeenCalled();

    primaryConnect.resolve({});
    const result = await archiving;
    expect(createSecondary).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, reason: { stage: 'connect', message: 'Error: secondary connect stub' } });
  });

  it('主实例连接失败也照常归档：只等它停手，不以它的成败为准', async () => {
    createSecondary.mockImplementation(failingSecondary);
    const api = installWithPrimary(Promise.reject(new Error('primary connect failed')));

    const result = await api.archive(REQUEST);
    expect(createSecondary).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, reason: { stage: 'connect', message: 'Error: secondary connect stub' } });
  });

  it('等主实例也受截止约束：截止先到报 connect 阶段的 timeout，不建第二实例', async () => {
    createSecondary.mockImplementation(failingSecondary);
    const api = installWithPrimary(new Promise(() => undefined));

    const result = await api.archive({ ...REQUEST, deadlineMs: 20 });
    expect(createSecondary).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, reason: { stage: 'connect', code: 'timeout' } });
  });
});
