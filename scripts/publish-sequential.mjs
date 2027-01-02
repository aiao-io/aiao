/**
 * 在本机发布 `packages/*`：按依赖拓扑序逐个 `pnpm publish`，网页 2FA 可用。
 *
 * 平时发版走 GitHub Actions（`.github/workflows/publish.yml`），不用这条命令；它留给本地 Verdaccio，
 * 以及流水线或 GitHub 不可用时的紧急发布。两边共用这里的排序、版本、标签与上线确认。
 *
 * 流程，任一步失败即停：
 *   1. 核对分发标签：候选版只能发到 `next`，正式版只能发到 `latest`。发到 npm 时再确认登录有效、当前是交互终端
 *      （2FA 要用）。都在耗时的步骤之前查；
 *   2. 查 registry，列出要发与已发的包；全部已发就直接到第 5 步；
 *   3. 确认当前提交就是远端标签 `v<版本>` 指向的提交，再跑发布前置（`release-preflight.mjs`）；
 *   4. 逐个发布。失败时给出原因、下一步与没发的包，重跑从失败处继续；
 *   5. 等 registry 能查到每个包：npm 收下之后要在后台处理几分钟才显示，发布命令成功不等于已上线。
 *
 * 过程记在 `tmp/publish/<时间>.log`，终端关了也能查到停在哪、为什么。
 *
 * 不用 `nx release publish`：它非交互地跑 `pnpm publish`，账号开了 2FA 就一定失败。
 *
 * 发布前用 `linkReleasePeers` 给 `dist/packages/*`（Angular 系）补 `@aiao/*` 兄弟链接，
 * 否则 `pnpm publish` 改写在 dist 根里的 `workspace:*` 会抛 `ERR_PNPM_CANNOT_RESOLVE_WORKSPACE_PROTOCOL`。
 *
 * @example
 * ```bash
 * pnpm run publish                         # 正式发布到 npmjs
 * pnpm run publish --tag=next              # 发候选版 x.y.z-rc.N
 * pnpm run publish --dry-run               # 只列出将要发布/跳过的包，也可用来查哪些包还没上线
 * pnpm run publish --otp=123456            # 认证器 App 的 6 位码（30 秒过期，不推荐批量用）
 * pnpm run publish --registry=http://localhost:4873
 * ```
 */

import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { dependencyEdges, scanPackages } from './audit/lib/package-discovery.mjs';
import { linkReleasePeers, resolvePackageRoot } from './audit/link-release-peers.mjs';
import { explainPublishFailure } from './publish-diagnosis.mjs';
import { isPrerelease, readRemoteTags } from './release-downstream/candidate.mjs';
import { runCommand } from './release-downstream/command.mjs';
import { platformRemote } from './release-downstream/downstream-list.mjs';
import { assertStableInputs, collectSnapshot, runPreflight } from './release-preflight.mjs';

const PNPM = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const VISIBLE_INTERVAL_MS = 20_000;
const VISIBLE_ROUNDS = 45;
const QUERY_BATCH = 10;

/** 目标是不是 npm 官方 registry。 */
export const isNpm = registry => new URL(registry).hostname === 'registry.npmjs.org';
/** 包名加版本，如 `@aiao/rx@0.1.0`。 */
export const label = ({ name, version }) => `${name}@${version}`;

/**
 * 解析命令行参数。未知参数抛错，不静默忽略；`pnpm run publish -- <参数>` 会把 `--` 原样传进来，跳过它。
 *
 * @param {string[]} argv 例如 `process.argv.slice(2)`
 * @returns {{ registry: string, access?: string, tag?: string, otp?: string, dryRun: boolean, help: boolean }}
 */
