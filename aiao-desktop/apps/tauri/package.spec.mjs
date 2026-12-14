import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { tauriBuildArgs, tauriBuildEnvironment } from './package.mjs';

const configDir = resolve(import.meta.dirname, 'src-tauri');
const releaseEnv = {
  AIAO_DESKTOP_UPDATE_ENDPOINT: 'https://download.example.test/aiao-desktop/latest.json',
  AIAO_DESKTOP_UPDATE_PUBLIC_KEY: (
    await readFile(resolve(configDir, 'src/updater/fixtures/updater.pub'), 'utf8')
  ).trim()
};

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

test('只对 macOS 禁用后台窗口节流，不改变共享窗口配置', async () => {
  const [common, macos] = await Promise.all([
    readJson(resolve(configDir, 'tauri.conf.json')),
    readJson(resolve(configDir, 'tauri.macos.conf.json'))
  ]);
  const [main] = common.app.windows;
  assert.equal(main.backgroundThrottling, undefined);
  assert.deepEqual(macos, { app: { windows: [{ ...main, backgroundThrottling: 'disabled' }] } });
});

test('macOS 与 Windows 使用各自的候选和安装包格式', () => {
  assert.deepEqual(tauriBuildArgs('darwin', 'candidate'), [
    'build',
    '--ci',
    '--bundles',
    'app',
    '--debug',
    '--',
    '--locked'
  ]);
  assert.deepEqual(tauriBuildArgs('win32', 'candidate'), [
    'build',
    '--ci',
    '--bundles',
    'nsis',
    '--debug',
    '--no-sign',
    '--',
    '--locked'
  ]);
  for (const [platform, bundles] of [
    ['darwin', 'app,dmg'],
    ['win32', 'nsis']
  ]) {
    const args = tauriBuildArgs(platform, 'release', undefined, releaseEnv);
    assert.deepEqual(args.slice(0, args.indexOf('--config')), ['build', '--ci', '--bundles', bundles]);
    assert.deepEqual(args.slice(-2), ['--', '--locked']);
  }
  assert.throws(() => tauriBuildArgs('linux', 'release'), /macOS.*Windows/u);
  assert.throws(() => tauriBuildArgs('darwin', 'other'), /unknown package mode/iu);
});

test('macOS 候选仅使用 ad-hoc 签名，不读取发行签名与公证凭据', () => {
  const env = {
    PATH: '/test/bin',
    APPLE_SIGNING_IDENTITY: 'Developer ID Application: Test Fixture',
    APPLE_CERTIFICATE: 'fixture',
    APPLE_CERTIFICATE_PASSWORD: 'fixture',
    APPLE_ID: 'fixture@example.test',
    APPLE_PASSWORD: 'fixture',
    APPLE_TEAM_ID: 'fixture',
    APPLE_API_KEY: 'fixture',
    APPLE_API_ISSUER: 'fixture',
    APPLE_API_KEY_PATH: '/test/fixture.p8'
  };
  const snapshot = { ...env };
  const macCandidate = { PATH: env.PATH, APPLE_SIGNING_IDENTITY: '-' };
  for (const option of [undefined, '--isolated']) {
    assert.deepEqual(tauriBuildEnvironment(env, 'darwin', 'candidate', option), macCandidate);
  }
  assert.strictEqual(tauriBuildEnvironment(env, 'darwin', 'release'), env);
  assert.strictEqual(tauriBuildEnvironment(env, 'darwin', 'candidate', '--windows-x64'), env);
  assert.strictEqual(tauriBuildEnvironment(env, 'win32', 'candidate'), env);
  assert.deepEqual(env, snapshot);
});

