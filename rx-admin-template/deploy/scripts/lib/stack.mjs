/**
 * 本地预演栈上的发布动作（ADMIN-US-217 AC#2 / AC#8）：发布流水线（`deploy-local.mjs`）与回滚（`rollback-local.mjs`）共用——
 * 让某个发布的函数上线、读函数的健康检查、核对静态站点送出的页面（含子路径下的用户端）、核对管理端产物里没有用户端的代码、
 * 发布前的健康检查、迁移清单与 git 状态。
 */
import { createHash } from 'node:crypto';
import { cp, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  collaborationRoot,
  edgeMainRoot,
  frameworks,
  local,
  productRoot,
  releasesRoot,
  shopRoot,
  siteRoot,
  storefrontPath,
  workspaceRoot
} from './paths.mjs';
import { compose, request, run, waitFor } from './process.mjs';
import { pointLink, pointToRelease } from './releases.mjs';

/**
 * 当前提交、产品（模板目录与协作包）是否有未提交的改动，以及其余平台包（`packages/`）里未提交改动的文件（只读的 git 命令）。
 * 产物把平台包的 dist 打了进去，平台包有未提交改动时，发布清单据此说明这一版不是由某个提交单独决定的。
 */
export async function gitState() {
  const commit = (await run('git', ['rev-parse', 'HEAD'], { capture: true })).trim();
  const collaboration = path.relative(workspaceRoot, collaborationRoot);
  const changes = await run('git', ['status', '--porcelain', '--', 'rx-admin-template', collaboration], {
    capture: true
  });
  const platform = await run('git', ['status', '--porcelain', '--', 'packages', `:!${collaboration}`], {
    capture: true
  });
  return {
    commit,
    dirty: changes.trim().length > 0,
    platformChanges: platform
      .split('\n')
      .filter(Boolean)
      .map(line => line.slice(3))
  };
}

/** 迁移清单里团队 SQL 的名称前缀：`rx-plugin-team/sql/01-teams.sql`，与产品迁移的文件名分开。 */
export const teamManifestPrefix = 'rx-plugin-team/';

/**
 * 安装清单装的团队 SQL（ADMIN-US-290 阶段 A）：平台的清单去掉平台默认的授权函数，Admin 独占 `rx_caller_grants()`（D-42 第 3 项）；相对
 * `@aiao/rx-plugin-team` 的包根。`migrations.spec.mjs` 核对它与协作包的安装清单一致。
 */
export async function teamSqlFiles() {
  const { teamDefaultGrantsFile, teamMigrationFiles } = await import('@aiao/rx-plugin-team/server');
  return teamMigrationFiles.filter(file => file !== teamDefaultGrantsFile);
}

const sha256Of = async file =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');

