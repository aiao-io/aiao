import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createGitHub } from './github.mjs';

const ok = body => ({ status: 0, stdout: JSON.stringify(body), stderr: '' });
const httpError = (code, message) => ({ status: 1, stdout: '{}', stderr: `gh: ${message} (HTTP ${code})\n` });

/** 替身 gh：每个地址给一串回答，用完后一直给最后一个；没登记的地址直接让用例失败。 */
function fakeGitHub(answers) {
  const calls = [];
  const sleeps = [];
  const run = async (command, args) => {
    assert.equal(command, 'gh');
    const endpoint = args.at(-1);
    calls.push(args.join(' '));
    const queue = answers[endpoint];
    assert.ok(queue, `没有登记这个地址：${endpoint}`);
    return queue.length > 1 ? queue.shift() : queue[0];
  };
  const github = createGitHub({ organization: 'acme', run, sleep: async ms => sleeps.push(ms) });
  return { github, calls, sleeps };
}

const repository = (name, extra = {}) => ({
  name,
  private: false,
  archived: false,
  default_branch: 'main',
  owner: { login: 'acme' },
  ...extra
});
const LIST = 'orgs/acme/repos?type=all&per_page=100';

test('列出全部仓库，公开与闭源的个数要和组织报出来的一致', async () => {
  const { github, calls } = fakeGitHub({
    'orgs/acme': [ok({ public_repos: 2, total_private_repos: 1 })],
    [LIST]: [ok([[repository('a'), repository('b', { archived: true })], [repository('c', { private: true })]])]
  });

  assert.deepEqual(await github.listRepositories(), [
    { name: 'a', private: false, archived: false, defaultBranch: 'main' },
    { name: 'b', private: false, archived: true, defaultBranch: 'main' },
    { name: 'c', private: true, archived: false, defaultBranch: 'main' }
  ]);
  assert.deepEqual(calls, ['api orgs/acme', `api --paginate --slurp ${LIST}`]);
});

test('看不全闭源仓库就停下：个数对不上，或组织没有报出闭源仓库数', async () => {
  const missing = fakeGitHub({
    'orgs/acme': [ok({ public_repos: 1, total_private_repos: 3 })],
    [LIST]: [ok([[repository('a')]])]
  });
  await assert.rejects(missing.github.listRepositories(), /闭源仓库应有 3 个，只列出 0 个/);

  const hidden = fakeGitHub({ 'orgs/acme': [ok({ public_repos: 1 })], [LIST]: [ok([[repository('a')]])] });
  await assert.rejects(hidden.github.listRepositories(), /没有权限/);
});

test('公开仓库个数对不上也停下', async () => {
  const { github } = fakeGitHub({
    'orgs/acme': [ok({ public_repos: 2, total_private_repos: 0 })],
    [LIST]: [ok([[repository('a')]])]
  });
  await assert.rejects(github.listRepositories(), /公开仓库应有 2 个，只列出 1 个/);
});

