import { execFileSync } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { scanArtifacts, scanFiles, SERVER_ONLY_VARIABLES } from '../../scripts/check-secrets.mjs';
import { frameworks, productRoot } from './lib/paths.mjs';
import { installedSql } from './lib/stack.mjs';

const configFields = ['supabaseUrl', 'supabaseKey', 'quota'];
const quotaFields = ['versions', 'storage', 'share', 'historyHint'];
/** 要逐字节比对原值的服务端变量：与仓库侧扫描的服务端变量名清单同一份（测试侧连接串、部署环境密钥都已在其中）。 */
const secretEnvironmentVariables = SERVER_ONLY_VARIABLES;
/** 部署的两个函数：报告里的计数项、命令行参数与构建好的标志文件。 */
const functions = [
  { finding: 'functionFindings', target: 'function', flag: 'function-artifact', entry: 'dist/collaboration.js' },
  { finding: 'shopFunctionFindings', target: 'shopFunction', flag: 'shop-function-artifact', entry: 'dist/shop.js' }
];
const flags = [
  ...frameworks.flatMap(name => [`${name}-artifact`, `${name}-origin`]),
  ...functions.map(({ flag }) => flag)
];

function publicOrigin(value, allowLoopback) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
  const loopback = allowLoopback && url.protocol === 'http:' && url.hostname === '127.0.0.1';
  return url.protocol === 'https:' || loopback ? url : null;
}

function hasFields(value, fields) {
  return (
    value &&
    typeof value === 'object' &&
    Object.keys(value).length === fields.length &&
    fields.every(field => Object.hasOwn(value, field))
  );
}

function isPublicKey(key) {
  if (typeof key !== 'string') return false;
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    const payload = Buffer.from(key.split('.')[1], 'base64url').toString('utf8');
    return JSON.parse(payload)?.role === 'anon';
  } catch {
    return false;
  }
}

async function configIssue(value, fetchImpl, secretValues) {
  const origin = publicOrigin(value, true);
  if (!origin) return 'origin';
  try {
    const response = await fetchImpl(new URL('/collaboration-api/config', origin), {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) return 'http';
    const body = await response.text();
    if (secretValues.some(secret => body.includes(secret))) return 'secretValue';
    const config = JSON.parse(body);
    if (!hasFields(config, configFields)) return 'fields';
    if (!publicOrigin(config.supabaseUrl, origin.protocol === 'http:')) return 'supabaseUrl';
    if (!isPublicKey(config.supabaseKey)) return 'supabaseKey';
    const { quota } = config;
    if (!hasFields(quota, quotaFields)) return 'quota';
    if (!quotaFields.every(field => Number.isSafeInteger(quota[field]) && quota[field] > 0) || quota.share > 100)
      return 'quota';
    return null;
  } catch {
    return 'response';
  }
}

/** 查找部署环境中已提供的密钥原值，按文件与密钥计数。 */
async function countExactMatches(files, secretValues) {
  if (secretValues.length === 0) return 0;
  let count = 0;
  for (const file of files) {
    const content = await readFile(file);
    count += secretValues.filter(secret => content.includes(secret)).length;
  }
  return count;
}

/** 部署出去的两种目录：构建好的标志文件，以及用哪种规则扫。函数是服务端代码，可以出现服务端变量名，只查值。 */
const pageArtifact = { entry: 'index.html', scan: directory => scanArtifacts([directory]) };
const functionArtifact = entry => ({ entry, scan: (_directory, files) => scanFiles(files) });

async function artifactFindings(directory, { entry, scan }, secretValues) {
  try {
    const built = await lstat(path.join(directory, entry));
    if (!built.isFile() || built.size === 0) return null;
    const files = await readdir(directory, { withFileTypes: true, recursive: true });
    if (files.some(file => file.isSymbolicLink())) return null;
    const paths = files.filter(file => file.isFile()).map(file => path.join(file.parentPath, file.name));
    return (await scan(directory, paths)).length + (await countExactMatches(paths, secretValues));
  } catch {
    return null;
  }
}

function trackedFiles(root) {
  const tracked = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return tracked
    .split('\0')
    .filter(Boolean)
    .map(file => path.join(root, file));
}

/** 一组源文件的命中数；列不出或读不到时为 null，不算通过。 */
async function sourceFindings(listFiles, secretValues) {
  try {
    const files = await listFiles();
    return (await scanFiles(files)).length + (await countExactMatches(files, secretValues));
  } catch {
    return null;
  }
}

/**
 * 核对实际发布的三端静态产物、两个函数的产物与公开配置，装进数据库的团队 SQL 与产品迁移，以及产品根里跟踪的文件。
 * 只返回计数和固定的失败位置。
 */
export async function checkHostedSecrets(
  targets,
  { repositoryRoot = productRoot, listSql = installedSql, fetchImpl = fetch, knownSecretValues = [] } = {}
) {
  const secretValues = [...new Set(knownSecretValues.filter(value => typeof value === 'string' && value.length >= 8))];
  const frontends = await Promise.all(
    frameworks.map(async name => {
      const { artifact, origin } = targets[name] ?? {};
      const [findings, issue] = await Promise.all([
        artifactFindings(artifact, pageArtifact, secretValues),
        configIssue(origin, fetchImpl, secretValues)
      ]);
      return [name, { artifactFindings: findings, configIssue: issue }];
    })
  );
  const functionFindings = await Promise.all(
    functions.map(async ({ finding, target, entry }) => [
      finding,
      await artifactFindings(targets[target].artifact, functionArtifact(entry), secretValues)
    ])
  );
  return {
    exactSecretValuesChecked: secretValues.length,
    repositoryFindings: await sourceFindings(() => trackedFiles(repositoryRoot), secretValues),
    sqlFindings: await sourceFindings(async () => (await listSql()).map(({ file }) => file), secretValues),
    ...Object.fromEntries(functionFindings),
    frontends: Object.fromEntries(frontends)
  };
}

function readTargets(argv) {
  try {
    const { values } = parseArgs({
      args: argv,
      options: Object.fromEntries(flags.map(name => [name, { type: 'string' }]))
    });
    if (flags.some(flag => !values[flag])) return null;
    const frontends = frameworks.map(name => [
      name,
      { artifact: values[`${name}-artifact`], origin: values[`${name}-origin`] }
    ]);
    const deployed = functions.map(({ target, flag }) => [target, { artifact: values[flag] }]);
    return Object.fromEntries([...frontends, ...deployed]);
  } catch {
    return null;
  }
}

async function main() {
  const targets = readTargets(process.argv.slice(2));
  if (!targets) {
    const usage = flags.map(flag => `--${flag} <${flag.endsWith('-origin') ? '站点 origin' : '目录'}>`).join(' ');
    console.error(`用法 node rx-admin-template/deploy/scripts/hosted-secrets-check.mjs ${usage}`);
    process.exitCode = 1;
    return;
  }
  const knownSecretValues = secretEnvironmentVariables.map(name => process.env[name]);
  const report = await checkHostedSecrets(targets, { knownSecretValues });
  console.log(JSON.stringify(report, null, 2));
  const frontendFailed = Object.values(report.frontends).some(
    ({ artifactFindings, configIssue }) => artifactFindings !== 0 || configIssue !== null
  );
  const counts = [report.repositoryFindings, report.sqlFindings, ...functions.map(({ finding }) => report[finding])];
  if (counts.some(count => count !== 0) || frontendFailed) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
