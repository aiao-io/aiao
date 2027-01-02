import assert from 'node:assert/strict';
import fs, { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkRequirements } from './check-requirements.mjs';

/**
 * 产品成员：三端应用、用户端（ADMIN-US-283）与三端全栈用例项目（ADMIN-US-225）；三端应用的既有用例已随 ADMIN-US-267 步骤一搬进全栈基座，
 * 不再有单独的应用用例项目，与 `check-requirements.mjs` 的 `PRODUCT_MEMBERS` 一致。
 */
const productMembers = ['angular', 'react', 'vue', 'storefront', 'fullstack-e2e'];

const FIRST = 'stories/platform/ADMIN-US-001-first.md';
const SECOND = 'stories/platform/ADMIN-US-002-second.md';
const EPIC = 'epics/ADMIN-EPIC-001.md';

function story(id, status, dependencies = []) {
  return `---
id: ${id}
title: 示例故事
status: ${status}
priority: High
epic: ADMIN-EPIC-001
created: 2026-11-06
updated: 2026-11-06
tags: [template, admin]
dependsOn: [${dependencies.join(', ')}]
capabilities: [rx:US-526]
---

# 示例故事

## 验收标准

| # | 前置条件 | 操作 | 预期结果 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | 空库 | 打开 | 可用 | ${status === 'Done' ? '✅' : '⬜'} |
`;
}

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'admin-requirements-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const productRoot = path.join(root, 'rx-admin-template');
  const requirements = path.join(productRoot, 'requirements');
  const put = async (relative, text) => {
    const file = path.join(requirements, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  const edit = async (relative, change) =>
    put(relative, change(await readFile(path.join(requirements, relative), 'utf8')));
  await put(FIRST, story('ADMIN-US-001', 'Done'));
  await put(SECOND, story('ADMIN-US-002', 'Backlog', ['ADMIN-US-001']));
  await put(
    EPIC,
    `---
id: ADMIN-EPIC-001
status: In Progress
startDate: 2026-11-06
targetDate: TBD
owner: jimmy
---

# 应用模板

## 故事

- [ADMIN-US-001](../${FIRST})
- [ADMIN-US-002](../${SECOND})
`
  );
  await put('README.md', '# 应用需求\n\n[1/2 已交付]\n');
  await put(
    'status-overview.md',
    `# 状态概览

| 状态 | 数量 |
| --- | --- |
| ✅ Done | 1 |
| 🚧 In Progress | 0 |
| 👀 In Review | 0 |
| 📝 Backlog | 1 |
| 🚫 Blocked | 0 |
| **合计** | 2 |

## 进行中（0 条）

## 待评审（0 条）

## 按 Epic 索引

- ✅ [ADMIN-US-001 示例故事](${FIRST})
- ⬜ [ADMIN-US-002 示例故事](${SECOND})
`
  );
  await put('roadmap.md', `# 排期\n\n- [ADMIN-US-002](${SECOND})\n`);
  for (const member of productMembers) {
    const memberRoot = path.join(productRoot, 'apps', member);
    await mkdir(memberRoot, { recursive: true });
    await writeFile(path.join(memberRoot, 'project.json'), JSON.stringify({ name: `rx-admin-template-${member}` }));
  }
  return { productRoot, platformStories: [{ id: 'US-526' }], evidenceBaseline: {}, requirements, put, edit };
}

test('平台能力未完成不改变应用状态，完整需求树通过', async t => {
  const options = await fixture(t);
  const result = await checkRequirements(options);
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.Done, 1);
  assert.equal(result.counts.total, 2);
});

test('平台故事只认清单里有的编号：清单少了被引用的一条，指出是哪条故事引用的、清单怎样重新生成', async t => {
  const options = await fixture(t);
  const { errors } = await checkRequirements({ ...options, platformStories: [{ id: 'US-527' }] });
  assert.deepEqual(
    errors.map(error => error.split('（')[0]),
    [FIRST, SECOND].map(file => `${file}: capabilities rx:US-526 不在平台故事清单里`)
  );
  assert.match(errors[0], /rx-platform-stories\.json.*mirror-rx-platform-stories\.mjs/);
});

