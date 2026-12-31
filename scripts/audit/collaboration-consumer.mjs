/**
 * 协作包 tgz 的隔离消费验证：真的打一个包，和它要的平台包一起装进工作区**外**的空项目，再逐个入口载入。
 *
 * 协作包以文件交给别的仓库安装，工作区里跑的全是源码或 `dist/`，下面几种错只有装过才看得见：
 *
 * 1. **入口坏了**：`exports` 指错文件、类型声明没进包或引用了没交付的声明、编译产物里引用了没交付的文件；
 * 2. **依赖没声明**：用到的包（含只在类型声明里用到的）只在工作区里装着，或者恰好被别的包带进来。空项目里每个包只看得见自己声明的依赖
 *    （布局见 `writePnpmWorkspace` 的 `store`），peer 也严格核对；
 * 3. **`workspace:` 留在产物里**：装的人解析不了。
 *
 * 入口取自装好的 package.json，新加的自动算进来。{@link nodeEntries} 在普通 Node 里载入，其余是浏览器用的：打包之后在 chromium 里载入
 * （`.` 与 `./page` 引用的表格库产物漏写扩展名，普通 Node 加载不了）。两个命令各起一次，停在缺环境变量上，说明它们的整棵引用都在。
 *
 * @example
 * ```bash
 * pnpm nx run rx-collaboration:pack-consumer
 * ```
 */
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  install,
  packCollaboration,
  packProject,
  packedManifest,
  platformClosure,
  run,
  writePnpmWorkspace
} from './lib/release-tarballs.mjs';

const workspaceRoot = fileURLToPath(new URL('../../', import.meta.url));
const workspaceVersions = JSON.parse(await readFile(path.join(workspaceRoot, 'package.json'), 'utf8')).devDependencies;
const name = '@aiao/rx-collaboration';
/** 命令服务、部署与生成脚本用的入口，在普通 Node 里载入；没列在这里的都当作浏览器用的。 */
const nodeEntries = ['./messages', './schema', './server'];
const isPlatform = dependency => dependency.startsWith('@aiao/');
const pick = (record, keep) => Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => keep(key)));

/** 打协作包与它要的全部平台包，返回包名到 tgz 的对照与各自的 package.json。 */
async function packAll(destination) {
  const collaboration = await packCollaboration(workspaceRoot, destination);
  const manifest = await packedManifest(collaboration);
  const files = new Map([[manifest.name, collaboration]]);
  const manifests = [manifest];
  for (const project of platformClosure(workspaceRoot, Object.keys(manifest.peerDependencies).filter(isPlatform))) {
    const tarball = await packProject(workspaceRoot, project, destination);
    files.set(project.name, tarball);
    manifests.push(await packedManifest(tarball));
  }
  for (const packed of manifests)
    assert.ok(!JSON.stringify(packed).includes('workspace:'), `${packed.name}：产物里还有 workspace:`);
  return { files, manifests };
}

/** 平台之外的必需 peer：由使用方安装。协作包自己写的范围优先。 */
function hostPeers([collaboration, ...platform]) {
  const required = platform.map(({ peerDependencies, peerDependenciesMeta }) =>
    pick(peerDependencies, peer => !isPlatform(peer) && peerDependenciesMeta?.[peer]?.optional !== true)
  );
  return Object.assign(
    {},
    ...required,
    pick(collaboration.peerDependencies, peer => !isPlatform(peer))
  );
}

/** 空项目：只装这批 tgz 与它们要使用方提供的包；包装在 `store` 里。 */
async function installConsumer(root, store, { files, manifests }) {
  const tarballs = Object.fromEntries([...files].map(([key, file]) => [key, `file:${file}`]));
  const manifest = {
    name: 'collaboration-consumer',
    private: true,
    type: 'module',
    dependencies: { ...tarballs, ...hostPeers(manifests) },
    devDependencies: pick(workspaceVersions, key => key === '@types/node')
  };
  await writeFile(path.join(root, 'package.json'), JSON.stringify(manifest, null, 2));
  await writePnpmWorkspace(root, tarballs, { store });
  const result = await install('pnpm', root);
  assert.ok(!result.failed, `空项目里装不上：\n${result.output}`);
}

const specifierOf = entry => `${name}${entry.slice(1)}`;
const fileOf = entry => `${entry === '.' ? 'index' : entry.slice(2)}.js`;

/** 一条诊断是不是出在第三方包里：按路径里最后一层 node_modules 认包，不是 `@aiao/*` 的都算。 */
function isThirdParty({ file }) {
  const dependency = file?.fileName.split('/node_modules/').slice(1).at(-1);
  return dependency !== undefined && !isPlatform(dependency);
}

/**
 * 每个有类型声明的入口都能被消费端的 TypeScript 解析，`@aiao/*` 的类型声明自己也没有错。
 *
 * 不能开 skipLibCheck：声明里引用了没交付的文件或没声明的包时，它不报错，使用方拿到的是 `any`。
 */