export function parseArgs(argv) {
  const options = {
    registry: 'https://registry.npmjs.org',
    access: undefined,
    tag: undefined,
    otp: undefined,
    dryRun: false,
    help: false
  };
  for (const arg of argv.filter(argument => argument !== '--')) {
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('--registry=')) options.registry = arg.slice('--registry='.length);
    else if (arg.startsWith('--access=')) options.access = arg.slice('--access='.length);
    else if (arg.startsWith('--tag=')) options.tag = arg.slice('--tag='.length);
    else if (arg.startsWith('--otp=')) options.otp = arg.slice('--otp='.length);
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

/**
 * 依赖拓扑排序：`@aiao/*` 依赖先于依赖者。确定性：同层按包名升序。
 *
 * @param {Array<{ name: string, manifest: object }>} packages `scanPackages` 的包记录
 * @returns {Array<{ name: string, manifest: object }>} 依赖在前、被依赖在后的顺序
 */
export function topologicalOrder(packages) {
  const byName = new Map(packages.map(pkg => [pkg.name, pkg]));
  const visited = new Set();
  const order = [];
  const visit = name => {
    if (visited.has(name)) return;
    visited.add(name);
    const record = byName.get(name);
    if (!record) return;
    for (const edge of dependencyEdges(record)) {
      if (byName.has(edge.name)) visit(edge.name);
    }
    order.push(name);
  };
  for (const name of [...byName.keys()].sort()) visit(name);
  return order.map(name => byName.get(name));
}

/**
 * 这次发布的版本。全部包同一个版本号，不一致就抛错：混着发说不清是候选版还是正式版，也没有对应的标签。
 *
 * @param {Array<{ manifest: { version: string } }>} records
 * @returns {string}
 */
export function releaseVersion(records) {
  const versions = [...new Set(records.map(({ manifest }) => manifest.version))].sort();
  if (versions.length !== 1) throw new Error(`各包的版本不一致：${versions.join('、')}，已停止发布`);
  return versions[0];
}

/**
 * 候选版只能发到 `next`，正式版只能发到 `latest`。
 *
 * 不带 `--tag` 时 pnpm 发到 `latest`：候选版会被当成正式版装给所有人。
 *
 * @param {string} version
 * @param {string} [tag]
 */
export function assertDistTag(version, tag = 'latest') {
  if (isPrerelease(version) && tag !== 'next') {
    throw new Error(`${version} 是候选版，只能发到 next：加上 --tag=next 再跑。`);
  }
  if (!isPrerelease(version) && tag !== 'latest') {
    throw new Error(`${version} 是正式版，只能发到 latest：去掉 --tag=${tag} 再跑。`);
  }
}

/** 一个版本该发到的分发标签：候选版 `next`，正式版 `latest`。 */
export const distTagFor = version => (isPrerelease(version) ? 'next' : 'latest');

/**
 * npm 不记包来自哪个提交，标签是唯一的依据，所以发布的必须就是远端标签指向的提交。
 *
 * @param {string} workspaceRoot
 * @param {string} version
 * @param {string} [remote] 标签所在的仓库，默认是使用方清单里写的平台仓库
 */
export async function assertTaggedCommit(workspaceRoot, version, remote = platformRemote(workspaceRoot)) {
  const run = (command, args) => runCommand(command, args, { cwd: workspaceRoot });
  const tags = await readRemoteTags({ run, remote, version });
  const tag = `v${version}`;
  const tagged = tags.get(tag);
  if (!tagged) throw new Error(`远端没有标签 ${tag}，已停止发布：先给要发的提交打上标签并推到远端。`);
  const head = (await run('git', ['rev-parse', 'HEAD'])).stdout.trim();
  if (head !== tagged) {
    throw new Error(`当前提交 ${head} 不是远端标签 ${tag} 指向的提交 ${tagged}，已停止发布：检出这个标签再发。`);
  }
}

/**
 * 查一个包在 registry 上的版本与标签。没发过（404）是正常结果，标上 `missing`；别的错误抛出，不当成没发过。
 *
 * @param {string} name
 * @param {string} registry
 * @returns {Promise<{ versions: object, 'dist-tags': Record<string, string>, missing?: true }>}
 */
export async function queryPackage(name, registry) {
  const url = `${registry.replace(/\/$/, '')}/${name.replaceAll('/', '%2f')}`;
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    signal: AbortSignal.timeout(30_000)
  }).catch(error => {
    throw new Error(`查询 ${name} 失败，连不上 registry：${error.cause?.message ?? error.message}`);
  });
  if (response.status === 404) return { versions: {}, 'dist-tags': {}, missing: true };
  if (!response.ok) throw new Error(`查询 ${name} 失败，registry 回 ${response.status}`);
  return response.json();
}

/** 分批并发，一批最多 `QUERY_BATCH` 个；结果与输入同序。 */
export async function mapInBatches(items, task) {
  const results = [];
  for (let start = 0; start < items.length; start += QUERY_BATCH) {
    results.push(...(await Promise.all(items.slice(start, start + QUERY_BATCH).map(task))));
  }
  return results;
}

/**
 * 等到每个包的当前版本都能查到、且标签指向它。单次查询出错只影响这一轮，到时限仍没成功才列出来。
 *
 * @param {Array<{ manifest: { name: string, version: string } }>} records
 * @param {object} options
 * @param {(name: string) => Promise<{ versions: object, 'dist-tags': Record<string, string> }>} options.query
 * @param {string} [options.tag]
 * @param {number} [options.rounds]
 * @param {() => Promise<unknown>} [options.sleep]
 * @returns {Promise<Array<{ name: string, version: string, reason: string }>>} 到时限仍没上线的包；全部上线时为空
 */
