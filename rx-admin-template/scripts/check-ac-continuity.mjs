/**
 * 旧 AC 连续性对照表与证据入口校验（ADMIN-US-269）。
 *
 * `requirements/ac-continuity.md` 每条已交付旧故事一张表：旧 AC、处置（保留 / 接替 / 作废）、去向、理由或说明、证据入口。
 * - 去向写成 `ADMIN-US-232 AC#5「关键短语」`，可多条（以「；」分隔）；关键短语至少 6 个字，必须仍出现在那条新 AC 的表格行里。
 * - 证据入口是行内代码，三种写法：`case:<文件>::<用例标题>`（浏览器层与单测的具体用例）、`file:<文件>`（测试文件或演练脚本）、
 *   `nx:<项目>:<目标>`（Nx 目标）。产品自己的文件写相对产品根的路径，平台包的写 `@aiao/<包名>/<包内路径>`。只被接替一部分的保留行用
 *   「保留：」「接替：」分两组登记。
 *
 * 校验：旧故事的 AC 行与表行一一对应；处置合法；去向的故事与 AC 编号存在、关键短语在那一行；保留的行与去向故事尚未 Done 的
 * 接替行证据入口非空，登记的文件存在、用例标题是文件里真正声明的用例且不会被跳过或独占（判法见协作包的 `declaredCases()`）、Nx 目标
 * 存在；只被接替一部分的保留行，接替故事 Done 之后两组证据都要有。报错逐条带故事编号与 AC 编号。
 *
 * 平台包的用例不在产品里：它们的标题、会不会运行与 Nx 目标取自随协作包交付的清单（`@aiao/rx-collaboration/testing/cases.json`，打包时
 * 从源码生成）。换包之后哪条用例改名、删掉或停用了，引用它的行就报错；清单里没有的一律算不存在。
 */
import { declaredCases } from '@aiao/rx-collaboration/testing/source';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFrontmatter } from './requirements-consistency.mjs';

/** 已交付的 30 条旧故事（D-23：保持 Done 留档，逐行登记去向）。 */
export const LEGACY_STORIES = [
  ...[1, 2, 3, 4, 101, 102].map(n => `ADMIN-US-${String(n).padStart(3, '0')}`),
  ...Array.from({ length: 24 }, (_, index) => `ADMIN-US-${201 + index}`)
];
/** 合法的处置。 */
export const DISPOSITIONS = ['保留', '接替', '作废'];
/** 关键短语的最少字数。 */
const MIN_PHRASE = 6;
/** 平台包的文件：包名与包内路径。 */
const PACKAGE_FILE = /^(@[^/]+\/[^/]+)\/(.+)$/;

async function markdownFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(entry => {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) return markdownFiles(file);
      return entry.name.endsWith('.md') && !entry.name.endsWith('.template.md') ? [file] : [];
    })
  );
  return nested.flat();
}

function cellsOf(row) {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map(cell => cell.trim());
}

