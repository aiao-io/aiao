/**
 * 发版前核对 aiao-io 里的使用方（US-606）：都登记了，都升级到候选版，各自的 CI 全绿。
 *
 * 由 `release-preflight.mjs` 在耗时的构建之前执行，也可以单独跑来看还差谁。版本取自 `packages/rx/package.json`：
 *
 * - 候选版（带 `-`）只扫描：组织里每个没归档的仓库，用到平台包就必须登记或写明理由排除；
 * - 正式版再核对：远端最新的候选标签与要发的提交只差版本号和文档；每个使用方的升级 PR 装的是候选版、CI 全绿、
 *   固定的提交对得上；平台自己在候选提交上的全量与部署验收也绿。
 *
 * 检查只读 GitHub，用本机 `gh` 的登录。任何一处读不全都当作不通过；没有跳过检查的参数。
 * 闭源仓库的名字只印在终端：不走 Nx（它把输出存进缓存），也不写进发布记录。
 *
 * 加 `--report` 时，把结论写成当前提交上的一条状态（`release / downstream`），发布流水线 publish.yml 发布前核对它。
 * 状态是公开的，里面只有版本号与通过与否。
 *
 * @example
 * ```bash
 * AIAO_PRIVATE_DOWNSTREAM_LIST=~/aiao-private-downstream.json node scripts/release-downstream-gate.mjs
 * AIAO_PRIVATE_DOWNSTREAM_LIST=~/aiao-private-downstream.json node scripts/release-downstream-gate.mjs --report
 * ```
 */

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { candidateDrift, isPrerelease, latestCandidate, readRemoteTags } from './release-downstream/candidate.mjs';
import { runCommand } from './release-downstream/command.mjs';
import {
  DOWNSTREAM_LIST,
  EXCLUSION_REASONS,
  listingProblems,
  loadDownstream,
  platformRemote,
  platformRepository,
  PRIVATE_LIST_VARIABLE
} from './release-downstream/downstream-list.mjs';
import { findUpgradePull, listedEvidence, pinProblems, pullEvidence } from './release-downstream/evidence.mjs';
import { createGitHub } from './release-downstream/github.mjs';
import { isManifest, isVersionFile, readPlatform } from './release-downstream/platform.mjs';
import { DOWNSTREAM_CONTEXT, reportDownstream } from './release-downstream/status.mjs';
import { listed, shortCommit } from './release-downstream/text.mjs';
import { assertCleanSnapshot, assertStableInputs, collectSnapshot } from './release-preflight.mjs';

const RX_PACKAGE = 'packages/rx/package.json';
const MAX_LISTED_USES = 3;
const MAX_LISTED_FILES = 10;

/** 使用方开升级 PR 的分支；候选版与正式版用同一条。 */
const upgradeBranch = version => `chore/aiao-rx-${version}`;

/** 读一个仓库时出的错算这个仓库的问题：其余仓库照查，一次列全。 */
const readingFailure = error => ({ problems: [error.message] });

async function scanRepository({ github, platform }, { name, defaultBranch }) {
  const files = (await github.listFiles(name, defaultBranch)).filter(({ path }) => isManifest(path));
  const uses = await Promise.all(
    files.map(async ({ path, sha }) =>
      platform.mentions(path, await github.readBlob(name, sha)).map(use => `${use}（${path}）`)
    )
  );
  return uses.flat();
}

/** 没归档、没登记也没排除的仓库，用到平台包就是问题。 */
async function scanOrganization(context, repositories) {
  const { platform, consumers, excluded } = context.downstream;
  const known = new Set([platform, ...consumers, ...excluded].map(({ repository }) => repository));
  const unknown = repositories.filter(({ name, archived }) => !archived && !known.has(name));
  const scanned = await Promise.all(
    unknown.map(async repository => {
      const place = repository.private ? `${PRIVATE_LIST_VARIABLE} 指向的文件` : DOWNSTREAM_LIST;
      const { problems } = await scanRepository(context, repository).then(
        uses => ({
          problems: uses.length > 0 ? [`用到平台包却没有登记：${listed(uses, MAX_LISTED_USES)}；写进 ${place}`] : []
        }),
        readingFailure
      );
      return problems.map(message => ({ repository: repository.name, private: repository.private, message }));
    })
  );
  return { scanned: unknown.length, problems: scanned.flat() };
}

async function readVersionFiles(github, repository, files) {
  const wanted = files.filter(({ path }) => isVersionFile(path));
  return new Map(
    await Promise.all(wanted.map(async ({ path, sha }) => [path, await github.readBlob(repository, sha)]))
  );
}

