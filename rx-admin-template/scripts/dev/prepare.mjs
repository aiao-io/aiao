/**
 * nx dev 的本地栈准备（`rx-admin-template:dev-stack`），每次启动都执行，全部幂等：
 * 1. 确认 Docker 在运行，起本地 Supabase 栈（与发布预演共用 `deploy/local/`，含 Studio；首次运行生成 `.env.local`）；
 * 2. 以迁移所有者按安装清单安装（ADMIN-US-281：平台的日志同步 SQL 同一个事务，再全部产品迁移，最后安装集核对）、设协作专用角色的口令，
 *    等 PostgREST 读到协作的只读投影。平台 SQL 是旧版的本地栈，安装步骤一并升级、照业务表重做日志。ADMIN-US-281 之前建的本地栈
 *    只装了产品迁移，安装步骤会停止并提示从零重建（`pnpm nx run rx-admin-template:local-down -- --volumes`，或开发导航的「重置数据」）；
 * 3. 按稳定键初始化一个工作台（D-25：一个部署一个工作台；已有即返回），初始管理员是本地栈的初始管理员，主干保护为可信初始化的
 *    默认档「需要审核」（一个审核阶段）；两种进入主干的流程靠切换主干保护覆盖（ADMIN-US-237、ADMIN-US-243）；
 * 4. 其余测试账号在 Auth 里备好（邮箱已验证），不是有效成员的经邀请与接受邀请加入工作台（平台的成员与邀请 RPC，以账号本人的身份调用，
 *    ADMIN-US-290 阶段 M）。
 * 开发导航使用 `--reset-data` 重新创建本地栈的数据卷，再执行同一套初始化。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { queryDocker } from '../../deploy/scripts/lib/docker.mjs';
import { loadEnv, ownerDatabaseUrl } from '../../deploy/scripts/lib/env.mjs';
import {
  collaborationRoot,
  deployedWorkspace,
  productRoot,
  schemaFile,
  stackFile
} from '../../deploy/scripts/lib/paths.mjs';
import { request, run, waitFor } from '../../deploy/scripts/lib/process.mjs';
import {
  developmentAccounts,
  ensureAuthUsers,
  ensureMemberships,
  memberAccounts,
  sqlTeamMembers
} from './accounts.mjs';
import { stack } from './services.mjs';

/** 本地开发的工作台（D-25：一个部署一个工作台）：发布预演的团队，主干保护为需要审核，五个测试账号都是它的有效成员。 */
export const developmentSpaces = [deployedWorkspace];

/** 工作台的稳定键（团队与应用）。 */
const keyOf = space => ({ teamId: space.teamId, appId: space.appId });

/**
 * 按顺序执行准备步骤（每一步都可替换，测试注入替身），返回执行过的产品迁移与这次加入工作台的账号。
 *
 * @param {Record<string, (...args: any[]) => Promise<any>>} steps
 * @returns {Promise<{ migrations: string[], added: Array<{ workspace: string, emails: string[] }> }>}
 */
export async function prepareDevelopment(steps) {
  await steps.assertDocker();
  await steps.startStack();
  const secrets = await steps.loadEnv();
  const owner = await steps.readOwner();
  const migrations = await steps.install();
  await steps.setServicePassword(secrets.ADMIN_SERVICE_PASSWORD);
  await steps.waitForProjections(secrets.ANON_KEY);
  for (const space of developmentSpaces)
    await steps.initialize({
      ...keyOf(space),
      name: space.name,
      bootstrapKey: secrets.ADMIN_BOOTSTRAP_KEY,
      admin: owner
    });
  const ids = await steps.ensureAuthUsers(
    memberAccounts.map(account => account.email),
    { supabaseUrl: stack.gateway, serviceKey: secrets.SERVICE_ROLE_KEY }
  );
  const members = memberAccounts.map(({ email, permissions }) => ({ id: ids.get(email), email, permissions }));
  const added = [];
  for (const space of developmentSpaces) {
    const workspace = keyOf(space);
    const emails = await steps.ensureMemberships({
      workspace,
      owner,
      members,
      activeMembers: await steps.activeMembers(workspace)
    });
    if (emails.length) added.push({ workspace: space.name, emails });
  }
  return { migrations, added };
}

/** Docker Engine 未响应时提示启动或重启 Docker。 */
async function assertDocker() {
  await queryDocker(['info', '--format', '{{.ServerVersion}}']).catch(cause => {
    throw new Error('无法连接 Docker Engine。请启动或重启 Docker，再执行 pnpm nx dev rx-admin-template。', { cause });
  });
}

