import { composeProject } from './paths.mjs';
import { run } from './process.mjs';

/**
 * 直接查询 Docker Engine，超时自动终止查询。
 * @param {string[]} args
 */
export function queryDocker(args) {
  return run('docker', args, { capture: true, quiet: true, timeoutMs: 15_000 });
}

/**
 * 收集本栈正在发布的宿主机端口。
 * @param {(args: string[]) => Promise<string>} [query]
 * @returns {Promise<Set<number>>}
 */
export async function publishedPorts(query = queryDocker) {
  const ids = (
    await query(['container', 'ls', '--quiet', '--filter', `label=com.docker.compose.project=${composeProject}`])
  ).trim();
  if (!ids) return new Set();

  const output = await query([
    'container',
    'inspect',
    '--format',
    '{{json .NetworkSettings.Ports}}',
    ...ids.split('\n')
  ]);
  const bindings = output
    .trim()
    .split('\n')
    .flatMap(line => Object.values(JSON.parse(line) ?? {}));
  return new Set(bindings.flatMap(binding => binding ?? []).map(({ HostPort }) => Number(HostPort)));
}

/**
 * 本栈已有容器（含已停止的）所属的 compose 服务名。由 compose profile 门控的服务（meta、studio）没带 `--studio` 起栈时没有容器，
 * 核对容器环境的脚本据此决定要不要检查它们。
 * @param {(args: string[]) => Promise<string>} [query]
 * @returns {Promise<Set<string>>}
 */
export async function composeServices(query = queryDocker) {
  const output = await query([
    'container',
    'ls',
    '--all',
    '--filter',
    `label=com.docker.compose.project=${composeProject}`,
    '--format',
    '{{.Label "com.docker.compose.service"}}'
  ]);
  return new Set(
    output
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
  );
}
