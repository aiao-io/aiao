/**
 * 全栈用例跑的是哪个应用：由应用自己的配置模块说明，环境变量 `ADMIN_E2E_APP` 给出它的路径。协作包的栈脚本（`e2e-own-stack.mjs`、
 * `browser-server.mjs`、`deployed-fixtures.mjs`）只读这份配置，不写死任何应用的目录。
 *
 * @typedef {object} E2eSite 一个端口托管的静态产物
 * @property {number} port 相对起始端口（`ADMIN_E2E_PORT_BASE`，由应用的 `playwright.config.ts` 定）的偏移；3 是夹具、4 是命令入口，不能占用
 * @property {string} directory 产物目录（绝对路径）
 * @property {{ prefix: string, directory: string }} [mount] 同一个源的子路径下另托管一份产物，例如 `{ prefix: '/shop', … }`
 *
 * @typedef {object} E2eService 应用自己的服务，和协作服务一起起，运行模式也跟着它（`ADMIN_E2E_COMMANDS`）
 * @property {string} name Edge Function 的函数名
 * @property {string} prefix 每个产物所在的源上的地址前缀，例如 `/shop-api`；转发时去掉，服务收到的是它自己的地址
 * @property {(env: Record<string, string>) => import('node:http').Server} server Node 模式：按环境变量建出服务器，尚未监听
 * @property {string} functions Edge 模式：函数目录（绝对路径），每个子目录一个函数，每个服务单独一个容器
 *
 * 两种模式下服务只拿到公开的配置：`SUPABASE_URL`、`SUPABASE_ANON_KEY` 与 `ADMIN_ALLOWED_ORIGINS`（全部产物的来源，逗号分隔）。
 *
 * @typedef {object} E2eApp
 * @property {string} directory 用例与 `playwright.config.ts` 所在的目录
 * @property {string} schema 应用的数据模式清单（JSON）：每个测试工作台初始化时登记为第一个数据模式版本
 * @property {string} [application] 应用目录（自己的迁移与安装基线，见协作包 README「带上应用自己的迁移」）：安装与两次核对都带着它；没有时只装协作包
 * @property {string} [fixtures] 应用自己的夹具模块：默认导出一个函数，收 `FixtureTools`、交回 `FixtureExtension`（见 `e2e-fixtures.mjs`）
 * @property {E2eSite[]} sites 要托管的产物，按端口登记；第一个端口用来判断服务就绪
 * @property {E2eService[]} [services] 应用自己的服务；没有时只有协作服务
 * @property {string} [reportCheck] 完整跑完之后核对 JSON 报告的脚本（例如比对几端的结果），参数是报告文件，退出码非 0 即失败
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 夹具服务与命令入口固定占用的端口偏移。 */
export const reservedPorts = { fixtures: 3, commands: 4 };
/** 协作服务占用的地址前缀与函数名。 */
const collaboration = { prefix: '/collaboration-api', name: 'admin-collaboration' };
/** 子路径与服务的地址前缀：一段小写路径。 */
const prefixShape = /^\/[a-z][a-z-]*$/;

/** 核对应用自己的服务：函数名与地址前缀可用、互不相同，建服务器的函数与函数目录都在。 */
function checkServices({ services = [], sites }, absolute) {
  const names = new Set([collaboration.name]);
  const prefixes = new Set([collaboration.prefix, ...sites.flatMap(({ mount }) => (mount ? [mount.prefix] : []))]);
  for (const { name, prefix, server, functions } of services) {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || names.has(name))
      throw new Error(`e2e app: service name ${name} is not free`);
    names.add(name);
    if (!prefixShape.test(prefix)) throw new Error(`e2e app: service ${name} prefix ${prefix}`);
    if (prefixes.has(prefix)) throw new Error(`e2e app: service ${name} prefix ${prefix} is taken`);
    prefixes.add(prefix);
    if (typeof server !== 'function') throw new Error(`e2e app: service ${name} server must be a function`);
    absolute(`service ${name} functions`, functions);
  }
}

/**
 * 核对一份应用配置，不合格时报错并写明是哪一项。
 *
 * @param {E2eApp} app
 * @returns {E2eApp}
 */
export function checkE2eApp(app) {
  const absolute = (name, value) => {
    if (typeof value !== 'string' || !path.isAbsolute(value))
      throw new Error(`e2e app: ${name} must be an absolute path, got ${JSON.stringify(value)}`);
  };
  absolute('directory', app?.directory);
  absolute('schema', app.schema);
  for (const name of ['reportCheck', 'application', 'fixtures']) if (app[name] !== undefined) absolute(name, app[name]);
  if (!Array.isArray(app.sites) || !app.sites.length) throw new Error('e2e app: sites must list at least one site');
  const taken = new Set(Object.values(reservedPorts));
  for (const { port, directory, mount } of app.sites) {
    if (!Number.isInteger(port) || port < 0 || taken.has(port))
      throw new Error(`e2e app: site port ${port} is not a free offset`);
    taken.add(port);
    absolute(`site ${port} directory`, directory);
    if (!mount) continue;
    if (!prefixShape.test(mount.prefix)) throw new Error(`e2e app: site ${port} mount prefix ${mount.prefix}`);
    absolute(`site ${port} mount directory`, mount.directory);
  }
  checkServices(app, absolute);
  return app;
}

/**
 * 读应用的配置模块（默认导出一份 {@link E2eApp}）。
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {Promise<E2eApp>}
 */
export async function loadE2eApp(env = process.env) {
  const file = env['ADMIN_E2E_APP'];
  if (!file) throw new Error('ADMIN_E2E_APP is not set: point it at the module describing the app under test');
  return checkE2eApp((await import(pathToFileURL(path.resolve(file)).href)).default);
}

/**
 * 载入应用自己的夹具模块。
 *
 * @param {E2eApp} app
 * @returns {Promise<((tools: import('./e2e-fixtures.mjs').FixtureTools) => import('./e2e-fixtures.mjs').FixtureExtension) | undefined>}
 *   交给夹具服务的 `extension`；应用没有登记时为 undefined
 */
export async function loadFixtures({ fixtures }) {
  if (fixtures === undefined) return undefined;
  const { default: extension } = await import(pathToFileURL(fixtures).href);
  if (typeof extension !== 'function') throw new Error(`e2e app: the default export of ${fixtures} must be a function`);
  return extension;
}
