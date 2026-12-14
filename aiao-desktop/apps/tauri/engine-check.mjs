import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, release, tmpdir, version } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { requireLaunchableExecutable } from './check-offline-kit.mjs';
import { assertNativeConsoleReady, bundleFingerprint } from './offline-acceptance.mjs';

/** 与 src-tauri/src/engine_check.rs 的 REPORT_SCHEMA 一致。 */
export const REPORT_SCHEMA = 1;
export const PROBE_STATUSES = Object.freeze([
  'supported',
  'partial',
  'unsupported',
  'error',
  'timeout',
  'not-run',
  'info'
]);
export const ACTIVATIONS = Object.freeze(['native', 'manual', 'none']);
const REPORT_ENV = 'AIAO_DESKTOP_ENGINE_CHECK_REPORT';
const ACTIVATION_ENV = 'AIAO_DESKTOP_ENGINE_CHECK_ACTIVATION';
const RUN_TIMEOUT_MS = 15 * 60 * 1000;

/** ADESK-US-010 AC#8 要求逐项给出的探针清单。 */
export function probeCatalog() {
  return JSON.parse(readFileSync(new URL('./engine-check-probes.json', import.meta.url), 'utf8')).probes;
}

/** 报告必须完整：每个探针恰好一条、状态可识别，宿主记下了 WebView 版本。 */
export function verifyEngineReport(report, catalog = probeCatalog()) {
  assert.equal(report?.schema, REPORT_SCHEMA, 'Unexpected engine check report schema.');
  const stuck = report.running ? ` (last started: ${report.running})` : '';
  assert.equal(report.status, 'completed', `The engine check did not complete: ${report.status}${stuck}`);
  assert.ok(ACTIVATIONS.includes(report.activation), 'The report must name its activation source.');
  assert.equal(typeof report.host?.webviewVersion, 'string', 'The host must record the WebView version.');
  const seen = new Map();
  for (const probe of report.probes ?? []) {
    assert.ok(!seen.has(probe.id), `Duplicate probe ${probe.id}.`);
    assert.ok(PROBE_STATUSES.includes(probe.status), `Unknown status ${probe.status} for ${probe.id}.`);
    seen.set(probe.id, probe);
  }
  const expected = catalog.map(entry => entry.id);
  assert.deepEqual(
    expected.filter(id => !seen.has(id)),
    [],
    'The report is missing probes.'
  );
  assert.deepEqual(
    [...seen.keys()].filter(id => !expected.includes(id)),
    [],
    'The report has probes outside the catalog.'
  );
  return summarizeEngineReport(report, catalog);
}

/** 按状态归类，便于证据页逐项列出；不判定产品是否可接受。 */
export function summarizeEngineReport(report, catalog = probeCatalog()) {
  const page = report.probes.find(probe => probe.id === 'env.page')?.detail ?? {};
  const byStatus = {};
  for (const { id } of catalog) {
    const { status } = report.probes.find(probe => probe.id === id);
    (byStatus[status] ??= []).push(id);
  }
  return {
    engine: {
      os: report.host.os,
      webviewVersion: report.host.webviewVersion,
      userAgent: page.userAgent ?? null,
      origin: page.origin ?? null,
      crossOriginIsolated: page.crossOriginIsolated ?? null
    },
    activation: report.activation,
    // 页面被某一项卡住时由宿主收尾（见 engine_check.rs 的 guard）。
    finalizedBy: report.finalizedBy ?? 'page',
    counts: Object.fromEntries(Object.entries(byStatus).map(([status, ids]) => [status, ids.length])),
    byStatus
  };
}

export function defaultActivation(platform) {
  return platform === 'darwin' ? 'native' : 'none';
}

/** macOS 用独立 HOME 隔离 WebKit 与应用数据；Windows 沿用当前用户环境，只加自检开关。 */
export function engineCheckEnvironment(platform, { home, report, activation, inherited = {} }) {
  assert.ok(ACTIVATIONS.includes(activation), `Unknown activation: ${activation}`);
  const check = { [REPORT_ENV]: report, [ACTIVATION_ENV]: activation };
  if (platform === 'darwin')
    return { HOME: home, LANG: 'en_US.UTF-8', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...check };
  if (platform === 'win32') {
    assert.notEqual(activation, 'native', 'Native activation is only implemented on macOS.');
    return { ...inherited, ...check };
  }
  throw new Error('The engine check runs on macOS or Windows.');
}

/**
 * macOS 经 LaunchServices 启动（`open -n -W --env`），与用户从 Finder 或 Dock 打开一样拿到前台焦点；
 * 指针锁定等能力要求窗口有焦点，直接 exec 的后台进程拿不到。Windows 直接启动可执行文件。
 */