const mutations = [
  ['必填字段', f => f.edit(SECOND, text => text.replace('title: 示例故事\n', '')), /title/],
  ['五态', f => f.edit(SECOND, text => text.replace('status: Backlog', 'status: Pending')), /status/],
  ['优先级', f => f.edit(SECOND, text => text.replace('priority: High', 'priority: Urgent')), /priority/],
  ['无效日期', f => f.edit(SECOND, text => text.replace('updated: 2026-11-06', 'updated: 2026-02-30')), /updated/],
  ['日期顺序', f => f.edit(SECOND, text => text.replace('updated: 2026-11-06', 'updated: 2026-11-05')), /updated/],
  ['YAML 重复键', f => f.edit(SECOND, text => text.replace('tags:', 'title: 重复\ntags:')), /重复.*title/],
  ['数组格式', f => f.edit(SECOND, text => text.replace('tags: [template, admin]', 'tags: template')), /tags/],
  [
    '字符串伪装数组',
    f => f.edit(SECOND, text => text.replace('tags: [template, admin]', 'tags: "[template, admin]"')),
    /tags/
  ],
  ['YAML 引号未闭合', f => f.edit(SECOND, text => text.replace('title: 示例故事', 'title: "示例故事')), /YAML/],
  ['主故事缺少 YAML', f => f.edit(SECOND, text => text.replace(/^---[\s\S]*?---\n/, '')), /YAML/],
  ['唯一 ID', f => f.edit(SECOND, text => text.replace('id: ADMIN-US-002', 'id: ADMIN-US-001')), /重复.*ADMIN-US-001/],
  [
    '文件名',
    f =>
      rename(path.join(f.requirements, SECOND), path.join(f.requirements, 'stories/platform/ADMIN-US-099-second.md')),
    /文件名/
  ],
  ['连续 AC', f => f.edit(SECOND, text => text.replace('| 1 | 空库', '| 2 | 空库')), /连续/],
  ['重复 AC', f => f.edit(SECOND, text => `${text}| 1 | 空库 | 打开 | 可用 | ⬜ |\n`), /连续/],
  ['无 AC', f => f.edit(SECOND, text => text.replace('| 1 | 空库 | 打开 | 可用 | ⬜ |', '')), /AC/],
  ['Done AC 未验', f => f.edit(FIRST, text => text.replace('✅', '⚠️')), /Done.*AC/],
  [
    '缩进的 Done AC 未验',
    f => f.edit(FIRST, text => text.replace('| 1 | 空库 | 打开 | 可用 | ✅ |', '  | 1 | 空库 | 打开 | 可用 | ⚠️ |')),
    /Done.*AC/
  ],
  ['Done AC 写在其他章节', f => f.edit(FIRST, text => text.replace('## 验收标准', '## 技术笔记')), /AC/],
  [
    '缺失硬依赖',
    f => f.edit(SECOND, text => text.replace('dependsOn: [ADMIN-US-001]', 'dependsOn: [ADMIN-US-099]')),
    /dependsOn.*ADMIN-US-099/
  ],
  ['循环硬依赖', f => f.edit(FIRST, text => text.replace('dependsOn: []', 'dependsOn: [ADMIN-US-002]')), /依赖环/],
  [
    'Done 依赖未关',
    f => f.edit(FIRST, text => text.replace('dependsOn: []', 'dependsOn: [ADMIN-US-002]')),
    /Done.*依赖.*ADMIN-US-002/
  ],
  ['缺失平台能力', f => f.edit(SECOND, text => text.replace('rx:US-526', 'rx:US-999')), /capabilities.*US-999/],
  ['平台引用必须带作用域', f => f.edit(SECOND, text => text.replace('rx:US-526', 'US-526')), /capabilities/],
  [
    '缺失 Epic',
    f => f.edit(SECOND, text => text.replace('epic: ADMIN-EPIC-001', 'epic: ADMIN-EPIC-099')),
    /epic.*ADMIN-EPIC-099/
  ],
  ['Epic ID 文件名', f => f.edit(EPIC, text => text.replace('id: ADMIN-EPIC-001', 'id: ADMIN-EPIC-099')), /文件名/],
  [
    'Epic 清单漏故事',
    f => f.edit(EPIC, text => text.replace(`- [ADMIN-US-002](../${SECOND})`, '')),
    /故事清单.*ADMIN-US-002/
  ],
  ['Epic 状态', f => f.edit(EPIC, text => text.replace('status: In Progress', 'status: Done')), /epic.*Done/],
  ['Epic 必填字段', f => f.edit(EPIC, text => text.replace('owner: jimmy\n', '')), /owner/],
  ['Epic 日期', f => f.edit(EPIC, text => text.replace('startDate: 2026-11-06', 'startDate: 2026-02-30')), /startDate/],
  ['README 汇总', f => f.edit('README.md', text => text.replace('[1/2 已交付]', '[2/2 已交付]')), /README.*已交付/],
  [
    '状态数字漂移',
    f => f.edit('status-overview.md', text => text.replace('| 📝 Backlog | 1 |', '| 📝 Backlog | 9 |')),
    /Backlog.*9.*1/
  ],
  [
    '进行中标题漂移',
    f => f.edit('status-overview.md', text => text.replace('## 进行中（0 条）', '## 进行中（9 条）')),
    /进行中.*条数/
  ],
  [
    '待评审标题漂移',
    f => f.edit('status-overview.md', text => text.replace('## 待评审（0 条）', '## 待评审（9 条）')),
    /待评审.*条数/
  ],
  [
    '状态符号漂移',
    f => f.edit('status-overview.md', text => text.replace('- ⬜ [ADMIN-US-002', '- ✅ [ADMIN-US-002')),
    /ADMIN-US-002.*⬜/
  ],
  [
    'AC 行多出空单元格（状态被挤出状态列）',
    f => f.edit(SECOND, text => text.replace(/\| 可用 \| (⬜|✅) \|/, '| 可用 |  | $1 |')),
    /AC#1 有 6 列，与表头的 5 列不一致/
  ],
  ['排期遗漏', f => f.put('roadmap.md', '# 排期\n'), /roadmap.*ADMIN-US-002/],
  ['本地死链', f => f.edit('README.md', text => `${text}\n[失效](missing.md)\n`), /链接目标不存在/],
  [
    '含裸 % 的链接（decodeURI 会抛 URIError）',
    f => f.edit('README.md', text => `${text}\n[百分比](50%.md)\n[坏编码](a%zz.md)\n`),
    /README\.md: 链接目标的百分号编码无效.*50%\.md[\s\S]*a%zz\.md/
  ],
  [
    '既无 frontmatter 也未被链接的故事文件',
    f => f.put('stories/platform/ADMIN-US-003-orphan.md', '# 失去 frontmatter 的故事\n\n## 验收标准\n'),
    /stories\/platform\/ADMIN-US-003-orphan\.md: 文件名是故事编号/
  ],
  ['失效标题锚点', f => f.edit('README.md', text => `${text}\n[锚点](roadmap.md#不存在)\n`), /标题锚点/],
  [
    '代码块里的伪标题',
    f => f.edit('README.md', text => [text, '[锚点](#伪标题)', '```md', '# 伪标题', '```'].join('\n')),
    /标题锚点/
  ]
];

