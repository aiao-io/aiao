import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';

/** 公开的使用方清单。本仓库是公开的，闭源仓库不写在这里。 */
export const DOWNSTREAM_LIST = 'requirements/downstream-repositories.json';

/** 指向维护者本机上闭源清单的环境变量。 */
export const PRIVATE_LIST_VARIABLE = 'AIAO_PRIVATE_DOWNSTREAM_LIST';

/** 能排除的只有这两种情况。 */
export const EXCLUSION_REASONS = { unmaintained: '已停止维护', 'name-match-only': '只是名字匹配' };

/** 平台自己的手动全量里有几个任务按设计不跑；使用方的升级 PR 没有这种例外。 */
const PLATFORM_CHECK_FIELDS = ['event', 'skippable'];

const isText = value => typeof value === 'string' && value.trim() !== '';
const isFilledList = value => Array.isArray(value) && value.length > 0;

function assertFields(label, value, required, optional = []) {
  const missing = required.filter(field => !(field in value));
  if (missing.length > 0) throw new Error(`${label} 缺少 ${missing.join('、')}`);
  const unknown = Object.keys(value).filter(field => ![...required, ...optional].includes(field));
  if (unknown.length > 0) throw new Error(`${label} 有不认识的字段：${unknown.join('、')}`);
}

function parseCheck(label, check, optional) {
  assertFields(`${label} 的 checks`, check, ['workflow', 'jobs'], optional);
  if (!isText(check.workflow)) throw new Error(`${label} 的 checks 没写 workflow`);
  if (!isFilledList(check.jobs)) throw new Error(`${label} 的 ${check.workflow} 没写要看哪些 jobs`);
  const skippable = check.skippable ?? [];
  const both = check.jobs.filter(job => skippable.includes(job));
  if (both.length > 0) throw new Error(`${label} 的 ${both.join('、')} 不能同时是必须通过和可以跳过`);
  return { ...check, skippable };
}

function parseChecks(label, checks, optional) {
  if (!isFilledList(checks)) throw new Error(`${label} 的 checks 不能为空：要写明看哪个工作流的哪个任务`);
  return checks.map(check => parseCheck(label, check, optional));
}

function parseConsumer(consumer, isPrivate) {
  assertFields(`使用方 ${consumer.repository}`, consumer, ['repository', 'checks'], ['pins']);
  const { repository, pins = [] } = consumer;
  for (const pin of pins) assertFields(`${repository} 的 pins`, pin, ['repository', 'file', 'key']);
  return { repository, checks: parseChecks(repository, consumer.checks), pins, private: isPrivate };
}

function parseExclusion(exclusion, isPrivate) {
  assertFields(`排除项 ${exclusion.repository}`, exclusion, ['repository', 'reason', 'note']);
  const { repository, reason, note } = exclusion;
  if (!Object.hasOwn(EXCLUSION_REASONS, reason)) {
    throw new Error(
      `${repository} 的排除理由只能是 ${Object.keys(EXCLUSION_REASONS).join('、')}；在维护的使用方不能排除`
    );
  }
  if (!isText(note)) throw new Error(`排除 ${repository} 要在 note 里写明情况`);
  return { repository, reason, note, private: isPrivate };
}

function readList(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`读不到使用方清单 ${path}：${error.message}`, { cause: error });
  }
}

/** 平台仓库在 GitHub 上的全名，如 `aiao-io/aiao`。 */
export function platformRepository(workspaceRoot) {
  const { organization, platform } = readList(join(workspaceRoot, DOWNSTREAM_LIST));
  return `${organization}/${platform.repository}`;
}

/** 平台仓库在 GitHub 上的地址。标签以它为准，不用 `origin`：维护者的 `origin` 可能是复刻仓库。 */
export const platformRemote = workspaceRoot => `https://github.com/${platformRepository(workspaceRoot)}.git`;

