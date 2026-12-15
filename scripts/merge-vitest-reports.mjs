/**
 * 合并多个 vitest JSON 报告（coverage-final.json）为一份汇总，写入 artifacts 目录。
 *
 * 两种用法：
 *   - `--node=<dir> --browser=<dir> [--output=<dir>]`：同一个包 Node 与 browser 两次运行的报告（test-browser 用）。
 *   - `--inputs=<dir>,<dir>,... --output=<dir>`：同一个包按 vitest `--shard` 拆开的 N 份报告（CI coverage job 用）。
 */

import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { writeValidatedCoveragePair } from './coverage-artifacts.mjs';

const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

const locationKey = ({ start, end }) => `${start.line}|${start.column}|${end.line}|${end.column}`;

/**
 * 三类计数各自的配对键与所占区间，与 istanbul-lib-coverage 合并同一口径：语句按自身区间配对，函数按 `loc`，
 * 分支按第一个分支区间；找包含区间时函数、分支都用 `loc`。计数 ID 是各份报告自己编的号，不能跨报告配对。
 */
const KINDS = [
  { map: 'statementMap', hits: 's', keyOf: item => locationKey(item), regionOf: item => item },
  { map: 'fnMap', hits: 'f', keyOf: item => locationKey(item.loc), regionOf: item => item.loc },
  { map: 'branchMap', hits: 'b', keyOf: item => locationKey(item.locations[0]), regionOf: item => item.loc }
];

const addHits = (left, right) =>
  Array.isArray(left) ? left.map((hits, index) => hits + (right[index] ?? 0)) : left + right;

const distanceTo = (inner, outer) => [
  inner.start.line - outer.start.line,
  inner.start.column - outer.start.column,
  outer.end.line - inner.end.line,
  outer.end.column - inner.end.column
];

const outside = ([startLine, startColumn, endLine, endColumn]) =>
  startLine < 0 || endLine < 0 || (startLine === 0 && startColumn < 0) || (endLine === 0 && endColumn < 0);

/**
 * 候选容器是否比当前最优更窄：起点不早于、终点不晚于最优（两端各按 (行, 列) 字典序比较），且两端不全相同，
 * 即嵌在最优里面。互不嵌套的两个容器谁也不比谁近，调用方保留先找到的；只比一端会选中非嵌套的容器，
 * 借来别处的命中数。距离是 `[起点行差, 起点列差, 终点行差, 终点列差]`，越小越贴近区间本身。
 */
const closer = (distance, best) => {
  const start = distance[0] - best[0] || distance[1] - best[1];
  const end = distance[2] - best[2] || distance[3] - best[3];
  return start <= 0 && end <= 0 && (start < 0 || end < 0);
};

/** 另一份报告里包含该区间的最窄一项的 ID；没有就是 `undefined`。 */
const nearestContainer = (region, side, regionOf) => {
  let nearest;
  for (const [id, item] of Object.entries(side.map)) {
    const distance = distanceTo(region, regionOf(item));
    if (outside(distance) || (nearest !== undefined && !closer(distance, nearest.distance))) continue;
    nearest = { id, distance };
  }
  return nearest?.id;
};

const indexByKey = (side, keyOf) =>
  new Map(Object.entries(side.map).map(([id, item]) => [keyOf(item), { item, hits: side.hits[id] }]));

/** 只在一侧出现的区间：另一侧最近的包含区间执行过，就算它也执行过（v8 报告的子区间常只出现在一侧）。 */
const borrowHits = (entry, other, regionOf) => {
  const id = nearestContainer(regionOf(entry.item), other, regionOf);
  return id === undefined ? entry.hits : addHits(entry.hits, other.hits[id]);
};

