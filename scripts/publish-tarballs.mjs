/**
 * 发布流水线（publish.yml）的发布任务：把打包任务交来的 tgz 逐个发到 npm，不构建、不安装、不执行包里的脚本。
 *
 *   1. 核对清单与每个文件的摘要（`release-manifest.mjs`）；
 *   2. 查 registry。有的包 npm 上还没有就停下：新包登记不了，换不到凭据。已发布的版本要与手上的 tgz 是同一份内容
 *      才跳过，有一个不同也停下。停在这一步时一个也没发；
 *   3. 按清单的顺序逐个 `npm publish`，失败就停，后面的包可能依赖它。重跑从失败处继续；
 *   4. 等 registry 能查到每个包，再核对一遍线上的摘要。
 *
 * 凭据由 npm 现场换取（trusted publishing），这里没有令牌。不改别的分发标签：`npm dist-tag` 要另外授权。
 * 只用 Node 自带模块：发布任务不安装依赖。
 *
 * @example
 * ```bash
 * node scripts/publish-tarballs.mjs --dir=/tmp/aiao-release --manifest-sha256=<sha256> --dry-run
 * ```
 */

import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { assertNpmVersion } from './npm-version.mjs';
import { explainPipelineFailure } from './publish-diagnosis.mjs';
import { assertDistTag, isNpm, label, mapInBatches, queryPackage, waitUntilVisible } from './publish-sequential.mjs';
import { readRelease } from './release-manifest.mjs';

/** 从这个版本起 npm 才会用 GitHub Actions 的身份换发布凭据。 */
const MINIMUM_NPM = '11.5.1';

/**
 * 把要发的包分成四类。
 *
 * @param {import('./release-manifest.mjs').ReleasePackage[]} packages
 * @param {(name: string) => Promise<{ versions: object, missing?: true }>} query
 * @returns {Promise<{ missing: object[], pending: object[], published: object[], different: object[] }>}
 *   registry 上没有这个包的、有包但没有这个版本的、已发且内容相同的、已发但内容不同的（带线上的 `online` 摘要）
 */
export async function comparePackages(packages, query) {
  const states = await mapInBatches(packages, async item => {
    const { versions, missing = false } = await query(item.name);
    const online = versions[item.version];
    return { ...item, missing, exists: Boolean(online), online: online?.dist?.integrity };
  });
  return {
    missing: states.filter(({ missing }) => missing),
    pending: states.filter(({ exists, missing }) => !exists && !missing),
    published: states.filter(({ exists, online, integrity }) => exists && online === integrity),
    different: states.filter(({ exists, online, integrity }) => exists && online !== integrity)
  };
}

/** 新包登记不了 trusted publisher，发到它一定失败；先发出去的就成了半个版本，所以一个也不发。 */
function assertAllKnown({ missing }) {
  if (missing.length === 0) return;
  throw new Error(
    [
      `npm 上还没有这 ${missing.length} 个包，已停止发布，这次一个也没发：`,
      ...missing.map(item => `   ${label(item)}`),
      '   原因：包在 npm 上存在之后才能登记，流水线发不了新包的第一版。',
      '   下一步：这个版本整批用 pnpm run publish 在本机发（候选版加 --tag=next）；下次用流水线发布的前一刻，再运行 pnpm release:trust 登记新包。'
    ].join('\n')
  );
}

function assertSameContent({ different }) {
  if (different.length === 0) return;
  throw new Error(
    [
      `registry 上有 ${different.length} 个包与这次打的内容不同，已停止发布：`,
      ...different.map(item => `   ${label(item)}：线上 ${item.online}，这次 ${item.integrity}`),
      '   原因：这个版本已经由另一次构建发过。',
      '   下一步：',
      '   - 重新触发了一次运行：回到上次那次运行点 Re-run failed jobs，用同一批文件续发。',
      '   - 在同一次运行里点过 Re-run all jobs，或那批文件过期了：续发不了，再点哪个都会停在这里，换一个新版本号发。'
    ].join('\n')
  );
}

/** 发布一个 tgz。只截下 stderr，成功时不打印：里面是逐个文件的清单。 */
function publishTarball({ file }, { directory, registry, tag }) {
  const args = ['publish', join(directory, file), '--registry', registry, '--access', 'public', '--tag', tag];
  args.push('--ignore-scripts', '--loglevel=verbose');
  // 写明要来源证明：不写时 npm 生成失败也照样发布
  if (isNpm(registry)) args.push('--provenance');
  const result = spawnSync('npm', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'inherit', 'pipe'] });
  if (result.error) throw new Error(`无法启动 npm publish：${result.error.message}`);
  return result;
}

