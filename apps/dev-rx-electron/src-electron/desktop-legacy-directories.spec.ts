/**
 * @fileoverview 改名前（0.0.29 及更早）的应用数据目录布局升级成现名的行为门禁。
 *
 * @remarks
 * 规则与 Tauri 宿主 `packages/rx-adapter-tauri/rust/src/paths.rs` 的 `upgrade_legacy_directories`
 * 逐条相同，用例也一一对应：只有旧名就改名、无事可做时不碰磁盘、两代都有数据时一个目录都不动、
 * 旧名是空目录就删掉、旧名处是普通文件就不动它、改名失败原样报错。夹具里的 `rxdb-*` 是**刻意保留**的旧版本布局——它们是升级的输入。
 */

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDesktopFileBridge, createStorageRootResolver, DESKTOP_STORAGE_DIRECTORY } from './desktop-file-bridge';
import { upgradeLegacyDesktopDirectories } from './desktop-legacy-directories';
import { DESKTOP_PGLITE_DIRECTORY } from './desktop-pglite-bridge';
import { DESKTOP_DATABASE_DIRECTORY } from './desktop-sqlite-bridge';

/** 0.0.29 及更早的目录名（旧版本布局，刻意保留旧名）。 */
const OLD_DATABASE_DIRECTORY = 'rxdb-data';
const OLD_STORAGE_DIRECTORY = 'rxdb-files';
const OLD_PGLITE_DIRECTORY = 'rxdb-pglite';

let userData: string;

const write = (relative: string, content: string): void => {
  const path = join(userData, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
const read = (relative: string): string => readFileSync(join(userData, relative), 'utf8');
const has = (relative: string): boolean => existsSync(join(userData, relative));

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'electron-legacy-dirs-'));
});

afterEach(() => {
  chmodSync(userData, 0o755);
  rmSync(userData, { recursive: true, force: true });
});

