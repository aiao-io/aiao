/** Nx 目标的对账。给 `nx run-many` 一个不存在的目标名，它不报错，只是不跑，所以跑了哪些要另外核对。 */
import { runsLeftBehind } from './detach.mjs';

/** @typedef {Record<string, Record<string, { options?: { command?: string } }>>} Projects 项目 → 目标 → 配置 */

const targetsOf = projects =>
  Object.entries(projects).flatMap(([project, targets]) =>
    Object.entries(targets).map(([name, target]) => ({ id: `${project}:${name}`, name, target }))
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
