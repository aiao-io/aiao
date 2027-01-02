import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commit, typeOf } from './fixture.testing.mjs';
import { linkProblems, pinLinks } from './links.mjs';

const github = `https://github.com/aiao-io/aiao`;
const source = { commit, typeOf };
/** 只有一份文档，另带它链接到的模板文件。 */
const documents = (file, content, ...others) =>
  new Map([[file, content], ...others.map(name => /** @type {const} */ ([name, '']))]);
const pinned = (file, content, ...others) => pinLinks(documents(file, content, ...others), source).get(file);

describe('指向本仓库的链接改成固定提交的地址（T33）', () => {
  it('离开产品根的相对链接换成来源提交的地址，文件用 blob、目录用 tree，锚点与标题照留', () => {
    for (const [before, after] of [
      ['[a](../../requirements/README.md)', `[a](${github}/blob/${commit}/requirements/README.md)`],
      [
        '[a](../../requirements/README.md#一节 "标题")',
        `[a](${github}/blob/${commit}/requirements/README.md#一节 "标题")`
      ],
      ['[a](<../../requirements/README.md>)', `[a](<${github}/blob/${commit}/requirements/README.md>)`],
      ['[a](../../packages/rx/)', `[a](${github}/tree/${commit}/packages/rx)`]
    ])
      assert.equal(pinned('requirements/a.md', before), after);
  });

  it('引用式定义与 HTML 标签里的链接一样改、一样核对', () => {
    const target = `${github}/blob/${commit}/requirements/README.md`;
    for (const [before, after] of [
      ['[a][1]\n\n[1]: ../../requirements/README.md "标题"', `[a][1]\n\n[1]: ${target} "标题"`],
      ['<a href="../../requirements/README.md">a</a>', `<a href="${target}">a</a>`]
    ]) {
      assert.equal(pinned('requirements/a.md', before), after);
      assert.match(linkProblems(documents('requirements/a.md', before), source)[0], /离开仓库/);
    }
  });

  it('没有带走的文件也改成固定地址', () => {
    const link = '[a](../scripts/check-boundary.mjs)';
    assert.equal(
      pinned('requirements/a.md', link),
      `[a](${github}/blob/${commit}/rx-admin-template/scripts/check-boundary.mjs)`
    );
  });

  it('产品里面的链接、绕出去又回来的链接照样指向副本里的文件；网址、锚点与代码里的样例不动', () => {
    assert.equal(
      pinned('requirements/a.md', '[a](../../rx-admin-template/deploy/README.md#b)', 'deploy/README.md'),
      '[a](../deploy/README.md#b)'
    );
    for (const kept of [
      '[a](../deploy/README.md)',
      '[a](https://example.com/../../x)',
      '[a](#一节)',
      '`[a](../../x.md)`',
      '```md\n[a](../../x.md)\n```'
    ])
      assert.equal(pinned('requirements/a.md', kept, 'deploy/README.md'), kept);
  });

  it('根上的配置带到了新仓库的根上，链接指向那里；两边同名而内容不同的 README 仍固定到来源提交', () => {
    assert.equal(
      pinned(
        'apps/react/README.md',
        '[a](../../../package.json#L3) [b](../../../README.md)',
        'package.json',
        'README.md'
      ),
      `[a](../../package.json#L3) [b](${github}/blob/${commit}/README.md)`
    );
  });

  it('只改 Markdown', () => {
    const files = documents('a.json', '[a](../requirements/README.md)');
    assert.deepEqual(pinLinks(files, source), files);
  });

  it('核对：离开仓库的相对链接、在来源提交里找不到或文件目录写反的固定地址、写着分支名的地址，都报出来', () => {
    for (const [content, pattern] of [
      ['[a](../../packages/rx)', /a\.md：.*离开仓库.*packages\/rx/],
      [`[a](${github}/blob/${commit}/requirements/gone.md)`, /没有 requirements\/gone\.md/],
      [`[a](${github}/blob/${commit}/packages/rx)`, /packages\/rx 是 tree/],
      [`[a](${github}/blob/main/requirements/README.md)`, /写着 main/]
    ]) {
      const problems = linkProblems(documents('requirements/a.md', content), source);
      assert.equal(problems.length, 1, content);
      assert.match(problems[0], pattern);
    }
    const fine = `[a](${github}/tree/${commit}/packages/rx) [b](${github}/pull/12)`;
    assert.deepEqual(linkProblems(documents('requirements/a.md', fine), source), []);
  });

  it('核对：需求门禁不看的文档里，指向副本里没有的文件也报出来', () => {
    assert.match(linkProblems(documents('deploy/README.md', '[a](gone.md)'), source)[0], /gone\.md.*不存在/);
    assert.deepEqual(linkProblems(documents('requirements/a.md', '[a](<域>/gone.md)'), source), []);
  });
});
