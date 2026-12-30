/**
 * 验收证据区里的日期与裸测试计数只减不增（需求门禁用）。
 *
 * 证据区回答「怎么再验一遍」，写测试文件与复验命令；「哪天跑的、过了多少条」写下当天就开始过期。已有的按故事编号登记在
 * `requirements-evidence-baseline.json`，没有登记的故事必须为零。
 */
const EVIDENCE_HEADING = /^#{2,3}\s+(?:验收标准|验收证据|验收入口|验证记录|验收记录)/;
const DATE = /(?<!\d)20\d{2}-\d{2}-\d{2}(?!\d)/g;
/** 裸测试计数：`62 例通过`、`139/139`、`7 passed`。 */
const COUNTS = [
  /\d+\s*(?:例|条|个用例|条用例|个测试)(?:全部|均|都|全)?(?:通过|全绿|全过|转绿)/g,
  /(?<![\d/.])(\d+)\s*\/\s*\1(?![\d/.])/g,
  /\d+\s*(?:(?:tests?|cases?|specs?)\s+)?pass(?:ed|ing)\b/gi
];
const KINDS = [
  ['date', '日期', '带日期的运行记录放 `<故事编号>-evidence.md` 或 PR 描述；领域数据里的日期写成行内代码'],
  ['count', '裸测试计数', '写测试文件与复验命令，不写条数']
];

/** 证据区的正文行：证据标题之下，直到同级或更高级的别的标题。 */
function evidenceLines(text) {
  const lines = [];
  let zone = 0;
  for (const line of text.split('\n')) {
    const level = /^(#{1,6})\s/.exec(line)?.[1].length;
    if (!level) {
      if (zone) lines.push(line);
    } else if (EVIDENCE_HEADING.test(line)) zone = Math.min(zone || level, level);
    else if (level <= zone) zone = 0;
  }
  return lines;
}

/** 一条故事的证据区里有多少处日期与裸测试计数。表格行里的日期不算：AC 的前置条件与预期结果常带领域日期。 */
function evidenceHits(text) {
  const lines = evidenceLines(text);
  const total = (pattern, among) => among.reduce((sum, line) => sum + (line.match(pattern)?.length ?? 0), 0);
  const prose = lines.filter(line => !/^\s*\|/.test(line));
  return { date: total(DATE, prose), count: COUNTS.reduce((sum, pattern) => sum + total(pattern, lines), 0) };
}

/**
 * 证据区的现状与登记的存量对账：多了是新增，少了要把登记改小，清掉的部分才不会被写回来。
 *
 * @param {{ id: string, rel: string, text: string }[]} stories 故事；正文里的代码已经抹成空格
 * @param {Record<string, { date: number, count: number }>} baseline 按故事编号登记的存量
 * @returns {string[]} 逐条的问题，空数组表示一致
 */
export function evidenceProblems(stories, baseline) {
  const found = new Map(stories.map(({ id, rel, text }) => [id, { rel, ...evidenceHits(text) }]));
  const none = { date: 0, count: 0 };
  return [...new Set([...found.keys(), ...Object.keys(baseline)])].flatMap(id => {
    const now = found.get(id) ?? none;
    const known = baseline[id] ?? none;
    return KINDS.filter(([kind]) => now[kind] !== known[kind]).map(([kind, label, advice]) =>
      now[kind] > known[kind] ?
        `${now.rel}: 验收证据区的${label}从 ${known[kind]} 处增到 ${now[kind]} 处。${advice}`
      : `requirements-evidence-baseline.json: ${id} 的${label}登记 ${known[kind]} 处，现在 ${now[kind]} 处，把登记改成现状；都是 0 就删掉这一条`
    );
  });
}