for (const [name, mutate, expected] of mutations) {
  test(`阻断${name}`, async t => {
    const options = await fixture(t);
    await mutate(options);
    const { errors } = await checkRequirements(options);
    assert.match(errors.join('\n'), expected);
  });
}

// 验收证据区写怎么复验，不记哪天跑过、过了多少条：这些写下当天就开始过期。存量按故事编号登记，只减不增。
const EVIDENCE = '\n验收证据：2026-11-07 复跑，62 例通过，139/139，7 tests passed。\n';

test('验收证据区新增的日期与裸测试计数被拦下，写明故事与处数', async t => {
  const options = await fixture(t);
  await options.edit(SECOND, text => text + EVIDENCE);
  const { errors } = await checkRequirements(options);
  assert.equal(errors.length, 2, errors.join('\n'));
  assert.match(errors[0], /ADMIN-US-002-second\.md: 验收证据区的日期从 0 处增到 1 处/);
  assert.match(errors[1], /ADMIN-US-002-second\.md: 验收证据区的裸测试计数从 0 处增到 3 处/);
});

test('验收证据区的存量与登记一致时放行；清掉之后要把登记改小，故事不在了要删掉登记', async t => {
  const options = await fixture(t);
  await options.edit(SECOND, text => text + EVIDENCE);
  const check = evidenceBaseline => checkRequirements({ ...options, evidenceBaseline });
  const now = { 'ADMIN-US-002': { count: 3, date: 1 } };
  assert.deepEqual((await check(now)).errors, []);
  assert.match(
    (await check({ 'ADMIN-US-002': { count: 3, date: 2 } })).errors.join('\n'),
    /requirements-evidence-baseline\.json: ADMIN-US-002 的日期登记 2 处，现在 1 处/
  );
  assert.match(
    (await check({ ...now, 'ADMIN-US-099': { count: 1, date: 0 } })).errors.join('\n'),
    /requirements-evidence-baseline\.json: ADMIN-US-099 的裸测试计数登记 1 处，现在 0 处/
  );
});

