/**
 * 数据模式清单的生成命令与门禁（ADMIN-US-246）：`pnpm nx run rx-admin-template:schema-manifest`（生成）与
 * `pnpm nx run rx-admin-template:schema-manifest-check`（门禁，`--check`）。
 *
 * 清单 `schema/collaboration-schema.json` 是三端注册清单（`apps/<端>/src/app/entities/workbench-entities.ts` 的 `ENTITIES`）
 * 逐个实体的 `describeEntityFields()` 输出，编号是三端内置的 `WORKBENCH_SCHEMA_VERSION`。旁边的指纹表
 * `schema/collaboration-schema.lock.json` 只追加，每个编号记内容指纹与「实体 → 记录字段 → 取值类型」。
 *
 * - 生成：三端各按自己的注册清单生成（esbuild 把注册清单与协作包的生成函数打成一份 Node 模块；导入时跑一遍三端的启动期校验），
 *   三份必须逐字相同；再对照指纹表：编号已登记且内容相同只写出清单，新编号且相对最高的编号只是新增实体、给已有实体加可空字段或
 *   收紧约束时写出清单并追加一行，其余（内容变了而编号没提高、本轮不支持的变更等）不写出清单、不追加指纹，退出状态非零。还没有指纹表时，先把现有
 *   清单登记为第一行。
 * - 门禁（`--check`）：清单就是生成的结果、指纹表有内置编号的那一行且内容相同、没有更高的编号、相对前一个编号没有本轮不支持的
 *   变更；不一致时逐条指出差异，退出状态非零，不写任何文件。
 *
 * 默认值与存储约束不进清单，三份清单相同不代表它们也相同：生成与门禁都对每一端的注册清单各判一次，只有某一端有问题时写明是哪一端。
 *
 * 判定都在协作包的纯函数里（`channel-entities.ts`、`schema-lock.ts`），这里只做打包、读写文件与输出。测试用 `--entities`
 * （可多次）、`--manifest`、`--lock` 指向夹具（`schema-manifest.spec.mjs`）。
 */
import { build } from 'esbuild';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { format, resolveConfig } from 'prettier';
import { sourceAliasPlugin } from '../../packages/rx-collaboration/scripts/source-alias.mjs';

const productRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = path.resolve(productRoot, '..');
const collaborationSource = path.join(workspaceRoot, 'packages', 'rx-collaboration', 'src');

/** 三端的注册清单、清单与指纹表的默认位置。 */
export const defaultPaths = {
  entities: ['react', 'angular', 'vue'].map(name =>
    path.join(productRoot, 'apps', name, 'src', 'app', 'entities', 'workbench-entities.ts')
  ),
  manifest: path.join(productRoot, 'schema', 'collaboration-schema.json'),
  lock: path.join(productRoot, 'schema', 'collaboration-schema.lock.json')
};

/** 清单与指纹表的写法：两格缩进、末尾换行，顶层键按字母序（与 prettier 的 JSON 排序一致）。 */
export function serialize(value) {
  const sorted = Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/** 写盘的样子：serialize 的结果再按仓库的 prettier 配置排版（短数组收成一行），生成后不必再跑格式化。 */
async function printable(value, file) {
  return format(serialize(value), { ...(await resolveConfig(file)), filepath: file });
}

/** 读 JSON 文件；文件不在时为 undefined。 */
async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new Error(`${path.relative(productRoot, file)}: ${error.message}`, { cause: error });
  }
}

/**
 * 懒加载的模块不打进来：自定义页面（`SPACE_PAGES` 的 `load()`）以动态导入给出，指向各框架的页面文件（`.vue` 等），
 * 生成清单只读实体与页面的段名和菜单，从不调用 `load()`。
 */
const lazyModulesExternal = {
  name: 'lazy-modules-external',
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, args =>
      args.kind === 'dynamic-import' ? { path: args.path, external: true } : undefined
    );
  }
};

/**
 * 把一份注册清单与协作包的生成函数打成一个 Node 模块并导入：注册清单的模块在导入时跑三端的启动期校验，实体类与生成函数用同一份
 * `@aiao/rx`（同一份实体元数据登记），按包名引用的协作包也指到生成函数所在的源码，不另装 dist 的一份。实体用 TypeScript 的旧式
 * 装饰器，与三端的 tsconfig 相同。
 */
async function loadDeclaration(entry, outDir, index) {
  const outfile = path.join(outDir, `declaration-${index}.mjs`);
  const source = name => JSON.stringify(path.join(collaborationSource, name));
  await build({
    stdin: {
      contents: [
        `export { ENTITIES, WORKBENCH_SCHEMA_VERSION } from ${JSON.stringify(entry)};`,
        `export { channelManifest } from ${source('channel-entities.ts')};`,
        `export { parseSchemaManifest } from ${source('schema.ts')};`,
        `export { checkSchemaManifest, manifestDifferences, parseSchemaLock, planSchemaGeneration, schemaLockEntry } from ${source('schema-lock.ts')};`
      ].join('\n'),
      resolveDir: productRoot,
      loader: 'ts'
    },
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
    // 夹具在临时目录里：裸模块名照样从仓库的 node_modules 解析
    nodePaths: [path.join(workspaceRoot, 'node_modules'), path.join(collaborationSource, '..', 'node_modules')],
    banner: { js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);" },
    plugins: [lazyModulesExternal, sourceAliasPlugin],
    logLevel: 'error'
  });
  return import(pathToFileURL(outfile).href);
}

