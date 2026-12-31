/**
 * 证据的内容与写出（ADMIN-US-217、ADMIN-US-270，`collect-evidence.mjs` 用）。
 *
 * 分成读与写两步：先把要写的内容全部取到手，缺哪项验收结果就在读的这一步报错，已有的证据原样留着；写的那一步才动输出目录，
 * 写完逐字节搜密钥原值，出现任何一个就删掉输出。
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { secretNames } from './env.mjs';
import { readRecords } from './releases.mjs';

const note = '本地预演栈（deploy/local，自托管 Supabase）上的结果，⚠️ 不能替代真实部署环境的证据';
/** 两个基准在自己起的临时容器（同一镜像的 PostgreSQL 与 edge-runtime）里跑，不打预演栈。 */
const benchmarkNote =
  '基准自己起的临时 PostgreSQL 与 edge-runtime 容器（与预演栈同一镜像）上的结果，⚠️ 不能替代真实部署环境的证据';
/** 回滚演练里的浏览器冒烟（`smoke-<端>` 项目）：归到 AC#8。 */
const isSmoke = run => run.kind === 'smoke' || run.args.some(arg => String(arg).startsWith('smoke-'));

const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

/**
 * 从 `.state/` 取各验收脚本最近一次的结果、发布记录与对部署地址跑的 e2e 记录。
 * @param {string} stateRoot `deploy/local/.state/`
 * @returns {Promise<{ files: Record<string, object>, productSchema: string }>} `files` 是文件名到 JSON 内容，`productSchema` 是产品结构导出的路径
 */
export async function readEvidence(stateRoot) {
  const acceptance = path.join(stateRoot, 'acceptance');
  const names = await readdir(acceptance);
  /** 某类结果里最新的一个（文件名带时刻，按字典序即按时间）。 */
  const latest = prefix => {
    const found = names.filter(name => name.startsWith(prefix)).sort();
    if (!found.length) throw new Error(`还没有 ${prefix} 的结果`);
    return path.join(acceptance, found.at(-1));
  };
  const records = await readRecords(path.join(stateRoot, 'deployments.jsonl'));
  const runs = await readRecords(path.join(stateRoot, 'acceptance.jsonl'));
  const migration = latest('migration-check-');
  const files = {
    'ac1-migration-check.json': { note, ...(await readJson(path.join(migration, 'summary.json'))) },
    'ac2-deployments.json': { note, records },
    'ac2-failure-drill.json': { note, ...(await readJson(latest('failure-drill-'))) },
    'ac3-env-check.json': { note, ...(await readJson(latest('env-check-'))) },
    'ac4-otp.json': {
      note: `${note}；验证码邮件经本地收件服务（inbucket）读取，不是真实邮箱`,
      runs: runs.filter(run => run.kind === 'otp')
    },
    'ac5-e2e.json': { note, runs: runs.filter(run => run.kind === 'e2e' && !isSmoke(run)) },
    'ac6-retention.json': { note, ...(await readJson(latest('retention-'))) },
    'ac7-monitor.json': { note, ...(await readJson(latest('monitor-'))) },
    'ac8-rollback-drill.json': {
      note,
      ...(await readJson(latest('rollback-drill-'))),
      smokeRuns: runs.filter(isSmoke)
    },
    'us270-ac11-backup-drill.json': {
      note: `${note}；逻辑备份恢复到同一服务器上的新库，不是平台的每日物理备份与按时间点恢复`,
      ...(await readJson(latest('backup-drill-')))
    },
    'us270-ac7-edge-resource.json': {
      note: `${benchmarkNote}；托管平台的冷启动与 CPU 计量不在本地验证`,
      ...(await readJson(latest('benchmark-edge-')))
    },
    'us270-growth.json': { note: benchmarkNote, ...(await readJson(latest('benchmark-growth-'))) }
  };
  return { files, productSchema: path.join(migration, 'product-schema.sql') };
}

/** 要在证据里搜的密钥原值：ANON_KEY 本来就公开，不算；签名私钥与对称密钥另按它们在 JWK 里的写法搜。 */
function secretValues(env) {
  const values = secretNames.filter(name => name !== 'ANON_KEY').map(name => [name, env[name]]);
  values.push(['JWT_KEYS#d', JSON.parse(env.JWT_KEYS).find(key => key.d).d]);
  values.push(['JWT_SECRET#jwk', Buffer.from(env.JWT_SECRET, 'utf8').toString('base64url')]);
  return values;
}

/**
 * 写证据并核对不含密钥。
 * @param {Awaited<ReturnType<typeof readEvidence>>} evidence
 * @param {{ out: string, replace: boolean, env: Record<string, string> }} options `replace` 为 true 时先清空 `out`；`env` 是预演栈的密钥
 * @returns {Promise<number>} 写了几个文件
 */
export async function writeEvidence({ files, productSchema }, { out, replace, env }) {
  const values = secretValues(env);
  if (replace) await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const [name, content] of Object.entries(files))
    await writeFile(path.join(out, name), `${JSON.stringify(content, null, 2)}\n`);
  await copyFile(productSchema, path.join(out, 'ac1-product-schema.sql'));

  const written = await readdir(out);
  const leaks = [];
  for (const name of written) {
    const text = await readFile(path.join(out, name), 'utf8');
    for (const [secret, value] of values) if (text.includes(value)) leaks.push(`${name}: ${secret}`);
  }
  if (leaks.length) {
    await rm(out, { recursive: true, force: true });
    throw new Error(`证据里出现了密钥，已删除输出：${leaks.join('、')}`);
  }
  return written.length;
}
