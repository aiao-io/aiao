import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import {
  engineCheckEnvironment,
  launchCommand,
  parseArguments,
  probeCatalog,
  summarizeEngineReport,
  verifyEngineReport
} from './engine-check.mjs';

const root = resolve(import.meta.dirname, '../../..');
const source = name => readFileSync(resolve(import.meta.dirname, 'src-tauri', name), 'utf8');
const catalog = probeCatalog();

function completeReport(overrides = {}) {
  return {
    schema: 1,
    status: 'completed',
    activation: 'native',
    host: { os: 'macos', webviewVersion: '21624.1.16.11.4' },
    probes: catalog.map(({ id }) => ({
      id,
      status: id === 'env.page' ? 'info' : 'supported',
      detail: id === 'env.page' ? { userAgent: 'AppleWebKit/605.1.15', origin: 'tauri://localhost' } : null
    })),
    ...overrides
  };
}

test('探针清单的 id 唯一，并指向仓库里真实存在的产品文件', () => {
  const ids = catalog.map(probe => probe.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const probe of catalog) {
    assert.ok(
      ['environment', 'engine-matrix', 'storage', 'media', 'graphics', 'platform'].includes(probe.area),
      probe.id
    );
    assert.ok(probe.productUse.length > 0, probe.id);
    assert.ok(probe.sources.length > 0, probe.id);
    for (const path of probe.sources) assert.ok(existsSync(resolve(root, path)), `${probe.id}: ${path}`);
  }
  for (const id of [
    'clipboard.read.noActivation',
    'blob.image',
    'pointerLock.activation',
    'iframe.credentialless.feature'
  ])
    assert.ok(ids.includes(id), `AC#8 点名的能力 ${id} 必须在清单里`);
});

