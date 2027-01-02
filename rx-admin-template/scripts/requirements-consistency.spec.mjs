import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  acIdsOf,
  checkFrontmatter,
  headingSlug,
  isAddress,
  linksIn,
  maskCode,
  parseFrontmatter,
  unpinnedProblem
} from './requirements-consistency.mjs';

test('frontmatter 只认扁平 key: value，行尾注释被剥掉，折到下一行的值拼回来', () => {
  const fm = parseFrontmatter('---\nid: US-1\nepic: epic-001 # 备注\ntags: [a, b]\n---\nbody');
  assert.deepEqual(fm, { id: 'US-1', epic: 'epic-001', tags: '[a, b]' });
  assert.equal(parseFrontmatter('# 没有 frontmatter'), null);
  assert.equal(parseFrontmatter('---\ntags:\n  [tooling, devtools]\nid: US-2\n---\n').tags, '[tooling, devtools]');
});

test('frontmatter 的 admission 只能是 pending，而且只用于 Backlog', () => {
  const story = extra => ({
    rel: 'a.md',
    fm: { id: 'a', title: 'a', priority: 'Low', epic: 'e', created: 'x', updated: 'x', tags: '[a]', ...extra }
  });
  const check = extra => checkFrontmatter([story(extra)], new Set(['e']));
  assert.deepEqual(check({ status: 'Backlog', admission: 'pending' }), []);
  assert.match(check({ status: 'Backlog', admission: 'later' }).join(), /admission 只认 pending/);
  assert.match(check({ status: 'Done', admission: 'pending' }).join(), /只能用于 Backlog/);
});

test('maskCode 只清内容，行数与行外文本原样保留', () => {
  assert.equal(maskCode('a `b c` d'), 'a `   ` d');
  assert.equal(maskCode('~~~\nx\n~~~\ny'), '   \n \n   \ny');
  assert.equal(maskCode('`a` 和 `b`'), '` ` 和 ` `');
  assert.equal(maskCode('单个 ` 不成对'), '单个 ` 不成对');
});

test('linksIn 认行内、引用式与 HTML 的链接，按原文的位置排；代码里的与脚注不算', () => {
  const text = '[1]: a.md\n\n`[x](b.md)` [x](<c d.md> "标题") <a class="k" href="e.md">x</a>\n\n[^1]: 脚注';
  const links = linksIn(text);
  assert.deepEqual(
    links.map(({ target }) => target),
    ['a.md', 'c d.md', 'e.md']
  );
  for (const { target, index } of links) assert.equal(text.slice(index, index + target.length), target);
});

test('isAddress 认网址、协议相对的地址与页内标题，文件路径不算', () => {
  for (const link of ['https://example.com/a.md', 'mailto:a@example.com', '//example.com/a', '#标题'])
    assert.ok(isAddress(link), link);
  for (const link of ['a.md', './a.md#标题', '../a.md', 'docs/a:b.md']) assert.ok(!isAddress(link), link);
});

test('unpinnedProblem 只拦指向 aiao 仓库文件、又没写完整提交号的地址', () => {
  const repository = 'https://github.com/aiao-io/aiao';
  for (const revision of ['main', 'v0.0.33', '1196d0fb'])
    assert.match(unpinnedProblem(`${repository}/tree/${revision}/packages/rx`), new RegExp(`写着 ${revision}，`));
  for (const link of [
    `${repository}/blob/${'0a'.repeat(20)}/README.md#一节`,
    `${repository}/pull/12`,
    'https://github.com/aiao-io/aiao-desktop/blob/main/README.md',
    'https://example.com/blob/main/README.md',
    '../README.md'
  ])
    assert.equal(unpinnedProblem(link), undefined, link);
});

test('headingSlug 按 GitHub 规则算：标点删掉留下空位，连续空位产出连续连字符', () => {
  assert.equal(headingSlug('Raw SQL / adapter 直写的 bypass 门禁判定'), 'raw-sql--adapter-直写的-bypass-门禁判定');
  assert.equal(
    headingSlug('D-60：模板拆到自己的仓库 aiao-admin-template'),
    'd-60模板拆到自己的仓库-aiao-admin-template'
  );
  assert.equal(headingSlug('版本化域（tracked / untracked）'), '版本化域tracked--untracked');
  assert.equal(headingSlug('`dist/` 产物（**已修**）'), 'dist-产物已修');
  assert.equal(headingSlug('指向 [别处](../x.md) 的标题'), '指向-别处-的标题');
});

test('acIdsOf 只数验收标准节里带编号的行，节外的与没有编号的不算', () => {
  const text =
    '# x\n\n## 验收标准\n\n| # | 前置 | 操作 | 预期 | 状态 |\n| --- | --- | --- | --- | --- |\n| 1 | a | b | c | ✅ |\n| 2 | a | b | c | ✅ |\n\n## 技术笔记\n\n| 99 | 这不是 AC |\n';
  assert.deepEqual(acIdsOf(text), [1, 2]);
  assert.deepEqual(acIdsOf('# x\n\n## 验收标准\n\n**Given** a / **When** b / **Then** c\n'), []);
});