/** 迁移会通知 PostgREST 重新加载结构缓存；等协作的只读投影出现在缓存里，页面第一次读取才不会报「表不存在」。 */
function waitForProjections(anonKey) {
  return waitFor(
    'PostgREST 读到协作的只读投影',
    async () => {
      const response = await request(`${stack.gateway}/rest/v1/admin_workspaces?select=team_id&limit=1`, {
        headers: { apikey: anonKey, authorization: `Bearer ${anonKey}` }
      });
      const body = await response.json();
      // 5xx：结构缓存还没加载成功（PostgREST 退避重试，间隔至多 32 秒），不能算就绪
      return response.status < 500 && body?.code !== 'PGRST205' && body?.code !== 'PGRST202';
    },
    { timeoutMs: 60_000, intervalMs: 250 }
  );
}

/** 协作包的服务端产物（`rx-collaboration:build-server`）：安装清单、安装集核对、专用角色口令、仓储与数据模式清单的解析，与部署用的是同一份。 */
async function collaborationServer() {
  const root = path.join(collaborationRoot, 'dist/server');
  const load = module => import(pathToFileURL(path.join(root, module)).href);
  const [install, installCheck, serviceRole, repository, schema] = await Promise.all(
    ['server/install.js', 'server/install-check.js', 'server/service-role.js', 'server/repository.js', 'schema.js'].map(
      load
    )
  );
  return { ...install, ...installCheck, ...serviceRole, ...repository, ...schema };
}

/**
 * 安装停下来、本地开发从零重建就行的两种错误：库的起点装不了；平台从旧版升级时，重做日志列出了要人看过的内容。后一种的消息里写着两个
 * 环境变量，只有部署用的安装命令读它们，本地开发不读。
 */
const rebuildFromScratch = ['InstallRefused', 'ChangeLogReview'];

/**
 * 按安装清单安装并核对（与发布流水线第 1 步同一套）：{@link rebuildFromScratch} 的错误另提示从零重建；核对有偏差时逐条列出并失败。
 *
 * @param {any} server 协作包的服务端产物
 * @param {import('pg').Pool} pool 迁移所有者的连接池
 */
export async function installDevelopment(server, pool) {
  const client = await pool.connect();
  try {
    const report = await server.installAdmin(client, { log: line => console.info(`安装：${line}`) }).catch(error => {
      if (rebuildFromScratch.includes(error?.name))
        throw new Error(
          `${error.message}\n本地开发栈从零重建：pnpm nx run rx-admin-template:local-down -- --volumes，再 pnpm nx dev rx-admin-template（会清空本地数据）`,
          { cause: error }
        );
      throw error;
    });
    const deviations = await server.verifyInstallSet(client);
    if (deviations.length)
      throw new Error(
        `安装集核对失败（${deviations.length} 处）：\n${deviations.map(line => `  - ${line}`).join('\n')}`
      );
    return report.migrations;
  } finally {
    client.release();
  }
}

async function main(resetData) {
  const server = await collaborationServer();
  const stackArgs = ['deploy/scripts/local-stack.mjs', 'up', '--studio'];
  if (resetData) stackArgs.push('--reset-data');
  let secrets;
  let pool;
  // 迁移所有者的连接要等本地栈起来、`.env.local` 生成之后才拼得出
  const database = () => (pool ??= new pg.Pool({ connectionString: ownerDatabaseUrl(secrets), max: 2 }));
  const repository = () => new server.CollaborationRepository(database());
  try {
    const { migrations, added } = await prepareDevelopment({
      assertDocker,
      startStack: () => run(process.execPath, stackArgs, { cwd: productRoot }),
      loadEnv: async () => (secrets = await loadEnv()),
      readOwner: async () => {
        const { ownerEmail, ownerId } = JSON.parse(await readFile(stackFile, 'utf8'));
        return { id: ownerId, email: ownerEmail, verified: true };
      },
      install: () => installDevelopment(server, database()),
      setServicePassword: async password =>
        void (await database().query(await server.servicePasswordStatement(password))),
      waitForProjections,
      initialize: async input => {
        const schema = server.parseSchemaManifest(JSON.parse(await readFile(schemaFile, 'utf8')));
        return repository().initialize({ ...input, schema });
      },
      ensureAuthUsers,
      // 成员是团队级的（ADMIN-US-290 阶段 M）：读平台的成员表
      activeMembers: async workspace => {
        const { rows } = await database().query('SELECT user_id FROM rx_team.members WHERE team_id = $1 AND active', [
          workspace.teamId
        ]);
        return new Set(rows.map(row => row.user_id));
      },
      ensureMemberships: input => ensureMemberships({ ...input, teamMembers: sqlTeamMembers(database()) })
    });
    console.info(`安装集核对通过，产品迁移已执行：${migrations.join('、')}`);
    for (const space of developmentSpaces)
      console.info(`工作台「${space.name}」（${space.teamId} / ${space.appId}）已就绪`);
    console.info(
      `测试账号（邮箱验证码登录，没有密码）：${developmentAccounts.map(account => `${account.role} ${account.email}`).join('、')}`
    );
    for (const { workspace, emails } of added) console.info(`这次加入「${workspace}」：${emails.join('、')}`);
  } finally {
    await pool?.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await main(process.argv.slice(2).includes('--reset-data'));