async function typecheck(root, entries) {
  const source = entries.map((entry, index) => `export * as entry${index} from '${specifierOf(entry)}';\n`).join('');
  await writeFile(path.join(root, 'consumer.ts'), source);
  const compilerOptions = {
    module: 'ESNext',
    moduleResolution: 'Bundler',
    target: 'ES2022',
    lib: ['ES2024', 'DOM', 'DOM.Iterable'],
    strict: true,
    noEmit: true,
    types: ['node']
  };
  const config = path.join(root, 'tsconfig.json');
  const parsed = ts.parseJsonConfigFileContent({ compilerOptions, files: ['consumer.ts'] }, ts.sys, root, {}, config);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const problems = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)].filter(found => !isThirdParty(found));
  const host = { getCurrentDirectory: () => root, getCanonicalFileName: file => file, getNewLine: () => '\n' };
  assert.ok(!problems.length, `类型声明有错：\n${ts.formatDiagnostics(problems, host)}`);
}

/** 在普通 Node 里载入，返回入口到导出个数。 */
async function loadInNode(root, entries) {
  const source = `const loaded = {};
for (const [entry, specifier] of ${JSON.stringify(entries.map(entry => [entry, specifierOf(entry)]))})
  loaded[entry] = Object.keys(await import(specifier)).length;
console.log(JSON.stringify(loaded));
`;
  await writeFile(path.join(root, 'probe.mjs'), source);
  const { stdout } = await run(process.execPath, ['probe.mjs'], root, false);
  return JSON.parse(stdout.trim().split('\n').at(-1));
}

/** 按浏览器打包之后在 chromium 里载入，返回入口到导出个数。 */
async function loadInBrowser(root, entries) {
  const outdir = path.join(root, 'bundle');
  await build({
    absWorkingDir: root,
    entryPoints: Object.fromEntries(entries.map(entry => [fileOf(entry).slice(0, -3), specifierOf(entry)])),
    outdir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error'
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const origin = 'http://localhost';
    await page.route(`${origin}/**`, route => {
      const file = path.join(outdir, new URL(route.request().url()).pathname);
      return file.endsWith('.js') ?
          route.fulfill({ path: file, contentType: 'text/javascript' })
        : route.fulfill({ body: '<!doctype html>', contentType: 'text/html' });
    });
    await page.goto(origin);
    const loaded = {};
    for (const entry of entries)
      loaded[entry] = await page.evaluate(
        async url => Object.keys(await import(url)).length,
        `${origin}/${fileOf(entry)}`
      );
    return loaded;
  } finally {
    await browser.close();
  }
}

/** 起一次命令，不给任何配置，返回它的输出：应当报缺少环境变量，而不是解析不了模块。Nx 会带上 FORCE_COLOR，颜色码会夹在错误码中间，去掉。 */
function startWithoutConfiguration(root, command) {
  const env = pick(process.env, key => !/^(ADMIN|SUPABASE)_/.test(key) && key !== 'FORCE_COLOR');
  return new Promise(resolve => {
    const file = path.join(root, 'node_modules/.bin', command);
    execFile(file, [], { cwd: root, env, timeout: 30_000 }, (_, stdout, stderr) => resolve(`${stdout}${stderr}`));
  });
}

const sandbox = realpathSync(await mkdtemp(path.join(tmpdir(), 'collaboration-consumer-')));
const [tarballs, store, root] = ['tarballs', 'store', 'project'].map(directory => path.join(sandbox, directory));
try {
  for (const directory of [tarballs, store, root]) await mkdir(directory);
  await installConsumer(root, store, await packAll(tarballs));
  const installed = realpathSync(path.join(root, 'node_modules', name));
  assert.ok(installed.startsWith(store + path.sep), `没有装在项目外面的 ${store} 里，而是 ${installed}`);
  const manifest = JSON.parse(await readFile(path.join(installed, 'package.json'), 'utf8'));

  const modules = Object.keys(manifest.exports).filter(entry => typeof manifest.exports[entry] !== 'string');
  const files = Object.keys(manifest.exports).filter(entry => !modules.includes(entry));
  for (const entry of nodeEntries) assert.ok(modules.includes(entry), `包里没有入口 ${entry}`);
  for (const entry of files)
    assert.ok(existsSync(path.join(installed, manifest.exports[entry])), `${entry} 指向不存在的文件`);
  await typecheck(root, modules);
  const loaded = {
    ...(await loadInNode(root, nodeEntries)),
    ...(await loadInBrowser(
      root,
      modules.filter(entry => !nodeEntries.includes(entry))
    ))
  };
  assert.deepEqual(Object.keys(loaded).toSorted(), modules.toSorted());
  for (const [entry, count] of Object.entries(loaded)) assert.ok(count > 0, `${entry} 没有任何导出`);
  const commands = Object.keys(manifest.bin);
  for (const command of commands) {
    const output = await startWithoutConfiguration(root, command);
    assert.match(output, /code: 'configuration'/, `${command} 没有起到读配置那一步：\n${output}`);
  }
  console.log(
    `✅ ${name}@${manifest.version} 装进空项目：${modules.length} 个入口逐个载入，${commands.join('、')} 能起动`
  );
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
