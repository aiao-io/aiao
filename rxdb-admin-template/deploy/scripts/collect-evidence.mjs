/**
 * 汇总本地预演的证据（ADMIN-US-217），Nx 目标 `rxdb-admin-template:collect-evidence`（`-- --out <目录> [--force]`，默认
 * `deploy/evidence/local-preview-<日期>/`）：从 `.state/` 取各验收脚本最近一次的结果、发布记录与对部署地址跑的 e2e 记录，
 * 写成可以入库的 JSON（每个 AC 一份）与产品结构导出 `ac1-product-schema.sql`。
 * ADMIN-US-270（D-39，本地版）的结果另以 `us270-` 开头，不与上面按 ADMIN-US-217 的 AC 编号的 `ac*-` 文件撞名：
 * `us270-ac11-backup-drill.json`（`backup-drill` 的整库备份与恢复）、`us270-ac7-edge-resource.json` 与 `us270-growth.json`
 * （`admin-collaboration:benchmark-edge` 与 `benchmark-growth` 的报告：两个基准只在设了 `BENCH_OUT` 时写报告，CI 的部署验收
 * 把它指到 `.state/acceptance/benchmark-edge-<时刻>.json` 与 `benchmark-growth-<时刻>.json`；本机要收集时同样设好再跑）。
 * 输出目录：不存在或为空就直接写；非空时只有在 `deploy/evidence/` 之下并加 `--force` 才先清空再写，其余一律报错退出、
 * 不删任何东西（默认目录同一天重跑也是如此：已有证据不静默抹掉，见 `lib/evidence-target.mjs`）。
 * 先把要写的内容全部取到手，再动输出目录：缺哪项验收结果时，已有的证据原样留着。
 * 写完之后逐字节搜 `.env.local` 里每个密钥的原值，出现任何一个就删掉输出并报错——证据文件不得带密钥。
 * 所有证据都是本地预演（⚠️），不能替代真实部署环境的证据。
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv, secretNames } from './lib/env.mjs';
import { parseEvidenceArgs, planEvidenceOutput } from './lib/evidence-target.mjs';
import { deploymentsFile, productRoot, stateRoot } from './lib/paths.mjs';
import { readRecords } from './lib/releases.mjs';

const acceptance = path.join(stateRoot, 'acceptance');
/** 已入库的证据都在这下面（`local-preview-<日期>/`）。 */
const evidenceRoot = path.join(productRoot, 'deploy', 'evidence');
/** 某类结果里最新的一个（文件名带时刻，按字典序即按时间）。 */
async function latest(prefix) {
  const names = (await readdir(acceptance)).filter(name => name.startsWith(prefix)).sort();
  if (!names.length) throw new Error(`还没有 ${prefix} 的结果`);
  return path.join(acceptance, names.at(-1));
}
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const note = '本地预演栈（deploy/local，自托管 Supabase）上的结果，⚠️ 不能替代真实部署环境的证据';
/** 两个基准在自己起的临时容器（同一镜像的 PostgreSQL 与 edge-runtime）里跑，不打预演栈。 */
const benchmarkNote =
  '基准自己起的临时 PostgreSQL 与 edge-runtime 容器（与预演栈同一镜像）上的结果，⚠️ 不能替代真实部署环境的证据';
/** 回滚演练里的浏览器冒烟（`smoke-<端>` 项目）：归到 AC#8。 */
const isSmoke = run => run.kind === 'smoke' || run.args.some(arg => String(arg).startsWith('smoke-'));

async function main() {
  // 参数与输出目录先校验：不满足规则就在这里报错退出，此时还没读任何结果、没删任何东西
  const { out, replace } = await planEvidenceOutput(parseEvidenceArgs(process.argv.slice(2)), {
    evidenceRoot,
    date: new Date().toISOString().slice(0, 10)
  });
  const records = await readRecords(deploymentsFile);
  const runs = await readRecords(path.join(stateRoot, 'acceptance.jsonl'));
  const migration = await latest('migration-check-');
  const files = {
    'ac1-migration-check.json': { note, ...(await readJson(path.join(migration, 'summary.json'))) },
    'ac2-deployments.json': { note, records },
    'ac2-failure-drill.json': { note, ...(await readJson(await latest('failure-drill-'))) },
    'ac3-env-check.json': { note, ...(await readJson(await latest('env-check-'))) },
    'ac4-otp.json': {
      note: `${note}；验证码邮件经本地收件服务（inbucket）读取，不是真实邮箱`,
      runs: runs.filter(run => run.kind === 'otp')
    },
    'ac5-e2e.json': { note, runs: runs.filter(run => run.kind === 'e2e' && !isSmoke(run)) },
    'ac6-retention.json': { note, ...(await readJson(await latest('retention-'))) },
    'ac7-monitor.json': { note, ...(await readJson(await latest('monitor-'))) },
    'ac8-rollback-drill.json': {
      note,
      ...(await readJson(await latest('rollback-drill-'))),
      smokeRuns: runs.filter(isSmoke)
    },
    'us270-ac11-backup-drill.json': {
      note: `${note}；逻辑备份恢复到同一服务器上的新库，不是平台的每日物理备份与按时间点恢复`,
      ...(await readJson(await latest('backup-drill-')))
    },
    'us270-ac7-edge-resource.json': {
      note: `${benchmarkNote}；托管平台的冷启动与 CPU 计量不在本地验证`,
      ...(await readJson(await latest('benchmark-edge-')))
    },
    'us270-growth.json': { note: benchmarkNote, ...(await readJson(await latest('benchmark-growth-'))) }
  };
  const env = await loadEnv();
  const values = secretNames.filter(name => name !== 'ANON_KEY').map(name => [name, env[name]]);
  values.push(['JWT_KEYS#d', JSON.parse(env.JWT_KEYS).find(key => key.d).d]);
  values.push(['JWT_SECRET#jwk', Buffer.from(env.JWT_SECRET, 'utf8').toString('base64url')]);

  // 内容与密钥都取到手了，才动输出目录
  if (replace) await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const [name, content] of Object.entries(files))
    await writeFile(path.join(out, name), `${JSON.stringify(content, null, 2)}\n`);
  await copyFile(path.join(migration, 'product-schema.sql'), path.join(out, 'ac1-product-schema.sql'));

  const leaks = [];
  for (const name of await readdir(out)) {
    const text = await readFile(path.join(out, name), 'utf8');
    for (const [secret, value] of values) if (text.includes(value)) leaks.push(`${name}: ${secret}`);
  }
  if (leaks.length) {
    await rm(out, { recursive: true, force: true });
    throw new Error(`证据里出现了密钥，已删除输出：${leaks.join('、')}`);
  }
  console.info(
    `✅ 证据已写到 ${path.relative(process.cwd(), out)}（${Object.keys(files).length + 1} 个文件，不含任何密钥原值）`
  );
}

await main();