export async function waitUntilVisible(
  records,
  { query, tag = 'latest', rounds = VISIBLE_ROUNDS, sleep = () => delay(VISIBLE_INTERVAL_MS) }
) {
  const check = async ({ name, version }) => {
    try {
      const { versions, 'dist-tags': tags } = await query(name);
      if (!versions[version]) return { name, version, reason: '还查不到这个版本' };
      return tags[tag] === version ? undefined : { name, version, reason: `${tag} 标签还指向 ${tags[tag]}` };
    } catch (error) {
      return { name, version, reason: error.message };
    }
  };
  let missing = records.map(({ manifest }) => manifest);
  for (let round = 1; missing.length > 0 && round <= rounds; round++) {
    if (round > 1) await sleep();
    missing = (await mapInBatches(missing, check)).filter(Boolean);
  }
  return missing;
}

function runWhoami(registry) {
  return spawnSync(PNPM, ['whoami', '--registry', registry], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32'
  });
}

/**
 * 确认 npm 登录有效，失效就抛错。
 *
 * 登录失效时 npm 对发布请求回 404 而不是 401，看着像包不存在；而且要等发布前置全跑完、发第一个包时才暴露。
 * 只查 npm 官方 registry：本地 Verdaccio 允许匿名发布，没登录也能发，但 `whoami` 会回 401。
 *
 * @param {string} registry
 * @param {(registry: string) => { status: number | null, stdout?: string, stderr?: string, error?: Error }} [runCommand]
 * @returns {string | undefined} 登录的账号名；不需要登录的 registry 返回 `undefined`
 */