test('没有登录或登录失效：不重试，说明怎么登录', async () => {
  for (const answer of [
    { status: 4, stdout: '', stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' },
    httpError(401, 'Bad credentials')
  ]) {
    const { github, calls } = fakeGitHub({ 'orgs/acme': [answer] });
    await assert.rejects(github.listRepositories(), /gh auth login/);
    assert.equal(calls.length, 1);
  }
});

test('接口报错先重试，一直报错就抛出', async () => {
  const recovered = fakeGitHub({
    'repos/acme/a': [httpError(502, 'Server Error'), { status: 0, stdout: '{"trunc', stderr: '' }, ok({ id: 1 })]
  });
  assert.deepEqual(await recovered.github.get('repos/acme/a'), { id: 1 });
  assert.equal(recovered.sleeps.length, 2);

  const broken = fakeGitHub({ 'repos/acme/a': [httpError(502, 'Server Error')] });
  await assert.rejects(broken.github.get('repos/acme/a'), /repos\/acme\/a.*HTTP 502/s);
  assert.equal(broken.calls.length, 4);
});

test('404 不重试：没有这个东西，或没有权限看', async () => {
  const { github, calls } = fakeGitHub({ 'repos/acme/a': [httpError(404, 'Not Found')] });
  await assert.rejects(github.get('repos/acme/a'), /HTTP 404/);
  assert.equal(calls.length, 1);
});

test('分页的对象结果合成一个列表，条数与 total_count 不符按读不全处理', async () => {
  const endpoint = 'repos/acme/a/actions/runs/1/jobs?filter=latest&per_page=100';
  const pages = total => [
    { total_count: total, jobs: [{ name: 'x' }] },
    { total_count: total, jobs: [{ name: 'y' }] }
  ];
  const complete = fakeGitHub({ [endpoint]: [ok(pages(2))] });
  assert.deepEqual(await complete.github.list(endpoint, 'jobs'), [{ name: 'x' }, { name: 'y' }]);

  const partial = fakeGitHub({ [endpoint]: [ok(pages(3))] });
  await assert.rejects(partial.github.list(endpoint, 'jobs'), /应有 3 条，只读到 2 条/);
  assert.equal(partial.calls.length, 4);
});

test('文件列表被截断就停下，不当作读完', async () => {
  const { github } = fakeGitHub({
    'repos/acme/a/git/trees/main?recursive=1': [ok({ truncated: true, tree: [] })]
  });
  await assert.rejects(github.listFiles('a', 'main'), /a 的文件列表被截断/);
});

test('列文件只留文件；空仓库没有文件，不算出错', async () => {
  const { github } = fakeGitHub({
    'repos/acme/a/git/trees/feat%2Fx?recursive=1': [
      ok({
        truncated: false,
        tree: [
          { path: 'src', type: 'tree', sha: '1' },
          { path: 'src/a.ts', type: 'blob', sha: '2' }
        ]
      })
    ],
    'repos/acme/empty/git/trees/main?recursive=1': [httpError(409, 'Git Repository is empty.')]
  });
  assert.deepEqual(await github.listFiles('a', 'feat/x'), [{ path: 'src/a.ts', sha: '2' }]);
  assert.deepEqual(await github.listFiles('empty', 'main'), []);
});

test('仓库暂时读不到也是 409，不当作空仓库：重试之后仍读不到就抛出', async () => {
  const endpoint = 'repos/acme/a/git/trees/main?recursive=1';
  const unavailable = httpError(409, 'Git Repository is unavailable.');
  const recovered = fakeGitHub({ [endpoint]: [unavailable, ok({ truncated: false, tree: [] })] });
  assert.deepEqual(await recovered.github.listFiles('a', 'main'), []);
  assert.equal(recovered.calls.length, 2);

  const broken = fakeGitHub({ [endpoint]: [unavailable] });
  await assert.rejects(broken.github.listFiles('a', 'main'), /HTTP 409/);
  assert.equal(broken.calls.length, 4);
});

test('读文件内容；字节数对不上按读不全处理', async () => {
  const blob = (text, size) => ok({ encoding: 'base64', content: Buffer.from(text).toString('base64'), size });
  const { github } = fakeGitHub({
    'repos/acme/a/git/blobs/1': [blob('{"名":1}', Buffer.byteLength('{"名":1}'))],
    'repos/acme/a/git/blobs/2': [blob('abc', 9)]
  });
  assert.equal(await github.readBlob('a', '1'), '{"名":1}');
  await assert.rejects(github.readBlob('a', '2'), /内容不完整/);
});

test('同时发出的请求不超过上限', async () => {
  let running = 0;
  let peak = 0;
  const github = createGitHub({
    organization: 'acme',
    run: async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise(resolve => setTimeout(resolve, 2));
      running--;
      return ok({});
    }
  });
  await Promise.all(Array.from({ length: 40 }, (_, index) => github.get(`repos/acme/${index}`)));
  assert.equal(peak, 8);
});
