/** Nx 目标的对账。点名一个不存在的目标，Nx 多半不报错，只是不跑，所以跑了哪些、前置在不在都要另外核对。 */
import { runsLeftBehind } from './detach.mjs';

/** @typedef {string | { target: string, projects?: string | string[], dependencies?: boolean }} Dependency 一条 `dependsOn` */
/** @typedef {Record<string, { options?: { command?: string }, dependsOn?: Dependency[] }>} Targets 目标 → 配置 */
/** @typedef {Record<string, { targets: Targets, implicitDependencies?: string[] }>} Projects 项目 → Nx 项目图里的配置 */

const targetsOf = projects =>
  Object.entries(projects).flatMap(([project, { targets }]) =>
    Object.entries(targets).map(([name, target]) => ({ id: `${project}:${name}`, project, name, target }))
  );

/**
 * 拆出来之后少了的目标：项目没认出来，或者插件不再按配置文件推断出它。跑的是不带走的脚本的不算。
 *
 * @param {Projects} before 本仓库里模板的项目
 * @param {Projects} after 副本的项目
 * @returns {string[]}
 */
export function lostTargets(before, after) {
  const kept = new Set(targetsOf(after).map(({ id }) => id));
  return targetsOf(before)
    .filter(({ id, target }) => !kept.has(id) && !runsLeftBehind(target))
    .map(({ id }) => `${id} 在副本里没有了，不会再跑`);
}

const matches = (pattern, name) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern);

/**
 * 每个目标都要有下落：在某一批里会跑到，登记在等别的任务（`targets`），或者写明不在这一步（`excluded`）。
 *
 * @param {Projects} projects 副本的项目
 * @param {Set<string>} ran 各批会跑到的目标，`项目:目标`
 * @param {import('./pending.mjs').Pending} pending
 * @returns {string[]}
 */
export function coverageProblems(projects, ran, { targets, excluded }) {
  const idle = targetsOf(projects).filter(({ id }) => !ran.has(id));
  const waiting = targets.map(({ target }) => target);
  const patterns = excluded.flatMap(item => item.targets);
  const isRegistered = ({ id, name }) => waiting.includes(id) || patterns.some(pattern => matches(pattern, name));
  const stale = [
    ...waiting.filter(target => !idle.some(({ id }) => id === target)),
    ...patterns.filter(pattern => !idle.some(({ name }) => matches(pattern, name)))
  ];
  return [
    ...idle.filter(target => !isRegistered(target)).map(({ id }) => `${id} 没有跑，也没有在 pending.json 里写明为什么`),
    ...stale.map(name => `pending.json：没有 ${name} 这个目标，或者它已经在跑`)
  ];
}

/**
 * 一条 `dependsOn` 点名的任务：写出来的名字与它指的 `项目:目标`。`^目标` 按依赖关系找，没有点名。
 *
 * 目标名里可以有冒号，所以和 Nx 一样，开头一段确有这个项目时才当成 `项目:目标`。
 */
function namedTasks(dependency, own, projects) {
  if (typeof dependency === 'string') {
    if (dependency.startsWith('^')) return [];
    const isTask = Object.hasOwn(projects, dependency.split(':')[0]);
    return [{ written: dependency, id: isTask ? dependency : `${own}:${dependency}` }];
  }
  const { target, projects: named, dependencies } = dependency;
  if (dependencies) return [];
  if (named === undefined) return [{ written: target, id: `${own}:${target}` }];
  return [named].flat().map(project => ({ written: `${project}:${target}`, id: `${project}:${target}` }));
}

/**
 * 点了名、却不在副本里的前置任务与项目。点名几个项目的，只要还剩一个，Nx 就不说话；自己的目标没有了，它也不说。
 *
 * @param {Projects} projects 副本的全部项目
 * @returns {string[]}
 */
export function danglingDependencies(projects) {
  const all = targetsOf(projects);
  const ids = new Set(all.map(({ id }) => id));
  const tasks = all.flatMap(({ id, project, target }) =>
    (target.dependsOn ?? [])
      .flatMap(dependency => namedTasks(dependency, project, projects))
      .filter(named => !ids.has(named.id))
      .map(({ written }) => `${id} 的 dependsOn 点名了 ${written}，副本里没有`)
  );
  const implicit = Object.entries(projects).flatMap(([project, { implicitDependencies = [] }]) =>
    implicitDependencies
      .filter(name => !Object.hasOwn(projects, name))
      .map(name => `${project} 的 implicitDependencies 点名了 ${name}，副本里没有`)
  );
  return [...tasks, ...implicit];
}
