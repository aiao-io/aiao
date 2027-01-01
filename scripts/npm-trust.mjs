/**
 * 在 npm 上给全部公开包登记 trusted publisher：只有本仓库的 `publish.yml`、在 `npm` 环境里运行时，才能发布这些包。
 *
 * 由有发布权限的人在本机跑一次。每个包先查登记（`npm trust list`）：都一致就跳过，没有就新建，所以中途断了重跑会接着做。
 * 一个包可以同时有几条登记，任何一条都能换到发布凭据，所以有一条不一致就停下。
 *
 * - 登记后 2 天内要有一次发布成功，否则失效。所以在第一次用流水线发布的前一刻才跑。
 * - 失效的登记在列表里看不出来：用 `--recreate <包名…>` 删掉重建。重建也重新计 2 天，只对还没用流水线发布过的包做。
 * - 环境名必须登记：publish.yml 里跑测试的任务也能拿到 GitHub 的身份令牌（Codecov 要用），靠环境名把它挡在外面。
 *
 * @example
 * ```bash
 * pnpm release:trust --dry-run                       # 只列出命令
 * pnpm release:trust                                 # 给没登记的包登记
 * pnpm release:trust --recreate @aiao/rx @aiao/utils # 删掉这两个包的登记，重新建
 * ```
 */

import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { scanPackages } from './audit/lib/package-discovery.mjs';
import { assertNpmVersion } from './npm-version.mjs';
import { assertInteractive } from './publish-sequential.mjs';
import { PUBLISH_ENVIRONMENT } from './release-check.mjs';
import { platformRepository } from './release-downstream/downstream-list.mjs';

/** 发布流水线的文件名。npm 只认文件名，改名要重新登记全部包。 */
export const PUBLISH_WORKFLOW = 'publish.yml';

const REGISTRY = 'https://registry.npmjs.org/';
/** 写明官方 registry：本机可能配着镜像，镜像上没有登记这回事。 */
const REGISTRY_FLAG = `--registry=${REGISTRY}`;
/** 从这个版本起才有 `npm trust`。 */
const MINIMUM_NPM = '11.15.0';
/** npm 建议批量登记时每次隔 2 秒，免得被限流。 */
const INTERVAL_MS = 2_000;
const VALID_MS = 2 * 24 * 60 * 60 * 1000;
const RERUN = '处理后重跑同一条命令，已登记的包会自动跳过。';

/** 解析命令行。`--recreate` 会让登记重新计时，必须写明包名或 `--all`。 */
export function parseTrustArgs(argv) {
  const { values, positionals } = parseArgs({
    args: argv.filter(argument => argument !== '--'),
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      recreate: { type: 'boolean', default: false },
      all: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false }
    }
  });
  const { recreate, all, help } = values;
  if (all && positionals.length > 0) throw new Error('--all 不能和包名一起用');
  if (recreate && !all && positionals.length === 0) {
    throw new Error('--recreate 要写明包名，或用 --all 重建全部：重建后 2 天内没有发布成功，登记会失效');
  }
  return { dryRun: values['dry-run'], recreate, names: positionals, help };
}

const createArgs = (name, repository) => [
  'trust',
  'github',
  name,
  `--file=${PUBLISH_WORKFLOW}`,
  `--repo=${repository}`,
  `--env=${PUBLISH_ENVIRONMENT}`,
  '--allow-publish',
  '--yes'
];

