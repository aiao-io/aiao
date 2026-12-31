// 协作的全栈用例在一次性 Supabase 栈上跑（负责人 2026-11-29 定，ADMIN-US-224）。起栈、按步骤执行与删栈的编排是
// `@aiao/supabase-dev` 的 `runIsolatedStack`（US-916）：成功、失败与收到 SIGINT / SIGTERM 时都只删一次自己起的栈，不碰别的栈。
//
// 产品迁移覆盖了平台的 public.rx_caller_grants() 与 rx_caller_buckets()，而本 checkout 的共享测试栈上，平台演示
// （apps/dev-rx-supabase/supabase/catalog-demo.sql）覆盖着同样的函数，平台的租户用例依赖它：在共享栈上跑会把它换掉。
// 这里每次起一个新的隔离栈（另一个 SUPABASE_CI_ID，见 docker/supabase-ci-identity.sh），不装平台的参考 SQL 与测试夹具
// （SUPABASE_CI_INIT=none：平台的整套初始化会装测试夹具与 demo），只补这套 compose 栈自己的基础设施：
//   - PostgREST 配置里暴露、由平台参考 SQL 建的 shop / p2p 两个空 schema（缺了 PostgREST 加载不了 schema 缓存）；
//   - 等 Realtime 服务建好 realtime.messages 与 realtime.send（平台生产权限脚本与产品迁移的频道授权建在它们上面）。
// 真实的空 Supabase 项目本来就有这些。安装由 scripts/browser-server.mjs 在启动时按安装清单执行（ADMIN-US-281）：平台的日志同步 SQL
// （docker/sql 的 01、02、04 与生产权限脚本，同一个事务）在前，产品迁移在后，应用登记了应用目录的再装它的，装完做安装集核对。跑完再做一次安装集核对，最后整栈 down -v。
//
// 跑哪个应用的用例由 `ADMIN_E2E_APP` 给出（见 e2e-app.mjs）；应用登记了报告的核对脚本时，跑完再读 JSON 报告核对一遍（管理端模板用它比对三端的
// 用例文件、标题与结果，ADMIN-US-225）。
//
// 用法：ADMIN_E2E_APP=<配置模块> rx-admin-collaboration-e2e run [<playwright 参数>]（见 e2e.mjs）；ADMIN_E2E_COMMANDS=edge 时用 Edge 命令入口。
// 退出码非 0 = 用例或核对失败。
import { runIsolatedStack } from '@aiao/supabase-dev';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadE2eApp } from './e2e-app.mjs';
import { gatewayFailures, isolatedStackNames } from './isolated-stack.mjs';
import { stackDirectory } from './stack-directory.mjs';

/** 用例、playwright.config.ts 与报告的核对都是被测应用的（`ADMIN_E2E_APP`，见 e2e-app.mjs），不在本包。 */
const app = await loadE2eApp();
/** 子命令 `run` 之后的参数原样交给 Playwright。 */
const args = process.argv.slice(3);

// 每次运行一个新标识：compose 项目、容器名与状态文件都由它派生；browser-server.mjs 按同一个标识找栈
process.env['SUPABASE_CI_ID'] = `admin-e2e-${process.pid}`;
process.env['SUPABASE_CI_INIT'] = 'none';
// 状态文件不写在脚本旁边：装好的包里那是 node_modules
const stateDirectory = await mkdtemp(path.join(tmpdir(), 'admin-e2e-stack-'));
process.env['SUPABASE_CI_STATE_DIR'] = stateDirectory;
/** 本栈的 compose 项目名与容器名：与 docker/supabase-ci-identity.sh 同一份推导（见 isolated-stack.mjs）。 */
const stack = isolatedStackNames(process.env['SUPABASE_CI_ID']);

/** 运行一个命令（输出直接写到终端），退出码非 0 时抛错。 */
function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { stdio: 'inherit', ...options });
    child.once('error', reject);
    child.once('exit', code =>
      code === 0 ? resolve() : (
        reject(new Error(`${path.basename(command)} ${path.basename(commandArgs[0])} 退出码 ${code ?? 'signal'}`))
      )
    );
  });
}
/** 栈目录里的一个脚本，经 bash 执行：打成包再装出来，文件不一定还带着可执行位。 */
const stackScript = name => ['bash', [path.join(stackDirectory, name)]];
/** 运行一个命令并取标准输出（参数数组直接交给 execFile，不经 shell），退出码非 0 时抛错。 */
const capture = async (command, commandArgs) => (await promisify(execFile)(command, commandArgs)).stdout.trim();

/** 以迁移所有者在本栈的数据库容器里执行一段 SQL（`docker exec`，与 browser-server.mjs 找库的方式相同）。 */
function psql(sql) {
  return capture('docker', [
    'exec',
    stack.database,
    'psql',
    '-X',
    '-q',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-tA',
    '-c',
    sql
  ]);
}