export function assertNpmLogin(registry, runCommand = runWhoami) {
  if (!isNpm(registry)) return undefined;
  const result = runCommand(registry);
  if (result.error) throw new Error(`无法查询 npm 登录状态，已停止发布：${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(
      `无法确认 npm 登录，已停止发布：\n${result.stderr.trim()}\n请先运行 npm login --registry=${registry}，再重跑发布。`
    );
  }
  return result.stdout.trim();
}

/**
 * 发到 npm 要过网页 2FA，pnpm 只在输入输出都是终端时才弹验证，接管道或重定向都会失败。
 *
 * @param {{ registry: string, otp?: string }} options
 * @param {{ input: boolean, output: boolean }} [terminal]
 */
export function assertInteractive(
  { registry, otp },
  terminal = { input: Boolean(process.stdin.isTTY), output: Boolean(process.stdout.isTTY) }
) {
  if (!isNpm(registry) || otp || (terminal.input && terminal.output)) return;
  throw new Error(
    '当前不是交互终端，npm 的 2FA 验证弹不出来，已停止发布。\n' +
      '请在系统终端或编辑器的集成终端里直接运行，不要接管道或重定向输出。'
  );
}

/** 同时写终端与日志文件；逐行落盘，进程被中断时也留下停在哪一步。 */
function openJournal(workspaceRoot) {
  const directory = join(workspaceRoot, 'tmp', 'publish');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `${new Date().toISOString().replaceAll(':', '-')}.log`);
  const write = text => appendFileSync(path, `[${new Date().toISOString()}] ${text}\n`);
  const log = text => {
    console.log(text);
    write(text);
  };
  return { path: relative(workspaceRoot, path), write, log };
}

/** 发布一个包。只截下 stderr：stdin 与 stdout 留给终端，网页 2FA 才能用。 */
function publishPackage(root, options) {
  const args = ['publish', '--registry', options.registry, '--no-git-checks'];
  if (options.access) args.push('--access', options.access);
  if (options.tag) args.push('--tag', options.tag);
  if (options.otp) args.push('--otp', options.otp);
  const result = spawnSync(PNPM, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['inherit', 'inherit', 'pipe'],
    shell: process.platform === 'win32'
  });
  if (result.error) throw new Error(`无法启动 pnpm publish：${result.error.message}`);
  return result;
}

/**
 * 逐个发布，遇到第一个失败就停：后面的包可能依赖它。
 *
 * @returns {{ published: number, failed: boolean }}
 */
function publishAll({ pending, options, workspaceRoot, validated, journal }) {
  let published = 0;
  for (const [index, record] of pending.entries()) {
    const directory = relative(workspaceRoot, record.directory);
    assertStableInputs(validated, collectSnapshot(workspaceRoot, { includeArtifacts: false }));
    linkReleasePeers(workspaceRoot, directory);
    const root = resolve(workspaceRoot, resolvePackageRoot(workspaceRoot, directory));
    assertStableInputs(validated, collectSnapshot(workspaceRoot));

    journal.log(
      `▶  [${index + 1}/${pending.length}] 发布 ${label(record.manifest)}（${relative(workspaceRoot, root)}）`
    );
    const { status, signal, stderr } = publishPackage(root, options);
    if (status === 0) {
      journal.write(`✅ registry 已收下 ${label(record.manifest)}`);
      published++;
      continue;
    }

    const failure = explainPublishFailure({ stderr, queryLogin: () => assertNpmLogin(options.registry) });
    if (failure.alreadyPublished) {
      journal.log(`⏭️  跳过（已发布，registry 刚才还没显示）${label(record.manifest)}`);
      continue;
    }
    const rest = pending.slice(index).map(({ name }) => name);
    journal.log(
      [
        stderr.trim(),
        '',
        `❌ ${label(record.manifest)} 发布失败（exit ${status ?? signal}）`,
        `   原因：${failure.reason}`,
        `   下一步：${failure.next}`,
        `   本次已发 ${published} 个，还没发的 ${rest.length} 个：${rest.join('、')}`
      ].join('\n')
    );
    return { published, failed: true };
  }
  return { published, failed: false };
}

const USAGE = `用法：pnpm run publish [--dry-run] [--registry=<url>] [--access=public|restricted] [--tag=<tag>] [--otp=<码>]

按依赖拓扑序顺序发布 packages/*（交互式网页 2FA 可用），等 registry 能查到每个包才算完成。
  --dry-run            只列出将要发布/跳过的包，不真正发布；也可用来查哪些包还没上线
  --registry=<url>     发布目标 registry（默认 https://registry.npmjs.org）
  --access=public      覆盖发布访问级别（默认取各包 publishConfig）
  --tag=<tag>          分发标签：候选版必须写 --tag=next，正式版不写（发到 latest）
  --otp=<码>           认证器 App 的 6 位码（30 秒过期，批量发布建议走网页验证勾「5 分钟」）`;

/** 列出发布顺序里还没发布的包，并逐个打印计划。 */
async function planRelease(order, query, log) {
  const states = await mapInBatches(order, ({ name }) => query(name));
  const pending = order.filter(({ manifest }, index) => !states[index].versions[manifest.version]);
  for (const record of order) {
    log(`${pending.includes(record) ? '🟡 将发布 ' : '⏭️  跳过（已发布）'}${label(record.manifest)}`);
  }
  return pending;
}

/** @returns {Promise<boolean>} 是否全部发布并确认上线 */
async function release(options, workspaceRoot, journal) {
  const order = topologicalOrder(scanPackages(join(workspaceRoot, 'packages')));
  const version = releaseVersion(order);
  assertDistTag(version, options.tag);
  const user = assertNpmLogin(options.registry);
  if (user) journal.log(`🔑 npm 账号：${user}`);
  assertInteractive(options);

  const query = name => queryPackage(name, options.registry);
  const pending = await planRelease(order, query, journal.log);

  let published = 0;
  if (pending.length > 0) {
    await assertTaggedCommit(workspaceRoot, version);
    journal.log(`▶  发布前置校验，通过后发布 ${pending.length} 个包`);
    const validated = runPreflight({ cwd: workspaceRoot });
    journal.log(`📌 发布提交 ${validated.head}`);
    const result = publishAll({ pending, options, workspaceRoot, validated, journal });
    if (result.failed) return false;
    published = result.published;
  }

  journal.log('⏳ 等 registry 显示每个包，通常要几分钟');
  const missing = await waitUntilVisible(order, { query, tag: options.tag });
  if (missing.length > 0) {
    journal.log(
      [
        `⚠️  发布命令都成功了，但 registry 上还有 ${missing.length} 个包没上线：`,
        ...missing.map(item => `   ${label(item)}：${item.reason}`),
        '   下一步：先不要重发，过一会用 pnpm run publish --dry-run 再查；一直不出现就到 npm 包页面确认。'
      ].join('\n')
    );
    return false;
  }
  journal.log(`✅ 完成：发布 ${published}，跳过 ${order.length - published}；registry 上 ${order.length} 个包都能查到`);
  return true;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const workspaceRoot = process.cwd();
  if (options.dryRun) {
    console.log('dry-run：跳过发布前置，不写入 registry。');
    const order = topologicalOrder(scanPackages(join(workspaceRoot, 'packages')));
    const pending = await planRelease(order, name => queryPackage(name, options.registry), console.log);
    console.log(`\n将发布 ${pending.length}，跳过 ${order.length - pending.length}`);
    return;
  }

  const journal = openJournal(workspaceRoot);
  try {
    if (!(await release(options, workspaceRoot, journal))) process.exitCode = 1;
  } catch (error) {
    journal.log(`❌ ${error.message}`);
    process.exitCode = 1;
  }
  console.log(`📄 发布记录：${journal.path}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
