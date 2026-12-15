import { AiaoRx, SyncType } from '@aiao/rx';
import {
  accessSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterWaSqliteMiniProgram } from '../AiaoRxAdapterWaSqliteMiniProgram.js';
import { createWaSqliteMiniProgramClient } from '../create-client.js';
import type {
  MiniProgramFileSystemManager,
  MiniProgramHost,
  MiniProgramWechatApi,
  WaSqliteMiniProgramAdapterOptions,
  WaSqliteMiniProgramHostOptions,
  WaSqliteMiniProgramOptions
} from '../mini-program.interface.js';
import { ADAPTER_NAME, DEFAULT_WASM_PATH } from '../mini-program.interface.js';
import { moduleFactory, wasmRuntime } from './subframe-wasm-factory.js';

const roots: string[] = [];

class NodeFileSystem implements MiniProgramFileSystemManager {
  accessSync(path: string): void {
    accessSync(path);
  }

  mkdirSync(path: string, recursive?: boolean): void {
    mkdirSync(path, { recursive });
  }

  readFileSync(path: string): string {
    return readFileSync(path, { encoding: 'base64' });
  }

  unlinkSync(path: string): void {
    unlinkSync(path);
  }

  writeFileSync(path: string, data: ArrayBuffer): void {
    writeFileSync(path, new Uint8Array(data));
  }
}