describe('upgradeLegacyDesktopDirectories', () => {
  it('库、文件、PGlite 三个旧目录整目录改名，内容一个字节都不动', () => {
    write(`${OLD_DATABASE_DIRECTORY}/desktop_demo@0_1.sqlite3`, 'database');
    write(`${OLD_STORAGE_DIRECTORY}/files/notes/a.txt`, 'body');
    write(`${OLD_PGLITE_DIRECTORY}/desktop_demo_pg/PG_VERSION`, '17');

    const upgraded = upgradeLegacyDesktopDirectories(userData);

    expect(upgraded).toEqual([
      { legacy: OLD_DATABASE_DIRECTORY, current: DESKTOP_DATABASE_DIRECTORY, action: 'renamed' },
      { legacy: OLD_STORAGE_DIRECTORY, current: DESKTOP_STORAGE_DIRECTORY, action: 'renamed' },
      { legacy: OLD_PGLITE_DIRECTORY, current: DESKTOP_PGLITE_DIRECTORY, action: 'renamed' }
    ]);
    expect(read(`${DESKTOP_DATABASE_DIRECTORY}/desktop_demo@0_1.sqlite3`)).toBe('database');
    expect(read(`${DESKTOP_STORAGE_DIRECTORY}/files/notes/a.txt`)).toBe('body');
    expect(read(`${DESKTOP_PGLITE_DIRECTORY}/desktop_demo_pg/PG_VERSION`)).toBe('17');
    expect(readdirSync(userData).sort()).toEqual(
      [DESKTOP_DATABASE_DIRECTORY, DESKTOP_PGLITE_DIRECTORY, DESKTOP_STORAGE_DIRECTORY].sort()
    );
  });

  it('只有现名或什么都没有时不碰磁盘：不凭空建目录，连跑两次结果相同', () => {
    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([]);
    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([]);
    expect(readdirSync(userData)).toEqual([]);

    write(`${DESKTOP_DATABASE_DIRECTORY}/app.sqlite3`, 'current');
    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([]);
    expect(read(`${DESKTOP_DATABASE_DIRECTORY}/app.sqlite3`)).toBe('current');
  });

  // 冲突落在第二对上时第一对也不能已经被改名：人工面对的不该是一个一半新一半旧的现场
  it('两代都有数据时拒绝择一，而且哪个目录都不动', () => {
    write(`${OLD_DATABASE_DIRECTORY}/app.sqlite3`, 'old database');
    write(`${OLD_STORAGE_DIRECTORY}/a.txt`, 'old body');
    write(`${DESKTOP_STORAGE_DIRECTORY}/a.txt`, 'new body');

    expect(() => upgradeLegacyDesktopDirectories(userData)).toThrow(
      new RegExp(`${OLD_STORAGE_DIRECTORY}.*${DESKTOP_STORAGE_DIRECTORY}`, 'u')
    );

    expect(read(`${OLD_DATABASE_DIRECTORY}/app.sqlite3`)).toBe('old database');
    expect(has(DESKTOP_DATABASE_DIRECTORY)).toBe(false);
    expect(read(`${OLD_STORAGE_DIRECTORY}/a.txt`)).toBe('old body');
    expect(read(`${DESKTOP_STORAGE_DIRECTORY}/a.txt`)).toBe('new body');
  });

  it('旧名是空目录时它不承载任何数据，删掉即可', () => {
    mkdirSync(join(userData, OLD_STORAGE_DIRECTORY));
    write(`${DESKTOP_STORAGE_DIRECTORY}/a.txt`, 'body');

    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([
      { legacy: OLD_STORAGE_DIRECTORY, current: DESKTOP_STORAGE_DIRECTORY, action: 'removed-empty-legacy' }
    ]);
    expect(has(OLD_STORAGE_DIRECTORY)).toBe(false);
    expect(read(`${DESKTOP_STORAGE_DIRECTORY}/a.txt`)).toBe('body');
  });

  it('只有旧名、而且是空目录：照样改名', () => {
    mkdirSync(join(userData, OLD_STORAGE_DIRECTORY));

    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([
      { legacy: OLD_STORAGE_DIRECTORY, current: DESKTOP_STORAGE_DIRECTORY, action: 'renamed' }
    ]);
    expect(readdirSync(userData)).toEqual([DESKTOP_STORAGE_DIRECTORY]);
  });

  // 平台只在旧名处建过目录：文件是别人放的，改名成现名会让后面建目录失败
  it('旧名处是普通文件、现名还没有：不动那个文件，另一对照常升级', () => {
    write(OLD_DATABASE_DIRECTORY, 'marker');
    write(`${OLD_STORAGE_DIRECTORY}/a.txt`, 'body');

    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([
      { legacy: OLD_STORAGE_DIRECTORY, current: DESKTOP_STORAGE_DIRECTORY, action: 'renamed' }
    ]);
    expect(read(OLD_DATABASE_DIRECTORY)).toBe('marker');
    expect(has(DESKTOP_DATABASE_DIRECTORY)).toBe(false);
    expect(read(`${DESKTOP_STORAGE_DIRECTORY}/a.txt`)).toBe('body');
  });

  it('旧名处是普通文件、现名已在：不算冲突，两边都不动', () => {
    write(OLD_DATABASE_DIRECTORY, 'marker');
    write(`${DESKTOP_DATABASE_DIRECTORY}/app.sqlite3`, 'current');

    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([]);
    expect(read(OLD_DATABASE_DIRECTORY)).toBe('marker');
    expect(read(`${DESKTOP_DATABASE_DIRECTORY}/app.sqlite3`)).toBe('current');
  });

  it.skipIf(process.platform === 'win32')('指向文件的符号链接不算普通文件：照旧改名', () => {
    write('elsewhere', 'body');
    symlinkSync(join(userData, 'elsewhere'), join(userData, OLD_STORAGE_DIRECTORY));

    expect(upgradeLegacyDesktopDirectories(userData)).toEqual([
      { legacy: OLD_STORAGE_DIRECTORY, current: DESKTOP_STORAGE_DIRECTORY, action: 'renamed' }
    ]);
    expect(lstatSync(join(userData, DESKTOP_STORAGE_DIRECTORY)).isSymbolicLink()).toBe(true);
  });

  // Windows 上目录被占用时 rename 失败是同一类：报错交人工，不降级成复制
  it.skipIf(process.platform === 'win32')('改名失败时原样报错，旧目录完好', () => {
    write(`${OLD_DATABASE_DIRECTORY}/app.sqlite3`, 'database');
    chmodSync(userData, 0o555);

    expect(() => upgradeLegacyDesktopDirectories(userData)).toThrow(/EACCES|EPERM/u);

    chmodSync(userData, 0o755);
    expect(read(`${OLD_DATABASE_DIRECTORY}/app.sqlite3`)).toBe('database');
    expect(has(DESKTOP_DATABASE_DIRECTORY)).toBe(false);
  });

  // 上一代宿主崩溃留下的临时产物随目录搬进来，由文件 host 的启动清扫回收——清扫认新旧两种后缀
  it('升级之后文件 host 的启动清扫回收上一代留下的临时产物，真实内容不动', async () => {
    write(`${OLD_STORAGE_DIRECTORY}/.11111111-2222-4333-8444-555555555555.rxdb-tmp`, 'stale');
    write(`${OLD_STORAGE_DIRECTORY}/notes/.66666666-7777-4888-8999-000000000000.rxdb-tmp`, 'stale');
    write(`${OLD_STORAGE_DIRECTORY}/notes/report.rxdb-tmp`, 'mine');

    upgradeLegacyDesktopDirectories(userData);
    const bridge = createDesktopFileBridge({ resolveStorageRoot: createStorageRootResolver(userData) });
    await bridge.whenSwept;
    await bridge.closeAll();

    expect(readdirSync(join(userData, DESKTOP_STORAGE_DIRECTORY))).toEqual(['notes']);
    expect(readdirSync(join(userData, DESKTOP_STORAGE_DIRECTORY, 'notes'))).toEqual(['report.rxdb-tmp']);
  });
});