test(
  'macOS 发行打包在独立进程中隔离 Cargo 缓存并使用 022 权限掩码',
  { skip: process.platform === 'win32' },
  async t => {
    const root = await mkdtemp(resolve(tmpdir(), 'aiao-mac-package-test-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const shared = resolve(root, 'shared');
    const stale = resolve(shared, 'release/aiao-desktop');
    await mkdir(resolve(shared, 'release'), { recursive: true });
    await writeFile(stale, 'old cargo output', { mode: 0o700 });
    const cli = resolve(root, 'tauri-fixture.mjs');
    await writeFile(
      cli,
      `
    import { mkdirSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { env } from 'node:process';
    const release = join(env.CARGO_TARGET_DIR, 'release');
    mkdirSync(release, { recursive: true });
    writeFileSync(join(release, 'aiao-desktop'), 'new cargo output', { mode: 0o777, flag: 'wx' });
    console.log(JSON.stringify([env.CARGO_TARGET_DIR, env.CARGO_BUILD_TARGET_DIR, env.CARGO_BUILD_BUILD_DIR]));
  `
    );
    const entry = new URL('./package.mjs', import.meta.url);
    const script = `
    import { runTauriBuild } from ${JSON.stringify(entry.href)};
    process.umask(0o077);
    process.exitCode = runTauriBuild(process.argv[1], 'darwin', 'release', undefined, process.env);
    console.log(process.umask(0o077).toString(8));
  `;
    const builds = new Set();
    for (const attempt of [1, 2]) {
      const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script, cli], {
        encoding: 'utf8',
        env: {
          ...process.env,
          ...releaseEnv,
          CARGO_TARGET_DIR: shared,
          CARGO_BUILD_TARGET_DIR: shared,
          CARGO_BUILD_BUILD_DIR: shared
        }
      });
      assert.equal(result.status, 0, `第 ${attempt} 次打包：${result.stderr}`);
      const lines = result.stdout.trim().split('\n');
      assert.equal(lines.pop(), '77');
      const [target, alternateTarget, buildDir] = JSON.parse(lines.pop());
      assert.match(target.slice(shared.length), /[/\\]aiao-desktop-macos-release-[^/\\]+$/u);
      assert.equal(alternateTarget, target);
      assert.equal(buildDir, target);
      assert.equal((await stat(target)).mode & 0o777, 0o700);
      assert.equal((await stat(resolve(target, 'release'))).mode & 0o777, 0o755);
      assert.equal((await stat(resolve(target, 'release/aiao-desktop'))).mode & 0o777, 0o755);
      builds.add(target);
    }
    assert.equal(builds.size, 2);
    assert.equal(await readFile(stale, 'utf8'), 'old cargo output');
    assert.equal((await stat(stale)).mode & 0o777, 0o700);
  }
);

test('隔离候选可以用单独的应用身份，不覆盖正式安装的工作区', () => {
  const args = tauriBuildArgs('darwin', 'candidate', '--isolated');
  const override = JSON.parse(args[args.indexOf('--config') + 1]);
  assert.equal(override.identifier, 'io.aiao.desktop.workspace-test');
  assert.equal(override.productName, 'Aiao Desktop Workspace Test');
  assert.throws(() => tauriBuildArgs('darwin', 'release', '--isolated'), /candidate/u);
  assert.throws(() => tauriBuildArgs('darwin', 'candidate', '--unknown'), /Unknown package option/u);
});

test('macOS 安装包声明录音用途并在签名时授予麦克风权限', async () => {
  const { bundle } = await readJson(resolve(configDir, 'tauri.conf.json'));
  const usage = await readFile(resolve(configDir, 'Info.plist'), 'utf8');
  assert.match(usage, /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]+<\/string>/u);
  const entitlements = await readFile(resolve(configDir, bundle.macOS.entitlements), 'utf8');
  assert.match(entitlements, /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/u);
});

test('macOS 可以为实机验收创建独立应用身份的 Windows x64 候选', () => {
  const args = tauriBuildArgs('darwin', 'candidate', '--windows-x64');
  const configAt = args.indexOf('--config');
  assert.deepEqual(args.slice(0, configAt), [
    'build',
    '--ci',
    '--bundles',
    'nsis',
    '--debug',
    '--no-sign',
    '--runner',
    'cargo-xwin',
    '--target',
    'x86_64-pc-windows-msvc'
  ]);
  assert.deepEqual(JSON.parse(args[configAt + 1]), {
    identifier: 'io.aiao.desktop.workspace-test',
    productName: 'Aiao Desktop Workspace Test'
  });
  assert.deepEqual(args.slice(configAt + 2), ['--', '--locked']);
  assert.throws(() => tauriBuildArgs('darwin', 'release', '--windows-x64'), /candidate/u);
  assert.throws(() => tauriBuildArgs('win32', 'candidate', '--windows-x64'), /macOS/u);
});

