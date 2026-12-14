#!/usr/bin/env node
/**
 * 管理端三端不依赖、也不打包用户端（ADMIN-US-283 AC#11「管理端三端的产物里没有用户端的代码」）。
 *
 * 判据取 Nx 的项目依赖图：静态导入（含跨项目的相对路径）、package.json 的工作区依赖与 implicitDependencies 都会成为一条边。
 * 从每个管理端出发沿依赖走到底，走不到用户端，打包器就拿不到用户端的任何模块。依赖图看不到的只有构建配置里写的路径
 * （例如把用户端的目录当作资源拷进产物），所以另查管理端的目标配置与项目根目录下的配置文件里有没有指向用户端。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 用户端的 Nx 项目名。 */
export const STOREFRONT = 'rxdb-admin-template-storefront';
/** 管理端三端的 Nx 项目名。 */
export const ADMIN_APPS = ['rxdb-admin-template-angular', 'rxdb-admin-template-react', 'rxdb-admin-template-vue'];

/** 指向用户端的写法：项目名、包名（`@aiao/rxdb-admin-template-storefront` 含项目名）或它的目录。 */
const storefrontReference = /rxdb-admin-template-storefront|apps\/storefront\b|\.\.\/storefront\b/;

/**
 * 从一个项目出发沿依赖边能走到的全部节点，以及走到每个节点的上一步（用来写出依赖链）。
 *
 * @param {{ dependencies: Record<string, readonly { target: string }[]> }} graph - Nx 项目依赖图
 * @param {string} start - 出发的项目
 * @returns {Map<string, string | null>} 走到的节点 → 上一步（出发点为 null）
 */
export function dependencyClosure(graph, start) {
  const previous = new Map([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const { target } of graph.dependencies[current] ?? []) {
      if (previous.has(target)) continue;
      previous.set(target, current);
      queue.push(target);
    }
  }
  return previous;
}

/**
 * 依赖链：从出发点到目标经过的项目。
 *
 * @param {Map<string, string | null>} previous - {@link dependencyClosure} 的结果
 * @param {string} target - 目标
 * @returns {string[]} 出发点 → … → 目标
 */
export function chainTo(previous, target) {
  const chain = [];
  for (let node = target; node !== null; node = previous.get(node) ?? null) chain.unshift(node);
  return chain;
}

/**
 * 项目根目录下（不进子目录）的配置文件：构建与打包读的就是它们（`project.json`、`package.json`、`vite.config.*`、
 * `tsconfig*.json` 等）。源码目录不在其中——源码里的引用由依赖图判断。
 *
 * @param {string} dir - 项目根目录（绝对路径）
 * @returns {string[]} 文件路径
 */
export function rootConfigFiles(dir) {
  return readdirSync(dir)
    .filter(name => /\.(json|[cm]?[jt]s|html)$/.test(name))
    .map(name => join(dir, name))
    .filter(path => statSync(path).isFile());
}

/**
 * 查出管理端依赖或打包用户端的地方。
 *
 * @param {{ nodes: Record<string, { data: { root: string, targets?: unknown, implicitDependencies?: unknown } }>,
 *   dependencies: Record<string, readonly { target: string }[]> }} graph - Nx 项目依赖图
 * @param {(root: string) => readonly { path: string, text: string }[]} configFiles - 读一个项目根目录下的配置文件
 * @returns {string[]} 每处一句；没有时为空
 */
export function isolationFailures(graph, configFiles) {
  const failures = [];
  for (const project of [STOREFRONT, ...ADMIN_APPS])
    if (!graph.nodes[project]) failures.push(`依赖图里没有项目 ${project}：项目改名了就同步改本检查`);
  if (failures.length) return failures;
  for (const app of ADMIN_APPS) {
    const previous = dependencyClosure(graph, app);
    if (previous.has(STOREFRONT)) failures.push(`${app} 依赖用户端：${chainTo(previous, STOREFRONT).join(' → ')}`);
    const { root, targets, implicitDependencies } = graph.nodes[app].data;
    if (storefrontReference.test(JSON.stringify({ targets, implicitDependencies })))
      failures.push(`${app} 的目标配置指向用户端（${root}）`);
    for (const file of configFiles(root))
      if (storefrontReference.test(file.text)) failures.push(`${app} 的配置文件指向用户端：${file.path}`);
  }
  return failures;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { createProjectGraphAsync, workspaceRoot } = await import('@nx/devkit');
  const graph = await createProjectGraphAsync({ exitOnError: true });
  const failures = isolationFailures(graph, root =>
    rootConfigFiles(join(workspaceRoot, root)).map(path => ({ path, text: readFileSync(path, 'utf8') }))
  );
  if (failures.length) {
    console.error(`✖ 管理端三端不得依赖或打包用户端（ADMIN-US-283 AC#11）：\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`✅ 管理端三端（${ADMIN_APPS.join('、')}）都不依赖、不打包 ${STOREFRONT}`);
}
