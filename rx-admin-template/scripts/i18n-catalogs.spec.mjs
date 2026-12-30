import assert from 'node:assert/strict';
import { test } from 'node:test';

/** 词条文件与其中一组词条的名字：中文导出 `<名字>ZhMessages`，英文导出 `<名字>EnMessages`。 */
const catalogs = [
  ['page-messages.ts', 'page'],
  ['domain-messages.ts', 'domain'],
  ['domain-messages.ts', 'domainModel']
];

for (const app of ['angular', 'react', 'vue'])
  for (const [file, name] of catalogs)
    test(`apps/${app}/src/app/i18n/${file} 的 ${name} 词条中英文齐全`, async () => {
      const messages = await import(`../apps/${app}/src/app/i18n/${file}`);
      const keysOf = language => Object.keys(messages[`${name}${language}Messages`]).sort();
      assert.deepEqual(keysOf('En'), keysOf('Zh'));
    });
