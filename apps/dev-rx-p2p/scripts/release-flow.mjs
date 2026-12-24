/**
 * 发布流程（`release.mjs` 是它的命令行入口）：离线检查 → 线上前置 → 发布 → 线上核对 → 记回滚点。
 *
 * 命令执行、网络与文件写入都由调用方传入，用例因此能走完整条正式发布路径而不碰 Cloudflare。
 * 发布记录 `requirements/evidence/releases.json` 最新的在前：线上是哪个 Worker、应用过哪些迁移标签，都以第一条为准。
 */

/** 首个自定义域名（D-02）。 */
export const PRODUCTION_DOMAIN = 'pool.aiao.io';

/** 线上必须配齐的 secret；缺后三个时管理后台回 503，或邀请制门禁没有打开。 */
export const REQUIRED_SECRETS = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'TICKET_PRIVATE_JWK',
  'SUPABASE_SERVICE_ROLE_KEY',
  'ADMIN_USER_IDS',
  'POOL_REQUIRE_ACTIVATION'
];

/** 新域名的证书与 DNS 要等一会儿才生效。 */
const PROPAGATION = { attempts: 60, intervalMs: 5000 };

const classesOf = migration => migration.new_sqlite_classes ?? migration.new_classes ?? [];

/** 配置里的迁移，写成发布记录的形状。 */
export const migrationsOf = config =>
  (config.migrations ?? []).map(entry => ({ tag: entry.tag, classes: classesOf(entry) }));

/**
 * `wrangler.jsonc` 里不满足发布要求的地方。
 *
 * @param latest - 最近一条发布记录
 */
export const configProblems = (config, latest) => {
  const problems = [];
  const migrations = migrationsOf(config);
  const domains = (config.routes ?? []).filter(route => route.custom_domain).map(route => route.pattern);
  if (!domains.some(domain => domain === PRODUCTION_DOMAIN))
    problems.push(`routes 里没有自定义域名 ${PRODUCTION_DOMAIN}`);
  if (config.workers_dev !== true) problems.push('workers_dev 必须为 true：切域名期间旧地址要继续可用');
  if (new Set(migrations.map(entry => entry.tag)).size !== migrations.length) problems.push('迁移标签重复');
  for (const { name, class_name: className } of config.durable_objects?.bindings ?? []) {
    if (!migrations.some(entry => entry.classes.includes(className))) {
      problems.push(`绑定 ${name} 的类 ${className} 不在任何迁移里`);
    }
  }
  for (const applied of latest.migrations) {
    const current = migrations.find(entry => entry.tag === applied.tag);
    if (current?.classes.join() !== applied.classes.join()) {
      problems.push(`迁移 ${applied.tag} 已经在线上应用过（${applied.classes.join('、')}），不能再改：新类用新标签`);
    }
  }
  return problems;
};

/** 首页引用的入口脚本（带内容哈希的文件名）；找不到时为 null。 */
export const mainScriptOf = indexHtml => /\bsrc="(main-[\w-]+\.js)"/.exec(indexHtml)?.[1] ?? null;

/** 不能随产物发布的文件：本地密钥（`.env*`、`.dev.vars*`）与源码映射。 */
const isPrivateFile = file => {
  const name = file.slice(file.lastIndexOf('/') + 1);
  return name.startsWith('.env') || name.startsWith('.dev.vars') || name.endsWith('.map');
};

/**
 * 构建产物里的问题。
 *
 * @param files - 产物目录下全部文件的相对路径
 */
export const distProblems = (files, indexHtml) => {
  const mainScript = mainScriptOf(indexHtml);
  const problems = files.filter(isPrivateFile).map(file => `产物里不该有 ${file}`);
  if (!mainScript) return [...problems, 'index.html 没有引用带哈希的 main 脚本：不是正式构建'];
  return files.includes(mainScript) ? problems : [...problems, `index.html 引用的 ${mainScript} 不在产物里`];
};

