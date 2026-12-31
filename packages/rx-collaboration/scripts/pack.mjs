// 把协作包打成可以用 file: 安装的 tgz，不发布 npm。产物在 dist/tarball（`--pack-destination=<目录>` 换一处），用法见 README「装进别的仓库」。
// - 编译产物与类型声明由 tsc 按 tsconfig.package.json 生成，不含用例；测试助手与夹具只有四个 `./testing*` 入口与起栈命令用到的，
//   正式入口或命令引用到它们就停下；用例不进包，另带一份从源码生成的用例清单（case-list.mjs）；
// - 在一次性 Supabase 栈上跑全栈用例的命令（scripts/e2e.mjs）连同它的脚本、夹具、仓库 docker/ 下的 compose 文件与起停脚本一起进包，只给测试用；
// - 安装数据库用的迁移与安装基线来自本包的 supabase/，平台 SQL 从仓库根的 docker/sql 复制进包，包因此不依赖仓库的目录结构；
// - 部署用的文件也在包里：协作函数在打包时从源码现打（build-edge.mjs），连同它的入口、在本机运行它的主服务与迁移的回滚说明，部署时只复制；
// - 版本号取自内容（package-manifest.mjs 的 contentVersion）：内容不变重打得到同一个版本，变了就是新版本；以前打出的 tgz 留着，正在用的
//   使用方不会因为重打而找不到文件；
// - 用到的平台能力与安装用的 SQL，都要与声明的 `@aiao/*` 版本一致（released-platform.mjs），否则停下并逐条列出。确实要按没发布的平台打（本机联调、
//   使用方的升级分支）时加 `--allow-unreleased`：版本写成 `<平台版本>-unreleased.h<摘要>`，清单记在包里的 package.json。
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildEdge } from './build-edge.mjs';
import { writeCaseList } from './case-list.mjs';
import {
  changedPlatformAdvice,
  contentVersion,
  deploymentFiles,
  edgeBundle,
  installBaselines,
  installSql,
  packageProblems,
  packedFixtures,
  packedManifest,
  packedPlatformSql,
  packedScripts,
  packedStackFiles,
  packedStyles,
  platformPackages,
  unreleasedAdvice,
  unreleasedMark
} from './package-manifest.mjs';
import { changedPlatform, unreleasedUses } from './released-platform.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = path.resolve(root, '../..');
const staging = path.join(root, 'dist/package');
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const { values: flags } = parseArgs({
  options: { 'allow-unreleased': { type: 'boolean', default: false }, 'pack-destination': { type: 'string' } }
});
const tarballs = path.resolve(flags['pack-destination'] ?? path.join(root, 'dist/tarball'));

/** 目录下的全部文件，相对这个目录，按名字排序。 */
async function filesOf(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter(entry => entry.isFile())
    .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
}
async function copy(from, to) {
  await mkdir(path.dirname(path.join(staging, to)), { recursive: true });
  await cp(from, path.join(staging, to), { recursive: true });
}

await rm(staging, { recursive: true, force: true });
await mkdir(tarballs, { recursive: true });
execFileSync(path.join(workspace, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.package.json'], {
  cwd: root,
  stdio: 'inherit'
});

const source = await json(path.join(root, 'package.json'));
const { version: platformVersion } = await json(path.join(workspace, 'packages/rx/package.json'));
const unreleased = unreleasedMark(
  unreleasedUses({
    workspace,
    project: root,
    version: platformVersion,
    dependencies: platformPackages(source),
    sql: installSql
  }),
  { platformVersion, allowed: flags['allow-unreleased'] }
);

await writeCaseList(staging);
await copy(path.join(root, 'README.md'), 'README.md');
await copy(path.join(workspace, 'LICENSE'), 'LICENSE');
await copy(path.join(root, 'public'), 'public');
await copy(path.join(root, 'supabase/migrations'), 'supabase/migrations');
for (const file of [...installBaselines, ...deploymentFiles, ...packedFixtures, ...packedScripts])
  await copy(path.join(root, file), file);
for (const file of [...packedPlatformSql.map(script => `sql/${script}`), ...packedStackFiles])
  await copy(path.join(workspace, 'docker', file), `docker/${file}`);
const bundled = await buildEdge(path.join(staging, edgeBundle));
const styles = await readFile(path.join(root, 'tailwind.css'), 'utf8');
await writeFile(path.join(staging, 'tailwind.css'), packedStyles(styles));

const draft = packedManifest(source, { version: platformVersion, platformVersion, unreleased });
const contents = await Promise.all(
  (await filesOf(staging)).map(async file => [file, await readFile(path.join(staging, file))])
);
const version = contentVersion(platformVersion, [['package.json', JSON.stringify(draft)], ...contents], {
  unreleased: unreleased !== undefined
});
const manifest = { ...draft, version };
const packed = `${JSON.stringify(manifest, null, 2)}\n`;
await writeFile(path.join(staging, 'package.json'), packed);

const migrations = (await readdir(path.join(root, 'supabase/migrations'))).filter(name => name.endsWith('.sql'));
const problems = packageProblems(manifest, new Map([...contents, ['package.json', packed]]), migrations);
if (problems.length) throw new Error(`The package is not complete:\n${problems.map(line => `  - ${line}`).join('\n')}`);

execFileSync('npm', ['pack', '--silent', '--pack-destination', tarballs], { cwd: staging, stdio: 'inherit' });
const tarball = `${manifest.name.replace('@', '').replace('/', '-')}-${version}.tgz`;
console.info(`Packed ${manifest.name}@${version}: ${path.join(tarballs, tarball)}`);
if (unreleased) console.warn(unreleasedAdvice(unreleased));
else {
  const changed = changedPlatform({ workspace, version: platformVersion, modules: bundled });
  if (changed.length) console.warn(changedPlatformAdvice(platformVersion, changed));
}