test('只允许隔离候选覆盖版本，升级前后保持同一个独立工作区', () => {
  const env = { AIAO_DESKTOP_CANDIDATE_VERSION: '0.1.1' };
  for (const [platform, option] of [
    ['darwin', '--windows-x64'],
    ['win32', '--isolated'],
    ['darwin', '--isolated']
  ]) {
    const base = tauriBuildArgs(platform, 'candidate', option);
    const args = tauriBuildArgs(platform, 'candidate', option, env);
    const configAt = args.indexOf('--config') + 1;
    assert.deepEqual(JSON.parse(args[configAt]), { ...JSON.parse(base[configAt]), version: '0.1.1' });
  }
  assert.throws(() => tauriBuildArgs('darwin', 'candidate', undefined, env), /isolated candidate/u);
  assert.throws(() => tauriBuildArgs('darwin', 'release', undefined, env), /isolated candidate/u);
  for (const version of ['', '01.1.0', '0.1', '0.1.1-beta.1', '0.1.1+test', '../0.1.1', '0.1.1\n']) {
    assert.throws(
      () => tauriBuildArgs('darwin', 'candidate', '--isolated', { AIAO_DESKTOP_CANDIDATE_VERSION: version }),
      /major.minor.patch/u
    );
  }
});

test('macOS 和 Windows 发布构建都拒绝缺失更新配置', () => {
  for (const platform of ['darwin', 'win32']) {
    for (const env of [{}, { AIAO_DESKTOP_UPDATE_ENDPOINT: ' ', AIAO_DESKTOP_UPDATE_PUBLIC_KEY: ' ' }]) {
      assert.throws(() => tauriBuildArgs(platform, 'release', undefined, env), /Set both/u);
    }
    assert.ok(!tauriBuildArgs(platform, 'candidate').includes('--config'));
  }
});

test('发布包的更新源绑定 HTTPS 和签名版本，候选包不启用发布源', () => {
  const env = releaseEnv;
  const { AIAO_DESKTOP_UPDATE_ENDPOINT: endpoint, AIAO_DESKTOP_UPDATE_PUBLIC_KEY: key } = env;
  const args = tauriBuildArgs('darwin', 'release', undefined, env);
  assert.deepEqual(JSON.parse(args[args.indexOf('--config') + 1]), {
    plugins: { updater: { endpoints: [endpoint], pubkey: key, requireSignedVersion: true } }
  });
  assert.ok(!tauriBuildArgs('darwin', 'candidate', undefined, env).includes('--config'));
  const encodedEndpoint = `${endpoint}?label=%23`;
  const encodedArgs = tauriBuildArgs('darwin', 'release', undefined, {
    ...env,
    AIAO_DESKTOP_UPDATE_ENDPOINT: encodedEndpoint
  });
  assert.deepEqual(JSON.parse(encodedArgs[encodedArgs.indexOf('--config') + 1]).plugins.updater.endpoints, [
    encodedEndpoint
  ]);
  assert.throws(
    () => tauriBuildArgs('darwin', 'release', undefined, { ...env, AIAO_DESKTOP_UPDATE_PUBLIC_KEY: '' }),
    /both/u
  );
  for (const url of [
    'http://example.test/latest.json',
    'https://someone@example.test/latest.json',
    'https://example.test/latest.json#tag',
    'https://example.test/latest.json#'
  ]) {
    assert.throws(
      () => tauriBuildArgs('darwin', 'release', undefined, { ...env, AIAO_DESKTOP_UPDATE_ENDPOINT: url }),
      /HTTPS/u
    );
  }
});

test('双平台发布拒绝伪装成 Tauri 更新公钥的无效内容', () => {
  const short = Buffer.from('Edtruncated').toString('base64');
  const unsupported = Buffer.from(`XX${'k'.repeat(40)}`).toString('base64');
  const wrap = value => Buffer.from(`untrusted comment: fixture public key\n${value}\n`).toString('base64');
  for (const platform of ['darwin', 'win32']) {
    for (const key of [wrap(''), wrap(short), wrap(unsupported), wrap('!'.repeat(56))]) {
      assert.throws(
        () => tauriBuildArgs(platform, 'release', undefined, { ...releaseEnv, AIAO_DESKTOP_UPDATE_PUBLIC_KEY: key }),
        /Tauri signer public key/u
      );
    }
  }
});

test('Windows 安装与卸载运行同一安全检查，只允许应用退出后继续', async () => {
  const config = await readJson(resolve(configDir, 'tauri.conf.json'));
  const hook = config.bundle?.windows?.nsis?.installerHooks;
  assert.equal(hook, 'windows/setup.nsh');
  const script = await readFile(resolve(configDir, hook), 'utf8');
  assert.match(script, /!macroundef CheckIfAppIsRunning\s+!macro CheckIfAppIsRunning executablePath productName/u);
  assert.match(script, /RmGetList/u);
  assert.match(script, /Save your work in \$\{productName\}, quit the application, and try again/u);
  assert.match(script, /SetErrorLevel 1603\s+Abort/u);
  assert.doesNotMatch(script, /RmShutdown|RmForceShutdown|TerminateProcess|taskkill/iu);
});