/** 正式发布前必须解决的事。dry-run 只列出来，正式发布时有一项就停。 */
export const releaseBlockers = ({ config, latest, git, newWorker }) => {
  const blockers = [];
  if (!git.clean) blockers.push('工作区有没提交的改动');
  if (!git.onMain) blockers.push('当前提交不在 origin/main 上');
  if (newWorker) {
    if (newWorker !== config.name)
      blockers.push(`--new-worker=${newWorker} 与 wrangler.jsonc 的 name（${config.name}）不同`);
    return blockers;
  }
  if (config.name !== latest.worker) {
    blockers.push(
      `wrangler.jsonc 的 name 是 ${config.name}，线上在用的是 ${latest.worker}：直接发布会另建一个没有 secret 的 Worker。` +
        `改回线上的名字，或按改名清单带 --new-worker=${config.name}`
    );
  }
  const bucket = config.r2_buckets?.[0]?.bucket_name;
  if (bucket !== latest.bucket) {
    blockers.push(`R2 桶是 ${bucket}，线上在用的是 ${latest.bucket}：换桶后已有的服务器副本都取不到`);
  }
  return blockers;
};

/** 从上一个版本发布到这一个之后，退得回去吗；`blockedBy` 非空时不能只退 Worker。 */
export const rollbackPoint = (latest, next, versionId) => {
  const blockedBy = [];
  if (next.worker !== latest.worker) blockedBy.push(`换了 Worker：旧的 ${latest.worker} 还在原地址，把域名指回它`);
  else if (next.migrations.length !== latest.migrations.length) {
    blockedBy.push('两个版本之间有 Durable Object 迁移，Cloudflare 不允许跨过去回滚');
  }
  if (next.schemaSha256 !== latest.schemaSha256) blockedBy.push('数据库脚本有变化：先确认旧版本能用现在的库');
  return { versionId, blockedBy };
};

/**
 * `wrangler deployments status --json` 里正在承接全部流量的版本。
 *
 * @throws Error 正在灰度：两个版本各承接一部分流量时，不知道该退回哪一个
 */
export const activeVersionOf = status => {
  const [only, ...rest] = status.versions ?? [];
  if (!only || rest.length > 0) throw new Error('线上不是单一版本在承接流量，先结束灰度再发布');
  return only.version_id;
};

