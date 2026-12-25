/**
 * 密钥与部署环境核对（ADMIN-US-217 AC#3），Nx 目标 `rx-admin-template:env-check`，对本地预演栈当前在线的发布执行：
 *
 * 1. 部署出去的三端与用户端产物（`current` 指向的发布，用户端在 `web/storefront`）：用 `scripts/check-secrets.mjs` 的产物规则扫（服务端角色 JWT、`sb_secret_`、
 *    带口令的连接串、PEM 私钥、服务端变量名），再逐字节搜 `.env.local` 里每一个密钥的原值；函数产物也搜原值（它是服务端代码，
 *    可以出现变量名，但不能把任何密钥打进产物）；
 * 2. 产品根里会被提交的文件（已跟踪的加上未忽略的新文件）：值规则 + 密钥原值；
 * 3. 部署环境：逐个容器读环境变量（docker inspect），确认服务端密钥只出现在需要它的服务端容器里、函数容器的连接串与密钥都来自
 *    `.env.local`，静态站点容器没有任何密钥（以 `--studio` 起栈时 meta、studio 容器同样核对，没带时它们不存在、跳过；
 *    容器矩阵见 `lib/container-secrets.mjs`）；三端经 `/collaboration-api/config` 下发的只有公开地址与 anon key；
 * 4. `.env.local` 权限为 600、被 git 忽略且未被跟踪；
 * 5. 部署配置（ADMIN-US-270 AC#1，报告的 `configuration`，判定逻辑在 `lib/config-check.mjs`）：
 *    - `jwksPublicOnly`：不带 apikey 读网关上的 `/auth/v1/.well-known/jwks.json`，只有 ES256 / RS256 公钥，没有私钥分量与对称密钥；
 *    - `accessToken`：以初始管理员的真实验证码登录（Auth 管理接口签码再 verify，直接走 HTTP，不依赖协作包的构建产物），
 *      access token 以 ES256 签发、kid 在公开的 JWKS 里、签发者是网关的 `/auth/v1`、有效期 600～900 秒；
 *    - `commandEntryRejectsHs256`：把同一份声明与 kid 用 `JWT_SECRET` 另签成 HS256，命令入口回 401；原令牌提交同一条
 *      不受支持的探测命令回 409 invalid（过了验签），两次都不写入任何东西；
 *    - `postgrestMaxRows`：rest 容器的 `PGRST_DB_MAX_ROWS` 不小于 500；
 *    - `mail`：auth 容器配置了 SMTP 主机与每个邮件模板，`GOTRUE_MAILER_AUTOCONFIRM` 为 false。
 * 报告只写变量名、文件、规则与公开的配置值（算法、kid、地址、数字），不写任何密钥的值与令牌。
 * 结果写到 `.state/acceptance/env-check-<时刻>.json`。
 */
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { scanArtifacts, scanFiles } from '../../scripts/check-secrets.mjs';
import {
  evaluateAccessToken,
  evaluateCommandEntry,
  evaluateJwks,
  evaluateMail,
  evaluatePostgrest,
  forgeHs256,
  issueAccessToken,
  probeCommandEntry,
  summarizeConfiguration
} from './lib/config-check.mjs';
import { auditContainerSecrets, containersToCheck, secretValues } from './lib/container-secrets.mjs';
import { composeServices } from './lib/docker.mjs';
import { loadEnv } from './lib/env.mjs';
import {
  composeProject,
  deployedWorkspace,
  envFile,
  frameworks,
  local,
  ownerEmail,
  productRoot,
  productSources,
  releasesRoot,
  siteRoot,
  stateRoot
} from './lib/paths.mjs';
import { request, run } from './lib/process.mjs';
import { linkedRelease } from './lib/releases.mjs';