/** 一个目录里的迁移：名称与文件，按执行的次序（文件名）。 */
async function migrationsIn(directory) {
  const names = (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
  return names.map(name => ({ name, file: path.join(directory, name) }));
}

/**
 * 发布第 1 步装进数据库的迁移：名称与文件，按安装顺序先团队 SQL（ADMIN-US-290 阶段 A，名称带 {@link teamManifestPrefix}）、再协作包的、最后
 * 商城的。平台 SQL 由协作包的安装命令自己找，不在这里。
 *
 * 目录问协作包要，用到时才加载它的构建产物：引用本文件的脚本不都要读迁移。
 */
export async function installedSql() {
  const { migrationsDirectory, teamSqlDirectory } = await import('@aiao/rx-collaboration/server');
  const [own, teamSql] = await Promise.all([migrationsDirectory(), teamSqlDirectory()]);
  const team = (await teamSqlFiles()).map(file => ({
    name: `${teamManifestPrefix}${file}`,
    file: path.join(teamSql, file)
  }));
  return [...team, ...(await migrationsIn(own)), ...(await migrationsIn(path.join(shopRoot, 'migrations')))];
}

/**
 * 迁移的清单：{@link installedSql} 每一项的名称与 sha256。记进发布清单与迁移核对的摘要，回滚时据此判断哪些迁移比目标发布新，
 * 结构基线据此核对所用的安装集。
 */
export async function migrationManifest() {
  const sql = await installedSql();
  return Promise.all(sql.map(async ({ name, file }) => ({ name, sha256: await sha256Of(file) })));
}

/** 每个迁移的回滚说明，次序与 {@link installedSql} 相同：团队 SQL 与协作包迁移的登记在协作包里，商城的登记在它的应用目录里。 */
export async function readMigrationNotes() {
  const { deploymentFiles } = await import('@aiao/rx-collaboration/server');
  const { migrationNotes: ownNotes } = await deploymentFiles();
  const noteFiles = [ownNotes, path.join(shopRoot, 'migrations.json')];
  const files = await Promise.all(noteFiles.map(file => readFile(file, 'utf8')));
  return files.flatMap(text => JSON.parse(text).migrations);
}

/**
 * 当前发布执行过、而目标发布没有执行过的迁移：目标发布里没有这个文件，或者同名文件的内容不同（sha256 不一致）。
 * 它们都保留不回退，连同登记的回滚与前向修复说明（{@link readMigrationNotes}）一起列出；两个发布执行的迁移逐个相同时为空。
 */
export async function migrationNotes(current, target) {
  const notes = await readMigrationNotes();
  const known = new Map((target?.migrations ?? []).map(migration => [migration.name, migration.sha256]));
  return (current?.migrations ?? [])
    .filter(migration => known.get(migration.name) !== migration.sha256)
    .map(migration => ({
      ...(notes.find(note => note.name === migration.name) ?? { name: migration.name, rollback: '没有登记回滚说明' }),
      change: known.has(migration.name) ? 'changed' : 'added'
    }));
}

/** 读函数经网关的健康检查（可能是 200 或 503；函数没起来时是平台的错误 JSON）。 */
export async function functionHealth() {
  const response = await request(`${local.functionUrl}/health`);
  return { status: response.status, body: await response.json().catch(() => null) };
}

/**
 * 把协作包里的本机主服务复制到函数容器挂载的目录。起栈与每次重建函数容器之前都做：由旧版本起的栈没有这个目录，Docker 会替它建一个空的，容器起不来。
 *
 * @param {string} [target] 复制到哪里，默认是 compose 文件挂载的那一处
 */
export async function copyEdgeMainService(target = edgeMainRoot) {
  // 用到时才加载协作包的构建产物：停栈与看状态不必先构建
  const { deploymentFiles } = await import('@aiao/rx-collaboration/server');
  const { edgeMainService } = await deploymentFiles();
  await cp(edgeMainService, target, { recursive: true });
}

/**
 * 让某个发布的函数上线：函数链接指向它（`null` 表示空函数目录），以它的发布 ID 重建函数容器，等健康检查报出这个 ID。
 * 生产对应 `supabase functions deploy`（加上 `supabase secrets set ADMIN_RELEASE=<发布 ID>`）。
 */
export async function activateFunction(secrets, id) {
  if (id) await pointToRelease(siteRoot, 'functions', id);
  else await pointLink(siteRoot, 'functions', 'empty/functions');
  const release = id ?? 'none';
  await copyEdgeMainService();
  await compose(['up', '-d', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '90', 'functions'], {
    secrets,
    release
  });
  if (!id) return;
  await waitFor(
    `函数上线（${id}）`,
    async () => {
      const { body } = await functionHealth();
      return body?.release === id;
    },
    { timeoutMs: 90_000, intervalMs: 1000 }
  );
}

/** 一个页面引用的第一个脚本（相对路径）。 */
function firstScript(html) {
  return /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
}

/** 用户端离线外壳的 Service Worker 脚本（`apps/storefront/public/`，注册见 `apps/storefront/src/app/data/offline-shell.ts`）。 */
export const storefrontServiceWorker = 'storefront-sw.js';

/**
 * 用户端独有的标记（ADMIN-US-283 AC#11「管理端三端的产物里没有用户端的代码」）：用户端打进产物的字符串（RPC 名、表名、离线外壳的
 * 脚本名与缓存前缀、本机存储键的前缀与库名），压缩之后照样留在产物里。管理端三端的源码、协作包的客户端与共享代码、管理端外壳的
 * Service Worker 里一个都没有，用户端的源码里每个都有（`admin-isolation.spec.mjs` 两边都核对）；管理端产物里出现任何一个，
 * 就是用户端的模块或文件进了管理端的产物。
 */
export const storefrontMarkers = /** @type {const} */ ([
  'storefront_place_order',
  'storefront_cancel_order',
  'storefront_cart_key',
  'storefront_cart_items',
  'storefront_my_orders',
  'storefront_pending_operations',
  storefrontServiceWorker,
  'storefront-shell',
  'aiao.storefront',
  'storefront-user',
  'storefront-visitor'
]);

/** 读的产物：脚本、页面、样式、JSON、Web 应用清单与源码映射；wasm、图片、字体等二进制文件不读。 */
const textArtifact = /\.(?:[cm]?js|html|css|json|webmanifest|map)$/;

/**
 * 一个管理端发布目录里的用户端代码：逐个读文本产物，文件内容或相对路径里有 {@link storefrontMarkers} 的任一个即记一处。
 * 站点根下的子路径目录（{@link storefrontPath}，与管理端同源、放在子路径下部署时用户端的产物在这里）是用户端自己的，不扫。
 * @param {string} webRoot 一个管理端的发布目录（`releases/<发布 ID>/web/<端>`，或经 `staged` / `current` 链接的同一目录）
 * @returns {Promise<{ files: number, leaks: { file: string, marker: string }[] }>} 读过的文件数与每一处（文件相对发布目录）
 */
export async function storefrontLeaks(webRoot) {
  const nested = path.join(webRoot, storefrontPath);
  const entries = await readdir(webRoot, { recursive: true, withFileTypes: true });
  const files = entries
    .filter(entry => entry.isFile() && textArtifact.test(entry.name))
    .map(entry => path.join(entry.parentPath, entry.name))
    .filter(file => !file.startsWith(nested));
  const leaks = [];
  for (const file of files) {
    const relative = path.relative(webRoot, file);
    const text = await readFile(file, 'utf8');
    for (const marker of storefrontMarkers)
      if (text.includes(marker) || relative.includes(marker)) leaks.push({ file: relative, marker });
  }
  return { files: files.length, leaks };
}

/**
 * 管理端产物里没有用户端的代码（ADMIN-US-283 AC#11）：第 7 步对经 `staged` 链接的三端预览目录、第 8 步对切换后经 `current` 链接的目录。
 * 有任一处即抛错，写明文件与标记；一个可读的文本产物都没有时同样抛错（空目录证明不了什么）。
 * @param {string} webRoot 一个管理端的发布目录
 * @returns {Promise<{ files: number, isolation: 'ok' }>}
 */
export async function checkAdminIsolation(webRoot) {
  const { files, leaks } = await storefrontLeaks(webRoot);
  if (!files) throw new Error(`管理端产物（${webRoot}）里没有可核对的文件`);
  if (leaks.length)
    throw new Error(
      `管理端产物（${webRoot}）里有用户端的代码：${leaks.map(({ file, marker }) => `${file}（${marker}）`).join('、')}`
    );
  return { files, isolation: 'ok' };
}

/**
 * 第 5 步构建用户端的 Nx 命令：默认的生产配置，Angular 的 `baseHref` 设为子路径 {@link storefrontPath}（与管理端同源部署），
 * 产物仍在 `storefrontBuild`。托管上单独一个源时去掉这个参数（base href 回到 `/`）。
 */
export const storefrontBuildCommand = [
  'run',
  'rx-admin-template-storefront:build:production',
  `--baseHref=${storefrontPath}`
];

/** 用户端用到的接口地址：`apps/storefront/app.config.json` 的 `configPath`（公开配置）与 `catalogPath`（公开目录），都是同源的绝对路径。 */
async function storefrontPaths() {
  const file = path.join(productRoot, 'apps', 'storefront', 'app.config.json');
  const { configPath, catalogPath } = JSON.parse(await readFile(file, 'utf8'));
  return { configPath, catalogPath };
}

/** 公开目录的版本清单：有远端身份与至少一个实体的水位，并允许共享缓存——网关或改写规则丢掉缓存头时，访客每一轮都会打到函数。 */
async function servesCatalog(response) {
  if (!response.ok || !/\bs-maxage=\d+/.test(response.headers.get('cache-control') ?? '')) return false;
  const manifest = await response.json().catch(() => null);
  return Boolean(manifest?.backendId) && Object.values(manifest.versions ?? {}).some(Number.isSafeInteger);
}

/** 一个页面的 base href。 */
const baseHref = html => /<base href="([^"]*)"/.exec(html)?.[1];

