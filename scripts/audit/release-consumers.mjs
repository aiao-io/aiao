/**
 * 发布 tarball 的隔离消费验证（US-602 AC#8）。
 *
 * 工作区内 peer 写法绿（pnpm-workspace.yaml 开了 autoInstallPeers）不能证明外部消费者装配安全，
 * 所以本脚本在工作区**外**的临时目录分别用 npm 与 pnpm 安装同一批真实 `pnpm pack` 出来的 tgz：
 * 不经 workspace links、不经 tsconfig paths，验证的是发布产物本身。
 *
 * 守的性质：
 * 1. **发布依赖写法**：每个 tgz 的 manifest 里 `@aiao/*` 安装边全部改写为 `^<版本>`，
 *    不残留 `workspace:` 协议；核心只在 peerDependencies；入口与 `.d.ts` 齐全。
 * 2. **代表组合可装配**：本地 QueryCache 链（adapter + 三个插件）、三框架绑定、
 *    optional peer 缺口（未发布的可选 peer 缺失不炸安装）分别经 npm 与 pnpm 安装并类型检查 / 最小构建；
 *    实体模型的 headless 入口在不装 VTable 时也能安装、构建与运行（US-403 AC#13），
 *    三框架的 headless 最小示例（`scripts/examples/headless-ui/`）无样式管线地在浏览器里跑通（US-403 AC#18，
 *    见 `headless-ui-examples.mjs`）。
 * 3. **核心单实例**：同一消费者里从不同包的上下文解析 `@aiao/rx` 得到同一物理路径，
 *    `node_modules` 里只有一份核心目录。
 * 4. **核心版本冲突明确失败**：核心与 utils 的 tgz 抬一个 patch 后与旧版插件同装，
 *    npm 与 pnpm 都必须以清晰的 peer 冲突错误退出，而不是静默装成两份。
 * 5. **A1 样例源**：在消费端用 registry 的 TypeScript 编译 `scripts/examples/ai-local/main.ts` 并执行，
 *    跑通 `use → adapter → connect → CRUD → disconnect` 后正常退出。
 * 6. **测试工具版本归使用方**：带 `/testing` 入口的包与别的版本的 vitest 在严格 peer 下装得上，
 *    消费者里只有一份 vitest，各套件在那一份上收集、执行通过（`scripts/examples/testing-entries/`）。
 *
 * 组合差异集中在 {@link COMBOS} 一张表里；打包根按 `nx.json` 的 `release.projects`
 * 逐项目解析（`nx-release-publish` 的 `packageRoot`，缺省为项目根，与 nx release 一致）。
 *
 * @example
 * ```bash
 * pnpm verify:release-consumers
 * ```
 */

import { globSync } from 'glob';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { auditHeadlessUiExamples } from './headless-ui-examples.mjs';
import { linkReleasePeers } from './link-release-peers.mjs';

const execFileAsync = promisify(execFile);
const workspaceRoot = process.cwd();
const workspacePackageJson = JSON.parse(await readFile(path.join(workspaceRoot, 'package.json'), 'utf8'));

// pnpm 12 安装时不再读 .npmrc 里的 node-linker 等 pnpm 专属设置（实测按 isolated 装），
// 所以和 overrides 一起写进 pnpm-workspace.yaml。
// minimumReleaseAge: 0 与仓库主 workspace 决策一致：消费者项目的依赖按 registry 最新解析，
// 24h 发布年龄门槛下 pnpm 会尝试把新发布版本写进单行 JSON 风格的 minimumReleaseAgeExclude，
// 就地编辑不了直接 ERR_PNPM_WORKSPACE_MANIFEST_WRITER_UNSUPPORTED_INLINE_BLOCK。
const writePnpmWorkspace = (root, overrides) =>
  writeFile(
    path.join(root, 'pnpm-workspace.yaml'),
    `${JSON.stringify(
      {
        packages: [],
        nodeLinker: 'hoisted',
        minimumReleaseAge: 0,
        autoInstallPeers: false,
        strictPeerDependencies: true,
        overrides
      },
      null,
      2
    )}\n`
  );

/**
 * 跑一条子命令；失败时一定把两个流都转出去（`tsc` 把诊断写在 stdout，
 * `npm` / `pnpm` 把 ERESOLVE / peer 冲突写在 stderr，丢了就只剩一行「命令失败了」）。
 */
const run = async (command, args, cwd, forwardOutput = true) => {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd,
      maxBuffer: 16 * 1024 * 1024
    });
    if (forwardOutput) {
      process.stdout.write(stdout);
      process.stderr.write(stderr);
    }
    return { stdout, stderr };
  } catch (error) {
    const stdout = error.stdout ?? '';
    const stderr = error.stderr ?? '';
    if (forwardOutput) {
      process.stdout.write(stdout);
      process.stderr.write(stderr);
    }
    error.output = `${stdout}\n${stderr}`;
    throw error;
  }
};

/**
 * 按 `nx.json` 的 `release.projects` 解析各项目的发布根。
 *
 * @remarks 与 `nx release publish` 一致：`nx-release-publish` 目标的
 * `options.packageRoot ?? projectConfig.root`。Angular 系发布
 * `dist/packages/<name>`（ng-packagr 产物），其余从源码根 pack（`files: ["dist", …]` 决定内容）。
 */
