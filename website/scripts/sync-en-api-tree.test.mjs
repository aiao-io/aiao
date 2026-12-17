import assert from 'node:assert/strict';
import { test } from 'node:test';

import { linkSourceLocations } from './sync-en-api-tree.mjs';

const blobBase = 'https://github.com/aiao-io/aiao/blob/revision/';

test('API 的源码定位使用 Git 树里的仓库相对路径', () => {
  const path = 'packages/rx-plugin-bom-angular/src/bom-line-editor.ts';
  const source = `Defined in: ${path}:72`;

  assert.equal(
    linkSourceLocations(source, blobBase, new Set([path])),
    `Defined in: [rx-plugin-bom-angular/src/bom-line-editor.ts:72](${blobBase}${path}#L72)`
  );
});

test('只在 Git 树中存在的路径上生成链接', () => {
  const references = [
    'Defined in: packages/rx/dist/entity/entity-base.d.ts:117',
    'Defined in: node\\_modules/rxjs/index.d.ts:42',
    'Defined in: use-bom-view.ts:31'
  ].join('\n');

  assert.equal(linkSourceLocations(references, blobBase, new Set()), references);
});

test('Git 树的下划线路径与 Markdown 转义写法一致', () => {
  const path = 'packages/rx/src/source_file.ts';

  assert.equal(
    linkSourceLocations('Defined in: packages/rx/src/source\\_file.ts:4', blobBase, new Set([path])),
    `Defined in: [rx/src/source\\_file.ts:4](${blobBase}${path}#L4)`
  );
});

test('同步英文 API 树时清掉生成签名的行尾空格', () => {
  assert.equal(linkSourceLocations('type Example = \n  value, \n', blobBase, new Set()), 'type Example =\n  value,\n');
});