/** 线上的数据库是不是已经升级到当前版本；没有问题时为 null。用网页本来就公开的地址与 anon key 查。 */
export const databaseProblem = async (address, fetch) => {
  const script = await (await fetch(`${address}/app-config.js`)).text();
  const found = /=\s*(\{.*\});/.exec(script)?.[1];
  if (!found) return `${address}/app-config.js 读不到 Supabase 配置`;
  const { supabaseUrl, supabaseAnonKey } = JSON.parse(found);
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/rx_server_protocol`, {
    method: 'POST',
    headers: { apikey: supabaseAnonKey, 'content-type': 'application/json' },
    body: '{}'
  });
  if (response.ok) return null;
  return `数据库还没升级（rx_server_protocol 回 ${response.status}）：先执行 supabase-setup-sql.mjs --upgrade 打印的 SQL`;
};

/** 一个地址上是不是这一次发布的网页与 Worker；没有问题时为 null。 */
export const liveProblem = async (address, mainScript, fetch) => {
  const page = await fetch(`${address}/`);
  if (!page.ok) return `${address}/ 回 ${page.status}`;
  if (!(await page.text()).includes(mainScript)) return `${address}/ 还不是这一次的网页`;
  const config = await fetch(`${address}/app-config.js`);
  if (!config.ok) return `${address}/app-config.js 回 ${config.status}`;
  const reports = await fetch(`${address}/api/reports`);
  return reports.status === 405 ? null : `${address}/api/reports 回 ${reports.status}，应为 405：Worker 不是这一次的`;
};

/** wrangler 报告的 workers.dev 地址（有的版本不带协议），统一成 https。 */
const workersDevOf = targets =>
  targets
    .map(target => target.replace(/^(?:https:\/\/)?/, 'https://'))
    .filter(address => address.endsWith('.workers.dev'));

const settled = async (check, wait) => {
  let problem = null;
  for (let attempt = 0; attempt < PROPAGATION.attempts; attempt += 1) {
    problem = await check().catch(error => String(error.cause?.message ?? error.message));
    if (!problem) return null;
    await wait(PROPAGATION.intervalMs);
  }
  return problem;
};

const stopOn = (title, problems) => {
  if (problems.length > 0) throw new Error([title, ...problems.map(problem => `  - ${problem}`)].join('\n'));
};

const checkOffline = async ({ config, latest, dist }, wrangler) => {
  stopOn('离线检查没有通过：', [...configProblems(config, latest), ...distProblems(dist.files, dist.indexHtml)]);
  await wrangler.dryRun();
};

const checkOnline = async ({ latest }, { wrangler, fetch }) => {
  const names = await wrangler.secretNames();
  const missing = REQUIRED_SECRETS.filter(name => !names.includes(name)).map(name => `缺 secret ${name}`);
  const database = await databaseProblem(latest.addresses[0], fetch);
  stopOn('线上还没准备好：', database ? [...missing, database] : missing);
};

/**
 * 跑一次发布。
 *
 * @param input - 配置、产物、最近一条记录、git 状态与选项
 * @param tools - `wrangler`（dryRun / secretNames / status / deploy）、`fetch`、`wait`、`now`、`log`、`record`
 * @returns 这一次的发布记录；dry-run 时为 null
 * @throws Error 任何一步不满足；发布之后的线上核对没通过时，记录已经写下
 */
export const release = async (input, tools) => {
  const { config, latest, dist, git, commit, schemaSha256, dryRun, newWorker } = input;
  const { wrangler, fetch, wait, now, log, record } = tools;
  await checkOffline(input, wrangler);
  log(`离线检查通过：${config.name}，提交 ${commit.slice(0, 8)}，域名 ${PRODUCTION_DOMAIN}`);
  const blockers = releaseBlockers({ config, latest, git, newWorker });
  if (dryRun) {
    if (blockers.length > 0) log(['正式发布前还要解决：', ...blockers.map(blocker => `  - ${blocker}`)].join('\n'));
    if (schemaSha256 !== latest.schemaSha256) log('数据库脚本与上次发布不同：发布前先执行升级 SQL');
    log('dry-run 结束，没有改动线上任何东西');
    return null;
  }
  stopOn('不能发布：', blockers);
  await checkOnline(input, tools);

  const previous = newWorker ? null : activeVersionOf(await wrangler.status());
  const deployed = await wrangler.deploy(commit);
  const next = {
    releasedAt: now(),
    worker: config.name,
    bucket: config.r2_buckets[0].bucket_name,
    versionId: deployed.versionId,
    commit,
    addresses: [`https://${PRODUCTION_DOMAIN}`, ...workersDevOf(deployed.targets)],
    migrations: migrationsOf(config),
    schemaSha256
  };
  const mainScript = mainScriptOf(dist.indexHtml);
  const problems = [];
  for (const address of next.addresses) {
    const problem = await settled(() => liveProblem(address, mainScript, fetch), wait);
    if (problem) problems.push(problem);
  }
  const entry = { ...next, verified: problems.length === 0, rollback: rollbackPoint(latest, next, previous) };
  record(entry);
  const { versionId, blockedBy } = entry.rollback;
  log(
    blockedBy.length > 0 || !versionId ?
      ['这一次不能只退 Worker：', ...blockedBy.map(reason => `  - ${reason}`)].join('\n')
    : `要退回上一版：wrangler rollback ${versionId}`
  );
  stopOn(`已经发布 ${entry.versionId}，但线上核对没有通过：`, problems);
  log(`发布完成：${entry.versionId}。把 requirements/evidence/releases.json 提交进仓库`);
  return entry;
};
