import { access, open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import registeredStories from '../requirements/external/rx-platform-stories.json' with { type: 'json' };
import {
  acIdsOf,
  checkFrontmatter,
  countStatuses,
  headingSlug,
  linksIn,
  maskCode,
  parseFrontmatter,
  STATUS_EMOJI,
  SUMMARY_ROWS,
  unpinnedProblem
} from './requirements-consistency.mjs';
import registeredEvidence from './requirements-evidence-baseline.json' with { type: 'json' };
import { evidenceProblems } from './requirements-evidence.mjs';

const STORY_ID = /^ADMIN-US-\d{3}$/;
const EPIC_ID = /^ADMIN-EPIC-\d{3}$/;
/**
 * 产品成员：三端应用、用户端（ADMIN-US-283，Angular 一端，不是管理端的第四个实现）与三端全栈用例项目（ADMIN-US-225，入口在协作包的
 * e2e/）。三端应用的既有用例已随 ADMIN-US-267 步骤一搬进全栈基座（`apps/fullstack-e2e/e2e/app/`），不再有单独的应用用例项目；
 * 用户端的用例同在全栈基座（`apps/fullstack-e2e/e2e/storefront/`）。
 */
const PRODUCT_MEMBERS = ['angular', 'react', 'vue', 'storefront', 'fullstack-e2e'];

async function markdownFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const groups = await Promise.all(entries.map(entry => markdownEntry(path.join(dir, entry.name), entry)));
  return groups.flat().sort();
}

function markdownEntry(file, entry) {
  if (entry.isDirectory()) return markdownFiles(file);
  return entry.name.endsWith('.md') ? [file] : [];
}

function unquote(value) {
  if (value.startsWith('"')) return JSON.parse(value);
  if (value.startsWith("'")) {
    if (!value.endsWith("'")) throw new Error('单引号未闭合');
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value.trim();
}

function readArray(doc, key, errors) {
  const raw = doc.fm[key];
  if (raw === undefined && key !== 'tags') return [];
  if (!/^\[[\s\S]*\]$/.test(raw ?? '')) {
    errors.push(`${doc.rel}: ${key} 必须是字符串数组`);
    return [];
  }
  let values;
  try {
    values = (raw.slice(1, -1).match(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,]+/g) ?? []).map(value =>
      unquote(value.trim())
    );
  } catch {
    errors.push(`${doc.rel}: ${key} 的 YAML 数组无效`);
    return [];
  }
  if (values.some(value => !value || /^(?:true|false|null|\d+)$/.test(value)))
    errors.push(`${doc.rel}: ${key} 必须是非空字符串数组`);
  if (new Set(values).size !== values.length) errors.push(`${doc.rel}: ${key} 存在重复项`);
  return values;
}

function parseDocument(doc, errors) {
  try {
    const raw = parseFrontmatter(doc.text);
    const arrays = ['tags', 'dependsOn', 'capabilities', 'candidate_acs', 'inherited_acs'];
    const fm =
      raw &&
      Object.fromEntries(
        Object.entries(raw).map(([key, value]) => [key, arrays.includes(key) ? value : unquote(value)])
      );
    if (!fm) errors.push(`${doc.rel}: 无效的 YAML frontmatter`);
    const keys = [...(doc.text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '').matchAll(/^([\w-]+):/gm)].map(
      match => match[1]
    );
    for (const key of keys) {
      if (keys.indexOf(key) !== keys.lastIndexOf(key)) errors.push(`${doc.rel}: 重复 YAML 字段 ${key}`);
    }
    return { ...doc, fm: fm ?? {} };
  } catch (error) {
    errors.push(`${doc.rel}: 无效的 YAML frontmatter：${error.message}`);
    return { ...doc, fm: {} };
  }
}

