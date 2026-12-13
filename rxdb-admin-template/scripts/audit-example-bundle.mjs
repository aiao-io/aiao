#!/usr/bin/env node
/**
 * 三端生产构建产物里不得出现替换示例的代码（ADMIN-US-227 AC#6），也不得出现全栈用例构建的夹具（ADMIN-US-242 AC#6）。
 *
 * 每份示例的根元素带 `data-example="sync-group-example"`，这个字符串字面量经压缩仍会留在产物里；产物里一旦出现，
 * 说明示例被某条路由或根组件引用、打进了生产包。React 的用例构建（`build-e2e`）把 `src/e2e-fixture/` 换进来，夹具读开关键
 * {@link e2eFixtureMarker}；正式构建里出现这个键，说明夹具漏进了生产包。构建产物不存在时直接失败（先构建），不放过。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 示例根元素上的标记。 */
export const exampleMarker = 'data-example="sync-group-example"';
/** 全栈用例夹具的开关键（`apps/react/src/e2e-fixture/fixture-mode.ts`）。 */
export const e2eFixtureMarker = 'admin-e2e.space-access-fixture';
/** 带标记的写法在产物里可能是双引号或单引号。 */
const markers = [exampleMarker, exampleMarker.replaceAll('"', "'"), 'sync-group-example', e2eFixtureMarker];

/**
 * 列出目录下的脚本产物（递归，只看 `.js` / `.mjs`）。
 *
 * @param dir - 构建产物目录
 * @returns 文件路径
 */
export function scripts(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return scripts(path);
    return /\.m?js$/.test(name) ? [path] : [];
  });
}

/**
 * 在构建产物里找示例标记。
 *
 * @param dir - 构建产物目录；不存在时抛错
 * @returns 含有示例标记的文件
 */
export function leaks(dir) {
  const files = scripts(dir);
  if (!files.length) throw new Error(`${dir} 里没有脚本产物，先构建再审计`);
  return files.filter(file => {
    const text = readFileSync(file, 'utf8');
    return markers.some(marker => text.includes(marker));
  });
}

/** 三端生产构建产物目录（仓库根起算）。 */
export const outputs = {
  angular: 'dist/apps/rxdb-admin-template-angular/browser',
  react: 'rxdb-admin-template/apps/react/dist',
  vue: 'rxdb-admin-template/apps/vue/dist'
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  let failed = false;
  for (const [framework, dir] of Object.entries(outputs)) {
    let found;
    try {
      found = leaks(resolve(root, dir));
    } catch (error) {
      console.error(`✖ ${framework}：${error.message}`);
      failed = true;
      continue;
    }
    if (found.length) {
      console.error(`✖ ${framework}：生产构建产物里有同步组示例或全栈用例夹具的代码：\n  ${found.join('\n  ')}`);
      failed = true;
    } else console.log(`✅ ${framework}：生产构建产物里没有同步组示例与全栈用例夹具的代码`);
  }
  process.exit(failed ? 1 : 0);
}