const mergeKind = (left, right, { keyOf, regionOf }) => {
  const leftItems = indexByKey(left, keyOf);
  const rightItems = indexByKey(right, keyOf);
  const merged = [...leftItems].map(([key, entry]) => {
    const match = rightItems.get(key);
    return { item: entry.item, hits: match ? addHits(entry.hits, match.hits) : borrowHits(entry, right, regionOf) };
  });
  for (const [key, entry] of rightItems) {
    if (!leftItems.has(key)) merged.push({ item: entry.item, hits: borrowHits(entry, left, regionOf) });
  }
  return {
    map: Object.fromEntries(merged.map(({ item }, index) => [index, item])),
    hits: Object.fromEntries(merged.map(({ hits }, index) => [index, hits]))
  };
};

const sideOf = (file, kind) => ({ map: file[kind.map] ?? {}, hits: file[kind.hits] ?? {} });

/** 同一源码文件的两份报告按源位置合并：同一区间的计数相加，再统一重新编号。 */
const mergeCoverageFile = (left, right) => {
  if (left === undefined) return right;
  const merged = { ...left };
  for (const kind of KINDS) {
    const { map, hits } = mergeKind(sideOf(left, kind), sideOf(right, kind), kind);
    merged[kind.map] = map;
    merged[kind.hits] = hits;
  }
  return merged;
};

const mergeCoverageMaps = (left, right) => {
  const merged = new Map();
  for (const [key, value] of Object.entries(left)) merged.set(value.path ?? key, value);
  for (const [key, value] of Object.entries(right)) {
    const path = value.path ?? key;
    merged.set(path, mergeCoverageFile(merged.get(path), value));
  }
  return Object.fromEntries(merged);
};

const metric = (total, covered) => ({
  total,
  covered,
  skipped: 0,
  pct: total === 0 ? 100 : Math.round((covered / total) * 1000) / 10
});

const fileSummary = file => {
  const statementCounts = Object.values(file.s ?? {});
  const functionCounts = Object.values(file.f ?? {});
  const branchCounts = Object.values(file.b ?? {}).flatMap(value => value);
  const lineCounts = new Map();
  for (const [id, location] of Object.entries(file.statementMap ?? {})) {
    const line = location.start.line;
    lineCounts.set(line, (lineCounts.get(line) ?? 0) + (file.s?.[id] ?? 0));
  }

  return {
    lines: metric(lineCounts.size, [...lineCounts.values()].filter(count => count > 0).length),
    statements: metric(statementCounts.length, statementCounts.filter(count => count > 0).length),
    functions: metric(functionCounts.length, functionCounts.filter(count => count > 0).length),
    branches: metric(branchCounts.length, branchCounts.filter(count => count > 0).length)
  };
};

const mergeSummaries = summaries => {
  const totals = {
    lines: [0, 0],
    statements: [0, 0],
    functions: [0, 0],
    branches: [0, 0]
  };
  for (const summary of summaries) {
    for (const key of Object.keys(totals)) {
      totals[key][0] += summary[key].total;
      totals[key][1] += summary[key].covered;
    }
  }
  return Object.fromEntries(Object.entries(totals).map(([key, [total, covered]]) => [key, metric(total, covered)]));
};

/**
 * 合并 N 份 Vitest 的 Istanbul JSON 产物（同一个包的多个分片或多次运行），写出校验过的 final + summary。
 * @param {string[]} inputDirs 各含一份 `coverage-final.json` 的目录，至少两个
 * @param {string} outputDir 输出目录
 */
export const mergeCoverageDirectoryList = async (inputDirs, outputDir) => {
  if (inputDirs.length < 2)
    throw new Error(`分片合并至少两份输入，收到 ${inputDirs.length} 份：${inputDirs.join(', ')}`);
  const reports = await Promise.all(inputDirs.map(dir => readJson(join(dir, 'coverage-final.json'))));
  const merged = reports.reduce(mergeCoverageMaps);
  const summaries = Object.values(merged).map(fileSummary);
  const summary = {
    ...Object.fromEntries(Object.entries(merged).map(([path, file]) => [path, fileSummary(file)])),
    total: mergeSummaries(summaries)
  };
  await writeValidatedCoveragePair(outputDir, merged, summary);
  return summary;
};

