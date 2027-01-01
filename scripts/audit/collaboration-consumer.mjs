/**
 * 协作包 tgz 的隔离消费验证：真的打一个包，和它要的平台包一起装进工作区**外**的空项目，再逐个入口载入。
 *
 * 协作包以文件交给别的仓库安装，工作区里跑的全是源码或 `dist/`，下面几种错只有装过才看得见：
 *
 * 1. **入口坏了**：`exports` 指错文件、类型声明没进包或引用了没交付的声明、编译产物里引用了没交付的文件；
 * 2. **依赖没声明**：用到的包（含只在类型声明里用到的）只在工作区里装着，或者恰好被别的包带进来。空项目里每个包只看得见自己声明的依赖
 *    （布局见 `writePnpmWorkspace` 的 `store`），peer 也严格核对；
 * 3. **`workspace:` 留在产物里**：装的人解析不了；
 * 4. **测试代码进了应用**：正式入口用到了只有测试要的库，或者 Tailwind 扫描了测试助手；
 * 5. **可选 peer 拦住了应用**：不用测试入口的应用自己装着 TypeScript 等工具，声明的版本范围照样拿去和它核对。
 *
 * 三个空项目，包只打一次：
 *
 * - **自己装着这些工具的应用**，版本与本仓库用的不同（{@link ownTools}）。只解析版本、核对 peer，不真的装。
 * - **应用**，不装可选 peer。{@link nodeEntries} 在普通 Node 里载入，其余是浏览器用的：打包之后在 chromium 里载入（`.` 与 `./page` 引用的
 *   表格库产物漏写扩展名，普通 Node 加载不了）。每个命令各起一次，停在缺配置上，说明它们的整棵引用都在；起一次性栈的命令按每个子命令各起
 *   一次。部署协作函数用的文件按 `./server` 给的位置都找得到；停用的 `exampleMigrations` 还在，是空清单。再用应用的 Tailwind 生成样式，核对
 *   测试助手里的类名不在其中。
 * - **应用的测试**，装上可选 peer，载入五个 `./testing*` 入口与用例清单 `./testing/cases.json`：`./testing` 在 vitest 里，其余在普通 Node 里。
 *   `./testing/stack` 是起栈命令的脚本，不载入，只核对指向的就是那个命令。
 *
 * 入口取自装好的 package.json，新加的自动算进来。
 *
 * 带 `--stack` 时改做另一件事，要 Docker：把协作包自己的全栈用例（`apps/rx-collaboration-e2e`）连同打好的测试页搬进「应用的测试」那个项目，
 * 用包里的命令起一次性栈，Node 与 Edge 两种命令入口各跑一遍；跑完核对装好的包一个文件都没多、没变，临时目录里也没有留下栈的状态文件。
 *
 * @example
 * ```bash
 * pnpm nx run rx-collaboration:pack-consumer
 * pnpm nx run rx-collaboration-e2e:e2e-packed   # --stack
 * ```
 */
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, realpathSync } from 'node:fs';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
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
const workspace = JSON.parse(await readFile(path.join(workspaceRoot, 'package.json'), 'utf8'));
const workspaceVersions = { ...workspace.dependencies, ...workspace.devDependencies };
const name = '@aiao/rx-collaboration';
/** 命令服务、部署与生成脚本用的入口，在普通 Node 里载入；没列在这里的都当作浏览器用的。 */
const nodeEntries = ['./messages', './schema', './server'];
const isPlatform = dependency => dependency.startsWith('@aiao/');
const pick = (record, keep) => Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => keep(key)));
const isTesting = entry => /^\.\/testing(\/|$)/.test(entry);
/** 测试助手的编译产物，含 `./testing` 入口自己。 */
const isTestFile = file => /[./]testing\.js$/.test(file);
const isOptional = ({ peerDependenciesMeta }, peer) => peerDependenciesMeta?.[peer]?.optional === true;
/** 应用为别的事装着的工具，都在协作包的可选 peer 里。没有 `vitest`：平台包 `@aiao/rx` 自己把它钉在一个版本上，换一个版本是和平台包冲突。 */
const ownTools = { '@playwright/test': '1.60.0', 'happy-dom': '20.0.0', typescript: '5.9.3' };