function resolveReleaseProjects() {
  const nx = JSON.parse(readFileSync(path.join(workspaceRoot, 'nx.json'), 'utf8'));
  const patterns = nx.release?.projects ?? [];
  assert.ok(patterns.length, 'nx.json 缺少 release.projects');
  const directories = patterns
    .flatMap(pattern => (pattern.includes('*') ? globSync(pattern, { cwd: workspaceRoot }) : [pattern]))
    .filter(directory => existsSync(path.join(workspaceRoot, directory, 'package.json')))
    .sort();
  return directories.map(directory => {
    const manifest = JSON.parse(readFileSync(path.join(workspaceRoot, directory, 'package.json'), 'utf8'));
    const projectConfigPath = path.join(workspaceRoot, directory, 'project.json');
    let packageRoot = directory;
    if (existsSync(projectConfigPath)) {
      const configured = JSON.parse(readFileSync(projectConfigPath, 'utf8')).targets?.['nx-release-publish']?.options
        ?.packageRoot;
      if (configured) packageRoot = configured.replaceAll('{projectRoot}', directory);
    }
    return {
      directory,
      name: manifest.name,
      version: manifest.version,
      packageRoot
    };
  });
}

/**
 * 用到 vitest 的发布包与它们的依赖闭包，外加一个能在 Node 里跑 SQLite 套件的后端（`rx-adapter-electron` 的
 * host 用 `node:sqlite`，不需要 Electron）。
 */
const TESTING_DIRECTORIES = [
  'utils',
  'rx',
  'rx-adapter-electron',
  'rx-adapter-encrypted',
  'rx-adapter-sqlite-core',
  'rx-client-generator',
  'rx-devtools',
  'rx-plugin-history',
  'rx-plugin-storage',
  'rx-plugin-tree',
  'rx-plugin-working-tree',
  'rx-test'
];

/**
 * `/testing` 入口的组合：`vitest` 取声明范围的两端，都不是工作区自己装的版本。
 * 各包声明的 vitest 范围变了，这里跟着改成新范围的两端。
 */
const testingCombo = (major, vitest) => ({
  id: `testing-vitest-${major}`,
  directories: TESTING_DIRECTORIES,
  testingEntries: true,
  registryDependencies: { rxjs: '^7.8.2' },
  // vite 是 vitest 5 的必装 peer
  devDependencies: { vitest, vite: workspacePackageJson.devDependencies.vite }
});

/**
 * 代表组合。`directories` 是打包集，`registryDependencies` 是该组合里
 * 插件 / 适配器要求的非 `@aiao/*` peer（rxjs、框架等，从 registry 安装）；
 * 消费者统一不开 auto-install-peers，所有必装 peer 必须在这里显式声明。
 */
