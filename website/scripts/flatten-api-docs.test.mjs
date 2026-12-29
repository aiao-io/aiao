import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  fixMediaFileInternalLinks,
  plainTextMediaPackageLinks,
  postProcessRootDocs,
  rewriteMediaFileLinks,
  rewriteMediaPackageLinks,
  rewriteRelativeApiLinks
} from './flatten-api-docs.mjs';

test('importing the module does not run the flatten', () => {
  // 能执行到这一行本身就是断言：没有主入口守卫时，import 会同步跑完整个 flatten，
  // 把本机 docs/api 的真实结构搬动一遍。
  assert.equal(typeof rewriteMediaPackageLinks, 'function');
});

test('包目录被 typedoc 当作 media 复制的链接重写为兄弟包页', () => {
  // 源 README 里 `../rx-plugin-history` 指向兄弟包目录；typedoc 把它复制进
  // docs/api/_media/ 并把 href 改成 `../_media/rx-plugin-history`。扁平化后该 href
  // 从包 README 页解析会落到 /docs/_media/，Docusaurus 判为坏链。应重写为指向
  // docs/api/<pkg> 的兄弟页链接。目标必须保留 /README.md 后缀：包 README 页的
  // 路由是文件夹索引形态，无后缀链接会被按路由解析再丢一层。
  const content = '见 [`@aiao/rx-plugin-history`](../_media/rx-plugin-history) 文档。';

  assert.equal(
    rewriteMediaPackageLinks(content, ['rx-plugin-history']),
    '见 [`@aiao/rx-plugin-history`](../rx-plugin-history/README.md) 文档。'
  );
});

test('带 README.md 后缀的 media 链接同样重写', () => {
  const content = '见 [历史](../_media/rx-plugin-history/README.md)。';

  assert.equal(rewriteMediaPackageLinks(content, ['rx-plugin-history']), '见 [历史](../rx-plugin-history/README.md)。');
});

test('非包 media（图片等）链接原样保留', () => {
  const content = '![结构图](../_media/working-tree-architecture.png)';

  assert.equal(rewriteMediaPackageLinks(content, ['rx-plugin-history']), content);
});

test('不在包名列表里的 media 链接原样保留', () => {
  const content = '见 [未知](../_media/not-a-package)。';

  assert.equal(rewriteMediaPackageLinks(content, ['rx-plugin-history']), content);
});

test('media 里有包 README 但站点没有对应文档页时降级为纯文本', () => {
  // typedoc 入口没有 rx-plugin-history，docs/api/ 下没有它的页面可指；media 副本
  // 在 docusaurus 里不可路由，保留链接就是坏链。参照 docker/sql 先例降级为纯文本。
  const content = '见 [`@aiao/rx-plugin-history`](../_media/rx-plugin-history) 文档。';

  assert.equal(plainTextMediaPackageLinks(content, ['rx-plugin-history']), '见 `@aiao/rx-plugin-history` 文档。');
});

test('带 README.md 后缀的无页面 media 链接同样降级', () => {
  const content = '见 [历史](../_media/rx-plugin-history/README.md)。';

  assert.equal(plainTextMediaPackageLinks(content, ['rx-plugin-history']), '见 历史。');
});

test('非包 media（图片等）不降级为纯文本', () => {
  const content = '![结构图](../_media/working-tree-architecture.png)';

  assert.equal(plainTextMediaPackageLinks(content, ['rx-plugin-history']), content);
});

test('有站点页的文件 media 链接重写为真实站点页', () => {
  // 源 README 链接 ../../website/docs/migration/history-sync-plugins.md，typedoc 把文件
  // 复制进 docs/api/_media/ 并把 href 改成 ../_media/history-sync-plugins.md。文件不是
  // 可路由的文档页，必须重写到 migration 页；用绝对路径，相对路径在 en 构建里只会
  // 在 en 树内解析（api 文档没有 en 版本，相对链接必断）。
  const content = '见 [历史与同步拆包](../_media/history-sync-plugins.md)。';

  assert.equal(rewriteMediaFileLinks(content), '见 [历史与同步拆包](/migration/history-sync-plugins.md)。');
});

test('没有站点页的文件 media 链接降级为纯文本', () => {
  // requirements 下的文档没有站点页可指，保留链接必成坏链，降级为纯文本。
  const content = '见 [miniprogram-platform-feasibility.md](../_media/miniprogram-platform-feasibility.md)。';

  assert.equal(rewriteMediaFileLinks(content), '见 miniprogram-platform-feasibility.md。');
});

test('非 .md 的 media 文件链接原样保留', () => {
  // .mjs / .ts 等文件不在 Docusaurus 的坏链检查范围内。
  const content = '见 [`build.mjs`](../_media/build.mjs)。';

  assert.equal(rewriteMediaFileLinks(content), content);
});

test('包内相对链接绝对化为 /api/<pkg>/…', () => {
  const content =
    '见 [CodeEditorSetup](type-aliases/CodeEditorSetup.md) 与 [CodeEditor](../code-editor/interfaces/CodeEditorLanguageDescription.md)。';

  assert.equal(
    rewriteRelativeApiLinks(content, 'code-editor-react/README.md'),
    '见 [CodeEditorSetup](/api/code-editor-react/type-aliases/CodeEditorSetup.md) 与 [CodeEditor](/api/code-editor/interfaces/CodeEditorLanguageDescription.md)。'
  );
});