async function filesUnder(root) {
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
}
/** 在一组文件里逐字节找密钥原值；返回「文件 → 命中的变量名」。 */
async function findValues(files, values) {
  const hits = [];
  for (const file of files) {
    const content = await readFile(file).catch(() => undefined);
    if (!content) continue;
    for (const [name, value] of values) if (value.length >= 8 && content.includes(value)) hits.push({ file, name });
  }
  return hits;
}
/** 产品源码目录里会被提交的文件：已跟踪的加上未忽略的新文件。 */
async function committableFiles() {
  const listed = await Promise.all(
    productSources.map(async root => {
      const output = await run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        cwd: root,
        capture: true
      });
      return output
        .split('\0')
        .filter(Boolean)
        .map(file => path.join(root, file));
    })
  );
  const files = listed.flat();
  const existing = [];
  for (const file of files) if ((await stat(file).catch(() => undefined))?.isFile()) existing.push(file);
  return existing;
}
/** 每个容器的环境变量（名 → 值）。 */
async function containerEnv(service) {
  const output = await run(
    'docker',
    ['inspect', `${composeProject}-${service}-1`, '--format', '{{json .Config.Env}}'],
    { capture: true, quiet: true }
  );
  return Object.fromEntries(
    JSON.parse(output).map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)])
  );
}

/**
 * 部署配置的五项核对（ADMIN-US-270 AC#1）：读公开的 JWKS、以初始管理员登录取 access token、以 HS256 伪造令牌与原令牌各提交一次
 * 探测命令、读 rest 与 auth 容器的环境。返回报告的 `configuration` 一节与问题列表；令牌只在内存里，不进报告与输出。
 * @param {Record<string, string>} env `.env.local` 的内容
 */
async function checkConfiguration(env) {
  const response = await request(`${local.supabaseUrl}/auth/v1/.well-known/jwks.json`);
  const jwks = evaluateJwks(response.status, response.ok ? await response.json() : null);
  const token = await issueAccessToken(request, {
    supabaseUrl: local.supabaseUrl,
    anonKey: env.ANON_KEY,
    serviceKey: env.SERVICE_ROLE_KEY,
    email: ownerEmail
  });
  const probe = bearer =>
    probeCommandEntry(request, { functionUrl: local.functionUrl, workspace: deployedWorkspace, token: bearer });
  return summarizeConfiguration({
    jwks,
    accessToken: evaluateAccessToken(token, { kids: jwks.kids, issuer: `${local.supabaseUrl}/auth/v1` }),
    commandEntry: evaluateCommandEntry({
      hs256: await probe(forgeHs256(token, env.JWT_SECRET)),
      es256: await probe(token)
    }),
    postgrest: evaluatePostgrest(await containerEnv('rest')),
    mail: evaluateMail(await containerEnv('auth'))
  });
}

