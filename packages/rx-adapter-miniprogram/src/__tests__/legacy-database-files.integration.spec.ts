/**
 * 真实 wa-sqlite + 节点文件系统：0.0.29 及更早布局的库升级后数据照常可读。
 *
 * 旧库的造法是「用现在的代码建库写数据，再把目录与文件按 0.0.29 及更早的名字改回去」——库文件的字节与 0.0.29 及更早
 * 写下的同构（VFS 的落盘格式没变，变的只有目录名与文件名前缀）。`rxdb-*` 是**刻意保留**的旧库形态。
 */
import {
  accessSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWaSqliteMiniProgramClient } from '../create-client.js';
import type { MiniProgramFileSystemManager, MiniProgramWechatApi } from '../mini-program.interface.js';
import { moduleFactory, wasmRuntime } from './subframe-wasm-factory.js';

/** 0.0.29 及更早的默认库目录名与文件名前缀（旧库形态）。 */
const LEGACY_DIRECTORY = 'rxdb-wa-sqlite';
const LEGACY_PREFIX = 'rxdb-';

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

function createOptions() {
  const userDataPath = mkdtempSync(join(tmpdir(), 'aiao-miniprogram-legacy-'));
  roots.push(userDataPath);
  const wechat: MiniProgramWechatApi = {
    env: { USER_DATA_PATH: userDataPath },
    getFileSystemManager: () => new NodeFileSystem()
  };
  return { userDataPath, options: { moduleFactory, wasmRuntime, wechat } };
}

/** 把现名库目录整个改回 0.0.29 及更早的名字：目录 `rx-wa-sqlite` → `rxdb-wa-sqlite`，文件前缀 `rx-` → `rxdb-`。 */
function downgradeToLegacyLayout(userDataPath: string): string[] {
  const legacyRoot = join(userDataPath, LEGACY_DIRECTORY);
  renameSync(join(userDataPath, 'rx-wa-sqlite'), legacyRoot);
  const names = readdirSync(legacyRoot);
  for (const name of names) {
    renameSync(join(legacyRoot, name), join(legacyRoot, name.replace(/^rx-/, LEGACY_PREFIX)));
  }
  return readdirSync(legacyRoot);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe('0.0.29 及更早布局的真库升级', () => {
  it('旧目录、旧前缀下的库在打开前搬成现名，数据完整可读，旧目录里不再留库文件', async () => {
    const { userDataPath, options } = createOptions();
    const first = await createWaSqliteMiniProgramClient('legacy-upgrade', options);
    await first.execute('CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL);');
    await first.execute('INSERT INTO notes (title) VALUES (?), (?);', ['写于旧版', 'written before the rename']);
    await first.disconnect();

    const legacyFiles = downgradeToLegacyLayout(userDataPath);
    expect(legacyFiles.length).toBeGreaterThan(0);
    expect(legacyFiles.every(name => name.startsWith(LEGACY_PREFIX))).toBe(true);
    expect(existsSync(join(userDataPath, 'rx-wa-sqlite'))).toBe(false);

    const second = await createWaSqliteMiniProgramClient('legacy-upgrade', options);
    const rows = await second.execute('SELECT title FROM notes ORDER BY id;');
    expect(rows.results[0].rows).toEqual([['写于旧版'], ['written before the rename']]);
    await second.execute('INSERT INTO notes (title) VALUES (?);', ['写于升级后']);
    await second.disconnect();

    expect(readdirSync(join(userDataPath, LEGACY_DIRECTORY))).toEqual([]);
    expect(readdirSync(join(userDataPath, 'rx-wa-sqlite')).every(name => name.startsWith('rx-'))).toBe(true);

    const third = await createWaSqliteMiniProgramClient('legacy-upgrade', options);
    const after = await third.execute('SELECT count(*) FROM notes;');
    expect(after.results[0].rows).toEqual([[3]]);
    await third.disconnect();
  });
});
