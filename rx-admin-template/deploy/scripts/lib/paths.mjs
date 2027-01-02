/**
 * 本地预演栈（ADMIN-US-217）用到的路径与固定端口。所有脚本都从这里取，避免各自拼路径。
 *
 * 目录约定（`deploy/local/.state/` 不进仓库）：
 * - `site/`：静态站点与函数共用的发布状态，挂进 nginx（只读）与函数容器——
 *   `releases/<发布 ID>/{web/{react,angular,vue,storefront},functions/{admin-collaboration,admin-shop},release.json}`、
 *   `current`（当前版本）、`staged`（正在发布的预览）与 `functions`（当前在线的函数）三个相对符号链接；
 * - `private/`（700）：生成的 Kong 声明式配置与 PgBouncer 口令文件，含密钥；
 * - `edge-runtime/main/`：函数容器的主服务，`local-up` 从协作包复制；
 * - `monitor/`：错误收集器写下的 `errors.jsonl`（报告已脱敏）；
 * - `deployments.jsonl`：发布记录（每次发布、失败与回滚一行），`stack.json`：栈的非密钥信息（初始管理员 ID 等）。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** 仓库根。 */
export const workspaceRoot = path.resolve(here, '../../../..');
/** 产品根 `rx-admin-template/`。 */
export const productRoot = path.join(workspaceRoot, 'rx-admin-template');
/** `deploy/local/`：compose 文件、配置模板与 `.env.local`。 */
export const localRoot = path.join(productRoot, 'deploy', 'local');
export const composeFile = path.join(localRoot, 'docker-compose.yml');
export const envFile = path.join(localRoot, '.env.local');
/** 静态站点的 nginx 配置，挂进 `web` 容器。 */
export const nginxConf = path.join(localRoot, 'nginx.conf');
export const stateRoot = path.join(localRoot, '.state');
export const siteRoot = path.join(stateRoot, 'site');
export const releasesRoot = path.join(siteRoot, 'releases');
export const privateRoot = path.join(stateRoot, 'private');
export const edgeMainRoot = path.join(stateRoot, 'edge-runtime', 'main');
export const monitorRoot = path.join(stateRoot, 'monitor');
export const deploymentsFile = path.join(stateRoot, 'deployments.jsonl');
export const stackFile = path.join(stateRoot, 'stack.json');
/** compose 项目名：容器、网络与卷都以它为前缀。 */
export const composeProject = 'admin-template-local';
/** 协作包的源码目录。迁移、团队 SQL、要部署的函数与回滚说明不从这里拼路径，问协作包的 `./server` 入口。 */
export const collaborationRoot = path.join(workspaceRoot, 'packages', 'rx-collaboration');
/**
 * 商城的应用目录：商品目录、订单与购物车的迁移、安装基线（安装与核对时交给协作包，见它的 README「带上应用自己的迁移」）与回滚说明，另有全栈用例
 * 的夹具。库里装着商城，所以每次安装、核对都要给出它，漏给会在动库之前被拒绝。
 */
export const shopRoot = path.join(productRoot, 'packages', 'shop-server', 'shop');
/** 商城服务的函数目录（ADMIN-US-293）：产物由 `rx-admin-template-shop-server:build` 打好，目录名就是函数名。 */
export const shopFunction = path.join(productRoot, 'packages', 'shop-server', 'supabase', 'functions', 'admin-shop');
export const schemaFile = path.join(productRoot, 'schema', 'collaboration-schema.json');
/** 三端的构建产物目录（Nx 目标 `build` 的输出）。 */
export const webBuilds = {
  react: path.join(productRoot, 'apps', 'react', 'dist'),
  angular: path.join(workspaceRoot, 'dist', 'apps', 'rx-admin-template-angular', 'browser'),
  vue: path.join(productRoot, 'apps', 'vue', 'dist')
};
/**
 * 用户端（ADMIN-US-283）的构建产物目录：Angular 一个页面，随发布目录发布到 `web/storefront/`。它不是管理端的第四个实现，
 * 不在 {@link frameworks} 里：没有自己的端口，挂在三端站点的子路径 {@link storefrontPath} 下，第 7、8 步另外核对它。
 */