/** 建一个已连上的小程序 adapter，并把它挂到 AiaoRx 上。 */
async function connectAdapter(dbName: string, options: WaSqliteMiniProgramAdapterOptions) {
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities: [],
    sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None }
  });
  let adapter: AiaoRxAdapterWaSqliteMiniProgram | undefined;
  rx.adapter(ADAPTER_NAME, async db => {
    adapter = new AiaoRxAdapterWaSqliteMiniProgram(db, options);
    return adapter;
  });

  await rx.getAdapter(ADAPTER_NAME);
  await rx.connect(ADAPTER_NAME);
  if (!adapter) throw new Error('mini program adapter factory did not create an adapter');
  return { adapter, rx };
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe('AiaoRxAdapterWaSqliteMiniProgram', () => {
  it('用 rx.config.dbName 建客户端，落到微信 VFS 的数据库目录并可跨连接复用', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'aiao-miniprogram-adapter-'));
    roots.push(userDataPath);
    const databaseRoot = join(userDataPath, 'database');
    const wechat: MiniProgramWechatApi = {
      env: { USER_DATA_PATH: userDataPath },
      getFileSystemManager: () => new NodeFileSystem()
    };
    const options: WaSqliteMiniProgramOptions = { databaseRoot, moduleFactory, wasmRuntime, wechat };

    const first = await connectAdapter('adapter-integration', options);
    expect(first.adapter.name).toBe(ADAPTER_NAME);
    expect(first.adapter.options).toBe(options);
    await first.adapter.writeQuery('CREATE TABLE probe (id INTEGER PRIMARY KEY, title TEXT NOT NULL);');
    await first.adapter.writeQuery('INSERT INTO probe (title) VALUES (?);', ['from-adapter']);
    await first.rx.disconnectAll();

    const databaseFiles = readdirSync(databaseRoot);
    expect(databaseFiles).toHaveLength(1);
    expect(databaseFiles[0]).toMatch(/^rx-adapter-integration.*\.sqlite$/);

    const second = await connectAdapter('adapter-integration', options);
    const rows = await second.adapter.query('SELECT title FROM probe ORDER BY id;');
    expect(rows.results[0].rows).toEqual([['from-adapter']]);
    await second.rx.disconnectAll();
  });

  it('只注入 host（不传 wechat）时走 host 的用户目录与文件系统，不读 wx 全局', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'aiao-miniprogram-host-'));
    roots.push(userDataPath);
    const wxTrap = { getFileSystemManager: vi.fn(), env: { USER_DATA_PATH: '/must-not-be-used' } };
    vi.stubGlobal('wx', wxTrap);
    const host: MiniProgramHost = {
      platform: 'wechat',
      displayName: '测试小程序',
      shortName: '测试',
      wasmRuntimeName: 'FakeWebAssembly',
      capabilityNames: { fileSystem: 'fake.getFileSystemManager', userDataPath: 'fake.env.USER_DATA_PATH' },
      userDataPath,
      getFileSystemManager: () => new NodeFileSystem(),
      requestRandomValues: length => Promise.resolve(new Uint8Array(length))
    };
    const options: WaSqliteMiniProgramHostOptions = { host, moduleFactory, wasmRuntime };

    const first = await connectAdapter('adapter-host', options);
    await first.adapter.writeQuery('CREATE TABLE probe (id INTEGER PRIMARY KEY, title TEXT NOT NULL);');
    await first.adapter.writeQuery('INSERT INTO probe (title) VALUES (?);', ['from-host']);
    await first.rx.disconnectAll();

    expect(readdirSync(join(userDataPath, 'rx-wa-sqlite'))).toEqual([
      expect.stringMatching(/^rx-adapter-host.*\.sqlite$/)
    ]);

    const second = await connectAdapter('adapter-host', options);
    const rows = await second.adapter.query('SELECT title FROM probe ORDER BY id;');
    expect(rows.results[0].rows).toEqual([['from-host']]);
    await second.rx.disconnectAll();
    expect(wxTrap.getFileSystemManager).not.toHaveBeenCalled();
  });

  it('同一客户端二次 init 传入重建的等价 host 不报冲突，换了用户目录才报', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'aiao-miniprogram-identity-'));
    roots.push(userDataPath);
    const createHost = (path: string): MiniProgramHost => ({
      platform: 'wechat',
      displayName: '测试小程序',
      shortName: '测试',
      wasmRuntimeName: 'FakeWebAssembly',
      capabilityNames: { fileSystem: 'fake.getFileSystemManager', userDataPath: 'fake.env.USER_DATA_PATH' },
      userDataPath: path,
      getFileSystemManager: () => new NodeFileSystem(),
      requestRandomValues: length => Promise.resolve(new Uint8Array(length))
    });
    const client = await createWaSqliteMiniProgramClient('client-identity', {
      host: createHost(userDataPath),
      moduleFactory,
      wasmRuntime
    });

    await expect(
      client.init('client-identity', { host: createHost(userDataPath), moduleFactory, wasmRuntime })
    ).resolves.toBeUndefined();
    await expect(
      client.init('client-identity', { host: createHost(`${userDataPath}/other`), moduleFactory, wasmRuntime })
    ).rejects.toThrow('rx-adapter-miniprogram conflicting initialization: userDataPath');
    // 布局按值比较：显式 single 等同缺省，换成分块则指向不兼容的文件
    await expect(
      client.init('client-identity', {
        host: { ...createHost(userDataPath), fileLayout: { kind: 'single' } },
        moduleFactory,
        wasmRuntime
      })
    ).resolves.toBeUndefined();
    await expect(
      client.init('client-identity', {
        host: { ...createHost(userDataPath), fileLayout: { kind: 'chunked', chunkBytes: 4096 } },
        moduleFactory,
        wasmRuntime
      })
    ).rejects.toThrow('rx-adapter-miniprogram conflicting initialization: fileLayout');
    // wasm 路径按解析后的值比较：宿主默认路径与显式传入的同一路径等价
    await expect(
      client.init('client-identity', {
        host: { ...createHost(userDataPath), defaultWasmPath: DEFAULT_WASM_PATH },
        moduleFactory,
        wasmRuntime
      })
    ).resolves.toBeUndefined();
    await expect(
      client.init('client-identity', {
        host: { ...createHost(userDataPath), defaultWasmPath: '/wa-sqlite/wa-sqlite.wasm' },
        moduleFactory,
        wasmRuntime
      })
    ).rejects.toThrow('rx-adapter-miniprogram conflicting initialization: wasmPath');
    await client.disconnect();
  });
});