test('表格行里的日期、行内代码与证据区外的正文不算；证据区的子标题下仍算', async t => {
  const options = await fixture(t);
  await options.edit(SECOND, text =>
    [
      text.replace('| 1 | 空库', '| 1 | 生效日 2026-11-01'),
      '生效日写成 `2026-11-01`，`7 passed` 是命令的输出。',
      '## 技术笔记',
      '2026-11-07 的笔记，7 passed。'
    ].join('\n\n')
  );
  assert.deepEqual((await checkRequirements(options)).errors, []);
  await options.edit(SECOND, text => `${text}\n### 验收记录\n\n#### 复跑\n\n2026-11-07\n\n## 其他\n\n2026-11-08\n`);
  assert.match((await checkRequirements(options)).errors.join('\n'), /日期从 0 处增到 1 处/);
});

// 状态改动会连带让夹具的派生视图报数字漂移，下面三条只看「In Review 且全绿」这一条规则报不报。
const REVIEW_ALL_GREEN = /In Review 故事的 AC 已全部 ✅/;

test('阻断 In Review 且 AC 全 ✅：硬依赖均已 Done 时应在实现 PR 内直接标 Done', async t => {
  const options = await fixture(t);
  await options.edit(SECOND, text => text.replace('status: Backlog', 'status: In Review').replace('⬜', '✅'));
  const { errors } = await checkRequirements(options);
  assert.match(errors.join('\n'), /ADMIN-US-002-second\.md: In Review 故事的 AC 已全部 ✅ 且硬依赖均已 Done/);
});

test('In Review 仍有未 ✅ 的 AC 时放行：那条 AC 就是还差什么的说明', async t => {
  for (const pending of ['⚠️', '⬜']) {
    const options = await fixture(t);
    await options.edit(SECOND, text => text.replace('status: Backlog', 'status: In Review').replace('⬜', pending));
    const { errors } = await checkRequirements(options);
    assert.doesNotMatch(errors.join('\n'), REVIEW_ALL_GREEN);
  }
});

test('In Review 且 AC 全 ✅ 但硬依赖尚未 Done 时放行：等的是依赖关闭', async t => {
  const options = await fixture(t);
  await options.edit(SECOND, text => text.replace('dependsOn: [ADMIN-US-001]', 'dependsOn: []'));
  await options.edit(FIRST, text =>
    text.replace('status: Done', 'status: In Review').replace('dependsOn: []', 'dependsOn: [ADMIN-US-002]')
  );
  const { errors } = await checkRequirements(options);
  assert.doesNotMatch(errors.join('\n'), REVIEW_ALL_GREEN);

  // 依赖关闭之后，同一条故事就不能再停在 In Review。
  await options.edit(SECOND, text => text.replace('status: Backlog', 'status: Done').replace('⬜', '✅'));
  const closed = await checkRequirements(options);
  assert.match(closed.errors.join('\n'), /ADMIN-US-001-first\.md: In Review 故事的 AC 已全部 ✅/);
});

// 候选 AC（frontmatter `candidate_acs`）沿用根约定：保留未验状态、不参与当前关闭，不得先标 ✅，编号必须存在。
const CANDIDATE_ROW = '| 2 | 候选阶段 | 打开 | 可用 | ⬜ |\n';
const withCandidate = (text, ids = '[2]', row = CANDIDATE_ROW) =>
  `${text.replace('capabilities: [rx:US-526]', `capabilities: [rx:US-526]\ncandidate_acs: ${ids}`)}${row}`;

test('候选 AC 不参与 Done 的关闭判定', async t => {
  const options = await fixture(t);
  await options.edit(FIRST, text => withCandidate(text));
  assert.deepEqual((await checkRequirements(options)).errors, []);
});