/** 本栈基础设施：PostgREST 暴露的空 schema，等 Realtime 建好频道表与函数，再让 PostgREST 重载。 */
async function infrastructure() {
  console.info('📦 本栈基础设施：PostgREST 暴露的空 schema');
  await psql('CREATE SCHEMA IF NOT EXISTS shop; CREATE SCHEMA IF NOT EXISTS p2p;');
  const waitSeconds = Number(process.env['SUPABASE_REALTIME_WAIT_SECONDS'] ?? 120);
  const deadline = Date.now() + waitSeconds * 1000;
  console.info('⏳ 等 Realtime 建好 realtime.messages 与 realtime.send');
  const ready = () =>
    psql(`SELECT pg_catalog.to_regclass('realtime.messages') IS NOT NULL
      AND pg_catalog.to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL`).catch(() => 'f');
  while ((await ready()) !== 't') {
    if (Date.now() >= deadline)
      throw new Error(`Realtime 在 ${waitSeconds} 秒内没有建好 realtime.messages / realtime.send`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  // PostgREST 可能在 schema 建好之前就启动了：让它重载，产品迁移之后 browser-server.mjs 再等投影可见
  await psql("NOTIFY pgrst, 'reload schema'");
  console.info(`✅ 一次性栈就绪：${await capture(...stackScript('supabase-ci-url.sh'))}（${stack.project}）`);
}

/** 一个容器的全部日志：`docker logs` 把容器的标准输出与标准错误分开给出，这里接在一起。 */
async function containerLog(container) {
  const { stdout, stderr } = await promisify(execFile)('docker', ['logs', container], { maxBuffer: 256 * 1024 * 1024 });
  return `${stdout}\n${stderr}`;
}
/** 用例失败时打印网关与 PostgREST 的错误：栈随后就删，夹具报错里的 `request_id` 只有在这里才查得到原因。 */
async function printServiceErrors() {
  const gateway = gatewayFailures(await containerLog(stack.gateway));
  const rest = (await containerLog(stack.rest)).trim().split('\n');
  console.error(`🔎 网关日志里的错误与 5xx（${gateway.length} 行，至多打印最后 200 行）`);
  console.error(gateway.slice(-200).join('\n'));
  console.error(`🔎 PostgREST 的日志（${rest.length} 行，至多打印最后 200 行）`);
  console.error(rest.slice(-200).join('\n'));
}

// 核对脚本读 JSON 报告：调用方没指定报告位置时写到临时目录
process.env['ADMIN_E2E_REPORT'] ??= path.join(await mkdtemp(path.join(tmpdir(), 'admin-e2e-')), 'fullstack-e2e.json');
// 只跑部分项目（参数里带 --project）时报告不全，跳过核对并写明；完整入口始终核对
const onlyProject = args.some(argument => argument === '--project' || argument.startsWith('--project='));

const result = await runIsolatedStack({
  up: () => run(...stackScript('supabase-ci-up.sh')),
  down: async () => {
    await run(...stackScript('supabase-ci-down.sh'), { stdio: 'ignore' });
    await rm(stateDirectory, { recursive: true });
  },
  steps: [
    { name: 'infrastructure', required: true, run: infrastructure },
    {
      name: 'playwright',
      run: () =>
        run('pnpm', ['exec', 'playwright', 'test', '--config', 'playwright.config.ts', ...args], {
          cwd: app.directory
        }).catch(async error => {
          // 取日志失败只写一行：结果仍是用例失败，不换成取日志的报错
          await printServiceErrors().catch(cause => console.error(`🔴 取不到服务的日志：${cause.message}`));
          throw error;
        })
    },
    {
      name: 'report-check',
      run: async () => {
        if (!app.reportCheck) return;
        if (onlyProject)
          return console.info('⚠️ 指定了 --project：只跑了部分项目，跳过报告的核对（完整入口不带 --project）');
        console.info(`🔎 核对：${path.basename(app.reportCheck)} 读这一轮的 JSON 报告`);
        await run(process.execPath, [app.reportCheck, process.env['ADMIN_E2E_REPORT']]);
      }
    },
    {
      name: 'verify-install',
      run: async () => {
        console.info('🔎 核对：安装集与登记的基线一致（ADMIN-US-281 AC#10，取代只有授权函数的核对）');
        // 工作目录不变：ADMIN_E2E_APP 可以是相对路径
        await run(process.execPath, [fileURLToPath(new URL('verify-install-stack.mjs', import.meta.url))]);
      }
    }
  ]
});
for (const failure of result.failures) console.error(`🔴 ${failure}`);
process.exitCode = result.ok ? 0 : 1;