function collectDocuments(documents, folder, errors) {
  const declared = new Set(
    documents.flatMap(owner =>
      [...owner.text.matchAll(/\[ADMIN-US-\d{3}\b[^\]]*\]\(([^)\s]+)\)/g)].map(match =>
        path.resolve(path.dirname(owner.file), match[1].split('#')[0])
      )
    )
  );
  const inFolder = documents.filter(doc => doc.rel.startsWith(`${folder}/`));
  const collected = inFolder.filter(
    doc =>
      doc.text.startsWith('---') ||
      declared.has(doc.file) ||
      /^# 用户故事[：:]/m.test(doc.text) ||
      /^ADMIN-EPIC-\d{3}\.md$/.test(path.basename(doc.file))
  );
  checkUntracked(
    inFolder.filter(doc => !collected.includes(doc)),
    linkedFiles(documents),
    errors
  );
  return collected.map(doc => parseDocument(doc, errors));
}

/**
 * 没被收集的文件里，文件名是故事编号、又没有任何文档链接它的：多半是丢了 frontmatter 又被移出索引的故事，
 * 不能无声地退出追踪。同编号的辅助文档（如验收记录）由所属故事链接，不受影响。
 */
function checkUntracked(skipped, linked, errors) {
  for (const doc of skipped) {
    if (/^ADMIN-US-\d{3}-/.test(path.basename(doc.file)) && !linked.has(doc.file))
      errors.push(
        `${doc.rel}: 文件名是故事编号，却既没有 YAML frontmatter 也没有被任何文档链接（故事补回 frontmatter，辅助文档从所属故事链接它）`
      );
  }
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function checkIdentity(documents, kind, pattern, errors) {
  const ids = new Set();
  for (const doc of documents) {
    const id = doc.fm.id;
    if (!pattern.test(id)) errors.push(`${doc.rel}: ${kind} id 格式无效`);
    if (ids.has(id)) errors.push(`${doc.rel}: 重复 ${kind} ID ${id}`);
    ids.add(id);
    const filename = path.basename(doc.file, '.md');
    const matches = kind === 'epic' ? filename === id : filename.startsWith(`${id}-`);
    if (!matches) errors.push(`${doc.rel}: 文件名与 ${kind} ID ${id} 不一致`);
  }
}

function section(text, heading) {
  return text.split(new RegExp(`^## ${heading}[ \\t]*$`, 'm'))[1]?.split(/^## /m)[0] ?? '';
}

function cellsOf(row) {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map(cell => cell.trim());
}

/**
 * frontmatter `candidate_acs` 登记的候选 AC 编号（根 CONVENTIONS「候选阶段」）：不重复的正整数，且是本故事已有的 AC。
 * 格式不对时报错并按没有候选处理，免得一条写坏的登记把全部 AC 排除出关闭判定。
 */
function candidateAcIds(story, ids, errors) {
  const raw = story.fm.candidate_acs;
  if (raw === undefined) return new Set();
  let values = null;
  try {
    values = JSON.parse(raw);
  } catch {
    // 落到下面的格式报错
  }
  if (
    !Array.isArray(values) ||
    values.some(id => !Number.isInteger(id) || id < 1) ||
    new Set(values).size !== values.length
  ) {
    errors.push(`${story.rel}: candidate_acs 必须是不重复的正整数数组`);
    return new Set();
  }
  const missing = values.filter(id => !ids.includes(id));
  if (missing.length) errors.push(`${story.rel}: candidate_acs 引用了不存在的 AC ${missing.join(' / ')}`);
  return new Set(values);
}

/**
 * AC 表的编号、列数与状态符号，以及状态与故事状态的对应。
 *
 * 候选 AC 保留未验状态、不参与当前关闭：不计入 Done 的「必须全部 ✅」与 In Review 的「全绿」判定，也不计入状态总览的 AC 计数；
 * 候选 AC 不得先标 ✅（解锁时移除登记、转为当前承诺）。`In Review` / `Done` 至少要有一条当前承诺的 AC。
 */
function checkAcs(story, errors) {
  const ids = acIdsOf(story.text);
  if (!ids.length) errors.push(`${story.rel}: 缺少编号 AC`);
  if (ids.some((id, index) => id !== index + 1)) errors.push(`${story.rel}: AC 必须从 1 连续编号，不得重复`);
  const candidates = candidateAcIds(story, ids, errors);
  const lines = section(story.text, '验收标准')
    .split('\n')
    .map(line => line.trim());
  // 状态取每行最后一格：多出或少了一格时状态照样取得到，渲染出的表格却会把状态挤出状态列，所以列数要与表头逐行核对。
  const header = lines.find(line => /^\|\s*#\s*\|/.test(line));
  const width = header === undefined ? undefined : cellsOf(header).length;
  const statuses = [];
  const tally = { '✅': 0, '⚠️': 0, '⬜': 0 };
  for (const row of lines.filter(line => /^\|\s*\d+\s*\|/.test(line))) {
    const cells = cellsOf(row);
    if (width !== undefined && cells.length !== width)
      errors.push(`${story.rel}: AC#${cells[0]} 有 ${cells.length} 列，与表头的 ${width} 列不一致`);
    const status = cells.at(-1);
    if (!['⬜', '⚠️', '✅'].includes(status)) errors.push(`${story.rel}: AC#${cells[0]} 状态无效`);
    if (candidates.has(Number(cells[0]))) {
      if (status === '✅')
        errors.push(`${story.rel}: 候选 AC#${cells[0]} 不得标 ✅（解锁时移除 candidate_acs 登记，转为当前承诺）`);
      continue;
    }
    statuses.push(status);
    if (status in tally) tally[status] += 1;
    if (story.fm.status === 'Done' && status !== '✅')
      errors.push(`${story.rel}: Done 故事 AC#${cells[0]} 必须全部 ✅`);
  }
  if (['In Review', 'Done'].includes(story.fm.status) && !statuses.length && candidates.size)
    errors.push(`${story.rel}: ${story.fm.status} 故事的 AC 全部登记为候选，当前承诺为空`);
  story.acTally = tally;
  story.acsAllPassed = statuses.length > 0 && statuses.every(status => status === '✅');
}

function checkStory(story, errors) {
  if (!['High', 'Medium', 'Low'].includes(story.fm.priority))
    errors.push(`${story.rel}: priority 必须是 High / Medium / Low`);
  for (const key of ['created', 'updated']) {
    if (!validDate(story.fm[key])) errors.push(`${story.rel}: ${key} 必须是有效的 YYYY-MM-DD 日期`);
  }
  if (story.fm.updated < story.fm.created) errors.push(`${story.rel}: updated 不得早于 created`);
  readArray(story, 'tags', errors);
  story.dependencies = readArray(story, 'dependsOn', errors);
  story.capabilities = readArray(story, 'capabilities', errors);
  checkAcs(story, errors);
}

/**
 * 硬依赖的存在性与关闭顺序，以及 `In Review` 的正当理由。
 *
 * `In Review` 只有两种理由：自己还有未 ✅ 的 AC，或硬依赖尚未 `Done`。两种都没有时必须在实现 PR 内直接标
 * `Done`——等合并后另开 PR 补标的那一步没人做。依赖关闭后这条规则会接着要求被它挡住的故事一起关闭。
 */
function checkStoryDependencies(story, byId, errors) {
  let openDependencies = 0;
  for (const id of story.dependencies) {
    if (!STORY_ID.test(id) || !byId.has(id)) errors.push(`${story.rel}: dependsOn ${id} 不是存在的本应用故事`);
    if (!byId.has(id) || byId.get(id).fm.status === 'Done') continue;
    openDependencies++;
    if (story.fm.status === 'Done') errors.push(`${story.rel}: Done 故事的硬依赖 ${id} 尚未 Done`);
  }
  if (story.fm.status === 'In Review' && story.acsAllPassed && openDependencies === 0)
    errors.push(`${story.rel}: In Review 故事的 AC 已全部 ✅ 且硬依赖均已 Done，应在实现 PR 内直接标 Done`);
}

function checkDependencies(stories, errors) {
  const byId = new Map(stories.map(story => [story.fm.id, story]));
  for (const story of stories) checkStoryDependencies(story, byId, errors);
  const visited = new Set();
  const active = new Set();
  const visit = id => {
    if (active.has(id)) return errors.push(`dependsOn 存在依赖环：${[...active, id].join(' → ')}`);
    if (visited.has(id) || !byId.has(id)) return;
    active.add(id);
    for (const dependency of byId.get(id).dependencies) visit(dependency);
    active.delete(id);
    visited.add(id);
  };
  for (const id of byId.keys()) visit(id);
}

/** 引用的平台故事都在提交进来的清单里：平台故事在另一个仓库，旁边不一定有它的检出。 */
function checkCapabilities(stories, platformStories, errors) {
  const known = new Set(platformStories.map(({ id }) => `rx:${id}`));
  for (const story of stories)
    for (const id of story.capabilities.filter(item => !known.has(item)))
      errors.push(
        `${story.rel}: capabilities ${id} 不在平台故事清单里（requirements/external/rx-platform-stories.json）。写法是 rx:US-XXX；平台新加的故事先用 scripts/mirror-rx-platform-stories.mjs 重新生成清单`
      );
}

function linkedStoryIds(text) {
  return new Set([...text.matchAll(/\[(ADMIN-US-\d{3})\b[^\]]*\]\([^)]+\)/g)].map(match => match[1]));
}

/** `decisions.md` 里的决策：编号 → 正文（含标题行）。 */
function decisionBodies(text) {
  const bodies = new Map();
  for (const part of text.split(/^## /m)) {
    const id = /^(D-\d+)[：:\s]/.exec(part)?.[1];
    if (id) bodies.set(id, part);
  }
  return bodies;
}

/**
 * 归档故事（`archive/<domain>/`，CONVENTIONS「经产品决策撤回的故事」）。移出 `stories/` 之后它的 AC、依赖与排期覆盖不再校验，也不计入
 * 状态统计，所以撤回本身必须有据可查，否则任何故事删掉索引行、挪进 `archive/` 就能无声退出追踪：
 * 编号在 `stories/` 里不再在册；标题下的归档说明（含「归档」的引用块）引用 `decisions.md` 里真实存在的决策，
 * 且被引用的决策里至少有一条点名这条故事。frontmatter 的基本项（编号与文件名、必填字段、五态、epic）另由调用方按在册故事的口径校验。
 */
function checkArchived(archived, stories, decisionsText, errors) {
  const registered = new Set(stories.map(story => story.fm.id));
  const decisions = decisionBodies(decisionsText);
  for (const story of archived) {
    const id = story.fm.id;
    if (registered.has(id))
      errors.push(`${story.rel}: ${id} 在 stories/ 里仍有在册故事，移入 archive/ 就不再在册（同一个编号只能在一处）`);
    const note = /^>.*归档.*$/m.exec(story.text)?.[0];
    if (note === undefined) {
      errors.push(`${story.rel}: 缺少归档说明（标题下的引用块里写明「归档」与撤回依据的决策 D-XX）`);
      continue;
    }
    const cited = [...new Set(note.match(/\bD-\d+\b/g))];
    if (!cited.length) {
      errors.push(`${story.rel}: 归档说明没有引用撤回依据的决策（D-XX）`);
      continue;
    }
    const unknown = cited.filter(decision => !decisions.has(decision));
    for (const decision of unknown) errors.push(`${story.rel}: 归档依据 ${decision} 在 decisions.md 里不存在`);
    if (!unknown.length && !cited.some(decision => decisions.get(decision).includes(id)))
      errors.push(`${story.rel}: 归档依据 ${cited.join('、')} 的正文没有写到 ${id}（决策里要点名被撤回的故事）`);
  }
}

function checkEpic(epic, stories, errors) {
  for (const key of ['id', 'status', 'startDate', 'targetDate', 'owner']) {
    if (!epic.fm[key]) errors.push(`${epic.rel}: epic 缺少必填字段 ${key}`);
  }
  for (const key of ['startDate', 'targetDate']) {
    if (epic.fm[key] !== 'TBD' && !validDate(epic.fm[key])) errors.push(`${epic.rel}: ${key} 必须是有效日期或 TBD`);
  }
  const byId = new Map(stories.map(story => [story.fm.id, story]));
  const owned = stories.filter(story => story.fm.epic === epic.fm.id);
  const listed = linkedStoryIds(section(epic.text, '故事'));
  for (const story of owned) {
    if (!listed.has(story.fm.id)) errors.push(`${epic.rel}: 故事清单缺少 ${story.fm.id}`);
  }
  for (const id of listed) {
    if (!byId.has(id) || byId.get(id).fm.epic !== epic.fm.id) errors.push(`${epic.rel}: 故事清单 ${id} 不属于本 epic`);
  }
  if (!['Backlog', 'In Progress', 'Done'].includes(epic.fm.status)) errors.push(`${epic.rel}: epic status 无效`);
  if (epic.fm.status === 'Done' && owned.some(story => story.fm.status !== 'Done'))
    errors.push(`${epic.rel}: epic Done 仍有未关闭故事`);
  // Blocked 不算已开始：史诗开工前就被平台缺口或技术验证挡住的故事，也要在状态总览里看得见。
  if (epic.fm.status === 'Backlog' && owned.some(story => !['Backlog', 'Blocked'].includes(story.fm.status)))
    errors.push(`${epic.rel}: epic Backlog 仍有已开始故事`);
}

function checkOverview(text, stories, counts, errors) {
  for (const [label, key] of SUMMARY_ROWS) {
    const row = text.split('\n').find(line => line.split('|')[1]?.trim() === label);
    const count = row?.split('|')[2]?.trim();
    if (count !== String(counts[key])) errors.push(`status-overview.md: ${label} 写 ${count}，应为 ${counts[key]}`);
  }
  for (const [heading, status] of [
    ['进行中', 'In Progress'],
    ['待评审', 'In Review']
  ]) {
    const actual = new RegExp(`^## ${heading}（(\\d+) 条）`, 'm').exec(text)?.[1];
    if (actual !== String(counts[status])) errors.push(`status-overview.md: ${heading}标题条数应为 ${counts[status]}`);
  }
  const indexed = new Map(
    [...text.matchAll(/^\s*- (✅|🚧|👀|⬜|🚫) \[(ADMIN-US-\d{3})\b/gm)].map(match => [match[2], match[1]])
  );
  for (const story of stories) {
    if (indexed.get(story.fm.id) !== STATUS_EMOJI[story.fm.status])
      errors.push(`status-overview.md: ${story.fm.id} 状态索引应为 ${STATUS_EMOJI[story.fm.status]}`);
  }
  for (const id of indexed.keys()) {
    if (!stories.some(story => story.fm.id === id)) errors.push(`status-overview.md: 索引引用不存在的 ${id}`);
  }
  checkInFlightEntries(text, stories, errors);
}

/** 形如 `（✅ 3 / ⚠️ 1 / ⬜ 0）`：当前承诺 AC 的计数，候选不计。 */
function tallyText(tally) {
  return `（✅ ${tally['✅']} / ⚠️ ${tally['⚠️']} / ⬜ ${tally['⬜']}）`;
}

/**
 * 「进行中」「待评审」两节逐条列出对应状态的故事，每条带从故事派生的 AC 计数。
 *
 * 人工摘要只写还缺的证据与阻塞项；计数由门禁比对，摘要里的数字不会再和故事各说各话。
 */
function checkInFlightEntries(text, stories, errors) {
  const byId = new Map(stories.map(story => [story.fm.id, story]));
  for (const [heading, status] of [
    ['进行中', 'In Progress'],
    ['待评审', 'In Review']
  ]) {
    const body = text.split(new RegExp(`^## ${heading}（\\d+ 条）.*$`, 'm'))[1]?.split(/^## /m)[0] ?? '';
    const entries = new Map([...body.matchAll(/^- \[(ADMIN-US-\d{3})\b.*$/gm)].map(match => [match[1], match[0]]));
    for (const story of stories) {
      if (story.fm.status === status && !entries.has(story.fm.id))
        errors.push(`status-overview.md: ${heading}缺少 ${story.fm.id}`);
    }
    for (const [id, line] of entries) {
      const story = byId.get(id);
      if (story?.fm.status !== status) {
        errors.push(`status-overview.md: ${id} 不是 ${status}，不应列在${heading}`);
        continue;
      }
      const expected = tallyText(story.acTally);
      const written = /（✅ \d+ \/ ⚠️ \d+ \/ ⬜ \d+）/.exec(line)?.[0];
      if (written !== expected)
        errors.push(
          `status-overview.md: ${id} 的 AC 计数${written ? `写${written}` : '缺失'}，应为${expected}（只计当前承诺的 AC，候选不计）`
        );
    }
  }
}

function headings(text) {
  const slugs = new Set();
  const visible = maskCode(text).split('\n');
  const lines = text.split('\n').filter((_line, index) => /^#{1,6}\s/.test(visible[index]));
  for (const line of lines) {
    const match = /^#{1,6}\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    const base = headingSlug(match[1]);
    let slug = base;
    let duplicate = 0;
    while (slugs.has(slug)) slug = `${base}-${++duplicate}`;
    slugs.add(slug);
  }
  return slugs;
}

/** 文档里（代码之外）的全部链接目标，原样未解码。 */
const linkTargets = doc => linksIn(doc.text).map(({ target }) => target);

const EXTERNAL_LINK = /^(?:[a-z][\w+.-]*:|\/\/)/i;

/** decodeURI 遇到非法百分号序列（如 `50%.md`）会抛 URIError；这里返回 null，由调用方按无效链接处理。 */
function decodeLink(raw) {
  try {
    return decodeURI(raw);
  } catch {
    return null;
  }
}

/** 全部文档的本地链接指向的文件（绝对路径）；编码无效的链接由 checkLink 报错，不计入。 */
function linkedFiles(documents) {
  return new Set(
    documents.flatMap(doc =>
      linkTargets(doc)
        .filter(raw => !EXTERNAL_LINK.test(raw))
        .map(decodeLink)
        .filter(target => target !== null)
        .map(target => path.resolve(path.dirname(doc.file), target.split('#')[0]))
    )
  );
}

async function checkLink(doc, raw, errors) {
  if (EXTERNAL_LINK.test(raw)) return;
  const decoded = decodeLink(raw);
  if (decoded === null) {
    errors.push(`${doc.rel}: 链接目标的百分号编码无效（字面 % 须写成 %25）→ ${raw}`);
    return;
  }
  const [target, anchor] = decoded.split('#');
  const file = target ? path.resolve(path.dirname(doc.file), target) : doc.file;
  let handle;
  try {
    handle = await open(file, 'r');
  } catch {
    errors.push(`${doc.rel}: 链接目标不存在 → ${raw}`);
    return;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || !anchor || !file.endsWith('.md')) return;
    if (!headings(await handle.readFile('utf8')).has(anchor)) errors.push(`${doc.rel}: 标题锚点不存在 → ${raw}`);
  } finally {
    await handle.close();
  }
}

async function checkLinks(documents, errors) {
  for (const doc of documents) {
    for (const target of linkTargets(doc)) await checkLink(doc, target, errors);
  }
}

/** 离开产品目录的本地链接；编码无效的说不出指向哪里，也算。 */
function leavesProduct(doc, raw, productRoot) {
  if (EXTERNAL_LINK.test(raw)) return false;
  const target = decodeLink(raw);
  if (target === null) return true;
  return path.relative(productRoot, path.resolve(path.dirname(doc.file), target.split('#')[0])).startsWith('..');
}

/** 模板文件里的相对链接是占位，离开产品目录的除外：独立安装检查拒绝指不到文件的，同 {@link checkAddresses} 一样要先在这里红。 */
async function checkTemplateLinks(templates, productRoot, errors) {
  for (const doc of templates) {
    const outside = linkTargets(doc).filter(raw => leavesProduct(doc, raw, productRoot));
    for (const target of outside) await checkLink(doc, target, errors);
  }
}

/**
 * 指向 aiao 仓库的地址要写提交号，模板文件也一样。模板还在 aiao 仓库里时，独立安装检查（`standalone-check`）同样拒绝这种地址，但只改需求
 * 文档的 PR 不跑它：这里不查，红的就是之后不相干的 PR。需求之外的文档改了会选中它，不在这里查。
 */
function checkAddresses(markdown, errors) {
  for (const doc of markdown) {
    const problems = linkTargets(doc).map(unpinnedProblem).filter(Boolean);
    errors.push(...problems.map(problem => `${doc.rel}: ${problem}`));
  }
}

async function checkProductBoundary(productRoot, errors) {
  for (const member of PRODUCT_MEMBERS) {
    const memberRoot = path.join(productRoot, 'apps', member);
    const relative = `apps/${member}`;
    const projectFile = path.join(memberRoot, 'project.json');
    let project;
    try {
      project = JSON.parse(await readFile(projectFile, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      errors.push(`${relative}/project.json: 缺少产品成员，应用与 E2E 必须位于产品根 apps/ 下`);
      continue;
    }
    const expectedName = `rx-admin-template-${member}`;
    if (project.name !== expectedName) errors.push(`${relative}/project.json: Nx 项目名必须保留为 ${expectedName}`);
    const duplicate = await access(path.join(memberRoot, 'requirements')).then(
      () => true,
      error => {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    );
    if (duplicate) errors.push(`${relative}/requirements: 产品需求必须统一存放在产品根的 requirements/`);
  }
}

/** 只读校验产品需求，平台故事只校验能力引用，不继承其状态。 */
export async function checkRequirements({
  productRoot = path.resolve(import.meta.dirname, '..'),
  platformStories = registeredStories,
  evidenceBaseline = registeredEvidence
} = {}) {
  const errors = [];
  await checkProductBoundary(productRoot, errors);
  const requirementsRoot = path.join(productRoot, 'requirements');
  const files = await markdownFiles(requirementsRoot);
  const markdown = await Promise.all(
    files.map(async file => ({ file, rel: path.relative(requirementsRoot, file), text: await readFile(file, 'utf8') }))
  );
  // 模板文件里的编号与产品目录里的相对链接是占位，只核对写死的地址与离开产品目录的链接
  const isTemplate = ({ file }) => file.endsWith('.template.md');
  const documents = markdown.filter(doc => !isTemplate(doc));
  const stories = collectDocuments(documents, 'stories', errors);
  const epics = collectDocuments(documents, 'epics', errors);
  const archived = collectDocuments(documents, 'archive', errors);
  checkIdentity(stories, 'story', STORY_ID, errors);
  checkIdentity(epics, 'epic', EPIC_ID, errors);
  checkIdentity(archived, '归档 story', STORY_ID, errors);
  const epicIds = new Set(epics.map(epic => epic.fm.id));
  errors.push(...checkFrontmatter(stories, epicIds), ...checkFrontmatter(archived, epicIds));
  for (const story of stories) checkStory(story, errors);
  const evidence = stories.map(({ fm, rel, text }) => ({ id: fm.id, rel, text: maskCode(text) }));
  errors.push(...evidenceProblems(evidence, evidenceBaseline));
  checkDependencies(stories, errors);
  checkCapabilities(stories, platformStories, errors);
  for (const epic of epics) checkEpic(epic, stories, errors);
  const counts = countStatuses(stories);
  const documentText = name => {
    const doc = documents.find(item => item.rel === name);
    if (!doc) errors.push(`缺少必需文档 ${name}`);
    return doc?.text ?? '';
  };
  const readme = /\[(\d+)\/(\d+) 已交付\]/.exec(documentText('README.md'));
  if (!readme || Number(readme[1]) !== counts.Done || Number(readme[2]) !== counts.total)
    errors.push(`README.md: 已交付应为 [${counts.Done}/${counts.total} 已交付]`);
  checkOverview(documentText('status-overview.md'), stories, counts, errors);
  const roadmap = documentText('roadmap.md');
  for (const story of stories) {
    if (story.fm.status !== 'Done' && !roadmap.includes(story.fm.id))
      errors.push(`roadmap.md: 未覆盖未关闭故事 ${story.fm.id}`);
  }
  if (archived.length) {
    const decisions = documentText('decisions.md');
    if (documents.some(doc => doc.rel === 'decisions.md')) checkArchived(archived, stories, decisions, errors);
  }
  await checkLinks(documents, errors);
  await checkTemplateLinks(markdown.filter(isTemplate), productRoot, errors);
  checkAddresses(markdown, errors);
  return { errors, counts };
}

async function main() {
  const { errors, counts } = await checkRequirements();
  if (errors.length) {
    process.stderr.write(`${errors.map(error => `❌ ${error}`).join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`✅ Admin product requirements passed（${counts.Done}/${counts.total} 已交付）\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