export const storefrontBuild = path.join(workspaceRoot, 'dist', 'apps', 'rx-admin-template-storefront', 'browser');
/**
 * 用户端在静态站点上的子路径（与管理端同源部署）：第 5 步构建的 base href、`deploy/local/nginx.conf` 的 location 与第 7、8 步的
 * 核对共用这一个值。挂在三端每个站点下（当前版本 4510～4512、发布预览 4513～4515），送出同一状态（current / staged）的
 * `web/storefront`；用户端的公开配置走同一个源的 `/collaboration-api/config`，公开目录走 `/shop-api/catalog`，离线外壳的 scope 就是这个子路径。
 * 子路径不能与工作台的路由同名。
 */
export const storefrontPath = '/shop/';
/** 三端顺序：React、Angular、Vue（端口依次递增）。 */
export const frameworks = /** @type {const} */ (['react', 'angular', 'vue']);

/** 本预演独占的宿主机端口（4500～4529），全部只发布到 127.0.0.1。 */
export const ports = {
  gateway: 4500,
  database: 4501,
  mail: 4502,
  studio: 4503,
  pooler: 4504,
  collector: 4505,
  current: { react: 4510, angular: 4511, vue: 4512 },
  staged: { react: 4513, angular: 4514, vue: 4515 },
  fixtures: 4520
};
/** compose 栈发布的端口（`local-up` 前逐个检查空闲）；夹具服务的 4520 由 e2e 自己起，不在其中。 */
export const stackPorts = [
  ports.gateway,
  ports.database,
  ports.mail,
  ports.pooler,
  ports.collector,
  ...Object.values(ports.current),
  ...Object.values(ports.staged)
];
export const local = {
  /** 浏览器与命令入口看到的 Supabase 地址（网关）。 */
  supabaseUrl: `http://127.0.0.1:${ports.gateway}`,
  /** 函数经网关的地址，对应托管的 `https://<ref>.supabase.co/functions/v1/admin-collaboration`。 */
  functionUrl: `http://127.0.0.1:${ports.gateway}/functions/v1/admin-collaboration`,
  mailUrl: `http://127.0.0.1:${ports.mail}`,
  collectorUrl: `http://127.0.0.1:${ports.collector}`,
  /** 三端当前版本的地址。 */
  web: Object.fromEntries(frameworks.map(name => [name, `http://127.0.0.1:${ports.current[name]}`])),
  /** 三端发布预览的地址。 */
  staged: Object.fromEntries(frameworks.map(name => [name, `http://127.0.0.1:${ports.staged[name]}`])),
  /** 用户端当前版本的地址：三端站点各自的子路径 {@link storefrontPath}（同源）。 */
  storefront: Object.fromEntries(
    frameworks.map(name => [name, `http://127.0.0.1:${ports.current[name]}${storefrontPath}`])
  ),
  /** 用户端发布预览的地址。 */
  stagedStorefront: Object.fromEntries(
    frameworks.map(name => [name, `http://127.0.0.1:${ports.staged[name]}${storefrontPath}`])
  )
};
/**
 * 预演与本地开发的工作台（D-25：一个部署一个工作台）：可信初始化登记的工作区（稳定键，初始化幂等）。默认策略一个审核阶段，
 * 即主干保护为「需要审核」；两种进入主干的流程靠切换主干保护覆盖（ADMIN-US-243），不再有第二个空间。
 */
export const deployedWorkspace = { teamId: 'admin-template-local', appId: 'assets', name: '本地预演团队' };
/** 初始管理员账号（local-up 在 Auth 里建好并验证邮箱，ID 记在 stack.json）。 */
export const ownerEmail = 'owner@admin-template.local';