/** 合并 Node/browser 两次 Vitest 的 Istanbul JSON 产物。 */
export const mergeCoverageDirectories = (nodeDir, browserDir, outputDir) =>
  mergeCoverageDirectoryList([nodeDir, browserDir], outputDir);

const parseRootAttributes = xml => {
  const match = xml.match(/<testsuites\b([^>]*)>/);
  const attrs = {};
  for (const [, key, value] of match?.[1].matchAll(/([A-Za-z_:][\w:.-]*)="([^"]*)"/g) ?? []) attrs[key] = value;
  return attrs;
};

const numericAttribute = (attrs, key) => Number.parseFloat(attrs[key] ?? '0') || 0;

const extractSuites = xml => [...xml.matchAll(/<testsuite\b[\s\S]*?<\/testsuite>/g)].map(match => match[0]);

/** 合并 N 份 Vitest JUnit 的根节点统计和 testsuite，按输入顺序保留。 */
export const mergeJunitFileList = async (files, outputFile) => {
  const xmls = await Promise.all(files.map(file => readFile(file, 'utf8')));
  const roots = xmls.map(parseRootAttributes);
  const sum = key => roots.reduce((total, attrs) => total + numericAttribute(attrs, key), 0);
  const attrs = {
    name: roots.find(root => root.name !== undefined)?.name ?? 'vitest tests',
    tests: sum('tests'),
    failures: sum('failures'),
    errors: sum('errors'),
    time: sum('time')
  };
  const suites = xmls.flatMap(extractSuites);
  const root = `<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites name="${attrs.name}" tests="${attrs.tests}" failures="${attrs.failures}" errors="${attrs.errors}" time="${attrs.time}">\n${suites.join('\n')}\n</testsuites>\n`;
  await mkdir(dirname(outputFile), { recursive: true });
  await writeFile(outputFile, root);
};

/** 合并两份 Vitest JUnit 根节点和 testsuite。 */
export const mergeJunitFiles = (nodeFile, browserFile, outputFile) =>
  mergeJunitFileList([nodeFile, browserFile], outputFile);

const parseArg = (args, name, fallback) => {
  const value = args.find(arg => arg.startsWith(`${name}=`));
  return value ? value.slice(name.length + 1) : fallback;
};

/** 分片合并的输出目录必须显式给：缺了不能静默落到某个默认包目录里。 */
const requireArg = (args, name) => {
  const value = parseArg(args, name, undefined);
  if (value === undefined) throw new Error(`缺少 ${name}=<dir>`);
  return value;
};

const mergeShards = async (inputs, outputDir) => {
  const dirs = inputs.split(',').filter(Boolean);
  await mergeCoverageDirectoryList(dirs, outputDir);
  await mergeJunitFileList(
    dirs.map(dir => join(dir, 'junit.xml')),
    join(outputDir, 'junit.xml')
  );
};

// 入口判定按真实路径转 file URL：路径里的空格要编码，经符号链接（如 macOS 的 /var → /private/var）启动时
// import.meta.url 是解析后的真实路径
const isEntry = process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
const inputs = parseArg(process.argv.slice(2), '--inputs', undefined);

if (isEntry && inputs !== undefined) {
  await mergeShards(inputs, requireArg(process.argv.slice(2), '--output'));
}

if (isEntry && inputs === undefined) {
  const nodeDir = parseArg(process.argv.slice(2), '--node', 'coverage/packages/rx-plugin-search');
  const browserDir = parseArg(process.argv.slice(2), '--browser', 'coverage/packages/rx-plugin-search-browser');
  const outputDir = parseArg(process.argv.slice(2), '--output', nodeDir);
  await mergeCoverageDirectories(nodeDir, browserDir, outputDir);
  await mergeJunitFiles(join(nodeDir, 'junit.xml'), join(browserDir, 'junit.xml'), join(outputDir, 'junit.xml'));
}