async function main() {
  const env = await loadEnv();
  const values = secretValues(env);
  const release = await linkedRelease(siteRoot, 'current');
  if (!release) throw new Error('还没有在线的发布：先 deploy-local');
  const web = [...frameworks, 'storefront'].map(name => path.join(releasesRoot, release, 'web', name));
  const problems = [];
  const relative = file => path.relative(productRoot, file);

  const artifactFindings = await scanArtifacts(web);
  for (const finding of artifactFindings)
    problems.push(`前端产物 ${relative(finding.file)}:${finding.line} ${finding.rule}`);
  const releaseFiles = await filesUnder(path.join(releasesRoot, release));
  for (const hit of await findValues(releaseFiles, values))
    problems.push(`发布产物 ${relative(hit.file)} 含 ${hit.name} 的值`);
  const anonInArtifacts = (await findValues(releaseFiles, new Map([['ANON_KEY', env.ANON_KEY]]))).length;

  const committable = await committableFiles();
  for (const finding of await scanFiles(committable))
    problems.push(`仓库文件 ${relative(finding.file)}:${finding.line} ${finding.rule}`);
  for (const hit of await findValues(committable, values))
    problems.push(`仓库文件 ${relative(hit.file)} 含 ${hit.name} 的值`);

  const containers = {};
  for (const [service, allowed] of containersToCheck(await composeServices())) {
    const variables = await containerEnv(service);
    const { present, unexpected } = auditContainerSecrets(variables, values, allowed);
    for (const name of unexpected) problems.push(`容器 ${service} 的环境里有不该有的 ${name}`);
    containers[service] = { variables: Object.keys(variables).sort(), secrets: present };
  }
  const fn = await containerEnv('functions');
  const derived = {
    ADMIN_DATABASE_URL:
      fn.ADMIN_DATABASE_URL === `postgres://admin_collaboration:${env.ADMIN_SERVICE_PASSWORD}@pooler:6432/postgres`,
    SUPABASE_ANON_KEY: fn.SUPABASE_ANON_KEY === env.ANON_KEY,
    ADMIN_JWKS_URL: fn.ADMIN_JWKS_URL === 'http://kong:8000/auth/v1/.well-known/jwks.json',
    ADMIN_JWT_ISSUER: fn.ADMIN_JWT_ISSUER === `${local.supabaseUrl}/auth/v1`,
    noSharedSecret: fn.ADMIN_JWT_SECRET === undefined
  };
  for (const [name, ok] of Object.entries(derived)) if (!ok) problems.push(`函数容器的 ${name} 不是按部署环境配置的`);

  const { configuration, problems: configurationProblems } = await checkConfiguration(env);
  problems.push(...configurationProblems);

  const configs = {};
  for (const framework of frameworks) {
    const config = await (await request(`${local.web[framework]}/collaboration-api/config`)).json();
    const role = JSON.parse(
      Buffer.from(String(config.supabaseKey).split('.')[1] ?? '', 'base64url').toString() || '{}'
    ).role;
    const keys = Object.keys(config).sort();
    configs[framework] = { keys, role, supabaseUrl: config.supabaseUrl };
    // 公开配置只有公开地址、匿名密钥与配额的部署级默认值（ADMIN-US-248 加入 quota），不含任何服务端密钥
    if (keys.join(',') !== 'quota,supabaseKey,supabaseUrl' || role !== 'anon')
      problems.push(`${framework} 下发的公开配置不对`);
  }

  const envStat = await stat(envFile);
  const ignored = await run('git', ['check-ignore', '-q', envFile], { quiet: true }).then(
    () => true,
    () => false
  );
  const tracked = await run('git', ['ls-files', '--error-unmatch', envFile], { capture: true, quiet: true }).then(
    () => true,
    () => false
  );
  const envFileCheck = { mode: (envStat.mode & 0o777).toString(8), ignored, tracked };
  if (envFileCheck.mode !== '600' || !ignored || tracked) problems.push('.env.local 的权限或忽略规则不对');

  const result = {
    kind: 'env-check',
    at: new Date().toISOString(),
    release,
    scanned: {
      artifactFiles: releaseFiles.length,
      committableFiles: committable.length,
      secretValues: [...values.keys()]
    },
    artifactFindings: artifactFindings.length,
    anonKeyInArtifacts: anonInArtifacts,
    containers,
    functionEnvironment: derived,
    configuration,
    publicConfig: configs,
    envFile: envFileCheck,
    problems
  };
  await mkdir(path.join(stateRoot, 'acceptance'), { recursive: true });
  const file = path.join(stateRoot, 'acceptance', `env-check-${result.at.replace(/[-:.]/g, '').slice(0, 15)}.json`);
  // 验收报告只写入本机私有状态目录，内容用于离线取证。
  // codeql[js/http-to-file-access]
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  console.info(
    `扫描：发布 ${release} 的 ${releaseFiles.length} 个产物文件、${committable.length} 个仓库文件，${values.size} 个密钥原值`
  );
  for (const [service, info] of Object.entries(containers))
    console.info(`  ${service.padEnd(9)} 密钥：${info.secrets.length ? info.secrets.join('、') : '无'}`);
  for (const [name, ok] of Object.entries(configuration.checks))
    console.info(`  部署配置 ${name.padEnd(24)} ${ok ? '通过' : '不通过'}`);
  if (problems.length) {
    for (const problem of problems) console.error(`❌ ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.info(`✅ 密钥与部署环境核对通过（${path.relative(process.cwd(), file)}）`);
}

await main();