const COMBOS = [
  {
    id: 'querycache',
    directories: [
      'utils',
      'rx',
      'rx-adapter-sqlite-core',
      'rx-adapter-encrypted',
      'rx-adapter-http',
      'rx-plugin-history',
      'rx-plugin-querycache',
      'rx-plugin-sync'
    ],
    registryDependencies: { rxjs: '^7.8.2' }
  },
  {
    id: 'bindings',
    directories: [
      'utils',
      'rx',
      'rx-adapter-sqlite-core',
      'rx-adapter-encrypted',
      'rx-client-generator',
      'rx-plugin-graph',
      'rx-angular',
      'rx-react',
      'rx-vue'
    ],
    registryDependencies: {
      rxjs: '^7.8.2',
      react: '^19.3.0',
      'react-dom': '^19.3.0',
      vue: '^3.5.43',
      '@angular/core': '22.3.3',
      '@angular/common': '22.3.3',
      '@angular/platform-browser': '22.3.3',
      '@angular/compiler': '22.3.3',
      ngxtension: '^7.0.1'
    }
  },
  {
    id: 'board-bindings',
    directories: [
      'utils',
      'rx',
      'rx-i18n',
      'rx-adapter-encrypted',
      'rx-adapter-sqlite-core',
      'rx-adapter-pglite',
      'rx-plugin-history',
      'rx-plugin-search',
      'rx-plugin-board',
      'rx-plugin-board-angular',
      'rx-plugin-board-react',
      'rx-plugin-board-vue'
    ],
    registryDependencies: {
      rxjs: '^7.8.2',
      react: '^19.3.0',
      'react-dom': '^19.3.0',
      vue: '^3.5.43',
      '@angular/core': '22.3.3',
      '@angular/common': '22.3.3',
      '@angular/forms': '22.3.3',
      '@angular/platform-browser': '22.3.3',
      '@angular/compiler': '22.3.3'
    }
  },
  {
    id: 'admin-shell',
    directories: ['utils', 'rx', 'rx-i18n', 'rx-admin', 'rx-admin-angular', 'rx-admin-react', 'rx-admin-vue'],
    registryDependencies: {
      rxjs: '^7.8.2',
      react: '^19.3.0',
      'react-dom': '^19.3.0',
      'lucide-react': '^1.47.0',
      vue: '^3.5.43',
      '@lucide/vue': '^1.63.0',
      '@angular/core': '22.3.3',
      '@angular/common': '22.3.3',
      '@angular/platform-browser': '22.3.3',
      '@angular/compiler': '22.3.3',
      '@lucide/angular': '1.91.0'
    }
  },
  {
    // US-403 AC#13：只用 headless 入口的消费方不装 VTable 也能安装、类型检查、最小构建与运行。VTable 与它的编辑器是
    // 模型包的可选 peer，这里故意不装：headless 入口一旦引到它们，esbuild 解析不到就构建失败。根入口带默认表格，
    // 不装 VTable 时本来就导入不了，探针对模型包只导入 /headless。
    id: 'model-headless',
    directories: [
      'utils',
      'rx',
      'rx-adapter-sqlite-core',
      'rx-adapter-encrypted',
      'rx-client-generator',
      'rx-plugin-graph',
      'rx-plugin-history',
      'rx-i18n',
      'rx-i18n-angular',
      'rx-i18n-react',
      'rx-i18n-vue',
      'rx-angular',
      'rx-react',
      'rx-vue',
      'rx-model',
      'rx-model-angular',
      'rx-model-react',
      'rx-model-vue'
    ],
    headlessOnly: ['@aiao/rx-model', '@aiao/rx-model-angular', '@aiao/rx-model-react', '@aiao/rx-model-vue'],
    registryDependencies: {
      rxjs: '^7.8.2',
      react: '^19.3.0',
      'react-dom': '^19.3.0',
      'lucide-react': '^1.77.0',
      vue: '^3.5.43',
      '@lucide/vue': '^1.91.0',
      '@angular/core': '22.3.3',
      '@angular/common': '22.3.3',
      '@angular/forms': '22.3.3',
      '@angular/platform-browser': '22.3.3',
      '@angular/compiler': '22.3.3',
      '@angular/cdk': '22.3.3',
      '@lucide/angular': '1.91.0',
      ngxtension: '^7.0.1'
    },
    // 三框架最小示例的消费端类型检查要 React 的类型声明（Vue / Angular 自带）
    devDependencies: {
      '@types/react': workspacePackageJson.devDependencies['@types/react'],
      '@types/react-dom': workspacePackageJson.devDependencies['@types/react-dom']
    }
  },
  {
    id: 'optional-peers',
    directories: [
      'utils',
      'rx',
      'rx-adapter-sqlite-core',
      'rx-adapter-encrypted',
      'rx-adapter-pglite',
      'rx-adapter-sqlite-wasm',
      'rx-plugin-history',
      'rx-plugin-sync',
      'rx-plugin-replay',
      'rx-plugin-search'
    ],
    registryDependencies: { rxjs: '^7.8.2' }
  },
  {
    id: 'ai-sample',
    directories: [
      'utils',
      'rx',
      'rx-adapter-pglite',
      'rx-adapter-encrypted',
      'rx-plugin-history',
      'rx-client-generator',
      'rx-plugin-tree'
    ],
    registryDependencies: { rxjs: '^7.8.2' },
    devDependencies: {
      typescript: workspacePackageJson.devDependencies.typescript,
      '@types/node': workspacePackageJson.devDependencies['@types/node'],
      '@types/emscripten': workspacePackageJson.devDependencies['@types/emscripten']
    }
  },
  testingCombo(4, '4.1.0'),
  testingCombo(5, '5.1.2'),
  {
    id: 'incompatible-core',
    directories: ['rx-adapter-encrypted'],
    bumped: ['rx', 'utils'],
    registryDependencies: { rxjs: '^7.8.2' },
    expectInstallFailure: true
  }
];

/**
 * 同一批 tgz 分别用 npm 与 pnpm 安装（消费者不在工作区内，不经 workspace links / tsconfig paths）。
 * 成功返回 `{ failed: false }`；失败时返回非零退出与完整输出，由调用方按组合断言。
 */
const install = async (manager, root) => {
  const pnpm = ['install', '--prefer-offline', '--ignore-scripts', '--no-frozen-lockfile'];
  const npm = ['install', '--no-audit', '--no-fund', '--ignore-scripts'];
  const attempts =
    manager === 'npm' ?
      [npm, npm] // npm 不用 --prefer-offline：大 packument（@angular/*）的坏缓存会以「Found: X@undefined」的假冲突炸掉全新解析；失败重试一次。
    : [pnpm];
  for (let index = 0; index < attempts.length; index++) {
    try {
      await run(manager, attempts[index], root, false);
      return { failed: false, output: '' };
    } catch (error) {
      if (index < attempts.length - 1) continue;
      return {
        failed: true,
        output: error.output ?? `${error.stdout ?? ''}\n${error.stderr ?? ''}`
      };
    }
  }
};

/**
 * 真实 `pnpm pack`（不是 dry-run）：`workspace:^` 只在 pack / publish 时改写，
 * 这里必须拿到改写后的 tgz。
 */