/** 按 JavaScript 下发（模块脚本与 Service Worker 的注册都严格检查 MIME）。 */
const servesScript = response => response.ok && (response.headers.get('content-type') ?? '').includes('javascript');

/**
 * 用户端在某个站点子路径下的核对（第 7 步对发布预览、第 8 步对切换后的当前版本）：首页就是发布目录里的那一份（逐字节相同）；
 * 产物按子路径构建（base href）；子路径下没有对应文件的地址回到用户端的首页，不落到管理端的外壳；脚本与离线外壳的 Service Worker
 * 按 JavaScript 下发；经同一个源的改写取到的公开配置指向本栈的 Supabase 与 anon key，公开目录的版本清单读得到（商城服务的函数在线）。
 * 任一项不过即抛错。
 * @param {{ origin: string, release: string, supabaseUrl: string, anonKey: string }} target 站点的源、发布目录与预期的公开配置
 * @param {(url: string) => Promise<Response>} [fetcher]
 */
export async function checkStorefront({ origin, release, supabaseUrl, anonKey }, fetcher = request) {
  const site = new URL(storefrontPath, origin).href;
  const expected = await readFile(path.join(release, 'web', 'storefront', 'index.html'), 'utf8');
  const index = await fetcher(site);
  if (!index.ok || (await index.text()) !== expected) throw new Error(`用户端（${site}）送出的首页不是本次发布的`);
  const base = baseHref(expected);
  if (base !== storefrontPath)
    throw new Error(`用户端的产物没按子路径构建：base href 是 ${base}，应是 ${storefrontPath}`);
  const route = await fetcher(new URL('missing-page', site).href);
  if (!route.ok || (await route.text()) !== expected)
    throw new Error(`用户端子路径下的地址没有回到用户端的首页：${route.status}`);
  const script = firstScript(expected);
  if (!script) throw new Error('用户端首页没有脚本');
  const asset = await fetcher(new URL(script, site).href);
  if (!servesScript(asset)) throw new Error(`用户端的脚本不可用：${asset.status} ${asset.headers.get('content-type')}`);
  const worker = await fetcher(new URL(storefrontServiceWorker, site).href);
  if (!servesScript(worker))
    throw new Error(`用户端离线外壳的 Service Worker 不可用：${worker.status} ${worker.headers.get('content-type')}`);
  const { configPath, catalogPath } = await storefrontPaths();
  const configUrl = new URL(configPath, site).href;
  const response = await fetcher(configUrl);
  const config = response.ok ? await response.json() : null;
  if (config?.supabaseUrl !== supabaseUrl || config?.supabaseKey !== anonKey)
    throw new Error(`用户端经 ${configUrl} 取到的公开配置不对：${response.status}`);
  const manifestUrl = new URL(`${catalogPath}/manifest`, site).href;
  const manifest = await fetcher(manifestUrl);
  if (!(await servesCatalog(manifest)))
    throw new Error(
      `用户端经 ${manifestUrl} 取不到公开目录的版本清单：${manifest.status} ${manifest.headers.get('content-type')}`
    );
  return { site, index: 'ok', base: 'ok', route: 'ok', script, serviceWorker: 'ok', config: 'ok', catalog: 'ok' };
}