test('页面探针逐个调用清单里的每个 id，且只调用一次', () => {
  const script = source('src/engine_check.js');
  const called = [...script.matchAll(/\b(?:probe|gesture)\(\s*'([^']+)'/gu)].map(match => match[1]);
  assert.deepEqual([...called].sort(), catalog.map(probe => probe.id).sort());
});

test('页面探针不保存剪贴板读到的内容', () => {
  const script = source('src/engine_check.js');
  const reads = script.match(/readText\(\)/gu) ?? [];
  const discarded = [
    ...script.matchAll(/^\s*await navigator\.clipboard\.readText\(\);$/gmu),
    ...script.matchAll(/readText\(\)\.then\(\s*\(\) =>/gu)
  ];
  assert.ok(reads.length > 0);
  assert.equal(discarded.length, reads.length);
});

test('完整报告通过校验并按状态归类', () => {
  const report = completeReport();
  report.probes.find(probe => probe.id === 'pointerLock.activation').status = 'unsupported';
  const summary = verifyEngineReport(report, catalog);
  assert.equal(summary.engine.webviewVersion, '21624.1.16.11.4');
  assert.equal(summary.engine.origin, 'tauri://localhost');
  assert.deepEqual(summary.byStatus.unsupported, ['pointerLock.activation']);
  assert.equal(summary.counts.supported, catalog.length - 2);
  assert.equal(summary.counts.info, 1);
  assert.equal(summary.finalizedBy, 'page');
  assert.equal(verifyEngineReport(completeReport({ finalizedBy: 'host' }), catalog).finalizedBy, 'host');
});

test('缺项、重复、未知状态、未完成或缺 WebView 版本的报告都不能当证据', () => {
  const missing = completeReport();
  missing.probes = missing.probes.filter(probe => probe.id !== 'blob.image');
  assert.throws(() => verifyEngineReport(missing, catalog), /missing probes/u);

  const duplicate = completeReport();
  duplicate.probes.push({ ...duplicate.probes[1] });
  assert.throws(() => verifyEngineReport(duplicate, catalog), /Duplicate probe/u);

  const unknownStatus = completeReport();
  unknownStatus.probes[2].status = 'maybe';
  assert.throws(() => verifyEngineReport(unknownStatus, catalog), /Unknown status/u);

  const extra = completeReport();
  extra.probes.push({ id: 'made.up', status: 'supported' });
  assert.throws(() => verifyEngineReport(extra, catalog), /outside the catalog/u);

  assert.throws(() => verifyEngineReport(completeReport({ status: 'timedOut' }), catalog), /did not complete/u);
  assert.throws(() => verifyEngineReport(completeReport({ host: { os: 'macos' } }), catalog), /WebView version/u);
  assert.throws(() => verifyEngineReport(completeReport({ activation: 'robot' }), catalog), /activation/u);
  assert.throws(() => verifyEngineReport(completeReport({ schema: 2 }), catalog), /schema/u);
});

test('macOS 用独立 HOME 与最小 PATH 启动，Windows 只加自检开关且不支持合成点击', () => {
  const mac = engineCheckEnvironment('darwin', {
    home: '/private/tmp/h',
    report: '/private/tmp/r.json',
    activation: 'native',
    inherited: { SECRET: 'x' }
  });
  assert.deepEqual(mac, {
    HOME: '/private/tmp/h',
    LANG: 'en_US.UTF-8',
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    AIAO_DESKTOP_ENGINE_CHECK_REPORT: '/private/tmp/r.json',
    AIAO_DESKTOP_ENGINE_CHECK_ACTIVATION: 'native'
  });
  const windows = engineCheckEnvironment('win32', {
    home: 'C:\\t',
    report: 'C:\\t\\r.json',
    activation: 'manual',
    inherited: { USERPROFILE: 'C:\\Users\\a' }
  });
  assert.equal(windows.USERPROFILE, 'C:\\Users\\a');
  assert.equal(windows.AIAO_DESKTOP_ENGINE_CHECK_ACTIVATION, 'manual');
  assert.throws(
    () => engineCheckEnvironment('win32', { report: 'r', activation: 'native' }),
    /only implemented on macOS/u
  );
  assert.throws(() => engineCheckEnvironment('linux', { report: 'r', activation: 'none' }), /macOS or Windows/u);
  assert.throws(() => engineCheckEnvironment('darwin', { report: 'r', activation: 'robot' }), /Unknown activation/u);
});

test('命令行按平台给默认激活方式，拒绝未知选项', () => {
  assert.equal(parseArguments(['run', 'a.app', 'e.json'], 'darwin').activation, 'native');
  assert.equal(parseArguments(['run', 'a.exe', 'e.json'], 'win32').activation, 'none');
  assert.equal(parseArguments(['run', 'a.exe', 'e.json', '--activation=manual'], 'win32').activation, 'manual');
  assert.throws(() => parseArguments(['run', 'a.app', 'e.json', '--fast'], 'darwin'), /Unknown option/u);
  assert.throws(() => parseArguments(['check', 'a.app', 'e.json'], 'darwin'), /Usage/u);
  const verify = parseArguments(['verify', 'report.json', 'e.json'], 'darwin');
  assert.equal(verify.command, 'verify');
  assert.match(verify.report, /report\.json$/u);
  assert.throws(() => parseArguments(['verify', 'report.json', 'e.json', '--activation=none'], 'darwin'), /Usage/u);
});

test('自检命令只在运行时授权，随包发布的 capability 不含它们', () => {
  const capability = JSON.parse(source('capabilities/workspace.json'));
  assert.ok(!capability.permissions.some(permission => permission.includes('engine-check')));
  const build = source('build.rs');
  const rust = source('src/engine_check.rs');
  for (const command of ['desktop_engine_check_report', 'desktop_engine_check_activate']) {
    assert.match(build, new RegExp(`"${command}"`, 'u'));
    assert.match(rust, new RegExp(`"allow-${command.replaceAll('_', '-')}"`, 'u'));
  }
  assert.equal(summarizeEngineReport(completeReport(), catalog).activation, 'native');
});

test('macOS 经 LaunchServices 带环境变量启动新实例，Windows 直接启动可执行文件', () => {
  const env = { HOME: '/private/tmp/h', AIAO_DESKTOP_ENGINE_CHECK_REPORT: '/private/tmp/r.json' };
  const mac = launchCommand('darwin', {
    executable: '/x/aiao-desktop',
    app: '/x/A.app',
    env,
    log: '/private/tmp/e.log'
  });
  assert.equal(mac.file, '/usr/bin/open');
  assert.equal(mac.launcher, 'launchservices');
  assert.deepEqual(mac.args, [
    '-n',
    '-W',
    '--stderr',
    '/private/tmp/e.log',
    '--env',
    'HOME=/private/tmp/h',
    '--env',
    'AIAO_DESKTOP_ENGINE_CHECK_REPORT=/private/tmp/r.json',
    '-a',
    '/x/A.app'
  ]);
  const windows = launchCommand('win32', { executable: 'C:\\A\\aiao-desktop.exe', app: null, env, log: null });
  assert.deepEqual(windows, { file: 'C:\\A\\aiao-desktop.exe', args: [], launcher: 'exec' });
});
