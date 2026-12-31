import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DOWNSTREAM_LIST, listingProblems, loadDownstream, PRIVATE_LIST_VARIABLE } from './downstream-list.mjs';

const checks = [{ workflow: 'ci.yml', jobs: ['gate'] }];
const publicList = (overrides = {}) => ({
  $schemaVersion: 1,
  organization: 'acme',
  platform: { repository: 'platform', checks },
  consumers: [
    { repository: 'app', checks },
    { repository: 'shell', checks, pins: [{ repository: 'app', file: 'ci.yml', key: 'APP_SHA' }] }
  ],
  excluded: [{ repository: 'old', reason: 'unmaintained', note: '旧仓库' }],
  ...overrides
});
const privateList = (overrides = {}) => ({
  consumers: [{ repository: 'secret-app', checks }],
  excluded: [{ repository: 'secret-old', reason: 'name-match-only', note: '同名的另一个包' }],
  ...overrides
});

let root;
let workspaceRoot;
let privatePath;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'downstream-list-'));
  workspaceRoot = join(root, 'workspace');
  privatePath = join(root, 'private.json');
  mkdirSync(join(workspaceRoot, 'requirements'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function load({ open = publicList(), closed = privateList(), env } = {}) {
  writeFileSync(join(workspaceRoot, DOWNSTREAM_LIST), JSON.stringify(open));
  writeFileSync(privatePath, JSON.stringify(closed));
  return loadDownstream({ workspaceRoot, env: env ?? { [PRIVATE_LIST_VARIABLE]: privatePath } });
}

test('公开清单与本机的闭源清单合在一起，各自记着来源', () => {
  const { organization, platform, consumers, excluded } = load();
  assert.equal(organization, 'acme');
  assert.deepEqual(platform, { repository: 'platform', checks: [{ ...checks[0], skippable: [] }] });
  assert.deepEqual(
    consumers.map(({ repository, private: isPrivate, pins }) => [repository, isPrivate, pins.length]),
    [
      ['app', false, 0],
      ['shell', false, 1],
      ['secret-app', true, 0]
    ]
  );
  assert.deepEqual(
    excluded.map(({ repository, private: isPrivate }) => [repository, isPrivate]),
    [
      ['old', false],
      ['secret-old', true]
    ]
  );
});

test('没有指定闭源清单、文件不存在或读不懂时停下', () => {
  assert.throws(() => load({ env: {} }), new RegExp(PRIVATE_LIST_VARIABLE));
  assert.throws(() => load({ env: { [PRIVATE_LIST_VARIABLE]: join(root, 'missing.json') } }), /missing\.json/);
  writeFileSync(join(root, 'broken.json'), '{');
  assert.throws(() => load({ env: { [PRIVATE_LIST_VARIABLE]: join(root, 'broken.json') } }), /broken\.json/);
  assert.throws(() => load({ closed: { consumers: [] } }), /excluded/);
});

test('闭源清单不许放在本仓库里', () => {
  const inside = join(workspaceRoot, 'requirements/private.json');
  writeFileSync(inside, JSON.stringify(privateList()));
  assert.throws(() => load({ env: { [PRIVATE_LIST_VARIABLE]: inside } }), /不能放在本仓库/);
});

test('排除只认两种理由，且要写说明', () => {
  const excluded = entry => ({ open: publicList({ excluded: [{ repository: 'old', ...entry }] }) });
  assert.throws(() => load(excluded({ reason: 'maintained', note: 'x' })), /unmaintained、name-match-only/);
  assert.throws(() => load(excluded({ reason: 'unmaintained' })), /old.*note/);
  assert.throws(() => load(excluded({ reason: 'unmaintained', note: ' ' })), /old.*note/);
});

test('同一个仓库只能出现一次，平台仓库不列在使用方里', () => {
  assert.throws(
    () => load({ closed: privateList({ excluded: [], consumers: [{ repository: 'app', checks }] }) }),
    /app.*重复/
  );
  const both = publicList({ excluded: [{ repository: 'app', reason: 'unmaintained', note: 'x' }] });
  assert.throws(() => load({ open: both }), /app.*重复/);
  assert.throws(
    () => load({ open: publicList({ excluded: [{ repository: 'platform', reason: 'unmaintained', note: 'x' }] }) }),
    /platform.*重复/
  );
});

test('每个使用方都要写明看哪个工作流的哪个任务', () => {
  const consumer = extra => ({ open: publicList({ consumers: [{ repository: 'app', ...extra }] }) });
  assert.throws(() => load(consumer({})), /app.*checks/);
  assert.throws(() => load(consumer({ checks: [] })), /app.*checks/);
  assert.throws(() => load(consumer({ checks: [{ workflow: 'ci.yml', jobs: [] }] })), /app.*jobs/);
});

test('可以跳过的任务只有平台自己能写，使用方的任务一个都不能跳过', () => {
  const check = { workflow: 'ci.yml', jobs: ['gate'], event: 'workflow_dispatch', skippable: ['docs'] };
  const { platform } = load({ open: publicList({ platform: { repository: 'platform', checks: [check] } }) });
  assert.deepEqual(platform.checks, [check]);

  const consumers = [{ repository: 'app', checks: [check] }];
  assert.throws(() => load({ open: publicList({ consumers }) }), /app.*skippable/);
  const both = { repository: 'platform', checks: [{ ...check, skippable: ['gate'] }] };
  assert.throws(() => load({ open: publicList({ platform: both }) }), /platform.*gate.*不能同时/);
});

test('不认识的字段一律报错，写错字的设置不会被当成没写', () => {
  assert.throws(() => load({ open: publicList({ skip: true }) }), /skip/);
  const consumers = [{ repository: 'app', checks, optional: true }];
  assert.throws(() => load({ open: publicList({ consumers }) }), /optional/);
  const typo = [{ repository: 'app', checks: [{ ...checks[0], skipable: [] }] }];
  assert.throws(() => load({ open: publicList({ consumers: typo }) }), /skipable/);
});

test('固定的提交要指向另一个登记过的使用方', () => {
  const pins = [{ repository: 'nobody', file: 'ci.yml', key: 'X' }];
  assert.throws(() => load({ open: publicList({ consumers: [{ repository: 'app', checks, pins }] }) }), /app.*nobody/);
});

const repository = (name, extra = {}) => ({ name, private: false, archived: false, defaultBranch: 'main', ...extra });
const organization = [
  repository('platform'),
  repository('app'),
  repository('shell'),
  repository('old'),
  repository('secret-app', { private: true }),
  repository('secret-old', { private: true })
];

test('登记的仓库都在、公开与闭源没有放错时没有问题', () => {
  assert.deepEqual(listingProblems(load(), organization), []);
});

test('闭源仓库写进公开清单、公开仓库写进闭源清单，都点名', () => {
  const swapped = organization.map(item =>
    ['old', 'secret-app'].includes(item.name) ? { ...item, private: !item.private } : item
  );
  const problems = listingProblems(load(), swapped);
  assert.deepEqual(
    problems.map(({ repository: name, private: isPrivate }) => [name, isPrivate]),
    [
      ['secret-app', false],
      ['old', true]
    ]
  );
  assert.match(problems[0].message, /是公开仓库.*downstream-repositories\.json/);
  assert.match(problems[1].message, /是闭源仓库/);
});

test('登记的仓库在组织里找不到时点名', () => {
  const [problem] = listingProblems(
    load(),
    organization.filter(({ name }) => name !== 'shell')
  );
  assert.equal(problem.repository, 'shell');
  assert.match(problem.message, /没有这个仓库/);
});

test('提交进仓库的清单本身有效', () => {
  writeFileSync(privatePath, JSON.stringify({ consumers: [], excluded: [] }));
  const list = loadDownstream({
    workspaceRoot: fileURLToPath(new URL('../..', import.meta.url)),
    env: { [PRIVATE_LIST_VARIABLE]: privatePath }
  });
  assert.equal(list.platform.repository, 'aiao');
  assert.ok(list.consumers.length > 0);
});