/**
 * 三端（或夹具）各按自己的注册清单生成清单；三份必须逐字相同。注册清单过不了启动期校验（导入即抛出）时，报出是哪一份、
 * 错在哪里，不生成。
 */
async function generate(entries, outDir) {
  const generated = [];
  for (const [index, entry] of entries.entries()) {
    try {
      const module = await loadDeclaration(entry, outDir, index);
      const manifest = module.channelManifest(module.ENTITIES, module.WORKBENCH_SCHEMA_VERSION);
      generated.push({ entry, module, manifest });
    } catch (error) {
      return { problems: [`${path.relative(productRoot, entry)}: ${error.message}`] };
    }
  }
  const [first, ...rest] = generated;
  const problems = rest.flatMap(item =>
    serialize(item.manifest) === serialize(first.manifest) ?
      []
    : [
        `${path.relative(productRoot, item.entry)} generates a different manifest than ${path.relative(productRoot, first.entry)}:`,
        ...first.module.manifestDifferences(first.manifest, item.manifest).map(line => `  ${line}`)
      ]
  );
  return { tools: first.module, manifest: first.manifest, declarations: generated, problems };
}

/**
 * 各端分别判定的问题合成一份：各端都有的只列一次，只有某几端有的逐端列出，前面写明是哪一份注册清单。
 *
 * @param declarations - 各端的注册清单（{@link generate}）
 * @param problems - 与 `declarations` 逐项对应，每一端判出的各行
 */
function mergedProblems(declarations, problems) {
  const shared = line => problems.every(lines => lines.includes(line));
  const own = declarations.flatMap(({ entry }, index) =>
    problems[index].filter(line => !shared(line)).map(line => `${path.relative(productRoot, entry)}: ${line}`)
  );
  return [...problems[0].filter(shared), ...own];
}

/**
 * 执行一次生成或门禁。
 *
 * @param {{ entities?: string[], manifest?: string, lock?: string, check?: boolean }} options
 * @returns {Promise<{ ok: boolean, lines: string[], wrote: string[] }>} 输出的各行与写出的文件
 */
export async function runSchemaManifest(options = {}) {
  const entries = options.entities ?? defaultPaths.entities;
  const manifestFile = options.manifest ?? defaultPaths.manifest;
  const lockFile = options.lock ?? defaultPaths.lock;
  const outDir = await mkdtemp(path.join(tmpdir(), 'schema-manifest-'));
  try {
    const { tools, manifest, declarations, problems } = await generate(entries, outDir);
    if (problems.length) return { ok: false, lines: problems, wrote: [] };
    // 实体元数据登记在各端自己打出的那份模块里：判定要用那一份的函数与 ENTITIES
    const eachDeclaration = judge => Promise.all(declarations.map(({ module }) => judge(module)));
    const committed = await readJson(manifestFile);
    const lockValue = await readJson(lockFile);
    if (options.check) {
      if (lockValue === undefined)
        return { ok: false, lines: [`${path.basename(lockFile)} is missing; run the generator`], wrote: [] };
      const locked = tools.parseSchemaLock(lockValue);
      const found = await eachDeclaration(module =>
        module.checkSchemaManifest(manifest, committed, locked, module.ENTITIES)
      );
      const lines = mergedProblems(declarations, found);
      return { ok: !lines.length, lines, wrote: [] };
    }
    // 还没有指纹表：把现有的清单登记为第一行（它就是已发布、已登记的那一份）
    const lock =
      lockValue !== undefined ? tools.parseSchemaLock(lockValue)
      : committed !== undefined ? { versions: [await tools.schemaLockEntry(tools.parseSchemaManifest(committed))] }
      : { versions: [] };
    const plans = await eachDeclaration(module => module.planSchemaGeneration(manifest, lock, module.ENTITIES));
    const rejected = plans.map(item => (item.kind === 'rejected' ? item.problems : []));
    const lines = mergedProblems(declarations, rejected);
    if (lines.length) return { ok: false, lines, wrote: [] };
    // 各端都通过：清单与指纹表是同一份，结果也相同
    const [plan] = plans;
    const wrote = [];
    if (serialize(plan.manifest) !== (committed === undefined ? undefined : serialize(committed))) {
      await writeFile(manifestFile, await printable(plan.manifest, manifestFile));
      wrote.push(manifestFile);
    }
    const nextLock = plan.kind === 'append' ? plan.lock : lock;
    if (lockValue === undefined || plan.kind === 'append') {
      await writeFile(lockFile, await printable(nextLock, lockFile));
      wrote.push(lockFile);
    }
    return { ok: true, lines: [], wrote, version: manifest.schemaVersion, appended: plan.kind === 'append' };
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      check: { type: 'boolean', default: false },
      entities: { type: 'string', multiple: true },
      manifest: { type: 'string' },
      lock: { type: 'string' }
    }
  });
  const result = await runSchemaManifest(values);
  const relative = file => path.relative(productRoot, file);
  if (!result.ok) {
    console.error(values.check ? '数据模式清单门禁未通过：' : '数据模式清单未生成（清单与指纹表都没有改动）：');
    for (const line of result.lines) console.error(line);
    process.exitCode = 1;
    return;
  }
  if (values.check) console.info('数据模式清单门禁通过：清单与三端注册清单一致，指纹表已登记当前编号');
  else if (!result.wrote.length) console.info(`数据模式清单已是最新（编号 ${result.version}），没有改动`);
  else console.info(`数据模式清单编号 ${result.version}：已写出 ${result.wrote.map(relative).join('、')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
