import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scanPackages } from './audit/lib/package-discovery.mjs';
import { resolvePackageRoot } from './audit/link-release-peers.mjs';

const RELEASE_MANIFEST = 'requirements/migration-release.json';
const RX_PACKAGE = 'packages/rx/package.json';
const RELEASE_PROJECTS = 'nx.json';

const sha256 = value => createHash('sha256').update(value).digest('hex');

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function runGit(cwd, args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败：${(result.stderr ?? '').trim()}`);
  }
  return result.stdout.trim();
}

function digestDirectory(root) {
  if (!existsSync(root)) return `missing:${root}`;
  const digest = createHash('sha256');
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === 'node_modules') continue;
      const path = join(directory, entry.name);
      const relativePath = relative(root, path);
      digest.update(`${relativePath}\0`);
      if (entry.isDirectory()) visit(path);
      else if (entry.isSymbolicLink()) digest.update(`link:${readlinkSync(path)}`);
      else digest.update(readFileSync(path));
    }
  };
  visit(root);
  return digest.digest('hex');
}

export function collectArtifactDigest(cwd = process.cwd()) {
  const digest = createHash('sha256');
  const packages = scanPackages(join(cwd, 'packages'));
  for (const record of packages) {
    const directory = relative(cwd, record.directory);
    const packageRoot = resolve(cwd, resolvePackageRoot(cwd, directory));
    const artifactRoot = packageRoot === resolve(cwd, directory) ? join(packageRoot, 'dist') : packageRoot;
    if (!existsSync(join(packageRoot, 'package.json')) || !existsSync(artifactRoot)) {
      throw new Error(`发布产物缺失：${relative(cwd, artifactRoot)}`);
    }
    digest.update(
      `${record.name}\0${sha256(readFileSync(join(packageRoot, 'package.json')))}\0${digestDirectory(artifactRoot)}\n`
    );
  }
  return digest.digest('hex');
}

export function collectSnapshot(cwd = process.cwd(), { includeArtifacts = true } = {}) {
  const snapshot = {
    head: runGit(cwd, ['rev-parse', 'HEAD']),
    status: runGit(cwd, ['status', '--porcelain=v1']),
    migrationManifestDigest: sha256(readFileSync(join(cwd, RELEASE_MANIFEST))),
    packageVersion: readJson(join(cwd, RX_PACKAGE)).version,
    releaseProjectsDigest: sha256(readFileSync(join(cwd, RELEASE_PROJECTS)))
  };
  if (includeArtifacts) snapshot.artifactDigest = collectArtifactDigest(cwd);
  return snapshot;
}

export function assertCleanSnapshot(snapshot) {
  if (snapshot.status) {
    throw new Error('发布前工作区必须干净；请先提交或清理以下改动：\n' + snapshot.status);
  }
}

export function assertStableInputs(before, after) {
  const fields = [
    ['head', '提交'],
    ['status', '工作区'],
    ['migrationManifestDigest', '迁移清单'],
    ['packageVersion', 'AiaoRX 版本'],
    ['releaseProjectsDigest', '发布项目配置'],
    ['artifactDigest', '发布产物']
  ];
  const changed = fields
    .filter(([field]) => field in before && field in after && before[field] !== after[field])
    .map(([, label]) => label);
  if (changed.length > 0) {
    throw new Error(`发布校验期间发生变化：${changed.join('、')}；请重新运行发布前置校验`);
  }
}

export function parseArgs(argv) {
  const options = { help: false };
  for (const argument of argv) {
    if (argument === '--help' || argument === '-h') options.help = true;
    else throw new Error(`未知参数：${argument}`);
  }
  return options;
}

const NX_HINT =
  '失败的任务与报错在上面的输出里。先单独复跑它：pnpm nx run <项目>:<任务>；单独能过多半是机器忙造成的假失败，重跑发布即可。';

/** 错误信息会写进发布记录，这里不带仓库名：其中可能有闭源仓库。 */
const DOWNSTREAM_HINT =
  '缺什么列在上面的输出里，补齐之后重跑。想先看还差谁，单独运行 node scripts/release-downstream-gate.mjs。';

const MIGRATION_GATE = [
  'pnpm',
  ['nx', 'run', '@aiao/source:migration-release-gate', '--output-style=static'],
  '迁移发布清单'
];
const PACKAGE_GRAPH_GATE = [
  'pnpm',
  ['nx', 'run', '@aiao/source:audit-package-graph', '--output-style=static'],
  '包组合清单'
];
const PACKAGE_BUILD = [
  'pnpm',
  [
    'nx',
    'run-many',
    '-t',
    'build',
    '--projects=packages/*',
    '--skipNxCache',
    '--output-style=static',
    '--parallel=4',
    '--nxBail'
  ],
  '全量包构建'
];

/**
 * 发布前置的门禁，按顺序执行、任一失败即停。
 *
 * 两道清单门禁只读源码、清单与 git tag，不读构建产物，几秒就能跑完，所以排在最前：
 * 清单写错时不必先等全量构建与全量校验跑完才失败。使用方检查要联网，一两分钟，排在它们之后、构建之前。
 *
 * 清单校验和构建使用 `static` 保留失败详情。全量包校验实时输出，便于看出耗时任务的进度。
 * 使用方检查直接用 `node` 跑：Nx 会把输出存进缓存，里面可能有闭源仓库的名字。
 */
const CHECKS = [
  MIGRATION_GATE,
  PACKAGE_GRAPH_GATE,
  ['node', [fileURLToPath(new URL('./release-downstream-gate.mjs', import.meta.url))], '使用方检查', DOWNSTREAM_HINT],
  PACKAGE_BUILD,
  ['pnpm', ['test-packages'], '全量包校验']
];

/**
 * 发布流水线（publish.yml）的打包任务跑的门禁。
 *
 * 少的两道在同一条流水线的别处：全量校验在 `verify`，使用方检查读提交上的状态（要看闭源仓库，不能在公开的 Actions 里跑）。
 */
export const PACK_CHECKS = [MIGRATION_GATE, PACKAGE_GRAPH_GATE, PACKAGE_BUILD];

/**
 * 门禁一律带 `CI=true`：各包的用例上限按它分两档，本机那档更紧（如 `rx-plugin-search` 的 hook 15 秒对 30 秒），
 * 不带的话 CI 已经判绿的提交，会在发布机器忙的时候因用例超时被拦下。
 * 只给门禁，不给随后的发布命令：发布要留在交互模式里走网页 2FA。
 */
const checkRunner = (command, args, cwd) =>
  spawnSync(command, args, {
    cwd,
    env: { ...process.env, CI: 'true' },
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });

export function runPreflight({
  cwd = process.cwd(),
  runCommand = checkRunner,
  snapshot = collectSnapshot,
  checks = CHECKS
} = {}) {
  const before = snapshot(cwd, { includeArtifacts: false });
  assertCleanSnapshot(before);

  for (const [command, args, label, hint = NX_HINT] of checks) {
    const result = runCommand(command, args, cwd);
    if (!result || result.error || result.status === null) {
      throw new Error(`${label}无法启动，已停止发布`);
    }
    const status = result.status ?? result.code ?? 0;
    if (status !== 0) {
      throw new Error(`${label}失败（exit ${status}），已停止发布，没有写 registry。\n${hint}`);
    }
  }

  const after = snapshot(cwd, { includeArtifacts: false });
  assertStableInputs(before, after);
  const validated = snapshot(cwd);
  assertStableInputs(after, validated);
  return validated;
}

const USAGE = `用法：pnpm run release:preflight

只执行发布前置，不发包。正式发布用 pnpm run publish，它会先跑同一个前置。`;

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  runPreflight();
  console.log('发布前置校验通过；当前提交、清单、产物和工作树在校验期间保持一致。');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