const pack = async (packageRoot, destination) => {
  const previous = new Set(await readdir(destination));
  process.stdout.write(`packing ${path.basename(packageRoot)}\n`);
  try {
    await run('pnpm', ['pack', '--pack-destination', destination], packageRoot, false);
  } catch (error) {
    error.message = `pnpm pack 失败（cwd=${packageRoot}）：${error.message}`;
    throw error;
  }
  const tarballs = (await readdir(destination)).filter(entry => entry.endsWith('.tgz') && !previous.has(entry));
  assert.equal(tarballs.length, 1, `pnpm pack produced ${tarballs.length} new tarballs for ${packageRoot}`);
  return path.join(destination, tarballs[0]);
};

/**
 * 从已打包的 tgz 重打一个抬过版本的副本（冲突用例用）：解包 → 改 version 并把
 * 内部 `@aiao/*` 边改写到抬过的版本 → 重新打 tgz。不依赖 npm registry 上存在
 * 任何版本，全离线可复现。
 */
const rebump = async (tgzPath, bumpedVersions, destination) => {
  const work = await mkdtemp(path.join(destination, 'rebump-'));
  try {
    await run('tar', ['-xzf', tgzPath, '-C', work]);
    const manifestPath = path.join(work, 'package/package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.version = bumpedVersions.get(manifest.name);
    for (const field of ['dependencies', 'peerDependencies']) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (name.startsWith('@aiao/')) manifest[field][name] = `^${bumpedVersions.get(name)}`;
      }
    }
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    const output = path.join(destination, `aiao-${manifest.name.split('/')[1]}-${manifest.version}.tgz`);
    await run('tar', ['-czf', output, 'package'], work);
    return output;
  } finally {
    await rm(work, { force: true, recursive: true });
  }
};

/** 解包一个 tgz，校验发布依赖写法与入口 / 类型文件齐全。 */
const auditPackedManifest = async (tgzPath, versions, destination) => {
  const work = await mkdtemp(path.join(destination, 'unpack-'));
  try {
    await run('tar', ['-xzf', tgzPath, '-C', work]);
    const root = path.join(work, 'package');
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    const label = `${manifest.name}@${manifest.version}`;
    const serialized = JSON.stringify(manifest);
    assert.ok(!serialized.includes('workspace:'), `${label}: 发布产物残留 workspace: 协议`);

    // 依赖写法：核心只在 peer；每个 @aiao/* 安装边必须是 ^<该包版本>。
    // 未发布的可选 peer（如 rx-plugin-tree）允许不在本批打包集里。
    assert.equal(manifest.dependencies?.['@aiao/rx'], undefined, `${label}: @aiao/rx 必须在 peerDependencies`);
    const optionalPeers = new Set(
      Object.entries(manifest.peerDependenciesMeta ?? {})
        .filter(([, meta]) => meta?.optional === true)
        .map(([name]) => name)
    );
    for (const [field, entries] of [
      ['dependencies', manifest.dependencies ?? {}],
      ['peerDependencies', manifest.peerDependencies ?? {}]
    ]) {
      for (const [name, range] of Object.entries(entries)) {
        if (!name.startsWith('@aiao/')) continue;
        const optional = field === 'peerDependencies' && optionalPeers.has(name);
        if (optional && !versions.has(name)) continue;
        assert.ok(versions.has(name), `${label}: ${field} 边 ${name} 不在本批打包集`);
        assert.equal(
          range,
          `^${versions.get(name)}`,
          `${label}: ${field} ${name} 应为 ^${versions.get(name)}（现为 ${range}）`
        );
      }
    }

    // 入口与类型文件齐全：exports 的 types / import / default / require 目标都必须真在 tgz 里。
    for (const [entry, target] of Object.entries(manifest.exports ?? {})) {
      const candidates =
        typeof target === 'string' ?
          [target]
        : [target?.types, target?.import, target?.default, target?.require].filter(Boolean);
      assert.ok(candidates.length, `${label}: exports.${entry} 无任何目标`);
      for (const file of candidates) {
        assert.ok(existsSync(path.join(root, file)), `${label}: exports.${entry} 指向不存在的 ${file}`);
      }
      if (typeof target === 'object' && target.types)
        assert.ok(target.types.endsWith('.d.ts'), `${label}: exports.${entry} 的 types 不是 .d.ts`);
    }
    const mainEntry = manifest.exports?.['.'];
    const mainTypes = typeof mainEntry === 'object' ? mainEntry.types : manifest.types;
    assert.ok(mainTypes && mainTypes.endsWith('.d.ts'), `${label}: 主入口缺少 .d.ts 类型声明`);
    assert.ok(existsSync(path.join(root, mainTypes)), `${label}: 主入口类型文件 ${mainTypes} 不在 tgz 里`);
  } finally {
    await rm(work, { force: true, recursive: true });
  }
};

/**
 * 消费者内跑的运行时探针：入口可导入、核心解析为同一物理路径且只有一份。
 * `headlessOnly` 里的包只导入 `/headless` 子路径（它们的根入口带着没装的可选 peer）。
 */