const candidateMutations = [
  ['候选 AC 标 ✅', text => withCandidate(text, '[2]', CANDIDATE_ROW.replace('⬜', '✅')), /候选 AC#2 不得标 ✅/],
  ['候选编号不存在', text => withCandidate(text, '[3]'), /candidate_acs 引用了不存在的 AC 3/],
  ['候选编号不是正整数', text => withCandidate(text, '[0]'), /candidate_acs 必须是不重复的正整数数组/],
  ['候选编号重复', text => withCandidate(text, '[2, 2]'), /candidate_acs 必须是不重复的正整数数组/],
  ['候选编号不是数组', text => withCandidate(text, 'two'), /candidate_acs 必须是不重复的正整数数组/],
  [
    'Done 的 AC 全部是候选',
    text => withCandidate(text, '[1, 2]').replace('| 可用 | ✅ |', '| 可用 | ⬜ |'),
    /当前承诺为空/
  ]
];

for (const [name, change, expected] of candidateMutations) {
  test(`阻断${name}`, async t => {
    const options = await fixture(t);
    await options.edit(FIRST, change);
    assert.match((await checkRequirements(options)).errors.join('\n'), expected);
  });
}

test('In Review 的当前承诺 AC 全 ✅、只剩候选未验时仍要求直接标 Done', async t => {
  const options = await fixture(t);
  await options.edit(SECOND, text =>
    withCandidate(text.replace('status: Backlog', 'status: In Review').replace('| 可用 | ⬜ |', '| 可用 | ✅ |'))
  );
  assert.match((await checkRequirements(options)).errors.join('\n'), REVIEW_ALL_GREEN);
});

// 状态总览的「进行中」「待评审」两节逐条列出对应状态的故事，每条带当前承诺 AC 的计数（候选不计），计数从故事派生。
async function secondInProgress(options, entry) {
  await options.edit(SECOND, text => text.replace('status: Backlog', 'status: In Progress'));
  await options.edit('status-overview.md', text =>
    text
      .replace('| 🚧 In Progress | 0 |', '| 🚧 In Progress | 1 |')
      .replace('| 📝 Backlog | 1 |', '| 📝 Backlog | 0 |')
      .replace('## 进行中（0 条）\n', `## 进行中（1 条）\n${entry === null ? '' : `\n${entry}\n`}`)
      .replace('- ⬜ [ADMIN-US-002', '- 🚧 [ADMIN-US-002')
  );
}
const SECOND_ENTRY = `- [ADMIN-US-002 示例故事](${SECOND})：步骤一已合入`;

test('进行中的条目带与故事一致的 AC 计数时通过', async t => {
  const options = await fixture(t);
  await secondInProgress(options, `${SECOND_ENTRY}（✅ 0 / ⚠️ 0 / ⬜ 1）`);
  assert.deepEqual((await checkRequirements(options)).errors, []);
});

const overviewMutations = [
  ['进行中漏列故事', null, /进行中缺少 ADMIN-US-002/],
  ['进行中的条目没有 AC 计数', SECOND_ENTRY, /ADMIN-US-002 的 AC 计数缺失，应为（✅ 0 \/ ⚠️ 0 \/ ⬜ 1）/],
  [
    '进行中的 AC 计数漂移',
    `${SECOND_ENTRY}（✅ 1 / ⚠️ 0 / ⬜ 0）`,
    /ADMIN-US-002 的 AC 计数写（✅ 1 \/ ⚠️ 0 \/ ⬜ 0），应为（✅ 0 \/ ⚠️ 0 \/ ⬜ 1）/
  ]
];

for (const [name, entry, expected] of overviewMutations) {
  test(`阻断${name}`, async t => {
    const options = await fixture(t);
    await secondInProgress(options, entry);
    assert.match((await checkRequirements(options)).errors.join('\n'), expected);
  });
}

test('阻断把别的状态的故事列进进行中', async t => {
  const options = await fixture(t);
  await options.edit('status-overview.md', text =>
    text.replace('## 进行中（0 条）\n', `## 进行中（0 条）\n\n${SECOND_ENTRY}（✅ 0 / ⚠️ 0 / ⬜ 1）\n`)
  );
  assert.match((await checkRequirements(options)).errors.join('\n'), /ADMIN-US-002 不是 In Progress，不应列在进行中/);
});

// 史诗还没开工时，被平台缺口或技术验证挡住的故事要能在状态总览里显示为 Blocked；已开始的故事仍不许留在 Backlog 史诗下。
const BACKLOG_EPIC_STARTED = /epic Backlog 仍有已开始故事/;

test('Backlog 史诗容纳 Blocked 故事，但仍阻断已开始的故事', async t => {
  const options = await fixture(t);
  await options.edit(EPIC, text => text.replace('status: In Progress', 'status: Backlog'));
  await options.edit(FIRST, text => text.replace('status: Done', 'status: Backlog').replace('✅', '⬜'));
  await options.edit(SECOND, text => text.replace('status: Backlog', 'status: Blocked'));
  const { errors } = await checkRequirements(options);
  assert.doesNotMatch(errors.join('\n'), BACKLOG_EPIC_STARTED);

  await options.edit(SECOND, text => text.replace('status: Blocked', 'status: In Progress'));
  const started = await checkRequirements(options);
  assert.match(started.errors.join('\n'), BACKLOG_EPIC_STARTED);
});

test('忽略模板占位链接和代码里的字面链接，验证中文标题与重复标题锚点', async t => {
  const options = await fixture(t);
  await options.put('stories/story.template.md', '---\nid: ADMIN-US-XXX\n---\n[模板](missing.md)\n');
  await options.edit('README.md', text =>
    [
      text,
      '[中文标题](#中文-标题)',
      '[重复标题](#中文-标题-1)',
      '[有效链接](roadmap.md#排期)',
      '## 中文 标题',
      '## 中文 标题',
      '`[代码](missing.md)`',
      '```md',
      '[代码块](missing.md)',
      '```'
    ].join('\n\n')
  );
  assert.deepEqual((await checkRequirements(options)).errors, []);
});

test('指向 aiao 仓库的地址要写提交号：行内、引用式与 HTML 的写法都查，模板文件也查', async t => {
  const options = await fixture(t);
  const address = revision => `https://github.com/aiao-io/aiao/blob/${revision}/requirements/README.md`;
  const pinned = address('0123456789abcdef0123456789abcdef01234567');
  const good = [
    `[固定](${pinned}#一节)`,
    '[别处](https://github.com/aiao-io/aiao/pull/12)',
    `\`[样例](${address('main')})\``
  ];
  await options.edit('README.md', text => [text, ...good].join('\n\n'));
  assert.deepEqual((await checkRequirements(options)).errors, []);

  await options.edit('README.md', text =>
    [
      text,
      `[行内](${address('main')})`,
      '[引用][1]',
      `<a href="${address('v0.0.33')}">标签</a>`,
      `[1]: ${address('1196d0fb')}`
    ].join('\n\n')
  );
  await options.put('stories/story.template.md', `[模板](${address('main')})\n`);
  const { errors } = await checkRequirements(options);
  for (const [file, revision] of [
    ['README.md', 'main'],
    ['README.md', 'v0.0.33'],
    ['README.md', '1196d0fb'],
    ['stories/story.template.md', 'main']
  ])
    assert.ok(
      errors.some(error => error.startsWith(`${file}: `) && error.includes(`写着 ${revision}，要写`)),
      `没有拦下 ${file} 里的 ${revision}：${errors.join('\n')}`
    );
  assert.equal(errors.length, 4);
});

test('引用式定义与 HTML 标签里的相对链接也要指得到文件，脚注不算链接', async t => {
  const options = await fixture(t);
  await options.edit('README.md', text =>
    [
      text,
      '[好][1]',
      '[坏][2]',
      '<img src="missing.png">',
      '脚注[^1]',
      '[1]: roadmap.md',
      '[2]: missing.md',
      '[^1]: 说明'
    ].join('\n\n')
  );
  assert.deepEqual((await checkRequirements(options)).errors, [
    'README.md: 链接目标不存在 → missing.png',
    'README.md: 链接目标不存在 → missing.md'
  ]);
});

test('模板文件里的相对链接是占位，离开产品目录的除外：那里没有占位的文件，独立安装检查会拒绝', async t => {
  const options = await fixture(t);
  await writeFile(path.join(options.productRoot, '../AGENTS.md'), '# 规范\n');
  const placeholders = [
    '[故事](../stories/<domain>/ADMIN-US-XXX-*.md)',
    '[相关文档](...)',
    '[规范](../../../AGENTS.md#规范)'
  ];
  await options.put('stories/story.template.md', placeholders.join('\n\n'));
  assert.deepEqual((await checkRequirements(options)).errors, []);

  await options.put('stories/story.template.md', '[平台故事](../../../requirements/US-XXX-*.md)\n\n[编码](50%.md)\n');
  const { errors } = await checkRequirements(options);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /^stories\/story\.template\.md: 链接目标不存在 → .*US-XXX-\*\.md$/);
  assert.match(errors[1], /^stories\/story\.template\.md: 链接目标的百分号编码无效.*50%\.md$/);
});

