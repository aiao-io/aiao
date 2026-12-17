import { readFileSync } from 'node:fs';

/** 全量按项目图索引。增量只取 --explain 直接命中的任务，前置任务由下游 run-many 补齐。 */
export function projectsByTarget({ requested, affected, graph }, allTargets) {
  if (allTargets) {
    const nodes = Object.entries(graph.nodes);
    const projects = target =>
      nodes.filter(([, node]) => Object.hasOwn(node.data.targets, target)).map(([name]) => name);
    return Object.fromEntries(allTargets.map(target => [target, projects(target)]));
  }
  if (!Array.isArray(requested?.targets) || !affected || typeof affected !== 'object' || Array.isArray(affected)) {
    throw new Error('缺少 Nx --explain 的 requested.targets 或 affected');
  }
  const projects = Object.fromEntries(requested.targets.map(target => [target, []]));
  for (const task of Object.keys(affected)) {
    const [project, target] = task.split(':');
    if (!project || !Object.hasOwn(projects, target)) throw new Error(`无法识别的 Nx 任务 ${task}`);
    projects[target].push(project);
  }
  return projects;
}

if (import.meta.main) {
  const targets = process.argv.slice(2);
  const input = JSON.parse(readFileSync(0, 'utf8'));
  process.stdout.write(`${JSON.stringify(projectsByTarget(input, targets.length ? targets : undefined))}\n`);
}