const writeProbe = async (root, packageNames, headlessOnly = []) => {
  const source = `
import assert from 'node:assert/strict';
import { readdirSync, realpathSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const packages = ${JSON.stringify(packageNames)};
const headlessOnly = new Set(${JSON.stringify(headlessOnly)});

// Angular 绑定是部分编译库：无 AOT 的裸 Node 导入需要 JIT 编译器兜底（Angular 官方提示的注册方式）。
if (packages.some(name => name.endsWith('-angular'))) await import('@angular/compiler');

for (const pkg of packages) {
  const specifier = headlessOnly.has(pkg) ? pkg + '/headless' : pkg;
  const namespace = await import(specifier);
  assert.ok(Object.keys(namespace).length > 0, specifier + ' 入口没有任何导出');
}

const core = require.resolve('@aiao/rx');
const coreReal = realpathSync(core);
for (const pkg of packages) {
  const entry = require.resolve(pkg);
  const contextRequire = createRequire(entry);
  const resolved = realpathSync(contextRequire.resolve('@aiao/rx'));
  assert.equal(resolved, coreReal, pkg + ' 解析出第二个核心副本：' + resolved);
}

const consumerRoot = path.dirname(require.resolve('@aiao/rx/package.json'));
const nodeModules = consumerRoot.slice(0, consumerRoot.indexOf('node_modules') + 'node_modules'.length);
const copies = [];
const walk = directory => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(directory, entry.name);
    if (entry.name === '@aiao') {
      const coreDir = path.join(full, 'rx');
      if (existsSync(coreDir)) copies.push(coreDir);
    }
    walk(full);
  }
};
walk(nodeModules);
assert.deepEqual(copies, [path.join(nodeModules, '@aiao', 'rx')], 'node_modules 里核心不止一份：' + copies.join(', '));
console.log('✅ 探针：入口导入、核心单实例（' + coreReal + '）通过');
`;
  await writeFile(path.join(root, 'probe.mjs'), source);
};

/** 类型检查源码：每个包的主入口都要能被消费端 TS 解析并真用一遍类型。 */
const writeTypecheckSource = (root, packageNames) => {
  const source = `
import * as aiaoRx from '@aiao/rx';
import { AiaoRx } from '@aiao/rx';
${packageNames
  .filter(name => name !== '@aiao/rx')
  .map((name, index) => `import * as pkg${index} from '${name}';`)
  .join('\n')}
import type { EntityBase } from '@aiao/rx';

const namespaces: unknown[] = [aiaoRx, ${packageNames
    .filter(name => name !== '@aiao/rx')
    .map((_, index) => `pkg${index}`)
    .join(', ')}];
void namespaces;

const database: AiaoRx = aiaoRx.AiaoRx.prototype as unknown as AiaoRx;
void database;

declare const entity: EntityBase;
void entity;
`;
  writeFileSync(path.join(root, 'consumer.ts'), source);
};

const writeTsconfig = async (root, files, resolution = 'NodeNext') => {
  const config = {
    compilerOptions: {
      module: resolution === 'Bundler' ? 'ESNext' : 'NodeNext',
      moduleResolution: resolution,
      target: 'ES2022',
      strict: true,
      noEmit: true,
      // 消费者标准姿势：optional peer（如 rx-plugin-tree）的 d.ts 闭包缺口是包历史事实，
      // 不装可选 peer 的合法组合在 skipLibCheck:false 下会报 TS2307；严格 d.ts 检查由
      // A1 样例组合承担（样例自带 skipLibCheck:false 并装全其闭包）。
      skipLibCheck: true,
      types: ['node']
    },
    files
  };
  await writeFile(path.join(root, 'tsconfig.json'), JSON.stringify(config, null, 2));
};

/**
 * 三框架绑定：各自一个入口，能导入、能过 tsc、能被 esbuild 最小构建。
 * 看板组合三端都从同名 `./board-view.css` 子路径取样式（构建产物随后断言内容），入口同时导出 `useBoard`
 * （掉出包入口或改名时 tsc 报 TS2305）；`board-testing` 入口导入 `@aiao/rx-plugin-board/testing`：
 * 子路径声明没进 tgz 或 `types` 指错时严格模式下是 TS7016，运行时目标缺失时 esbuild 构建失败。
 * 后台外壳组合三端都导入核心包的 `admin.css`（三端共享的样式契约，同样断言构建产物内容），
 * 并导出各自的布局组件与外壳提供入口；`admin-testing` 入口导入 `@aiao/rx-admin/testing`，守护方式同 `board-testing`。
 * 模型组合（US-403）四个入口分别从核心与三框架绑定的 `/headless` 导出六个控制器工厂 / 绑定，不导入任何根入口。
 * @param {string} root 消费者根目录
 * @param {'core' | 'board' | 'admin' | 'model'} kind 组合种类
 */
