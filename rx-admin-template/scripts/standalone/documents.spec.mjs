import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { productRoot, workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { headingSlug, linksIn } from '../requirements-consistency.mjs';
import { currentDocuments, finishedDocuments, rewriteDocuments } from './documents.mjs';
import { finished, product } from './fixture.testing.mjs';
import { product as directory } from './hoist.mjs';
import { readDirectory } from './tree.mjs';

const handbook = 'deploy/README.md';

describe('README 与 AGENTS 换成事先写好的成品', () => {
  it('源文件没有变过时写入成品，别的文件不动', () => {
    const files = product().set('apps/react/README.md', 'rx-admin-template/apps/react/\n');
    const rewritten = rewriteDocuments(files, finished);
    for (const [file, { text }] of finished) assert.equal(rewritten.get(file), text, file);
    assert.equal(rewritten.get('apps/react/README.md'), files.get('apps/react/README.md'));
  });

  it('源文件变了而成品没有跟着更新时停下，说明要改哪个文件、登记换成什么；删掉了也停下', () => {
    for (const file of finished.keys()) {
      const changed = product().set(file, `${product().get(file)}多一句\n`);
      assert.throws(() => rewriteDocuments(changed, finished), new RegExp(`added/${file}\\.txt.*sha256.*[0-9a-f]{64}`));
      const removed = product();
      removed.delete(file);
      assert.throws(() => rewriteDocuments(removed, finished), new RegExp(file));
    }
  });
});

describe('现在还照着做的文档', () => {
  it('产品根就是仓库根：路径去掉产品目录名，命令不用 -C；Nx 项目名与链接不动', () => {
    const files = rewriteDocuments(product(), finished);
    assert.match(
      files.get(handbook),
      /^export A="\$PWD\/packages\/shop-server\/shop"\npnpm exec rx-admin-collaboration$/m
    );
    assert.match(files.get(handbook), /pnpm nx dev rx-admin-template$/m);
    assert.match(files.get(handbook), /\[目录\]\(\.\.\/\.\.\/packages\/rx\)/);
    assert.match(files.get('requirements/CONVENTIONS.md'), /^`requirements\/` 是/m);
    assert.match(files.get('requirements/plans/custom-pages-navigation.md'), /`apps\/vue`/);
  });

  it('部署手册：平台 SQL、命令与函数来自装好的协作包，重新生成的只有商城的基线', () => {
    const text = rewriteDocuments(product(), finished).get(handbook);
    assert.match(text, /协作包自带的 `docker\/sql`/);
    assert.match(text, /重跑 `node_modules\/@aiao\/rx-collaboration\/docker\/sql\/production\/rx-change-grants\.sql`/);
    assert.match(text, /`node_modules\/@aiao\/rx-collaboration\/supabase\/migrations\/`/);
    assert.match(text, /^# 在仓库根，要 Docker\n\(cd packages\/shop-server && pnpm exec vitest run\)$/m);
    assert.doesNotMatch(text, /build-edge|仓库根 `docker|cd packages\/rx-collaboration|第二条/);
  });

  it('手册改了写法、规则没有跟上时停下', () => {
    const files = product();
    files.set(handbook, files.get(handbook).replace('第一条重写协作包自己的那一份', '第一条重写协作包的'));
    assert.throws(() => rewriteDocuments(files, finished), /第一条重写协作包自己的那一份/);
  });

  it('requirements/ 里的历史记录写的是当时的路径，不改', () => {
    const files = product().set('requirements/archive/a.md', 'rx-admin-template/apps/react/\n');
    assert.equal(rewriteDocuments(files, finished).get('requirements/archive/a.md'), 'rx-admin-template/apps/react/\n');
  });
});

describe('现在的模板', () => {
  const source = file => readFileSync(path.join(productRoot, file), 'utf8');

  it('成品是照着现在的 README 与 AGENTS 写的', () => {
    const files = new Map(currentDocuments.map(file => [file, source(file)]));
    const rewritten = rewriteDocuments(files);
    for (const [file, { text }] of finishedDocuments) assert.equal(rewritten.get(file), text, file);
  });

  it('别的文档按标题链到 README 与 AGENTS 的，成品里都还有那一节', () => {
    const anchors = [...readDirectory(workspaceRoot, 'HEAD', directory)]
      .filter(([file]) => file.endsWith('.md') && !finishedDocuments.has(file))
      .flatMap(([file, text]) => linksIn(text).map(({ target }) => [path.posix.join(path.posix.dirname(file), target)]))
      .map(([target]) => target.split('#'))
      .filter(([file, anchor]) => anchor && finishedDocuments.has(file));
    assert.ok(anchors.length, '没有找到一条这样的链接，是这里的写法过时了');
    for (const [file, anchor] of anchors) {
      const headings = [...finishedDocuments.get(file).text.matchAll(/^#+ (.+)$/gm)].map(([, text]) =>
        headingSlug(text)
      );
      assert.ok(headings.includes(decodeURI(anchor)), `${file} 里没有 #${decodeURI(anchor)}`);
    }
  });
});