async function inspectConsumer({ github, platform, candidate, version, sleep }, { repository, checks }, base) {
  const branch = upgradeBranch(version);
  const pull = await findUpgradePull({ github, repository, base, branch, sleep });
  if (!pull) return { problems: [`没有升级 PR：要有一个从 ${branch} 到 ${base}、没合并的 PR`] };

  const { commit, url } = pull;
  const files = await github.listFiles(repository, commit);
  const [versions, evidence] = await Promise.all([
    readVersionFiles(github, repository, files),
    pullEvidence({ github, repository, commit }, checks)
  ]);
  return {
    problems: [
      ...(pull.conflicted ? [`升级 PR 与 ${base} 有冲突：${url}`] : []),
      ...platform.versionProblems(versions, candidate),
      ...evidence.problems
    ],
    notes: pull.behind > 0 ? [`升级 PR 落后 ${base} ${pull.behind} 个提交，合并前要更新：${url}`] : [],
    row: { commit, url, runs: evidence.runs },
    files
  };
}

/** 固定提交要等全部升级 PR 的提交都读到之后才能比。 */
async function inspectPins(github, { repository, pins }, inspected) {
  const { files } = inspected.get(repository);
  if (!files) return [];
  const problems = await Promise.all(
    pins.map(async pin => {
      const file = files.find(({ path }) => path === pin.file);
      const text = file ? await github.readBlob(repository, file.sha) : '';
      return pinProblems({ pin, text, commit: inspected.get(pin.repository)?.row?.commit });
    })
  );
  return problems.flat();
}

async function inspectConsumers(context, repositories) {
  const branches = new Map(repositories.map(({ name, defaultBranch }) => [name, defaultBranch]));
  const archived = new Set(repositories.filter(repository => repository.archived).map(({ name }) => name));
  const consumers = context.downstream.consumers.filter(
    ({ repository }) => branches.has(repository) && !archived.has(repository)
  );
  const inspected = new Map(
    await Promise.all(
      consumers.map(async consumer => [
        consumer.repository,
        await inspectConsumer(context, consumer, branches.get(consumer.repository)).catch(readingFailure)
      ])
    )
  );
  const results = await Promise.all(
    consumers.map(async consumer => {
      const { problems, notes = [], row } = inspected.get(consumer.repository);
      const pinned = await inspectPins(context.github, consumer, inspected).catch(error => [error.message]);
      const owned = message => ({ repository: consumer.repository, private: consumer.private, message });
      return {
        problems: [...problems, ...pinned].map(owned),
        notes: notes.map(owned),
        rows: row ? [{ repository: consumer.repository, private: consumer.private, ...row }] : []
      };
    })
  );
  return {
    problems: results.flatMap(({ problems }) => problems),
    notes: results.flatMap(({ notes }) => notes),
    rows: results.flatMap(({ rows }) => rows)
  };
}

/** 平台自己：候选版之后没再改代码，候选提交上的全量与部署验收也绿。 */
async function inspectPlatform({ run, github, downstream, candidate, version }) {
  const { repository, checks } = downstream.platform;
  const head = await run('git', ['rev-parse', 'HEAD']);
  const [drifted, evidence] = await Promise.all([
    candidateDrift({
      run,
      from: candidate.commit,
      to: head.stdout.trim(),
      candidateVersion: candidate.version,
      version
    }),
    listedEvidence({ github, repository, commit: candidate.commit }, checks)
  ]);
  const problems = [
    ...(drifted.length > 0 ?
      [`${candidate.tag} 之后又改了代码，要再出一个候选版：${listed(drifted, MAX_LISTED_FILES)}`]
    : []),
    ...evidence.problems
  ];
  return {
    problems: problems.map(message => ({ repository, private: false, message })),
    rows: [{ repository, private: false, commit: candidate.commit, runs: evidence.runs }]
  };
}

const archivedNotes = ({ consumers }, repositories) =>
  consumers
    .filter(({ repository }) => repositories.some(({ name, archived }) => archived && name === repository))
    .map(({ repository, private: isPrivate }) => ({
      repository,
      private: isPrivate,
      message: '已归档，不再要求升级；从清单里删掉它'
    }));

/**
 * 跑完整个检查，返回结果，不打印也不退出。清单读不到、没有登录、列不全仓库时抛错。
 *
 * @param {{ workspaceRoot: string, env: NodeJS.ProcessEnv, run?: typeof runCommand, sleep?: (ms: number) => Promise<unknown> }} options
 *   `run` 与 `sleep` 供用例替换，不联网也不等待
 */