function readPrivateList(workspaceRoot, env) {
  const path = env[PRIVATE_LIST_VARIABLE];
  if (!path) {
    throw new Error(
      `没有指定闭源使用方的清单：把 ${PRIVATE_LIST_VARIABLE} 设成本机上那份 JSON 的路径。\n` +
        '格式是 {"consumers": [], "excluded": []}，每一项的写法与公开清单相同；没有闭源使用方时写两个空数组。'
    );
  }
  const list = readList(path);
  const fromRoot = relative(realpathSync(workspaceRoot), realpathSync(path));
  if (!fromRoot.startsWith('..') && !isAbsolute(fromRoot)) {
    throw new Error(`闭源使用方的清单不能放在本仓库里，会被提交出去：${path}`);
  }
  return list;
}

function assertUnique(repositories) {
  const repeated = repositories.filter((repository, index) => repositories.indexOf(repository) !== index);
  if (repeated.length > 0) throw new Error(`使用方清单里 ${repeated.join('、')} 重复出现`);
}

function assertPinTargets(consumers) {
  const names = new Set(consumers.map(({ repository }) => repository));
  for (const { repository, pins } of consumers) {
    const unknown = pins.filter(pin => !names.has(pin.repository));
    if (unknown.length > 0) {
      throw new Error(`${repository} 的 pins 指向没有登记的使用方：${unknown.map(pin => pin.repository).join('、')}`);
    }
  }
}

/**
 * 读使用方清单：公开的在本仓库，闭源的在维护者本机。任一份读不到、写错都抛错。
 *
 * @param {{ workspaceRoot: string, env: NodeJS.ProcessEnv }} options
 */
export function loadDownstream({ workspaceRoot, env }) {
  const open = readList(join(workspaceRoot, DOWNSTREAM_LIST));
  assertFields(DOWNSTREAM_LIST, open, ['$schemaVersion', 'organization', 'platform', 'consumers', 'excluded']);
  assertFields(`${DOWNSTREAM_LIST} 的 platform`, open.platform, ['repository', 'checks']);
  const closed = readPrivateList(workspaceRoot, env);
  assertFields(PRIVATE_LIST_VARIABLE, closed, ['consumers', 'excluded']);

  const platform = {
    repository: open.platform.repository,
    checks: parseChecks(open.platform.repository, open.platform.checks, PLATFORM_CHECK_FIELDS)
  };
  const consumers = [
    ...open.consumers.map(consumer => parseConsumer(consumer, false)),
    ...closed.consumers.map(consumer => parseConsumer(consumer, true))
  ];
  const excluded = [
    ...open.excluded.map(exclusion => parseExclusion(exclusion, false)),
    ...closed.excluded.map(exclusion => parseExclusion(exclusion, true))
  ];
  assertUnique([platform, ...consumers, ...excluded].map(({ repository }) => repository));
  assertPinTargets(consumers);
  return { organization: open.organization, platform, consumers, excluded };
}

/**
 * 清单与组织现状对不上的地方：仓库找不到，或公开与闭源放错了文件。
 *
 * @param {ReturnType<typeof loadDownstream>} downstream
 * @param {Array<{ name: string, private: boolean }>} repositories 组织的全部仓库
 * @returns {Array<{ repository: string, private: boolean, message: string }>}
 */
export function listingProblems({ consumers, excluded }, repositories) {
  const byName = new Map(repositories.map(repository => [repository.name, repository]));
  const problemOf = entry => {
    const actual = byName.get(entry.repository);
    if (!actual) return { private: entry.private, message: '组织里没有这个仓库：改了名或删掉了，更新清单' };
    if (actual.private === entry.private) return undefined;
    const message =
      actual.private ?
        `是闭源仓库，不能写在公开清单里，移到 ${PRIVATE_LIST_VARIABLE} 指向的文件`
      : `是公开仓库，登记在 ${DOWNSTREAM_LIST}`;
    return { private: actual.private, message };
  };
  return [...consumers, ...excluded]
    .map(entry => ({ repository: entry.repository, ...problemOf(entry) }))
    .filter(({ message }) => message);
}