const writeBindingEntries = async (root, kind) => {
  const entriesByKind = {
    core: [
      [
        'angular',
        "import { provideAiaoRx, useAiaoRx } from '@aiao/rx-angular';\nvoid provideAiaoRx;\nvoid useAiaoRx;\n"
      ],
      ['react', "import { useAiaoRx } from '@aiao/rx-react';\nvoid useAiaoRx;\n"],
      ['vue', "import { provideAiaoRx, useAiaoRx } from '@aiao/rx-vue';\nvoid provideAiaoRx;\nvoid useAiaoRx;\n"]
    ],
    board: [
      [
        'angular',
        "import '@angular/compiler';\nimport '@aiao/rx-plugin-board-angular/board-view.css';\nexport { BoardViewComponent, useBoard } from '@aiao/rx-plugin-board-angular';\n"
      ],
      [
        'react',
        "import '@aiao/rx-plugin-board-react/board-view.css';\nexport { BoardView, useBoard } from '@aiao/rx-plugin-board-react';\n"
      ],
      [
        'vue',
        "import '@aiao/rx-plugin-board-vue/board-view.css';\nexport { BoardView, useBoard } from '@aiao/rx-plugin-board-vue';\n"
      ],
      ['board-testing', "export { seedReleaseBoardDataset } from '@aiao/rx-plugin-board/testing';\n"]
    ],
    admin: [
      [
        'angular',
        "import '@angular/compiler';\nimport '@aiao/rx-admin/admin.css';\nexport { AdminLayoutComponent, injectAdminStore, provideAdminShell } from '@aiao/rx-admin-angular';\n"
      ],
      [
        'react',
        "import '@aiao/rx-admin/admin.css';\nexport { AdminLayout, AdminShellProvider, useAdminStore } from '@aiao/rx-admin-react';\n"
      ],
      [
        'vue',
        "import '@aiao/rx-admin/admin.css';\nexport { AdminLayout, AdminShellProvider, useAdminStore } from '@aiao/rx-admin-vue';\n"
      ],
      ['admin-testing', "export { createTestShell } from '@aiao/rx-admin/testing';\n"]
    ],
    model: [
      [
        'model-core',
        "export { createEntityDetailController, createEntityDialogController, createEntityFormController, createEntityListController, createQueryBuilderController, createQueryTableController } from '@aiao/rx-model/headless';\n"
      ],
      [
        'model-angular',
        "import '@angular/compiler';\nexport { injectEntityDetail, injectEntityDialog, injectEntityForm, injectEntityList, injectQueryBuilder, injectQueryTable } from '@aiao/rx-model-angular/headless';\n"
      ],
      [
        'model-react',
        "export { useEntityDetail, useEntityDialog, useEntityForm, useEntityList, useQueryBuilder, useQueryTable } from '@aiao/rx-model-react/headless';\n"
      ],
      [
        'model-vue',
        "export { useEntityDetail, useEntityDialog, useEntityForm, useEntityList, useQueryBuilder, useQueryTable } from '@aiao/rx-model-vue/headless';\n"
      ]
    ]
  };
  const entries = entriesByKind[kind];
  for (const [name, content] of entries) await writeFile(path.join(root, `binding-${name}.ts`), content);
  if (kind === 'board' || kind === 'admin')
    await writeFile(path.join(root, 'binding-assets.d.ts'), "declare module '*.css' {}\n");
  return entries.map(([name]) => `binding-${name}.ts`);
};

/** A1 样例：拷贝样例源与 tsconfig，用消费端 TypeScript 编译并执行。 */
const writeSample = async root => {
  const sampleRoot = path.join(workspaceRoot, 'scripts/examples/ai-local');
  await cp(path.join(sampleRoot, 'main.ts'), path.join(root, 'main.ts'));
  await cp(path.join(sampleRoot, 'tsconfig.json'), path.join(root, 'tsconfig.json'));
};

/** 从消费者与每个声明了 vitest 的包各自的位置解析 vitest，必须是同一份：多出来的那份收不到使用方的断言。 */
const assertSingleVitest = (root, label) => {
  const resolveFrom = directory =>
    realpathSync(createRequire(path.join(directory, 'package.json')).resolve('vitest/package.json'));
  const expected = resolveFrom(root);
  for (const directory of TESTING_DIRECTORIES) {
    const packageRoot = realpathSync(path.join(root, 'node_modules/@aiao', directory));
    const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
    if (!manifest.dependencies?.vitest && !manifest.peerDependencies?.vitest) continue;
    assert.equal(resolveFrom(packageRoot), expected, `${label}: ${manifest.name} 用的不是消费者装的那份 vitest`);
  }
};