test('跨包 ../../ 相对链接绝对化', () => {
  const content = '返回 [I18n](../../rx-i18n/classes/I18n.md) 与 [EntityType](../../rx/type-aliases/EntityType.md)。';

  assert.equal(
    rewriteRelativeApiLinks(content, 'rx-plugin-board/functions/createBoardI18n.md'),
    '返回 [I18n](/api/rx-i18n/classes/I18n.md) 与 [EntityType](/api/rx/type-aliases/EntityType.md)。'
  );
});

test('深层页面同包 ../ 相对链接绝对化', () => {
  const content = '见 [CodeEditorLanguageDescription](../interfaces/CodeEditorLanguageDescription.md)。';

  assert.equal(
    rewriteRelativeApiLinks(content, 'code-editor/functions/resolveCodeEditorLanguage.md'),
    '见 [CodeEditorLanguageDescription](/api/code-editor/interfaces/CodeEditorLanguageDescription.md)。'
  );
});

test('绝对化包内和跨包链接并保留标题锚点', () => {
  const content =
    '见 [构造函数](AiaoRxError.md#constructor) 与 [合并变更](../../rx-plugin-sync/functions/push.md#returns)。';

  assert.equal(
    rewriteRelativeApiLinks(content, 'rx/classes/AiaoRxIdentityMismatchError.md'),
    '见 [构造函数](/api/rx/classes/AiaoRxError.md#constructor) 与 [合并变更](/api/rx-plugin-sync/functions/push.md#returns)。'
  );
});

test('已是绝对路径或外链的链接原样保留', () => {
  const content = '见 [绝对链接](/api/rx/classes/AiaoRx.md)、[外部链接](https://example.com/a.md) 与 [锚点](#x.md)。';

  assert.equal(rewriteRelativeApiLinks(content, 'rx/functions/foo.md'), content);
});

test('_media 内复制文档的互链解析回真实站点页，解析不到则降级纯文本', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flatten-media-'));
  try {
    const apiDir = join(root, 'api');
    const docsDir = join(root, 'docs');
    await mkdir(join(apiDir, '_media'), { recursive: true });
    await mkdir(join(docsDir, 'migration'), { recursive: true });
    await mkdir(join(docsDir, 'collaboration'), { recursive: true });
    await writeFile(join(docsDir, 'migration', 'history-sync-plugins.md'), '原件');
    await writeFile(join(docsDir, 'migration', 'querycache-plugin.md'), '目标页');
    await writeFile(join(docsDir, 'collaboration', 'sync.md'), '目标页');
    await writeFile(
      join(apiDir, '_media', 'history-sync-plugins.md'),
      '见 [QueryCache 读引擎拆包](/api/_media/querycache-plugin.md)、[同步策略](/api/collaboration/sync.md) 与 [不存在](/api/_media/ghost.md#x)。'
    );

    await fixMediaFileInternalLinks(apiDir, docsDir);

    const fixed = await readFile(join(apiDir, '_media', 'history-sync-plugins.md'), 'utf8');
    assert.equal(
      fixed,
      '见 [QueryCache 读引擎拆包](/migration/querycache-plugin.md)、[同步策略](/collaboration/sync.md) 与 不存在。'
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('英文站点可解析带片段的跨包 API 链接', () => {
  const content = '继承自 [EntityBase](../../rx/classes/EntityBase.md#constructor)。';
  assert.equal(
    rewriteRelativeApiLinks(content, 'rx-plugin-tree/classes/TreeAdjacencyListEntityBase.md'),
    '继承自 [EntityBase](/api/rx/classes/EntityBase.md#constructor)。'
  );
});

test('API 首页改写只处理存在的文件，不新建缺少的那个', async t => {
  const apiDir = await mkdtemp(join(tmpdir(), 'api-root-docs-'));
  t.after(() => rm(apiDir, { recursive: true, force: true }));
  await writeFile(join(apiDir, 'README.md'), '# Aiao API Documentation\n\n## Packages\n\n[@aiao/rx](rx/README.md)\n');

  await postProcessRootDocs(apiDir);

  const content = await readFile(join(apiDir, 'README.md'), 'utf8');
  assert.match(content, /^# API 文档\n\n这里收录各包的自动生成 API 参考。/);
  assert.match(content, /^## 包列表$/m);
  assert.match(content, /^\[rx\]\(rx\/README\.md\)$/m);
  assert.deepEqual(await readdir(apiDir), ['README.md']);
});

test('API 首页读不了时照抛，不当成文件不存在', async t => {
  const apiDir = await mkdtemp(join(tmpdir(), 'api-root-docs-'));
  t.after(() => rm(apiDir, { recursive: true, force: true }));
  await mkdir(join(apiDir, 'README.md'));

  await assert.rejects(postProcessRootDocs(apiDir), { code: 'EISDIR' });
});