/** 打协作包与它要的全部平台包，含只有测试入口要的；返回包名到 `{ file, manifest }` 的对照，第一个是协作包。 */
async function packAll(destination) {
  const collaboration = await packCollaboration(workspaceRoot, destination);
  const manifest = await packedManifest(collaboration);
  const packed = new Map([[manifest.name, { file: collaboration, manifest }]]);
  for (const project of platformClosure(workspaceRoot, Object.keys(manifest.peerDependencies).filter(isPlatform))) {
    const file = await packProject(workspaceRoot, project, destination);
    packed.set(project.name, { file, manifest: await packedManifest(file) });
  }
  for (const [key, { manifest }] of packed)
    assert.ok(!JSON.stringify(manifest).includes('workspace:'), `${key}：产物里还有 workspace:`);
  return packed;
}

/** 平台之外的必需 peer：由使用方安装。 */
const hostPeers = manifest => pick(manifest.peerDependencies, peer => !isPlatform(peer) && !isOptional(manifest, peer));

/**
 * 写一个空项目：协作包、它要的平台包与它们的必需 peer，加上项目自己的开发工具；包装在 `store` 里。
 *
 * @param {{ testing?: boolean, tools?: string[], own?: Record<string, string> }} options `testing` 时连协作包的可选 peer 一起装；
 *   `tools` 与可选的第三方 peer 版本取仓库根的，`own` 自己写明版本
 */
async function writeConsumer(root, store, packed, { testing = false, tools = [], own = {} } = {}) {
  const { manifest } = packed.get(name);
  const wanted = Object.keys(manifest.peerDependencies).filter(peer => testing || !isOptional(manifest, peer));
  const platform = platformClosure(workspaceRoot, wanted.filter(isPlatform)).map(project => project.name);
  // 协作包排最后：它自己写的范围优先
  const installed = [...platform, name];
  const tarballs = Object.fromEntries(installed.map(key => [key, `file:${packed.get(key).file}`]));
  const libraries = wanted.filter(peer => isOptional(manifest, peer) && !isPlatform(peer));
  const project = {
    name: 'collaboration-consumer',
    private: true,
    type: 'module',
    dependencies: Object.assign({}, ...installed.map(key => hostPeers(packed.get(key).manifest)), tarballs),
    devDependencies: {
      ...pick(workspaceVersions, key => ['@types/node', ...tools, ...libraries].includes(key)),
      ...own
    }
  };
  await writeFile(path.join(root, 'package.json'), JSON.stringify(project, null, 2));
  await writePnpmWorkspace(root, tarballs, { store });
}

