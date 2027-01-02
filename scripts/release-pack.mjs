/**
 * 发布流水线（publish.yml）的打包任务：跑清单门禁，不用缓存重建全部发布包，按依赖顺序打成 tgz，写一份发布清单。
 *
 * 只打包，不发布，也不需要任何凭据。重建、校验期间输入不变、Angular 系的兄弟链接，都与本机发布用同一份代码。
 *
 * @example
 * ```bash
 * node scripts/release-pack.mjs --out=/tmp/aiao-release
 * ```
 */

import { appendFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { scanPackages } from './audit/lib/package-discovery.mjs';
import { nonRegistryDependencies } from './audit/lib/package-registry.mjs';
import { inexactSiblings, packedManifest, packProject, resolveReleaseProjects } from './audit/lib/release-tarballs.mjs';
import { prepareOut } from './pack-platform.mjs';
import { distTagFor, label, releaseVersion, topologicalOrder } from './publish-sequential.mjs';
import { integrityOf, writeRelease } from './release-manifest.mjs';
import { assertStableInputs, collectSnapshot, PACK_CHECKS, runPreflight } from './release-preflight.mjs';

/**
 * 核对一个 tgz 里的 package.json，返回它在发布清单里的那一项。
 *
 * @param {string} tarball
 * @param {{ name: string, version: string }} source 工作区里的 manifest
 * @returns {Promise<import('./release-manifest.mjs').ReleasePackage>}
 */
export async function describeRelease(tarball, { name, version }) {
  const packed = await packedManifest(tarball);
  if (label(packed) !== label({ name, version })) {
    throw new Error(`${basename(tarball)} 里是 ${label(packed)}，应当是 ${label({ name, version })}`);
  }
  if (packed.private) throw new Error(`${label(packed)} 标着 private，不能发布`);
  if (JSON.stringify(packed).includes('workspace:')) throw new Error(`${label(packed)} 的产物里还有 workspace:`);
  const inexact = inexactSiblings(packed);
  if (inexact.length > 0) throw new Error(`${label(packed)} 依赖的平台包不是精确的 ${version}：${inexact.join('、')}`);
  const foreign = nonRegistryDependencies(packed);
  if (foreign.length > 0) throw new Error(`${label(packed)} 有不能从 registry 装的依赖：${foreign.join('、')}`);
  return { name, version, file: basename(tarball), integrity: integrityOf(tarball) };
}

/** 要发的包，按依赖顺序；`nx.json` 登记的发布项目与 `packages/*` 里的公开包必须是同一批。 */
function releaseOrder(workspaceRoot) {
  const records = topologicalOrder(scanPackages(join(workspaceRoot, 'packages')));
  const projects = new Map(resolveReleaseProjects(workspaceRoot).map(project => [project.name, project]));
  const names = new Set(records.map(({ name }) => name));
  const different = [...names].filter(name => !projects.has(name));
  different.push(...[...projects.keys()].filter(name => !names.has(name)));
  if (different.length > 0) {
    throw new Error(`nx.json 的 release.projects 与 packages/* 的公开包对不上：${different.join('、')}`);
  }
  return records.map(({ name, manifest }) => ({ manifest, project: projects.get(name) }));
}

/**
 * 重建并打包整个发布。
 *
 * @param {{ workspaceRoot: string, out: string }} options `out` 要是空的或还不存在
 * @returns {Promise<{ release: import('./release-manifest.mjs').Release, digest: string }>}
 */
export async function packRelease({ workspaceRoot, out }) {
  await prepareOut(out);
  const order = releaseOrder(workspaceRoot);
  const version = releaseVersion(order);
  const validated = runPreflight({ cwd: workspaceRoot, checks: PACK_CHECKS });

  const packages = [];
  for (const { manifest, project } of order) {
    packages.push(await describeRelease(await packProject(workspaceRoot, project, out), manifest));
  }
  assertStableInputs(validated, collectSnapshot(workspaceRoot));

  const release = { version, tag: distTagFor(version), commit: validated.head, packages };
  return { release, digest: writeRelease(out, release) };
}

async function main() {
  const { out: directory } = parseArgs({ options: { out: { type: 'string' } } }).values;
  if (!directory) throw new Error('用法：node scripts/release-pack.mjs --out=<目录>');
  const out = resolve(directory);
  const { release, digest } = await packRelease({ workspaceRoot: process.cwd(), out });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `manifest-sha256=${digest}\n`);
  console.log(`✅ ${release.packages.length} 个 tgz 在 ${out}，版本 ${release.version}，清单 sha256 ${digest}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`❌ ${error.message}`);
    process.exitCode = 1;
  });
}