test('同编号辅助文档没有 frontmatter 且不参与故事统计', async t => {
  const options = await fixture(t);
  await options.put('stories/platform/ADMIN-US-001-evidence.md', '# 验收记录\n');
  await options.edit(FIRST, text => `${text}\n[验收记录](ADMIN-US-001-evidence.md)\n`);
  const result = await checkRequirements(options);
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.total, 2);
});

test('校验链接锚点时文件被替换仍读取已检查的文件', async t => {
  const options = await fixture(t);
  await options.put('linked.md', '# 原始标题\n');
  await options.edit('README.md', text => `${text}\n[链接](linked.md#原始标题)\n`);
  const file = path.join(options.requirements, 'linked.md');
  const originalStat = fs.stat;
  const originalOpen = fs.open;
  let replaced = false;
  const replaceAfterStat = async info => {
    if (replaced) return info;
    replaced = true;
    await rename(file, `${file}.checked`);
    await writeFile(file, '# 替换后的标题\n');
    return info;
  };
  t.mock.method(fs, 'stat', async target => {
    const info = await originalStat(target);
    return target === file ? replaceAfterStat(info) : info;
  });
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await originalOpen(...args);
    if (args[0] !== file) return handle;
    const handleStat = handle.stat.bind(handle);
    t.mock.method(handle, 'stat', async () => replaceAfterStat(await handleStat()));
    return handle;
  });
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();

  assert.deepEqual((await checkRequirements(options)).errors, []);
  assert.equal(replaced, true);
});