test('Windows 只允许从磁盘工具删除工作区，拒绝 NSIS 自带的整目录删除', async () => {
  const config = await readJson(resolve(configDir, 'tauri.conf.json'));
  const script = await readFile(resolve(configDir, config.bundle.windows.nsis.installerHooks), 'utf8');
  const guard = /!macro NSIS_HOOK_PREUNINSTALL\n([\s\S]+?)!macroend/u.exec(script)?.[1];
  assert.ok(guard, 'Windows 必须在系统卸载器删文件前检查数据删除选项');
  assert.match(
    guard,
    /\$\{If\} \$DeleteAppDataCheckboxState = 1\n[\s\S]*?Disk Utility[\s\S]*?SetErrorLevel 1603\s+Abort\s+\$\{EndIf\}/u
  );
  assert.doesNotMatch(guard, /\b(?:RmDir|Delete)\b\s+\$/iu);
});

test('宿主只给本地桌面窗口最小的 SQLite、文件和事件权限', async () => {
  const [config, web, capability, buildScript] = await Promise.all([
    readJson(resolve(configDir, 'tauri.conf.json')),
    readJson(resolve(import.meta.dirname, '../web/project.json')),
    readJson(resolve(configDir, 'capabilities/workspace.json')),
    readFile(resolve(configDir, 'build.rs'), 'utf8')
  ]);
  const { app, build } = config;
  assert.equal(
    resolve(configDir, build.frontendDist),
    resolve(import.meta.dirname, '../../..', web.targets.build.options.outputPath, 'browser')
  );
  assert.equal(build.devUrl, undefined);
  assert.equal(app.windows.length, 1);
  assert.equal(app.windows[0].label, 'main');
  assert.deepEqual(app.security.capabilities, ['workspace']);
  assert.deepEqual(capability.windows, ['main']);
  assert.equal(capability.local, true);
  assert.equal(capability.remote, undefined);
  assert.deepEqual(capability.permissions, [
    'allow-rxdb-desktop-request',
    'allow-desktop-workspace-path',
    'allow-desktop-workspace-metadata',
    'allow-desktop-update-workspace-metadata',
    'allow-desktop-probe-upgrade',
    'allow-desktop-stage-upgrade',
    'allow-desktop-discard-generation',
    'allow-desktop-erase-workspace',
    'allow-desktop-save-backup',
    'allow-desktop-wait-for-file-drag',
    'allow-desktop-drag-file',
    'allow-desktop-check-update',
    'allow-desktop-save-update',
    'allow-desktop-request-exit',
    'allow-desktop-exit-pending',
    'allow-desktop-resolve-exit',
    'core:event:allow-listen',
    'core:event:allow-unlisten'
  ]);
  assert.match(buildScript, /AppManifest::new\(\)\.commands/u);
  assert.equal(app.withGlobalTauri, false);
  assert.deepEqual(app.security.headers, {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp'
  });
  assert.match(app.security.csp, /(?:^|; )frame-ancestors 'none'(?:;|$)/u);
  assert.equal(app.security.dangerousDisableAssetCspModification, undefined);
  assert.match(app.security.csp, /(?:^|; )style-src 'self'(?:;|$)/u);
  assert.match(app.security.csp, /(?:^|; )style-src-attr 'unsafe-inline'(?:;|$)/u);
  assert.match(app.security.csp, /(?:^|; )script-src 'self' 'wasm-unsafe-eval'(?:;|$)/u);
});

test('主窗口由宿主从同一份配置建出，并装上外链与下载处理（US-010 AC#6、AC#8）', async () => {
  const [config, macos, main] = await Promise.all([
    readJson(resolve(configDir, 'tauri.conf.json')),
    readJson(resolve(configDir, 'tauri.macos.conf.json')),
    readFile(resolve(configDir, 'src/main.rs'), 'utf8')
  ]);
  assert.equal(config.app.windows[0].create, false);
  assert.equal(macos.app.windows[0].create, false);
  assert.match(
    main,
    /external::attach\(tauri::WebviewWindowBuilder::from_config\(\s*app\.handle\(\),\s*&config,?\s*\)\?\)/u
  );
});
