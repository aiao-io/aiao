/**
 * 需求文档的通用解析与核对：frontmatter、五态、代码抹除、链接、标题锚点与 AC 编号（`check-requirements.mjs` 与 `check-ac-continuity.mjs` 用）。
 *
 * 抄自 aiao 仓库的 `scripts/audit/requirements-consistency.mjs`，只留模板用到的函数，模板搬走之后各自维护。认链接的那几个是模板自己的，
 * 搬走之前的独立安装检查（`standalone/links.mjs`）也用。验收证据区的规则另在 `requirements-evidence.mjs`。
 */

/** story 五态与派生视图里对应的状态符号。 */
export const STATUS_EMOJI = {
  Done: '✅',
  'In Progress': '🚧',
  'In Review': '👀',
  Backlog: '⬜',
  Blocked: '🚫'
};

/** 状态汇总表每一行的首列原文，顺序即表格顺序。 */
export const SUMMARY_ROWS = [
  ['✅ Done', 'Done'],
  ['🚧 In Progress', 'In Progress'],
  ['👀 In Review', 'In Review'],
  ['📝 Backlog', 'Backlog'],
  ['🚫 Blocked', 'Blocked'],
  ['**合计**', 'total']
];

const REQUIRED_FRONTMATTER = ['id', 'title', 'status', 'priority', 'epic', 'created', 'updated', 'tags'];

/** frontmatter `admission` 的唯一取值：故事留在立项池，等产品负责人准入。已准入的故事不写这个字段。 */
const ADMISSION_PENDING = 'pending';

/**
 * 解析文件头部的 YAML frontmatter。只认需求文档用到的扁平 `key: value` 与 `key: [a, b]`（含被 prettier 折到下一行的值），值原样返回，
 * 不解析引号与数组。
 *
 * @param {string} text 文件全文
 * @returns {Record<string, string> | null} 没有 frontmatter 返回 null
 */
export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return null;
  const result = {};
  let lastKey;
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      lastKey = kv[1];
      result[lastKey] = kv[2].replace(/\s+#.*$/, '').trim();
      continue;
    }
    // prettier 会把超长的 `tags: [...]` 折成下一行缩进——值续行拼回上一个 key
    if (lastKey !== undefined && /^\s+\S/.test(line)) result[lastKey] = `${result[lastKey]} ${line.trim()}`.trim();
  }
  return result;
}

/**
 * @param {Array<{fm: Record<string, string>}>} stories
 * @returns {Record<string, number>} 五态计数 + `total`
 */
export function countStatuses(stories) {
  const counts = { Done: 0, 'In Progress': 0, 'In Review': 0, Backlog: 0, Blocked: 0, total: stories.length };
  for (const { fm } of stories) if (fm.status in counts) counts[fm.status] += 1;
  return counts;
}

/**
 * @param {Array<{rel: string, fm: Record<string, string>}>} stories
 * @param {Set<string>} epicIds 存在的 epic id
 * @returns {string[]}
 */
