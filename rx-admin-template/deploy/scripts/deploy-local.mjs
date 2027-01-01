/**
 * 发布流水线（ADMIN-US-217 AC#2），对本地预演栈按生产顺序执行 8 步（Nx 目标 `rx-admin-template:deploy-local`）：
 *
 * 1. 安装（ADMIN-US-281）：以迁移所有者连接按安装清单安装（协作包的命令 `rx-admin-collaboration --install`）：先判定库的起点，空库首次安装（平台的系统表、
 *    同步函数、工具函数与生产权限脚本同一个事务），已装好的库升级，平台 SQL 是旧版的也一样（平台增量脚本、同步函数、工具函数、重做日志与
 *    生产权限脚本同一个事务，不重跑系统表脚本），只装了产品迁移或平台对象装到一半的库停止；之后全量执行协作包与商城的迁移
 *    （每个文件幂等；商城的目录经 `ADMIN_INSTALL_APPLICATION` 给出），最后做安装集核对，核对不通过即停在这一步，函数与三端产物都不发布。重做日志停下来等人看时同样停在这一步，看过之后
 *    带着 `ADMIN_INSTALL_CHANGE_LOG_FILL`、`ADMIN_INSTALL_CHANGE_LOG_CONFIRMED` 再发布一次（见 deploy/README.md）；
 * 2. 专用角色口令：`rx-admin-collaboration --service-password`（口令来自部署环境的 `ADMIN_SERVICE_PASSWORD`，只以 SCRAM 校验值发给数据库）；
 * 3. 部署函数：协作包里打好的函数（`./server` 的 `deploymentFiles()`）与商城服务的函数（`packages/shop-server`）拷进本次发布目录，函数链接
 *    指向它并重建函数容器（相当于 `supabase functions deploy`，部署后即在线），等协作函数的健康检查报出本次发布 ID；
 * 4. 初始化（幂等）：`rx-admin-collaboration`（不带参数），稳定键与已有工作区一致时返回既有团队；随后数据模式先演练再登记
 *    （`--schema-dry-run`、`--schema-register`，ADMIN-US-246），不能升级时停在这里；
 * 5. 构建三端与用户端产物：三个管理端应用的 `build`，用户端（ADMIN-US-283）按子路径 `/shop/` 构建（`--baseHref=/shop/`，
 *    与管理端同源部署）；
 * 6. 发布新 release 目录：三端产物与用户端产物拷进 `releases/<发布 ID>/web/`（用户端在 `web/storefront/`），写清单 `release.json`，
 *    `staged` 指向它（预览 4513～4515，用户端在每个预览站点的 `/shop/` 下）；
 * 7. 健康检查：函数（数据库与 Auth、发布 ID）、Supabase 各服务、三端预览（页面、前端路由、脚本、`/collaboration-api/*` 改写），
 *    三端预览站点 `/shop/` 下的用户端（首页、base href、子路径的回退、脚本、离线外壳的 Service Worker、同源的公开配置与公开目录），
 *    以及三端预览的产物里没有用户端的代码（ADMIN-US-283 AC#11，`checkAdminIsolation`）；
 * 8. 原子切换 current：rename 覆盖链接，再核对三端当前版本与它们 `/shop/` 下的用户端送出的就是本次发布（用户端连同公开配置与公开目录）、
 *    当前版本的三端产物里没有用户端的代码，最后撤掉 staged。
 *
 * 协作包的命令与两个函数都用现成的产物，本脚本不构建。协作包还在同一个仓库里时由 Nx 目标先构建；不经 Nx 直接跑本脚本时要自己先跑它的
 * `build` 与 `build-edge`，以及 `rx-admin-template-shop-server:build`，否则部署的是上一次打的函数。
 *
 * 任一步失败即停止：后面的步骤不执行；第 3 步已经上线的新函数换回上一份产物，第 6 步建的 staged 链接撤掉，线上仍是上一个发布。
 * 第 8 步切换之前失败时 current 从未改动；切换开始之后失败（rename、核对三端与用户端、撤 staged）时 current 已经变过，这一步在切换前
 * 登记的补偿把它换回切换前的发布（先于上面两条补偿执行），所以 current 与函数一起回到上一个发布，不会停在「新网页 + 旧函数」。
 * 补偿本身失败时记录里的 `compensations` 如实写下失败，`after` 是失败之后的真实链接。
 * 迁移只向前（每个迁移对上一版代码兼容，见 deploy/README.md 的迁移回滚说明），失败时不回退。
 * 失败注入：`ADMIN_DEPLOY_FAIL_STEP=<N>` 让第 N 步在它的注入点失败；第 8 步另有 rename 之后的注入点，
 * `ADMIN_DEPLOY_FAIL_STEP=8 ADMIN_DEPLOY_FAIL_POINT=switched`（见 `lib/pipeline.mjs`）。
 * 每次运行在 `.state/deployments.jsonl` 追加一条发布记录（发布 ID、每一步的结果与耗时、失败的步骤与补偿），不含任何密钥。
 */