// 两个宿主写出的应用数据布局必须一致，否则同一份数据换个宿主打开（或从备份恢复）就找不到文件。
// 两边各写一份、语言不同，没有编译期联系——只能在这里逐字对照。
describe('与 Tauri 宿主同一规则', () => {
  const rustPaths = readFileSync(
    resolve(import.meta.dirname, '../../../packages/rx-adapter-tauri/rust/src/paths.rs'),
    'utf8'
  );
  const ownSource = readFileSync(resolve(import.meta.dirname, 'desktop-legacy-directories.ts'), 'utf8');
  const ruleBlock = (source: string, linePrefix: RegExp): string[] => {
    const lines = source.split('\n').map(line => line.replace(linePrefix, '').trimEnd());
    const start = lines.findIndex(line => line.startsWith('旧目录升级规则'));
    const end = lines.findIndex((line, index) => index > start && line.startsWith('全部目录先探测一遍'));
    return lines.slice(start, end + 1);
  };

  it('升级规则的注释逐字相同', () => {
    const rust = ruleBlock(rustPaths, /^\s*\/\/\/ ?/u);
    expect(rust.length).toBeGreaterThan(5);
    expect(ruleBlock(ownSource, /^\s*\* ?/u)).toEqual(rust);
  });

  it('现目录名与旧目录名逐字相同', () => {
    const rustConstant = (name: string): string | undefined =>
      new RegExp(`pub const ${name}: &str = "([^"]+)";`, 'u').exec(rustPaths)?.[1];
    expect(rustConstant('DATABASE_DIRECTORY')).toBe(DESKTOP_DATABASE_DIRECTORY);
    expect(rustConstant('STORAGE_DIRECTORY')).toBe(DESKTOP_STORAGE_DIRECTORY);

    const rustLegacy =
      /const LEGACY_DIRECTORIES[^=]*= \[\("([^"]+)", DATABASE_DIRECTORY\), \("([^"]+)", STORAGE_DIRECTORY\)\];/u.exec(
        rustPaths
      );
    expect(rustLegacy?.slice(1)).toEqual([OLD_DATABASE_DIRECTORY, OLD_STORAGE_DIRECTORY]);
  });
});

describe('启动接线', () => {
  const appDir = resolve(import.meta.dirname, '..');
  const mainSource = (): string => readFileSync(resolve(appDir, 'src-electron/main.ts'), 'utf8');

  // main.ts 只能 import 打包产物（ELEC-23），esbuild 只留合流入口的导出面
  it('合流入口转发目录升级', async () => {
    const bridge = await import('./desktop-host-bridge');
    expect(bridge.upgradeLegacyDesktopDirectories).toBe(upgradeLegacyDesktopDirectories);
  });

  // host 首次被请求时才建，请求只能来自窗口：在建窗之前升级，就是在任何库被打开之前升级
  it('main 在建窗之前、而且只在 ready 之后升级目录', () => {
    const source = mainSource();
    const ready = source.indexOf('.whenReady()');
    const upgrade = source.indexOf('upgradeLegacyDirectoriesOrExit()', ready);
    const createWindowCall = source.indexOf('createWindow();', ready);
    expect(ready).toBeGreaterThan(-1);
    expect(upgrade).toBeGreaterThan(ready);
    expect(createWindowCall).toBeGreaterThan(upgrade);
    expect(source).toMatch(/upgradeLegacyDesktopDirectories,?\s[\s\S]*?from '\.\/desktop-host-bridge\.bundle\.js'/u);
  });
});
