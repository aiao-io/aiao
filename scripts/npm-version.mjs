import { spawnSync } from 'node:child_process';

const numbers = version => version.split('-')[0].split('.').map(Number);

/** `version` 不低于 `minimum`；只比主、次、补丁三段。 */
export function isAtLeast(version, minimum) {
  const [actual, wanted] = [numbers(version), numbers(minimum)];
  const index = wanted.findIndex((part, position) => part !== actual[position]);
  return index === -1 || actual[index] > wanted[index];
}

/** PATH 上那个 npm 的版本。 */
export function npmVersion() {
  const { status, stdout, stderr, error } = spawnSync('npm', ['--version'], {
    encoding: 'utf8',
    shell: process.platform === 'win32'
  });
  if (error || status !== 0) throw new Error(`运行不了 npm：${error?.message ?? stderr.trim()}`);
  return stdout.trim();
}

/**
 * npm 版本不够就抛错，附上升级命令。
 *
 * @param {string} minimum
 * @param {string} purpose 要用它做什么，写进报错
 * @param {string} [version]
 */
export function assertNpmVersion(minimum, purpose, version = npmVersion()) {
  if (isAtLeast(version, minimum)) return;
  throw new Error(`${purpose}要 npm ${minimum} 以上，现在是 ${version}：先运行 npm install -g npm@^${minimum}`);
}