export function launchCommand(platform, { executable, app, env, log }) {
  if (platform === 'darwin') {
    const variables = Object.entries(env).flatMap(([name, value]) => ['--env', `${name}=${value}`]);
    return {
      file: '/usr/bin/open',
      args: ['-n', '-W', '--stderr', log, ...variables, '-a', app],
      launcher: 'launchservices'
    };
  }
  return { file: executable, args: [], launcher: 'exec' };
}

const USAGE =
  'Usage: engine-check.mjs run <candidate> <evidence.json> [--activation=native|manual|none] | verify <report.json> <evidence.json>';

export function parseArguments(argv, platform) {
  const [command, input, output, ...options] = argv;
  assert.ok(command === 'run' || command === 'verify', USAGE);
  assert.ok(input && output, USAGE);
  if (command === 'verify') {
    assert.deepEqual(options, [], USAGE);
    return { command, report: resolve(input), output: resolve(output) };
  }
  let activation = defaultActivation(platform);
  for (const option of options) {
    const match = /^--activation=(.+)$/u.exec(option);
    assert.ok(match, `Unknown option: ${option}`);
    activation = match[1];
  }
  assert.ok(ACTIVATIONS.includes(activation), `Unknown activation: ${activation}`);
  return { command, candidate: resolve(input), output: resolve(output), activation };
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function machine(platform) {
  const productVersion =
    platform === 'darwin' ?
      spawnSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).stdout.trim()
    : null;
  return { platform, arch: arch(), release: release(), version: version(), productVersion, node: process.version };
}

function candidateOf(platform, path) {
  if (platform === 'darwin') return { executable: requireLaunchableExecutable(path), bundle: bundleFingerprint(path) };
  assert.ok(/\.exe$/iu.test(path) && lstatSync(path).isFile(), 'Pass the installed Aiao Desktop .exe on Windows.');
  return { executable: path, bundle: { executableSha256: sha256(path) } };
}

function run({ candidate, output, activation }, platform = process.platform) {
  assert.ok(!existsSync(output), 'The evidence file already exists.');
  const { executable, bundle } = candidateOf(platform, candidate);
  // 与其他 macOS 交接工具一致：锁屏或已有 aiao-desktop 进程时不启动。
  if (platform === 'darwin') assertNativeConsoleReady();
  const root = mkdtempSync(join(tmpdir(), 'aiao-engine-check-'));
  const home = join(root, 'home');
  mkdirSync(home, { mode: 0o700 });
  const report = join(root, 'report.json');
  const env = engineCheckEnvironment(platform, { home, report, activation, inherited: process.env });
  const launch = launchCommand(platform, { executable, app: candidate, env, log: join(root, 'stderr.log') });
  const started = Date.now();
  const result = spawnSync(launch.file, launch.args, { env, cwd: home, stdio: 'inherit', timeout: RUN_TIMEOUT_MS });
  if (result.error) throw result.error;
  assert.ok(existsSync(report), `The candidate exited (${result.status ?? result.signal}) without a report.`);
  const parsed = JSON.parse(readFileSync(report, 'utf8'));
  const summary = verifyEngineReport(parsed);
  const evidence = {
    story: 'ADESK-US-010',
    acceptance: 'AC#8',
    date: new Date().toISOString(),
    scope:
      'Engine self-check inside the installed candidate: same page, CSP and cross-origin isolation headers as a normal launch. Native activation is an in-process synthetic system mouse event, not a physical input device.',
    machine: machine(platform),
    candidate: { name: basename(candidate), ...bundle },
    run: {
      activation,
      launcher: launch.launcher,
      // LaunchServices 只回报 open 自己的退出码，应用的结论以报告为准。
      exitCode: launch.launcher === 'exec' ? result.status : null,
      signal: result.signal,
      durationMs: Date.now() - started
    },
    summary,
    report: parsed
  };
  writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
  return summary;
}

/** 校验在另一台设备（例如没有 Node 的 Windows 测试机）上生成的报告，归档为证据。 */
function verify({ report, output }) {
  assert.ok(!existsSync(output), 'The evidence file already exists.');
  const bytes = readFileSync(report);
  const parsed = JSON.parse(bytes.toString('utf8'));
  const summary = verifyEngineReport(parsed);
  const evidence = {
    story: 'ADESK-US-010',
    acceptance: 'AC#8',
    date: new Date().toISOString(),
    scope:
      'Engine self-check report produced on another device and verified here. The device, Windows build and installer digest are recorded with the handoff, not by this command.',
    reportSha256: createHash('sha256').update(bytes).digest('hex'),
    summary,
    report: parsed
  };
  writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
  return summary;
}

if (import.meta.main) {
  try {
    const options = parseArguments(process.argv.slice(2), process.platform);
    console.log(JSON.stringify(options.command === 'verify' ? verify(options) : run(options), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