export async function checkRelease({ workspaceRoot, env, run = runCommand, sleep }) {
  const inWorkspace = (command, args, options) => run(command, args, { ...options, cwd: workspaceRoot });
  const { version } = JSON.parse(readFileSync(join(workspaceRoot, RX_PACKAGE), 'utf8'));
  const downstream = loadDownstream({ workspaceRoot, env });
  const github = createGitHub({ organization: downstream.organization, run: inWorkspace, sleep });
  const repositories = await github.listRepositories();
  const context = { run: inWorkspace, sleep, version, downstream, github, platform: readPlatform(workspaceRoot) };

  const scan = await scanOrganization(context, repositories);
  const report = {
    version,
    scanned: scan.scanned,
    problems: [...listingProblems(downstream, repositories), ...scan.problems],
    notes: archivedNotes(downstream, repositories),
    excluded: downstream.excluded,
    rows: []
  };
  if (isPrerelease(version)) return report;

  const { repository } = downstream.platform;
  const remote = platformRemote(workspaceRoot);
  const candidate = latestCandidate(await readRemoteTags({ run: inWorkspace, remote, version, sleep }), version);
  if (!candidate) {
    const message = `远端没有候选标签 v${version}-rc.N：先发候选版，让使用方升级并测试`;
    return { ...report, problems: [...report.problems, { repository, private: false, message }] };
  }

  const stable = { ...context, candidate };
  const [own, consumers] = await Promise.all([
    inspectPlatform(stable).catch(error => ({
      problems: [{ repository, private: false, message: error.message }],
      rows: []
    })),
    inspectConsumers(stable, repositories)
  ]);
  return {
    ...report,
    candidate,
    problems: [...report.problems, ...own.problems, ...consumers.problems],
    notes: [...report.notes, ...consumers.notes],
    rows: [...own.rows, ...consumers.rows]
  };
}

const nameOf = ({ repository, private: isPrivate }) => (isPrivate ? `${repository}（闭源）` : repository);

/** 把结果排成终端里看的文字。 */
export function formatReport({ version, candidate, scanned, problems, notes, excluded, rows }) {
  const scope =
    candidate ? `候选版 ${candidate.tag}，提交 ${shortCommit(candidate.commit)}`
    : isPrerelease(version) ? '候选版只查登记'
    : '还没有候选版';
  const lines = [`使用方检查 ${version}：${scope}；扫描了 ${scanned} 个没登记的仓库`];
  for (const row of rows) {
    lines.push(`  ${nameOf(row)}  ${shortCommit(row.commit)}${row.url ? `  ${row.url}` : ''}`);
    lines.push(...row.runs.map(({ workflow, url, reruns }) => `    ${workflow}  ${url}  重跑 ${reruns} 次`));
  }
  // 是不是真的停止维护，脚本判断不了：每次都列出来，由发布的人看
  lines.push(...excluded.map(item => `  已排除 ${nameOf(item)}：${EXCLUSION_REASONS[item.reason]}，${item.note}`));
  lines.push(...notes.map(note => `⚠️  ${nameOf(note)}：${note.message}`));
  if (problems.length > 0) lines.push(`❌ 使用方检查没通过，${problems.length} 处：`);
  lines.push(...problems.map(problem => `  - ${nameOf(problem)}：${problem.message}`));
  if (problems.length === 0) lines.push('✅ 使用方检查通过');
  if ([...rows, ...excluded, ...notes, ...problems].some(item => item.private)) {
    lines.push('标着「闭源」的名字只显示在这里，不要写进本仓库的文件、提交说明或 PR。');
  }
  return lines.join('\n');
}

/** 只认 `--help` 与 `--report`：没有跳过或放宽检查的参数。 */
export function parseArgs(argv) {
  const options = { help: false, report: false };
  for (const argument of argv) {
    if (argument === '--help' || argument === '-h') options.help = true;
    else if (argument === '--report') options.report = true;
    else throw new Error(`未知参数：${argument}`);
  }
  return options;
}

const USAGE = `用法：node scripts/release-downstream-gate.mjs [--report]

核对 aiao-io 里的使用方有没有登记、有没有升级到候选版并测试通过。本机发布的前置会自动执行它。
检查只读 GitHub，要先 gh auth login；${PRIVATE_LIST_VARIABLE} 指向本机上的闭源使用方清单。
  --report  把结论写成当前提交上的状态「${DOWNSTREAM_CONTEXT}」，发布流水线要看到它通过才发布。
            工作区要干净、提交要已经推到 GitHub；状态里只有版本号与通过与否，不带仓库名`;

/**
 * 跑检查并打印报告。
 *
 * @returns {Promise<{ version: string, passed: boolean }>}
 */
async function printCheck(workspaceRoot) {
  const report = await checkRelease({ workspaceRoot, env: process.env });
  console.log(formatReport(report));
  return { version: report.version, passed: report.problems.length === 0 };
}

/** 状态写在提交上，所以查的必须就是那个提交的内容：工作区要干净，检查期间也不能变。 */
async function checkAndReport(workspaceRoot) {
  const read = () => collectSnapshot(workspaceRoot, { includeArtifacts: false });
  const before = read();
  assertCleanSnapshot(before);
  const result = await printCheck(workspaceRoot);
  assertStableInputs(before, read());
  const repository = platformRepository(workspaceRoot);
  await reportDownstream({ ...result, repository, commit: before.head });
  console.log(`已写到 ${repository} 的提交 ${shortCommit(before.head)}：${DOWNSTREAM_CONTEXT}`);
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const { passed } = await (options.report ? checkAndReport : printCheck)(process.cwd());
  if (!passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`❌ 使用方检查没有跑完：${error.message}`);
    process.exitCode = 1;
  });
}
