/**
 * 发布包让使用方装的依赖只能来自 registry。
 *
 * npm 12 与 pnpm 11 起默认拒装网址、git 这类间接依赖，公司镜像也代理不到它们。`wa-sqlite` 的网址依赖就这样让两个适配器在
 * npm 12、pnpm 11、pnpm 12 的默认设置下装不上。
 *
 * 只查使用方会装的三种依赖。`devDependencies` 不查：它不会装到使用方，但发布的 tgz 里照样留着。
 *
 * 触发路径：
 *   - `pnpm audit:registry-dependencies`（手动）
 *   - 包组合门禁（`lib/package-graph-validation.mjs`），CI 的 setup job 与打发布包之前都跑
 *   - `scripts/release-pack.mjs`，查打好的每个 tgz
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { scanPackages } from './lib/package-discovery.mjs';
import { nonRegistryDependencies } from './lib/package-registry.mjs';

const main = () => {
  const packages = scanPackages(path.resolve(import.meta.dirname, '../../packages'));
  const errors = packages.flatMap(({ name, manifest }) =>
    nonRegistryDependencies(manifest).map(entry => `${name} ${entry}`)
  );
  for (const error of errors) console.error(`❌ ${error}`);
  if (errors.length === 0) console.log(`✅ ${packages.length} 个发布包的依赖都来自 registry`);
  process.exitCode = errors.length > 0 ? 1 : 0;
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