/** `npm trust list --json` 把每条登记各打成一个 JSON 对象，中间隔空行；一条也没有时什么都不打。 */
export function parseTrustList(output) {
  return output
    .split(/^(?=\{)/m)
    .map(text => text.trim())
    .filter(Boolean)
    .map(text => JSON.parse(text));
}

const isExpected = (entry, repository) =>
  entry.type === 'github' &&
  entry.repository === repository &&
  entry.file === PUBLISH_WORKFLOW &&
  entry.environment === PUBLISH_ENVIRONMENT &&
  Boolean(entry.permissions?.includes('createPackage'));

const FAILURES = [
  [/code EOTP\b/, '2FA 没有通过。', `弹出验证时在浏览器里确认，并勾选「5 分钟内不再验证」。${RERUN}`],
  [/code (ENEEDAUTH|E401)\b/, 'npm 登录已失效。', `先运行 npm login。${RERUN}`],
  [/code E403\b/, '当前账号没有这个包的权限，或账号没有开 2FA。', `换有权限的账号，或先开 2FA。${RERUN}`],
  [
    /code E404\b/,
    'npm 上没有这个包，或当前账号看不到它。',
    '新包要先手工发第一版（含新包的那个版本整批用 pnpm run publish 发），再登记。'
  ],
  [/code E409\b/, '这个包已经有登记。', '用 npm trust list <包名> 看是什么，要换掉就加 --recreate <包名>。'],
  [/code E429\b/, '请求太频繁，被 npm 限流。', `等几分钟。${RERUN}`]
];

function failureOf(name, { status, stderr }) {
  const [, reason, next] = FAILURES.find(([pattern]) => pattern.test(stderr)) ?? [
    undefined,
    '没有识别出原因。',
    `看 npm 的原始报错。${RERUN}`
  ];
  return new Error(
    `${stderr.trim()}\n\n${name} 没有登记成功（exit ${status}）\n   原因：${reason}\n   下一步：${next}`
  );
}

/**
 * 查一个包的登记。截下输出时 npm 弹不出 2FA，这时先让人在终端里验证一次，再查。
 *
 * @returns {Promise<Array<{ id: string, type: string, file?: string, repository?: string, environment?: string, permissions?: string[] }>>}
 */
async function listTrust(npm, name) {
  const read = () => npm(['trust', 'list', name, '--json'], { capture: true });
  let result = await read();
  if (/code EOTP\b/.test(result.stderr)) {
    const verified = await npm(['trust', 'list', name], { capture: false });
    if (verified.status !== 0) throw failureOf(name, verified);
    result = await read();
  }
  if (result.status !== 0) throw failureOf(name, result);
  return parseTrustList(result.stdout);
}

async function change(npm, name, args, sleep) {
  const result = await npm(args, { capture: false });
  if (result.status !== 0) throw failureOf(name, result);
  await sleep(INTERVAL_MS);
}

const describe = ({ type, repository, file, environment, permissions = [] }) =>
  `${type} ${repository ?? ''} ${file ?? ''}，环境 ${environment ?? '没写'}，权限 ${permissions.join('、') || '没写'}`;

/** 只删多出来的，不建议 `--recreate`：它连正确的那条也重建，又要在 2 天内发布成功一次。 */
const unexpectedError = (name, entries) =>
  new Error(
    [
      `${name} 已有别的登记，它们也能换到发布凭据：`,
      ...entries.map(entry => `   ${describe(entry)}`),
      `   下一步：确认不要了就逐条删掉，再重跑同一条命令：`,
      ...entries.map(({ id }) => `   npm trust revoke ${name} --id=${id} ${REGISTRY_FLAG}`)
    ].join('\n')
  );

/** @returns {Promise<boolean>} 是否新建了登记 */
async function trustPackage(name, { repository, recreate, npm, sleep, log }) {
  const existing = await listTrust(npm, name);
  const unexpected = existing.filter(entry => !isExpected(entry, repository));
  if (!recreate && unexpected.length > 0) throw unexpectedError(name, unexpected);
  if (!recreate && existing.length > 0) {
    log(`⏭️  已登记 ${name}`);
    return false;
  }
  for (const { id } of existing) {
    log(`🗑  删掉 ${name} 的登记 ${id}`);
    await change(npm, name, ['trust', 'revoke', name, `--id=${id}`], sleep);
  }
  await change(npm, name, createArgs(name, repository), sleep);
  return true;
}

/**
 * 逐个登记，第一个失败就停。
 *
 * @param {string[]} names
 * @param {object} options
 * @param {string} options.repository `owner/repo`
 * @param {boolean} options.recreate 先删掉已有的登记
 * @param {(args: string[], options: { capture: boolean }) => Promise<{ status: number, stdout: string, stderr: string }>} options.npm
 *   `capture` 为 false 时终端留给 npm，2FA 才弹得出来，只截下 stderr
 * @param {(ms: number) => Promise<unknown>} options.sleep
 * @param {(text: string) => void} options.log
 * @returns {Promise<number>} 新建了几个
 */
export async function trustPackages(names, options) {
  let created = 0;
  for (const [index, name] of names.entries()) {
    options.log(`▶  [${index + 1}/${names.length}] ${name}`);
    if (await trustPackage(name, options)) created++;
  }
  return created;
}

async function runNpm(args, { capture }) {
  const result = spawnSync('npm', [...args, REGISTRY_FLAG], {
    encoding: 'utf8',
    stdio: ['inherit', capture ? 'pipe' : 'inherit', 'pipe'],
    shell: process.platform === 'win32'
  });
  if (result.error) throw new Error(`无法启动 npm：${result.error.message}`);
  return result;
}

async function assertLoggedIn() {
  const { status, stdout, stderr } = await runNpm(['whoami'], { capture: true });
  if (status !== 0) throw new Error(`${stderr.trim()}\nnpm 没有登录：先运行 npm login，再重跑。`);
  return stdout.trim();
}

function selectNames(workspaceRoot, names) {
  const all = scanPackages(join(workspaceRoot, 'packages')).map(({ name }) => name);
  const unknown = names.filter(name => !all.includes(name));
  if (unknown.length > 0) throw new Error(`packages/* 里没有这些公开包：${unknown.join('、')}`);
  return names.length > 0 ? names : all;
}

const USAGE = `用法：pnpm release:trust [--dry-run] [--recreate] [--all] [包名…]

给公开包登记 trusted publisher，不写包名就是全部。已登记的跳过，断了重跑会接着做。
  --dry-run    只列出要执行的命令，不登录、不联网
  --recreate   先删掉已有的登记再建，用来换掉失效的登记；要写明包名或 --all
登记后 2 天内要有一次发布成功，否则失效：在第一次用流水线发布的前一刻才跑。`;

async function main() {
  const options = parseTrustArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const workspaceRoot = process.cwd();
  const names = selectNames(workspaceRoot, options.names);
  const repository = platformRepository(workspaceRoot);
  if (options.dryRun) {
    if (options.recreate)
      console.log('# 每个包先 npm trust list，再对列出的每条登记执行 npm trust revoke <包名> --id=<编号>');
    for (const name of names) console.log(['npm', ...createArgs(name, repository), REGISTRY_FLAG].join(' '));
    return;
  }

  assertNpmVersion(MINIMUM_NPM, '登记 trusted publisher ');
  assertInteractive({ registry: REGISTRY });
  console.log(`🔑 npm 账号：${await assertLoggedIn()}`);
  console.log('第一次弹出 2FA 时在浏览器里确认，勾选「5 分钟内不再验证」；超过 5 分钟会再要一次。');
  const deadline = new Date(Date.now() + VALID_MS);
  const created = await trustPackages(names, {
    repository,
    recreate: options.recreate,
    npm: runNpm,
    sleep: delay,
    log: console.log
  });
  console.log(`✅ 新登记 ${created} 个，原来就有 ${names.length - created} 个`);
  if (created > 0)
    console.log(`⏰ 在 ${deadline.toLocaleString('zh-CN')} 之前用 ${PUBLISH_WORKFLOW} 发布成功，否则新登记会失效`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`❌ ${error.message}`);
    process.exitCode = 1;
  });
}