/** 把 `/testing` 入口的示例拷进消费者，类型检查后用消费者装的 vitest 跑。 */
const auditTestingEntries = async (root, label, tscPath) => {
  assertSingleVitest(root, label);
  const spec = 'testing-entries.spec.ts';
  await cp(path.join(workspaceRoot, 'scripts/examples/testing-entries', spec), path.join(root, spec));
  await writeTsconfig(root, [spec], 'Bundler');
  await run(process.execPath, [tscPath, '--project', 'tsconfig.json', '--pretty', 'false'], root);
  await run(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--testTimeout=60000'], root);
};

/** 一个组合 × 一个包管理器的一次完整消费验证。 */
const auditConsumer = async (combo, manager, packed, bumped) => {
  const root = await mkdtemp(path.join(tmpdir(), `release-consumer-${combo.id}-${manager}-`));
  try {
    // 抬过版本的副本只属于「核心版本不兼容」组合；其余组合一律用正常版本的 tgz。
    const fileTarball = directory =>
      combo.expectInstallFailure && bumped.has(directory) ? bumped.get(directory) : packed.get(directory);
    const dependencyEntries = Object.fromEntries(
      [...combo.directories, ...(combo.bumped ?? [])].map(directory => [
        `@aiao/${directory}`,
        `file:${fileTarball(directory)}`
      ])
    );
    const overrides = dependencyEntries;
    const manifest = {
      name: `release-consumer-${combo.id}-${manager}`,
      private: true,
      type: 'module',
      dependencies: {
        ...dependencyEntries,
        ...(combo.registryDependencies ?? {})
      },
      devDependencies: {
        '@types/node': workspacePackageJson.devDependencies['@types/node'],
        ...(combo.devDependencies ?? {})
      },
      // 冲突组合：npm 不写 overrides（npm 的 overrides 会把 peer 边改写成被覆盖版本且不再校验，
      // 安装会静默成功；不覆盖时以 ERESOLVE 明确失败）；pnpm 保留 overrides 钉住本地 tgz，
      // 严格 peer 校验仍会以 peer 冲突明确失败（无 overrides 时反而先报 registry 404，不够明确）。
      ...(!(combo.expectInstallFailure && manager === 'npm') && manager === 'npm' ? { overrides } : {})
    };
    await writeFile(path.join(root, 'package.json'), JSON.stringify(manifest, null, 2));
    if (manager === 'pnpm') await writePnpmWorkspace(root, overrides);
    const result = await install(manager, root);
    if (combo.expectInstallFailure) {
      assert.ok(result.failed, `${combo.id}/${manager}: 核心版本不兼容必须安装失败，却成功了`);
      assert.match(
        result.output,
        /@aiao\/rx/,
        `${combo.id}/${manager}: 安装失败但没有指出 @aiao/rx：\n${result.output}`
      );
      assert.match(
        result.output,
        /ERESOLVE|ERR_PEER_INVALID|peer|conflict/i,
        `${combo.id}/${manager}: 失败原因不明确：\n${result.output}`
      );
      process.stdout.write(
        `Published consumer passed: ${combo.id}/${manager} 核心版本不兼容明确失败（${result.output
          .split('\n')
          .find(line => /ERESOLVE|ERR_PEER_INVALID|peer|conflict/i.test(line))
          ?.trim()})\n`
      );
      return;
    }
    assert.ok(!result.failed, `${combo.id}/${manager}: 安装失败\n${result.output}`);

    const packageNames = combo.directories.map(directory => `@aiao/${directory}`).sort();
    await writeProbe(root, packageNames, combo.headlessOnly);

    const tscPath = path.join(workspaceRoot, 'node_modules/typescript/bin/tsc');
    const kind = {
      bindings: 'core',
      'board-bindings': 'board',
      'admin-shell': 'admin',
      'model-headless': 'model'
    }[combo.id];
    if (kind) {
      const files = await writeBindingEntries(root, kind);
      // UI 绑定走 Bundler 解析（应用消费者标准姿势）；NodeNext 下 rx-vue 的
      // 无扩展名 `export *` d.ts 链不可见（已发布 0.0.26 同样如此，预存在缺陷，见 PR 遗留）。
      await writeTsconfig(
        root,
        kind === 'board' || kind === 'admin' ? [...files, 'binding-assets.d.ts'] : files,
        'Bundler'
      );
      await run(process.execPath, [tscPath, '--project', 'tsconfig.json', '--pretty', 'false'], root);
      await run(process.execPath, ['probe.mjs'], root);
      const esbuildPath = path.join(workspaceRoot, 'node_modules/esbuild/bin/esbuild');
      for (const file of files) {
        // esbuild 是原生二进制，直接执行（不能经 node 执行）。
        await run(
          esbuildPath,
          [
            file,
            '--bundle',
            '--platform=node',
            '--format=esm',
            `--outfile=dist/${file}.mjs`,
            `--metafile=dist/${file}.meta.json`,
            '--log-level=warning'
          ],
          root
        );
      }
      for (const framework of kind === 'board' ? ['angular', 'react', 'vue'] : []) {
        const css = await readFile(path.join(root, `dist/binding-${framework}.ts.css`), 'utf8');
        assert.ok(css.includes('.rxb-columns'), `${framework}: 发布产物缺少看板列布局`);
        assert.ok(css.includes('.is-drop-before'), `${framework}: 发布产物缺少拖拽落点反馈`);
      }
      for (const framework of kind === 'admin' ? ['angular', 'react', 'vue'] : []) {
        const css = await readFile(path.join(root, `dist/binding-${framework}.ts.css`), 'utf8');
        assert.ok(css.includes('.admin-shell'), `${framework}: 发布产物缺少外壳布局样式`);
        assert.ok(css.includes('.admin-tabbar'), `${framework}: 发布产物缺少页签栏样式`);
        assert.ok(css.includes('.admin-palette'), `${framework}: 发布产物缺少命令面板样式`);
      }
      if (kind === 'model') {
        assert.ok(
          !existsSync(path.join(root, 'node_modules/@visactor')),
          `${combo.id}/${manager}: 消费者里装进了 @visactor/*，验不出 headless 入口不依赖 VTable`
        );
        // 依赖闭包里没有默认展示层：图标库与输入控件库只给默认组件用（VTable 没装，引到就已构建失败）。
        for (const file of files) {
          const { inputs } = JSON.parse(await readFile(path.join(root, `dist/${file}.meta.json`), 'utf8'));
          const presentational = Object.keys(inputs).filter(input => /lucide|@ui-sdk\//.test(input));
          assert.deepEqual(presentational, [], `${combo.id}/${manager}: ${file} 的依赖闭包引入了默认展示层`);
        }
        // 构建产物在 Node 里能跑：入口求值不要求 VTable，也不初始化 DOM。
        for (const file of files) await run(process.execPath, [`dist/${file}.mjs`], root);
        await auditHeadlessUiExamples({ root, label: `${combo.id}/${manager}`, tscPath, esbuildPath, run });
        process.stdout.write(
          `Published consumer passed: ${combo.id}/${manager} 未装 VTable，四个 headless 入口安装、tsc、最小构建与运行通过\n`
        );
        return;
      }
      process.stdout.write(`Published consumer passed: ${combo.id}/${manager} 三框架绑定导入、tsc 与最小构建通过\n`);
      return;
    }
    if (combo.id === 'ai-sample') {
      await writeSample(root);
      await run(process.execPath, [tscPath, '--project', 'tsconfig.json', '--pretty', 'false'], root);
      await run(process.execPath, ['main.js'], root);
      process.stdout.write(`Published consumer passed: ${combo.id}/${manager} A1 样例编译、CRUD 断言与正常退出通过\n`);
      return;
    }
    if (combo.testingEntries) {
      await auditTestingEntries(root, `${combo.id}/${manager}`, tscPath);
      process.stdout.write(
        `Published consumer passed: ${combo.id}/${manager} vitest ${combo.devDependencies.vitest} 安装、类型检查与 /testing 套件通过\n`
      );
      return;
    }
    writeTypecheckSource(root, packageNames);
    await writeTsconfig(root, ['consumer.ts']);
    await run(process.execPath, [tscPath, '--project', 'tsconfig.json', '--pretty', 'false'], root);
    await run(process.execPath, ['probe.mjs'], root);
    process.stdout.write(`Published consumer passed: ${combo.id}/${manager} 安装、类型检查与核心单实例通过\n`);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const selectedCombo = process.argv.find(argument => argument.startsWith('--combo='))?.slice('--combo='.length);
const combos = selectedCombo ? COMBOS.filter(combo => combo.id === selectedCombo) : COMBOS;
assert.ok(combos.length > 0, `没有名为 ${selectedCombo} 的消费组合`);
const projects = resolveReleaseProjects();
const byDirectory = new Map(projects.map(project => [path.basename(project.directory), project]));
const unionDirectories = [...new Set(combos.flatMap(combo => [...combo.directories, ...(combo.bumped ?? [])]))];
for (const directory of unionDirectories) {
  assert.ok(byDirectory.has(directory), `${directory} 不在 nx.json release.projects 里`);
}

const tarballs = await mkdtemp(path.join(tmpdir(), 'release-consumers-pack-'));
try {
  const packed = new Map();
  for (const directory of unionDirectories) {
    const project = byDirectory.get(directory);
    // 从 dist 发布的包（Angular 系）不是工作区成员，pnpm 改写 workspace:^ peer 时
    // 要从包目录的 node_modules 读兄弟 manifest——先补齐链接（真实发布链也走同一脚本）。
    if (project.packageRoot !== project.directory) linkReleasePeers(workspaceRoot, project.directory);
    packed.set(directory, await pack(path.join(workspaceRoot, project.packageRoot), tarballs));
  }
  const versions = new Map(
    [...packed.keys()].map(directory => [`@aiao/${directory}`, byDirectory.get(directory).version])
  );

  // 冲突副本：核心与 utils 抬一个 patch，其余不动。
  const bumpedVersions = new Map();
  for (const combo of combos) {
    for (const directory of combo.bumped ?? []) {
      const [major, minor, patch] = versions.get(`@aiao/${directory}`).split('.').map(Number);
      bumpedVersions.set(`@aiao/${directory}`, `${major}.${minor}.${patch + 1}`);
    }
  }
  const bumped = new Map();
  for (const directory of [...bumpedVersions.keys()].map(name => name.slice('@aiao/'.length))) {
    bumped.set(directory, await rebump(packed.get(directory), bumpedVersions, tarballs));
  }

  for (const directory of unionDirectories) {
    await auditPackedManifest(packed.get(directory), versions, tarballs);
  }
  process.stdout.write(`Published consumer passed: ${packed.size} 个 tgz 的依赖写法与入口 / .d.ts 齐全\n`);

  for (const combo of combos) {
    for (const manager of ['npm', 'pnpm']) {
      await auditConsumer(combo, manager, packed, bumped);
    }
  }
  console.log(`✅ 发布消费门禁：${packed.size} 个真实 tgz、${combos.length} 组代表组合 × npm/pnpm 全部通过`);
} finally {
  await rm(tarballs, { force: true, recursive: true });
}