export function checkFrontmatter(stories, epicIds) {
  const offenders = [];
  for (const { rel, fm } of stories) {
    const missing = REQUIRED_FRONTMATTER.filter(key => !(key in fm) || fm[key] === '');
    if (missing.length) offenders.push(`${rel}: frontmatter 缺 ${missing.join(' / ')}`);
    if (fm.status && !(fm.status in STATUS_EMOJI)) offenders.push(`${rel}: status "${fm.status}" 不在五态之内`);
    if (fm.epic && !epicIds.has(fm.epic)) offenders.push(`${rel}: epic "${fm.epic}" 没有对应的 epics/${fm.epic}.md`);
    if ('admission' in fm && fm.admission !== ADMISSION_PENDING)
      offenders.push(`${rel}: admission 只认 pending（已准入的故事不写这个字段），现为「${fm.admission}」`);
    else if (fm.admission === ADMISSION_PENDING && fm.status !== 'Backlog')
      offenders.push(`${rel}: admission: pending 只能用于 Backlog，现为 ${fm.status}（准入之后删掉这个字段）`);
  }
  return offenders;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

/**
 * 把围栏代码块与行内代码的**内容**换成等长空格（换行保留）：代码里的 `](x)` 是字面文本，不是链接。留等长空格而不是整段删掉，匹配到的
 * 位置才与原文对得上。
 *
 * @param {string} text
 * @returns {string}
 */
export function maskCode(text) {
  const blank = s => s.replace(/[^\n]/g, ' ');
  // 行内代码：开合反引号串长度必须相等，所以两侧都要断言不是更长串的一截
  return maskFences(text)
    .split('\n')
    .map(line =>
      line.replace(/(?<!`)(`+)(?!`)([^\n]*?)(?<!`)\1(?!`)/g, (_m, ticks, body) => `${ticks}${blank(body)}${ticks}`)
    )
    .join('\n');
}

/** 只清围栏代码块，保留行内代码的内容。 */
function maskFences(text) {
  const blank = s => s.replace(/[^\n]/g, ' ');
  /** @type {string | undefined} */
  let fence;
  return text
    .split('\n')
    .map(line => {
      const marker = FENCE_OPEN.exec(line);
      if (fence !== undefined) {
        if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = undefined;
        return blank(line);
      }
      if (marker) {
        fence = marker[1];
        return blank(line);
      }
      return line;
    })
    .join('\n');
}

/** 行内链接、引用式定义（脚注除外）与 HTML 标签，地址在第一个或第二个分组。 */
const linkPatterns = [
  /\]\((?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\)/dg,
  /^ {0,3}\[(?!\^)[^\]]+\]:\s+(?:<([^>]+)>|(\S+))/dgm,
  /<(?:a|img)\b[^>]*?\b(?:href|src)="([^"]+)"/dg
];

/**
 * 文档里代码之外的链接，按位置排好。
 *
 * @param {string} text 文件全文
 * @returns {{ target: string, index: number }[]} 地址（原样，没有解码）与它在原文里的位置
 */
export function linksIn(text) {
  const visible = maskCode(text);
  return linkPatterns
    .flatMap(pattern => [...visible.matchAll(pattern)])
    .map(({ 1: quoted, 2: plain, indices }) => ({ target: quoted ?? plain, index: (indices[1] ?? indices[2])[0] }))
    .sort((left, right) => left.index - right.index);
}

/**
 * 链接指向网址或者页内标题，不是文件路径。
 *
 * @param {string} link 没有解码的地址
 */
export const isAddress = link => /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(link);

/** 平台的仓库，模板搬走之前也在里面。 */
export const aiaoRepository = 'https://github.com/aiao-io/aiao';
const aiaoAddress = new RegExp(`^${aiaoRepository}/(blob|tree)/([^/#]+)/([^#]+)`);

/**
 * 把指向 aiao 仓库里文件或目录的地址拆开。
 *
 * @param {string} link
 * @returns {{ view: string, revision: string, target: string } | undefined} `target` 没有解码；别的地址是 `undefined`
 */
export function parseAiaoAddress(link) {
  const [, view, revision, target] = aiaoAddress.exec(link) ?? [];
  return view ? { view, revision, target } : undefined;
}

/**
 * 指向 aiao 仓库的地址没有写提交号时的说明。分支会往前走，模板搬走之后那里也不再有模板的文件，写分支名的地址迟早打不开。
 *
 * @param {string} link
 * @returns {string | undefined} 写了完整的提交号、或者不是这种地址时是 `undefined`
 */
export function unpinnedProblem(link) {
  const revision = parseAiaoAddress(link)?.revision;
  if (revision === undefined || /^[0-9a-f]{40}$/.test(revision)) return undefined;
  return `${link} 写着 ${revision}，要写完整的提交号`;
}

/**
 * 按 GitHub 的标题 slug 规则把标题文本转成锚点。
 *
 * @remarks
 * 规则只有三步：**转小写 → 删掉标点与符号（原地留空位，不合并）→ 空白转连字符**。
 * 第二步是坑：`（tracked / untracked）` 里三个标点都删掉之后，`/` 两侧的空格**各自**变成
 * 一个连字符，于是 slug 里是**双**连字符 `域tracked--untracked`。少写一个，链接静默失效。
 * 全角括号、emoji 与半角标点同等对待（`\p{P}` / `\p{S}`），CJK 文字保留；`-` 与 `_` 不删。
 *
 * @param {string} heading 标题原文（不含 `#` 前缀）
 * @returns {string}
 */
export function headingSlug(heading) {
  return heading
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, c => (c === '-' || c === '_' ? c : ''))
    .trim()
    .replace(/\s/g, '-');
}

/**
 * AC 表区域（`## 验收标准` 与下一个 `## ` 标题之间）里带编号的行，返回编号数组；没有编号行时返回空数组。
 *
 * @param {string} text story 全文
 */
export function acIdsOf(text) {
  const section = text.split(/^## 验收标准\s*$/m)[1] ?? '';
  const body = section.split(/^##\s/m)[0] ?? '';
  const ids = [];
  for (const line of body.split('\n')) {
    const m = /^\|\s*(\d+)\s*\|/.exec(line.trim());
    if (m) ids.push(Number(m[1]));
  }
  return ids;
}