import { deploymentFiles } from '@aiao/rx-collaboration/server';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deployedTarget, loadEnv, ownerDatabaseUrl } from './lib/env.mjs';
import {
  deployedWorkspace,
  deploymentsFile,
  frameworks,
  local,
  releasesRoot,
  schemaFile,
  shopFunction,
  shopRoot,
  siteRoot,
  stackFile,
  storefrontBuild,
  webBuilds
} from './lib/paths.mjs';
import { deployFailPoints, parseFailPoint, parseFailStep, runPipeline } from './lib/pipeline.mjs';
import { collaboration, nx, waitFor } from './lib/process.mjs';
import {
  appendRecord,
  linkedRelease,
  onlineRestored,
  pointToRelease,
  previousRelease,
  pruneReleases,
  readRecords,
  releaseId,
  removeLink,
  switchCurrent,
  treeDigest
} from './lib/releases.mjs';
import {
  activateFunction,
  checkAdminIsolation,
  checkStorefront,
  gitState,
  healthChecks,
  migrationManifest,
  servesRelease,
  storefrontBuildCommand
} from './lib/stack.mjs';

/** 保留的历史发布个数（当前、上一个在线与正在预览的发布另外保留）。 */
const keepReleases = 5;

async function main() {
  const failStep = parseFailStep(process.env['ADMIN_DEPLOY_FAIL_STEP'], 8);
  const failPoint = parseFailPoint(process.env['ADMIN_DEPLOY_FAIL_POINT'], failStep, deployFailPoints);
  const secrets = await loadEnv();
  const target = deployedTarget(secrets);
  const stack = JSON.parse(await readFile(stackFile, 'utf8'));
  const git = await gitState();
  const id = releaseId(new Date(), git.commit);
  const release = path.join(releasesRoot, id);
  const before = {
    current: await linkedRelease(siteRoot, 'current'),
    functions: await linkedRelease(siteRoot, 'functions')
  };
  const ownerEnv = { ADMIN_OWNER_DATABASE_URL: ownerDatabaseUrl(secrets) };
  const startedAt = new Date().toISOString();
  console.info(`发布 ${id}（提交 ${git.commit.slice(0, 7)}${git.dirty ? '，工作区有未提交改动' : ''}）`);
  console.info(
    `线上：current=${before.current ?? '无'}，函数=${before.functions ?? '无'}${failStep ? `；注入失败：第 ${failStep} 步${failPoint ? `的 ${failPoint} 注入点` : ''}` : ''}`
  );
  let healthReport = null;
  const steps = [
    {
      n: 1,
      name: '安装（平台日志 SQL、rx_team SQL、协作包与商城的迁移、安装集核对）',
      run: async context => {
        await collaboration(['--install'], { ...ownerEnv, ADMIN_INSTALL_APPLICATION: shopRoot });
        await context.checkpoint();
      }
    },
    {
      n: 2,
      name: '设专用角色口令',
      run: async context => {
        await collaboration(['--service-password'], {
          ...ownerEnv,
          ADMIN_SERVICE_PASSWORD: secrets.ADMIN_SERVICE_PASSWORD
        });
        await context.checkpoint();
      }
    },
    {
      n: 3,
      name: '部署函数',
      run: async context => {
        const { edgeFunction } = await deploymentFiles();
        for (const source of [edgeFunction, shopFunction]) {
          const target = path.join(release, 'functions', path.basename(source));
          await mkdir(target, { recursive: true });
          await cp(path.join(source, 'index.ts'), path.join(target, 'index.ts'));
          await cp(path.join(source, 'dist'), path.join(target, 'dist'), { recursive: true });
        }
        context.onRollback(`函数换回上一份产物（${before.functions ?? '无'}）`, () =>
          activateFunction(secrets, before.functions)
        );
        await activateFunction(secrets, id);
        context.log(`函数已上线：${local.functionUrl}（${id}）`);
        await context.checkpoint();
      }
    },
    {
      n: 4,
      name: '初始化',
      run: async context => {
        await collaboration([], {
          ...ownerEnv,
          ADMIN_INITIAL_USER_ID: stack.ownerId,
          ADMIN_TEAM_ID: deployedWorkspace.teamId,
          ADMIN_APP_ID: deployedWorkspace.appId,
          ADMIN_TEAM_NAME: deployedWorkspace.name,
          ADMIN_BOOTSTRAP_KEY: secrets.ADMIN_BOOTSTRAP_KEY,
          ADMIN_SCHEMA_FILE: schemaFile
        });
        // 数据模式升级（ADMIN-US-246 步骤三）：先演练，不能升级（或编号相同而内容不同）时退出非零、流水线停在这里，第 3 步的函数随之换回；
        // 演练通过再以部署身份登记，同一发布重跑时已是最新、不再写审计
        const schemaEnv = {
          ...ownerEnv,
          ADMIN_TEAM_ID: deployedWorkspace.teamId,
          ADMIN_APP_ID: deployedWorkspace.appId,
          ADMIN_SCHEMA_FILE: schemaFile,
          ADMIN_RELEASE_ID: id
        };
        await collaboration(['--schema-dry-run'], schemaEnv);
        await collaboration(['--schema-register'], schemaEnv);
        await context.checkpoint();
      }
    },
    {
      n: 5,
      name: '构建三端与用户端产物',
      run: async context => {
        await nx([
          'run-many',
          '-t',
          'build',
          '-p',
          'rx-admin-template-react,rx-admin-template-angular,rx-admin-template-vue'
        ]);
        // 用户端挂在三端站点的子路径下（同源），按这个子路径构建
        await nx(storefrontBuildCommand);
        await context.checkpoint();
      }
    },
    {
      n: 6,
      name: '发布 release 目录',
      run: async context => {
        const web = {};
        for (const framework of frameworks) {
          const destination = path.join(release, 'web', framework);
          await cp(webBuilds[framework], destination, { recursive: true });
          web[framework] = await treeDigest(destination);
        }
        // 用户端（ADMIN-US-283）：同一个发布目录里的另一个静态产物
        const storefront = path.join(release, 'web', 'storefront');
        await cp(storefrontBuild, storefront, { recursive: true });
        web.storefront = await treeDigest(storefront);
        const manifest = {
          id,
          createdAt: new Date().toISOString(),
          git,
          migrations: await migrationManifest(),
          function: await treeDigest(path.join(release, 'functions')),
          web
        };
        await writeFile(path.join(release, 'release.json'), `${JSON.stringify(manifest, null, 2)}\n`);
        context.onRollback('撤掉 staged 预览链接', () => removeLink(siteRoot, 'staged'));
        await pointToRelease(siteRoot, 'staged', id);
        context.log(
          `预览：${Object.values(local.staged).join('、')}；用户端：${Object.values(local.stagedStorefront).join('、')}`
        );
        await context.checkpoint();
      }
    },
    {
      n: 7,
      name: '健康检查',
      run: async context => {
        healthReport = await healthChecks(secrets, id);
        context.log('函数、Auth、REST、Realtime、三端预览与用户端全部健康，三端产物里没有用户端的代码');
        await context.checkpoint();
      }
    },
    {
      n: 8,
      name: '原子切换 current',
      run: async context => {
        await switchCurrent(context, {
          site: siteRoot,
          id,
          previous: before.current,
          verify: async () => {
            for (const framework of frameworks)
              await waitFor(`${framework} 当前版本送出新发布`, () =>
                servesRelease(local.web[framework], path.join(release, 'web', framework, 'index.html'))
              );
            for (const framework of frameworks)
              await waitFor(`${framework} 站点下的用户端送出新发布`, () =>
                checkStorefront({
                  origin: local.web[framework],
                  release,
                  supabaseUrl: target.supabaseUrl,
                  anonKey: target.anonKey
                })
              );
            // 当前版本送出的三端目录（经 current 链接，与 nginx 的 root 相同）里没有用户端的代码
            for (const framework of frameworks)
              await checkAdminIsolation(path.join(siteRoot, 'current', 'web', framework));
          }
        });
        context.log(
          `已上线：${Object.values(local.web).join('、')}；用户端：${Object.values(local.storefront).join('、')}`
        );
      }
    }
  ];
  const result = await runPipeline(steps, { failStep, failPoint });
  const after = {
    current: await linkedRelease(siteRoot, 'current'),
    functions: await linkedRelease(siteRoot, 'functions')
  };
  const records = await readRecords(deploymentsFile);
  const record = {
    release: id,
    result: result.ok ? 'released' : 'failed',
    startedAt,
    finishedAt: new Date().toISOString(),
    git,
    failedStep: result.failed?.n ?? null,
    error: result.failed?.error ?? null,
    injected: result.failed?.injected ?? false,
    steps: result.steps,
    compensations: result.compensations,
    before,
    after,
    // 失败时线上是否回到了发布前的状态（补偿全部成功才是）；成功的发布没有这一项
    restored: result.ok ? null : onlineRestored(before, after),
    health: healthReport
  };
  await appendRecord(deploymentsFile, record);
  if (result.ok) {
    const history = [...records, record];
    const removed = await pruneReleases(releasesRoot, {
      keep: keepReleases,
      released: history.flatMap(item =>
        item.result === 'released' ? [item.release]
        : item.result === 'rolled_back' ? [item.to]
        : []
      ),
      protect: [id, before.current, before.functions, previousRelease(history, id)]
    });
    if (removed.length) console.info(`清理旧发布：${removed.join('、')}`);
    console.info(`✅ 发布完成：${id}（记录：deploy/local/.state/deployments.jsonl）`);
    return;
  }
  console.error(
    `❌ 发布 ${id} 在第 ${result.failed.n} 步（${result.failed.name}）停止；current=${after.current ?? '无'}，函数=${after.functions ?? '无'}` +
      (record.restored ? '，线上仍是上一个发布' : (
        `；⚠️ 线上没有回到发布前的状态（发布前 current=${before.current ?? '无'}、函数=${before.functions ?? '无'}）：补偿没有全部成功，见发布记录的 compensations`
      ))
  );
  process.exitCode = 1;
}

await main();