/** 故事的 AC 表：编号 → 整行原文。 */
function acRows(text) {
  const body = text.split(/^## 验收标准[ \t]*$/m)[1]?.split(/^## /m)[0] ?? '';
  const rows = new Map();
  for (const line of body.split('\n')) {
    const match = /^\|\s*(\d+)\s*\|/.exec(line.trim());
    if (match) rows.set(Number(match[1]), line.trim());
  }
  return rows;
}

/** 全部故事：编号 → 状态与 AC 行。 */
async function loadStories(requirementsRoot) {
  const stories = new Map();
  for (const file of await markdownFiles(path.join(requirementsRoot, 'stories'))) {
    const text = await readFile(file, 'utf8');
    const fm = parseFrontmatter(text);
    if (fm?.id) stories.set(fm.id, { status: fm.status, acs: acRows(text) });
  }
  return stories;
}

/** 对照表：故事编号 → 表行（旧 AC 编号、处置、去向、说明、证据入口）。 */
function parseTable(text) {
  const sections = new Map();
  let current;
  for (const line of text.split('\n')) {
    const heading = /^## (ADMIN-US-\d{3})\b/.exec(line);
    if (heading) {
      current = heading[1];
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (/^## /.test(line)) current = undefined;
    if (!current || !/^\|\s*\d+\s*\|/.test(line.trim())) continue;
    const [ac, disposition = '', destination = '', note = '', evidence = ''] = cellsOf(line);
    sections.get(current).push({ ac: Number(ac), disposition, destination, note, evidence });
  }
  return sections;
}

/** 去向单元格里的每一条：故事、AC 编号与关键短语。 */
function destinationsOf(cell) {
  return [...cell.matchAll(/(ADMIN-US-\d{3}) AC#(\d+)「([^」]*)」/g)].map(([, story, ac, phrase]) => ({
    story,
    ac: Number(ac),
    phrase
  }));
}

/** 证据入口单元格：按「保留：」「接替：」分组，没有分组标记时整格归 `fallback` 组。 */
function evidenceOf(cell, fallback) {
  const groups = { 保留: [], 接替: [] };
  let group = fallback;
  for (const token of cell.split(/(保留：|接替：|`[^`]+`)/).filter(Boolean)) {
    if (token === '保留：' || token === '接替：') group = token.slice(0, 2);
    else if (token.startsWith('`')) groups[group].push(token.slice(1, -1));
  }
  return groups;
}

/** 全部 Nx 项目：名称 → 目标名集合。产品自己的读 `project.json`，平台包的取随协作包交付的清单。 */
async function loadProjects(productRoot, packageCases) {
  const projects = new Map(Object.values(packageCases).map(({ project, targets }) => [project, new Set(targets)]));
  const candidates = [path.join(productRoot, 'project.json')];
  for (const folder of ['apps', 'packages']) {
    const entries = await readdir(path.join(productRoot, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries)
      if (entry.isDirectory()) candidates.push(path.join(productRoot, folder, entry.name, 'project.json'));
  }
  for (const file of candidates) {
    const project = await readFile(file, 'utf8').then(JSON.parse, () => undefined);
    if (project?.name) projects.set(project.name, new Set(Object.keys(project.targets ?? {})));
  }
  return projects;
}

/** 一个文件里声明的用例；文件不存在时为 undefined。平台包的文件只看清单。 */
async function casesOf(file, { productRoot, packageCases, cases }) {
  const [, name, inside] = PACKAGE_FILE.exec(file) ?? [];
  if (name) return packageCases[name]?.files[inside];
  if (!cases.has(file)) {
    const text = await readFile(path.join(productRoot, file), 'utf8').catch(() => undefined);
    cases.set(file, text === undefined ? undefined : declaredCases(file, text));
  }
  return cases.get(file);
}

/** 校验一个 `case:` 或 `file:` 入口，返回问题描述（没有问题时为 undefined）；`file:` 没有标题。 */
async function fileProblem(kind, target, context) {
  const [file, title] = target.split('::');
  if (path.posix.normalize(file).startsWith('../'))
    return `证据入口离开了产品根：${file}（平台包的写成 @aiao/<包名>/<包内路径>）`;
  const declared = await casesOf(file, context);
  if (declared === undefined) return `文件不存在：${file}`;
  if (kind === 'file') return undefined;
  if (!title) return `用例标题为空：${file}`;
  if (declared.excluded.includes(title)) return `用例被跳过或独占：${file} › ${title}`;
  return declared.cases.includes(title) ? undefined : `找不到用例：${file} › ${title}`;
}

/** 校验一个证据入口，返回问题描述（没有问题时为 undefined）。 */
async function evidenceProblem(entry, context) {
  const [, kind, target] = /^(case|file|nx):(.*)$/.exec(entry) ?? [];
  if (kind === undefined) return `证据入口写法无效：${entry}（应为 case: / file: / nx:）`;
  if (kind !== 'nx') return fileProblem(kind, target, context);
  const [project, name] = target.split(':');
  return context.projects.get(project)?.has(name) ? undefined : `Nx 目标不存在：${project}:${name}`;
}

/** 校验一行的去向，返回去向故事是否全部 Done。 */
function checkDestinations(label, row, destinations, stories, errors) {
  for (const { story, ac, phrase } of destinations) {
    const target = stories.get(story);
    if (!target) {
      errors.push(`${label}: 去向故事不存在：${story}`);
      continue;
    }
    const line = target.acs.get(ac);
    if (!line) {
      errors.push(`${label}: 去向 ${story} AC#${ac} 不存在`);
      continue;
    }
    if ([...phrase].length < MIN_PHRASE)
      errors.push(`${label}: 去向 ${story} AC#${ac} 的关键短语至少 ${MIN_PHRASE} 个字：「${phrase}」`);
    else if (!line.includes(phrase)) errors.push(`${label}: 去向 ${story} AC#${ac} 那一行找不到关键短语「${phrase}」`);
  }
  return destinations.every(({ story }) => stories.get(story)?.status === 'Done');
}

async function checkEvidence(label, entries, context, errors) {
  for (const entry of entries) {
    const problem = await evidenceProblem(entry, context);
    if (problem) errors.push(`${label}: ${problem}`);
  }
}

/** 校验一行对照表。 */
async function checkRow(story, row, stories, context, errors) {
  const label = `${story} AC#${row.ac}`;
  if (!DISPOSITIONS.includes(row.disposition)) {
    errors.push(`${label}: 处置必须是保留、接替、作废之一，实际为「${row.disposition}」`);
    return;
  }
  const destinations = destinationsOf(row.destination);
  const settled = checkDestinations(label, row, destinations, stories, errors);
  const groups = evidenceOf(row.evidence, row.disposition === '接替' ? '接替' : '保留');
  if (row.disposition === '作废') {
    if (!row.note || row.note === '—') errors.push(`${label}: 作废必须写明理由`);
    return;
  }
  if (row.disposition === '接替') {
    if (!destinations.length) errors.push(`${label}: 接替必须写明新故事、AC 编号与关键短语`);
    // 接替故事尚未 Done：旧用例继续承载
    if (!settled && !groups.接替.length && !groups.保留.length)
      errors.push(`${label}: 接替故事尚未 Done，缺少证据入口`);
    await checkEvidence(label, [...groups.保留, ...groups.接替], context, errors);
    return;
  }
  if (!groups.保留.length) errors.push(`${label}: 缺少保留部分的证据入口`);
  if (destinations.length && settled && !groups.接替.length)
    errors.push(`${label}: 接替部分的故事已 Done，缺少接替部分的证据入口`);
  await checkEvidence(label, [...groups.保留, ...groups.接替], context, errors);
}

const DISPOSITION_SUMMARY = /保留 (\d+) 行、其中 (\d+) 行部分接替，接替 (\d+) 行，作废 (\d+) 行/;

/**
 * 验收台账（`verification-report.md`）里转述的处置计数必须与对照表一致：台账没有自己的数字，只从对照表派生。
 * 台账文件不存在时不判（夹具与新产品），存在却没有这句时报错，免得改写措辞让比对悄悄失效。
 */
async function checkReportSummary(requirementsRoot, sections, errors) {
  const report = await readFile(path.join(requirementsRoot, 'verification-report.md'), 'utf8').catch(() => null);
  if (report === null) return;
  const rows = [...sections.values()].flat();
  const kept = rows.filter(row => row.disposition === '保留');
  const expected = [
    kept.length,
    kept.filter(row => destinationsOf(row.destination).length).length,
    rows.filter(row => row.disposition === '接替').length,
    rows.filter(row => row.disposition === '作废').length
  ];
  const text = ([a, b, c, d]) => `保留 ${a} 行、其中 ${b} 行部分接替，接替 ${c} 行，作废 ${d} 行`;
  const found = DISPOSITION_SUMMARY.exec(report);
  if (!found) {
    errors.push(
      'verification-report.md: 缺少对照表的处置计数（「保留 N 行、其中 M 行部分接替，接替 X 行，作废 Y 行」）'
    );
    return;
  }
  const written = found.slice(1).map(Number);
  if (written.some((value, index) => value !== expected[index]))
    errors.push(`verification-report.md: 对照表的处置计数写「${text(written)}」，应为「${text(expected)}」`);
}

/** 随协作包交付的平台包用例清单；没装协作包、包里没有清单时在这里报错。 */
async function shippedCases() {
  const { default: list } = await import('@aiao/rx-collaboration/testing/cases.json', { with: { type: 'json' } });
  return list;
}

/**
 * 校验对照表。
 *
 * @param {object} [options]
 * @param {string} [options.productRoot]
 * @param {Record<string, { project: string, targets: string[], files: Record<string, { cases: string[], excluded: string[] }> }>} [options.packageCases]
 *   平台包的用例清单，按包名；默认取装着的协作包带的那一份
 * @returns {Promise<{ errors: string[], rows: number }>}
 */
export async function checkAcContinuity({ productRoot = path.resolve(import.meta.dirname, '..'), packageCases } = {}) {
  const requirementsRoot = path.join(productRoot, 'requirements');
  const errors = [];
  const stories = await loadStories(requirementsRoot);
  const text = await readFile(path.join(requirementsRoot, 'ac-continuity.md'), 'utf8').catch(() => null);
  if (text === null) return { errors: ['缺少 requirements/ac-continuity.md'], rows: 0 };
  const sections = parseTable(text);
  const listed = packageCases ?? (await shippedCases());
  const projects = await loadProjects(productRoot, listed);
  const context = { productRoot, packageCases: listed, projects, cases: new Map() };
  let rows = 0;
  for (const story of sections.keys())
    if (!LEGACY_STORIES.includes(story)) errors.push(`${story}: 不是已交付的旧故事，不应出现在对照表`);
  for (const story of LEGACY_STORIES) {
    const legacy = stories.get(story);
    if (!legacy) {
      errors.push(`${story}: 旧故事不存在`);
      continue;
    }
    const table = sections.get(story) ?? [];
    for (const ac of legacy.acs.keys()) {
      const matches = table.filter(row => row.ac === ac);
      if (!matches.length) errors.push(`${story} AC#${ac}: 对照表缺少这一行`);
      if (matches.length > 1) errors.push(`${story} AC#${ac}: 对照表有 ${matches.length} 行，应恰好一行`);
    }
    for (const row of table) {
      if (!legacy.acs.has(row.ac)) errors.push(`${story} AC#${row.ac}: 旧故事没有这条 AC`);
      else await checkRow(story, row, stories, context, errors);
      rows += 1;
    }
  }
  await checkReportSummary(requirementsRoot, sections, errors);
  return { errors, rows };
}

async function main() {
  const { errors, rows } = await checkAcContinuity();
  if (errors.length) {
    process.stderr.write(`${errors.map(error => `❌ ${error}`).join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`✅ 旧 AC 连续性对照表通过（${rows} 行）\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
