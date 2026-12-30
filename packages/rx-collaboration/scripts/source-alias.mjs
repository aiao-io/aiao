// 应用的 vitest 配置用（`resolve.alias`）：把协作包的各个入口指到源码，改了协作包不用先构建就能跑应用的单测。
// 不改用 `resolve.conditions` 打开 `@aiao/source`：平台包的主入口不带这个条件、子入口带，打开后同一个平台包会主入口取 dist、
// 子入口取源码，一次测试里装出两份，类与登记表对不上。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** 每个入口一条，按完整的包名匹配：样式与 package.json 不受影响。 */
export const sourceAlias = Object.entries(manifest.exports)
  .filter(([, target]) => typeof target !== 'string')
  .map(([entry, target]) => ({
    find: new RegExp(`^${manifest.name}${entry.slice(1)}$`),
    replacement: fileURLToPath(new URL(`../${target['@aiao/source']}`, import.meta.url))
  }));