async function installConsumer(root, flags = []) {
  const result = await install('pnpm', root, flags);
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

/** 在普通 Node 里载入，返回入口到导出个数；JSON 的入口数它有几项。 */
async function loadInNode(root, entries) {
  // `./testing/e2e` 在载入时读夹具服务的地址，平常由 Playwright 的配置给
  const source = `process.env.ADMIN_E2E_FIXTURES = 'http://127.0.0.1:1';
const loaded = {};
const load = async specifier =>
  specifier.endsWith('.json') ? (await import(specifier, { with: { type: 'json' } })).default : import(specifier);
for (const [entry, specifier] of ${JSON.stringify(entries.map(entry => [entry, specifierOf(entry)]))})
  loaded[entry] = Object.keys(await load(specifier)).length;
console.log(JSON.stringify(loaded));
`;
  await writeFile(path.join(root, 'probe.mjs'), source);
  const { stdout } = await run(process.execPath, ['probe.mjs'], root, false);
  return JSON.parse(stdout.trim().split('\n').at(-1));
}

/** 按浏览器打包之后在 chromium 里载入，返回入口到导出个数。 */
async function loadInBrowser(root, entries) {
  const outdir = path.join(root, 'bundle');
  const { metafile } = await build({
    absWorkingDir: root,
    metafile: true,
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
  assert.deepEqual(Object.keys(metafile.inputs).filter(isTestFile), [], '应用的产物里有测试助手');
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

/** 起一次性栈的命令，和它没有配置时每个子命令停在哪里：能走到这里，说明引用的脚本、模块与 compose 文件都在。 */
const stackCommand = 'rx-admin-collaboration-e2e';
const stackStops = {
  run: /ADMIN_E2E_APP is not set/,
  serve: /supabase-ci-url\.sh/,
  fixtures: /Missing ADMIN_E2E_SUPABASE_URL/,
  'verify-install': /SUPABASE_CI_ID is required/
};

/** 起一次命令，不给任何配置，返回它的输出：应当报缺少环境变量，而不是解析不了模块。Nx 会带上 FORCE_COLOR，颜色码会夹在错误码中间，去掉。 */
function startWithoutConfiguration(root, command, args = []) {
  const env = pick(process.env, key => !/^(ADMIN|SUPABASE)_/.test(key) && key !== 'FORCE_COLOR');
  return new Promise(resolve => {
    const file = path.join(root, 'node_modules/.bin', command);
    execFile(file, args, { cwd: root, env, timeout: 30_000 }, (_, stdout, stderr) => resolve(`${stdout}${stderr}`));
  });
}

/** 用应用的 Tailwind 从这个样式入口生成样式；不自动找源码，只扫描入口里登记的。 */
async function generateStyles(root, entry) {
  const [input, output] = ['styles.css', 'generated.css'].map(file => path.join(root, file));
  await writeFile(input, `@import 'tailwindcss' source(none);\n@import '${entry}';\n@plugin 'daisyui';\n`);
  await run(path.join(root, 'node_modules/.bin/tailwindcss'), ['--input', input, '--output', output], root, false);
  return readFile(output, 'utf8');
}

/** 测试助手里写的类名不进应用的样式：在每份测试助手里加一个谁都没用过的类名，生成的样式一个字节都不变。返回样式的字节数。 */
async function checkStyles(root, installed) {
  const styles = await generateStyles(root, `${name}/tailwind.css`);
  assert.match(styles, /\.btn\b/, '没有扫描到协作界面的类名');
  const marked = path.join(root, 'marked');
  const client = path.join(marked, 'dist/client');
  await cp(path.join(installed, 'dist/client'), client, { recursive: true });
  await cp(path.join(installed, 'tailwind.css'), path.join(marked, 'tailwind.css'));
  const helpers = (await readdir(client, { recursive: true })).filter(isTestFile);
  assert.ok(helpers.length > 0, 'dist/client 里没有测试助手');
  for (const [index, file] of helpers.entries())
    await appendFile(path.join(client, file), `\n// mt-[${7000 + index}px]\n`);
  assert.equal(await generateStyles(root, './marked/tailwind.css'), styles, 'Tailwind 扫描了随包的测试助手');
  return Buffer.byteLength(styles);
}

/** `./testing` 在 vitest 里的用法；`inline` 那几个包的理由见 README「测试支持」。 */
const vitestFiles = {
  'vitest.config.mjs': `import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { server: { deps: { inline: ['${name}', '@aiao/rx-model', /@ui-sdk/] } } }
});
`,
  'testing.spec.mjs': `import { defaultSyncWorkbench } from '${name}';
import { disposeUiSdkDom, installSyncWorkbench, installUiSdkDom } from '${name}/testing';
import { Window } from 'happy-dom';
import { expect, it, vi } from 'vitest';

it('装上的替身就是主入口读到的那一个：两个入口是同一份模块', () => {
  const workbench = { dispose() {} };
  installSyncWorkbench('/api', workbench);
  expect(defaultSyncWorkbench('/api')).toBe(workbench);
});

it('给控件装一个 happy-dom 窗口', async () => {
  const window = new Window();
  await installUiSdkDom(window);
  expect(window.customElements.get('ui-select')).toBeTypeOf('function');
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});
`
};

/** 部署脚本从 `./server` 问到的位置都在装好的包里，文件也都在：部署时只复制，不构建。 */
async function checkDeployment(root, installed) {
  const source = `import { deploymentFiles } from '${specifierOf('./server')}';
console.log(JSON.stringify(await deploymentFiles()));
`;
  await writeFile(path.join(root, 'deployment.mjs'), source);
  const { stdout } = await run(process.execPath, ['deployment.mjs'], root, false);
  const { edgeFunction, edgeMainService, migrationNotes } = JSON.parse(stdout.trim().split('\n').at(-1));
  const files = [
    path.join(edgeFunction, 'index.ts'),
    path.join(edgeFunction, 'dist/collaboration.js'),
    path.join(edgeMainService, 'index.ts'),
    migrationNotes
  ];
  for (const file of files) {
    assert.ok(file.startsWith(installed + path.sep), `部署用的 ${file} 不在装好的包里`);
    assert.ok(existsSync(file), `包里没有部署用的 ${file}`);
  }
}

/**
 * `./server` 的 `exampleMigrations` 已经停用，还要留一个版本：别的仓库按它筛迁移，少了这个导出就载入不了。商城的迁移不在包里，所以是空清单。
 */
async function checkExampleMigrations(root) {
  const source = `import * as server from '${specifierOf('./server')}';
console.log(JSON.stringify({ found: 'exampleMigrations' in server, value: server.exampleMigrations }));
`;
  await writeFile(path.join(root, 'example-migrations.mjs'), source);
  const { stdout } = await run(process.execPath, ['example-migrations.mjs'], root, false);
  const { found, value } = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.ok(found, '包里的 ./server 不再导出 exampleMigrations，别的仓库还在用它');
  assert.deepEqual(value, [], '包里的 exampleMigrations 不是空清单');
}

/** 应用自己装着别的版本的可选 peer，没有一个和协作包冲突。npm 与严格核对的 pnpm 都这样核对，不看应用用不用测试入口。 */
async function checkOwnTools(root, store, packed) {
  const { manifest } = packed.get(name);
  for (const tool of Object.keys(ownTools)) assert.ok(isOptional(manifest, tool), `${tool} 不是可选 peer`);
  await writeConsumer(root, store, packed, { own: ownTools });
  await installConsumer(root, ['--lockfile-only']);
  const versions = Object.entries(ownTools).map(([tool, version]) => `${tool}@${version}`);
  console.log(`✅ ${name}@${manifest.version} 与应用自己的 ${versions.join('、')} 不冲突`);
}

/** 应用：不装可选 peer，正式入口与命令都能用，样式里没有测试助手的类名。 */
async function checkApplication(root, store, packed) {
  await writeConsumer(root, store, packed, { tools: ['tailwindcss', '@tailwindcss/cli', 'daisyui'] });
  await installConsumer(root);
  const installed = realpathSync(path.join(root, 'node_modules', name));
  assert.ok(installed.startsWith(store + path.sep), `没有装在项目外面的 ${store} 里，而是 ${installed}`);
  const manifest = JSON.parse(await readFile(path.join(installed, 'package.json'), 'utf8'));
  const optional = Object.keys(manifest.peerDependenciesMeta);
  const visible = optional.filter(peer => existsSync(path.join(installed, '../..', peer)));
  assert.deepEqual(visible, [], '应用没有要可选 peer，却装上了');

  const production = Object.keys(manifest.exports).filter(entry => !isTesting(entry));
  const modules = production.filter(entry => typeof manifest.exports[entry] !== 'string');
  for (const entry of nodeEntries) assert.ok(modules.includes(entry), `包里没有入口 ${entry}`);
  for (const entry of production.filter(entry => !modules.includes(entry)))
    assert.ok(existsSync(path.join(installed, manifest.exports[entry])), `${entry} 指向不存在的文件`);
  await typecheck(root, modules);
  const loaded = {
    ...(await loadInNode(root, nodeEntries)),
    ...(await loadInBrowser(
      root,
      modules.filter(entry => !nodeEntries.includes(entry))
    ))
  };
  assertLoaded(loaded, modules);
  await checkDeployment(root, installed);
  await checkExampleMigrations(root);
  const commands = Object.keys(manifest.bin);
  for (const command of commands) {
    const output = await startWithoutConfiguration(root, command);
    assert.match(output, /code: 'configuration'/, `${command} 没有起到读配置那一步：\n${output}`);
  }
  for (const [task, stop] of Object.entries(stackStops)) {
    const output = await startWithoutConfiguration(root, stackCommand, [task]);
    assert.match(output, stop, `${stackCommand} ${task} 没有起到读配置那一步：\n${output}`);
  }
  const size = await checkStyles(root, installed);
  console.log(
    `✅ ${name}@${manifest.version} 装进没有可选 peer 的应用：${modules.length} 个入口逐个载入，${commands.join('、')} 能起动，部署用的文件齐全，exampleMigrations 是空清单，生成的样式 ${size} 字节，不含测试助手的类名`
  );
}

/** 应用的测试：装上可选 peer，五个测试入口与用例清单都能用。 */
async function checkTesting(root, store, packed) {
  await writeConsumer(root, store, packed, { testing: true });
  await installConsumer(root);
  const { manifest } = packed.get(name);
  const entries = Object.keys(manifest.exports).filter(isTesting);
  for (const entry of ['./testing', './testing/cases.json'])
    assert.ok(entries.includes(entry), `包里没有入口 ${entry}`);
  await typecheck(
    root,
    entries.filter(entry => typeof manifest.exports[entry] !== 'string')
  );
  const stackEntry = './testing/stack';
  assert.equal(manifest.exports[stackEntry], manifest.bin[stackCommand], `${stackEntry} 指向的不是 ${stackCommand}`);
  const inNode = entries.filter(entry => !['./testing', stackEntry].includes(entry));
  assertLoaded(await loadInNode(root, inNode), inNode);
  for (const [file, text] of Object.entries(vitestFiles)) await writeFile(path.join(root, file), text);
  await run(path.join(root, 'node_modules/.bin/vitest'), ['run'], root);
  console.log(`✅ ${name}@${manifest.version} 装进带可选 peer 的测试项目：${entries.join('、')} 都能用`);
}

/** 一个目录下每个文件的大小与修改时间；跑完再取一次，多了、少了、改过都看得出。 */
async function snapshot(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
  return Promise.all(
    files.toSorted().map(async file => {
      const { size, mtimeMs } = await stat(file);
      return `${path.relative(directory, file)} ${size} ${mtimeMs}`;
    })
  );
}

/** 仓库外的应用用包里的命令起全栈环境：协作包自己的全栈用例与打好的测试页搬进来，两种命令入口各跑一遍。 */
async function checkStack(root, store, packed) {
  const application = path.join(workspaceRoot, 'apps/rx-collaboration-e2e');
  const fixtures = path.join(workspaceRoot, 'packages/rx-collaboration/tests/fixtures');
  // 与仓库装着的同一个版本：浏览器是按 Playwright 的版本装在本机的，不为这个空项目另外下载
  const { version } = createRequire(import.meta.url)('@playwright/test/package.json');
  await writeConsumer(root, store, packed, { testing: true, own: { '@playwright/test': version } });
  await installConsumer(root);
  for (const file of ['playwright.config.ts', 'e2e', 'dist/workbench'])
    await cp(path.join(application, file), path.join(root, file), { recursive: true });
  await cp(path.join(fixtures, 'collaboration-schema.json'), path.join(root, 'schema.json'));
  await writeFile(
    path.join(root, 'e2e-app.mjs'),
    `import path from 'node:path';
const directory = import.meta.dirname;
export default {
  directory,
  schema: path.join(directory, 'schema.json'),
  sites: [{ port: 0, directory: path.join(directory, 'dist/workbench') }]
};
`
  );
  const installed = realpathSync(path.join(root, 'node_modules', name));
  const before = await snapshot(installed);
  // 栈的状态文件与报告写在临时目录里：换成这一轮自己的，跑完看得出留下了什么
  const temporary = path.join(root, 'tmp');
  await mkdir(temporary);
  const inherited = pick(process.env, key => !/^(ADMIN|SUPABASE)_/.test(key));
  for (const mode of ['node', 'edge']) {
    const env = { ...inherited, TMPDIR: temporary, ADMIN_E2E_APP: 'e2e-app.mjs', ADMIN_E2E_COMMANDS: mode };
    const command = path.join(root, 'node_modules/.bin', stackCommand);
    const child = spawn(command, ['run'], { cwd: root, env, stdio: 'inherit' });
    const [code] = await once(child, 'exit');
    assert.equal(code, 0, `${stackCommand} run（${mode}）没有通过`);
    assert.deepEqual(await snapshot(installed), before, `${mode}：跑全栈用例改动了装好的包`);
    const left = (await readdir(temporary)).filter(file => file.startsWith('admin-e2e-'));
    assert.deepEqual(left, [], `${mode}：这一轮的临时目录（栈的状态文件与报告）没有删掉`);
    console.log(`✅ ${packed.get(name).manifest.version} 在仓库外起全栈环境并跑通浏览器用例（命令入口：${mode}）`);
  }
}

/** 每个入口都载入了，也都有导出。 */
function assertLoaded(loaded, entries) {
  assert.deepEqual(Object.keys(loaded).toSorted(), entries.toSorted());
  for (const [entry, count] of Object.entries(loaded)) assert.ok(count > 0, `${entry} 没有任何导出`);
}

const sandbox = realpathSync(await mkdtemp(path.join(tmpdir(), 'collaboration-consumer-')));
try {
  const tarballs = path.join(sandbox, 'tarballs');
  await mkdir(tarballs);
  const packed = await packAll(tarballs);
  const checks =
    process.argv.includes('--stack') ?
      { stack: checkStack }
    : { 'own-tools': checkOwnTools, application: checkApplication, testing: checkTesting };
  for (const [directory, check] of Object.entries(checks)) {
    const [root, store] = ['project', 'store'].map(part => path.join(sandbox, directory, part));
    for (const created of [root, store]) await mkdir(created, { recursive: true });
    await check(root, store, packed);
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