/** 核对某个地址送出的首页就是某个发布目录里的那一份（逐字节相同）。 */
export async function servesRelease(base, file) {
  const response = await request(`${base}/`);
  return response.ok && (await response.text()) === (await readFile(file, 'utf8'));
}

/**
 * 第 7 步的健康检查：函数、Supabase 各服务、三端预览、挂在三端预览子路径下的用户端，以及三端预览的产物里没有用户端的代码，
 * 全部通过才算健康。返回各项结果（写进发布记录）。
 * @param {Record<string, string>} secrets
 * @param {string} id
 */
export async function healthChecks(secrets, id) {
  const checks = {};
  const fn = await functionHealth();
  if (fn.status !== 200 || fn.body?.status !== 'ok' || fn.body?.release !== id)
    throw new Error(`函数健康检查未通过：${fn.status} ${JSON.stringify(fn.body)}`);
  checks.function = fn.body;
  const apikey = { apikey: secrets.ANON_KEY, authorization: `Bearer ${secrets.ANON_KEY}` };
  for (const [name, url] of [
    ['auth', `${local.supabaseUrl}/auth/v1/health`],
    ['rest', `${local.supabaseUrl}/rest/v1/`],
    ['realtime', `${local.supabaseUrl}/realtime/v1/api/tenants/realtime-dev/health`]
  ]) {
    const response = await request(url, { headers: apikey });
    if (!response.ok) throw new Error(`${name} 健康检查未通过：${response.status}`);
    checks[name] = response.status;
  }
  for (const framework of frameworks) {
    const base = local.staged[framework];
    const index = path.join(releasesRoot, id, 'web', framework, 'index.html');
    if (!(await servesRelease(base, index))) throw new Error(`${framework} 预览送出的首页不是本次发布的`);
    const html = await readFile(index, 'utf8');
    const route = await request(`${base}/collaboration`);
    if (!route.ok || !(route.headers.get('content-type') ?? '').includes('text/html'))
      throw new Error(`${framework} 预览的前端路由 /collaboration 不可用：${route.status}`);
    const script = firstScript(html);
    if (!script) throw new Error(`${framework} 首页没有脚本`);
    const asset = await request(new URL(script, `${base}/`).href);
    if (!asset.ok || !(asset.headers.get('content-type') ?? '').includes('javascript'))
      throw new Error(`${framework} 预览的脚本不可用：${asset.status} ${asset.headers.get('content-type')}`);
    const config = await (await request(`${base}/collaboration-api/config`)).json();
    if (config.supabaseUrl !== local.supabaseUrl || config.supabaseKey !== secrets.ANON_KEY)
      throw new Error(`${framework} 预览经 /collaboration-api/config 取到的公开配置不对`);
    const health = await (await request(`${base}/collaboration-api/health`)).json();
    if (health.release !== id || health.status !== 'ok')
      throw new Error(`${framework} 预览经改写访问的函数不是本次发布：${health.release}`);
    checks[framework] = { index: 'ok', route: 'ok', script, config: 'ok', rewrite: 'ok' };
  }
  checks.storefront = {};
  for (const framework of frameworks)
    checks.storefront[framework] = await checkStorefront({
      origin: local.staged[framework],
      release: path.join(releasesRoot, id),
      supabaseUrl: local.supabaseUrl,
      anonKey: secrets.ANON_KEY
    });
  // 预览站点送出的三端目录（经 staged 链接，与 nginx 的 root 相同）里没有用户端的代码
  checks.isolation = {};
  for (const framework of frameworks)
    checks.isolation[framework] = await checkAdminIsolation(path.join(siteRoot, 'staged', 'web', framework));
  return checks;
}