for (const member of productMembers) {
  test(`${member} 重新建立需求副本时阻断产品门禁`, async t => {
    const options = await fixture(t);
    const duplicate = path.join(options.productRoot, 'apps', member, 'requirements');
    await mkdir(duplicate, { recursive: true });
    await writeFile(path.join(duplicate, 'README.md'), '# 独立需求副本\n');
    const result = await checkRequirements(options);
    assert.ok(result.errors.some(error => error.includes(`apps/${member}/requirements: 产品`)));
  });
}

test('允许产品故事引用各应用代码和共享验收证据', async t => {
  const options = await fixture(t);
  for (const framework of ['angular', 'react', 'vue']) {
    const source = path.join(options.productRoot, 'apps', framework, 'src');
    await mkdir(source, { recursive: true });
    await writeFile(path.join(source, 'main.ts'), 'export {};\n');
    await options.edit('README.md', text => `${text}\n[${framework}](../apps/${framework}/src/main.ts)\n`);
  }
  assert.deepEqual((await checkRequirements(options)).errors, []);
});

for (const member of productMembers) {
  test(`${member} 仍留在产品根外时阻断目录验收`, async t => {
    const options = await fixture(t);
    const outside = path.join(options.productRoot, '../apps');
    await mkdir(outside, { recursive: true });
    await rename(path.join(options.productRoot, 'apps', member), path.join(outside, `rx-admin-template-${member}`));
    const result = await checkRequirements(options);
    assert.ok(result.errors.some(error => error.includes(`apps/${member}/project.json: 缺少产品成员`)));
  });
}

test('成员移动后保留 Nx 项目名', async t => {
  const options = await fixture(t);
  await writeFile(path.join(options.productRoot, 'apps/react/project.json'), JSON.stringify({ name: 'renamed-react' }));
  const result = await checkRequirements(options);
  assert.ok(result.errors.some(error => error.includes('Nx 项目名必须保留为 rx-admin-template-react')));
});

// 归档故事（`archive/<domain>/`，CONVENTIONS「经产品决策撤回的故事」）：移出在册统计之后仍要有据可查——有 frontmatter（编号与文件名一致、
// 字段齐全、状态仍是五态之一），归档说明引用 decisions.md 里真实存在的决策，且那条决策点名这条故事。
const ARCHIVED = 'archive/platform/ADMIN-US-003-withdrawn.md';
const ARCHIVE_NOTE = '> 归档。产品尚未上线，不再需要。见 [D-01](../../decisions.md#d-01撤回示例)。';
const DECISIONS = `# 决策

## D-01：撤回示例

产品负责人确认撤回。原方案见 [ADMIN-US-003](archive/platform/ADMIN-US-003-withdrawn.md)。
`;

/** 一条归档故事：frontmatter 同在册故事，标题下是归档说明。 */
const archivedStory = (id = 'ADMIN-US-003', note = ARCHIVE_NOTE) =>
  story(id, 'Done').replace('# 示例故事\n', `# 示例故事\n\n${note}\n`);