function describeFailure({ item, result, failure, rest, sent }) {
  return [
    result.stderr.trim(),
    '',
    `${label(item)} 发布失败（exit ${result.status ?? result.signal}）`,
    `   原因：${failure.reason}`,
    `   下一步：${failure.next}`,
    `   本次已发 ${sent} 个，还没发的 ${rest.length} 个：${rest.map(({ name }) => name).join(' ')}`
  ].join('\n');
}

/** 逐个发布，遇到第一个失败就抛错。返回这次发出去的个数。 */
function publishAll(pending, options, log) {
  let sent = 0;
  for (const [index, item] of pending.entries()) {
    log(`▶  [${index + 1}/${pending.length}] 发布 ${label(item)}`);
    const result = publishTarball(item, options);
    if (result.status === 0) {
      sent++;
      continue;
    }
    const failure = explainPipelineFailure(result.stderr);
    if (!failure.alreadyPublished) {
      throw new Error(describeFailure({ item, result, failure, rest: pending.slice(index), sent }));
    }
    log(`⏭️  跳过（已发布，registry 刚才还没显示）${label(item)}`);
  }
  return sent;
}

async function confirmOnline(packages, { tag, query, sleep }) {
  const records = packages.map(manifest => ({ manifest }));
  const missing = await waitUntilVisible(records, { query, tag, sleep });
  if (missing.length > 0) {
    throw new Error(
      [
        `发布命令都成功了，但 registry 上还有 ${missing.length} 个包没上线：`,
        ...missing.map(item => `   ${label(item)}：${item.reason}`),
        '   下一步：过一会点 Re-run failed jobs 再查一遍；一直不出现就到 npm 包页面确认。'
      ].join('\n')
    );
  }
  assertSameContent(await comparePackages(packages, query));
}

/**
 * 发布整个目录。
 *
 * @param {object} options
 * @param {string} options.directory
 * @param {string} options.digest 清单的 sha256，由打包任务报出
 * @param {string} options.registry
 * @param {boolean} options.dryRun 只核对并列出计划
 * @param {(text: string) => void} options.log
 * @param {() => Promise<unknown>} [options.sleep] 等上线时两次查询之间的等待，供用例替换
 * @returns {Promise<string>} 一句结论
 */
export async function publishRelease({ directory, digest, registry, dryRun, log, sleep }) {
  const { version, tag, commit, packages } = readRelease(directory, digest);
  assertDistTag(version, tag);
  log(`📦 ${version}，提交 ${commit}，${packages.length} 个包，发到 ${tag}`);

  const query = name => queryPackage(name, registry);
  const plan = await comparePackages(packages, query);
  assertAllKnown(plan);
  assertSameContent(plan);
  const waiting = new Set(plan.pending.map(({ name }) => name));
  for (const item of packages)
    log(`${waiting.has(item.name) ? '🟡 将发布 ' : '⏭️  跳过（已发布，内容一致）'}${label(item)}`);
  if (dryRun)
    return `${version} 将发布 ${plan.pending.length} 个包到 ${tag}，跳过 ${plan.published.length} 个；没有发布`;

  assertNpmVersion(MINIMUM_NPM, '用 GitHub Actions 的身份发布');
  const sent = publishAll(plan.pending, { directory, registry, tag }, log);
  log('⏳ 等 registry 显示每个包，通常要几分钟');
  await confirmOnline(packages, { tag, query, sleep });
  return `${version} 发布完成：发布 ${sent} 个，跳过 ${packages.length - sent} 个；${packages.length} 个包都已在 ${tag} 上线`;
}

const USAGE =
  '用法：node scripts/publish-tarballs.mjs --dir=<目录> --manifest-sha256=<sha256> [--registry=<url>] [--dry-run]';

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      'manifest-sha256': { type: 'string' },
      registry: { type: 'string', default: 'https://registry.npmjs.org' },
      'dry-run': { type: 'boolean', default: false }
    }
  });
  if (!values.dir || !values['manifest-sha256']) throw new Error(USAGE);
  const conclusion = await publishRelease({
    directory: resolve(values.dir),
    digest: values['manifest-sha256'],
    registry: values.registry,
    dryRun: values['dry-run'],
    log: console.log
  });
  console.log(`✅ ${conclusion}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${conclusion}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`❌ ${error.message}`);
    process.exitCode = 1;
  });
}