/** 写入归档故事与 decisions.md（`decisions` 为 null 时不写）。 */
async function archive(options, { file = ARCHIVED, text = archivedStory(), decisions = DECISIONS } = {}) {
  await options.put(file, text);
  if (decisions !== null) await options.put('decisions.md', decisions);
}

test('归档故事有齐全的 frontmatter、引用点名它的决策时通过，且不计入在册统计', async t => {
  const options = await fixture(t);
  await archive(options);
  const result = await checkRequirements(options);
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.total, 2);
});

const archiveMutations = [
  [
    '归档故事缺必填字段',
    { text: archivedStory().replace('title: 示例故事\n', '') },
    /archive\/platform\/ADMIN-US-003-withdrawn\.md: frontmatter 缺 title/
  ],
  [
    '归档故事发明新状态',
    { text: archivedStory().replace('status: Done', 'status: Withdrawn') },
    /ADMIN-US-003-withdrawn\.md: status "Withdrawn" 不在五态之内/
  ],
  [
    '归档故事的 epic 不存在',
    { text: archivedStory().replace('epic: ADMIN-EPIC-001', 'epic: ADMIN-EPIC-099') },
    /ADMIN-US-003-withdrawn\.md: epic "ADMIN-EPIC-099" 没有对应/
  ],
  [
    '归档故事的 id 与文件名不一致',
    { text: archivedStory('ADMIN-US-004') },
    /ADMIN-US-003-withdrawn\.md: 文件名与 归档 story ID ADMIN-US-004 不一致/
  ],
  [
    '归档故事丢了 frontmatter 又没有被链接',
    {
      text: '# 失去 frontmatter 的归档故事\n',
      decisions: DECISIONS.replace(/\[ADMIN-US-003\]\([^)]*\)/, 'ADMIN-US-003')
    },
    /archive\/platform\/ADMIN-US-003-withdrawn\.md: 文件名是故事编号/
  ],
  [
    '没有归档说明',
    { text: archivedStory().replace(`\n${ARCHIVE_NOTE}\n`, '') },
    /ADMIN-US-003-withdrawn\.md: 缺少归档说明/
  ],
  [
    '归档说明没有引用决策',
    { text: archivedStory('ADMIN-US-003', '> 归档。产品尚未上线，不再需要。') },
    /ADMIN-US-003-withdrawn\.md: 归档说明没有引用撤回依据的决策/
  ],
  [
    '引用的决策不存在',
    { text: archivedStory('ADMIN-US-003', '> 归档。见 [D-99](../../decisions.md)。') },
    /ADMIN-US-003-withdrawn\.md: 归档依据 D-99 在 decisions\.md 里不存在/
  ],
  [
    '决策没有点名被撤回的故事',
    { decisions: DECISIONS.replace(/原方案见 \[ADMIN-US-003\]\([^)]*\)。/, '原方案不再保留。') },
    /ADMIN-US-003-withdrawn\.md: 归档依据 D-01 的正文没有写到 ADMIN-US-003/
  ],
  ['缺少 decisions.md', { decisions: null }, /缺少必需文档 decisions\.md/]
];

for (const [name, change, expected] of archiveMutations) {
  test(`阻断${name}`, async t => {
    const options = await fixture(t);
    await archive(options, change);
    assert.match((await checkRequirements(options)).errors.join('\n'), expected);
  });
}

test('阻断同一个编号既在 stories/ 在册、又出现在 archive/：移入归档就不再在册', async t => {
  const options = await fixture(t);
  await archive(options, {
    file: 'archive/platform/ADMIN-US-001-copy.md',
    text: archivedStory('ADMIN-US-001'),
    decisions: DECISIONS.replace('ADMIN-US-003', 'ADMIN-US-001').replace('ADMIN-US-001-withdrawn', 'ADMIN-US-001-copy')
  });
  assert.match(
    (await checkRequirements(options)).errors.join('\n'),
    /archive\/platform\/ADMIN-US-001-copy\.md: ADMIN-US-001 在 stories\/ 里仍有在册故事/
  );
});

test('归档故事的 AC 与依赖不再校验：状态与 AC 不必对应，依赖的故事也可以已不在册', async t => {
  const options = await fixture(t);
  const text = archivedStory().replace('dependsOn: []', 'dependsOn: [ADMIN-US-251]').replace('| ✅ |', '| ⬜ |');
  await archive(options, { text });
  assert.deepEqual((await checkRequirements(options)).errors, []);
});
