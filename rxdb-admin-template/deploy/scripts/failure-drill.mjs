/**
 * 失败即停的演练（ADMIN-US-217 AC#2），Nx 目标 `rxdb-admin-template:failure-drill`
 * （可加 `-- --steps 3,7,8:switched`，默认 1～8 加上 `8:switched`）：
 * 已有在线发布 A 时，依次让发布流水线在第 N 步失败（`ADMIN_DEPLOY_FAIL_STEP=N`），每一次都断言——
 * - 流水线以非 0 退出，后面的步骤没有执行，发布记录写下失败的步骤与补偿；
 * - current 仍指向 A，staged 预览链接已撤掉；函数链接仍（或已换回）指向 A，函数的健康检查报出 A；
 * - 三端当前版本（4510～4512）送出的仍是 A 的页面。
 * `8:switched`（`ADMIN_DEPLOY_FAIL_POINT=switched`）让第 8 步在 rename 之后、核对三端之前失败：此时 current 已经指向新发布，
 * 除上面几条外还断言第 8 步登记的补偿执行成功（把 current 换回 A），覆盖「切换之后的真实失败」。
 * 结果写到 `.state/acceptance/failure-drill-<时刻>.json`。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deploymentsFile, frameworks, local, productRoot, releasesRoot, siteRoot, stateRoot } from './lib/paths.mjs';
import { deployFailPoints, parseDrills } from './lib/pipeline.mjs';
import { run } from './lib/process.mjs';
import { linkedRelease, readRecords } from './lib/releases.mjs';
import { functionHealth, servesRelease } from './lib/stack.mjs';

/** 发布流水线的步骤数（与 deploy-local.mjs 的 parseFailStep(…, 8) 一致）。 */
const stepCount = 8;

/**
 * 解析 `--steps`：缺值、含流水线之外的步骤号或没声明过的注入点时立即报错——否则 deploy-local 会在写发布记录之前退出，
 * 演练拿上一次的陈旧发布记录做比对，证据与本次执行不符。
 */
function parseSteps(argv) {
  const index = argv.indexOf('--steps');
  return parseDrills(index === -1 ? undefined : (argv[index + 1] ?? ''), stepCount, deployFailPoints);
}

async function main() {
  const steps = parseSteps(process.argv);
  const online = await linkedRelease(siteRoot, 'current');
  if (!online) throw new Error('还没有在线的发布：先 deploy-local');
  const drills = [];
  for (const { step, point } of steps) {
    const label = point ? `${step}:${point}` : String(step);
    console.info(`\n=== 注入失败：第 ${step} 步${point ? `的 ${point} 注入点` : ''}（线上 ${online}）`);
    // 命名注入点显式传空串：终端里残留的 ADMIN_DEPLOY_FAIL_POINT 不能带进别的演练
    const exit = await run('node', [path.join(productRoot, 'deploy', 'scripts', 'deploy-local.mjs')], {
      env: { ...process.env, ADMIN_DEPLOY_FAIL_STEP: String(step), ADMIN_DEPLOY_FAIL_POINT: point ?? '' }
    }).then(
      () => 0,
      () => 1
    );
    const record = (await readRecords(deploymentsFile)).at(-1);
    const links = {
      current: await linkedRelease(siteRoot, 'current'),
      staged: await linkedRelease(siteRoot, 'staged'),
      functions: await linkedRelease(siteRoot, 'functions')
    };
    const health = await functionHealth();
    const served = {};
    for (const framework of frameworks)
      served[framework] = await servesRelease(
        local.web[framework],
        path.join(releasesRoot, online, 'web', framework, 'index.html')
      );
    const checks = {
      exitedNonZero: exit !== 0,
      recordedFailedStep:
        record.result === 'failed' &&
        record.failedStep === step &&
        record.injected === true &&
        (point === null || String(record.error).includes(`ADMIN_DEPLOY_FAIL_POINT=${point}`)),
      laterStepsSkipped: record.steps.filter(item => item.n > step).every(item => item.status === 'skipped'),
      compensationsSucceeded: record.compensations.every(item => item.status === 'ok'),
      currentUnchanged: links.current === online,
      stagedRemoved: links.staged === null,
      functionIsPrevious: links.functions === online && health.status === 200 && health.body?.release === online,
      oldVersionServed: Object.values(served).every(Boolean),
      // 切换之后失败的演练：rename 确实发生过（第 8 步登记了补偿），且补偿把 current 换回了 A
      ...(point === null ?
        {}
      : {
          currentRestoredByCompensation: record.compensations.some(
            item => item.name.startsWith('current 换回切换前的发布') && item.status === 'ok'
          )
        })
    };
    drills.push({
      step,
      point,
      attemptedRelease: record.release,
      exit,
      error: record.error,
      steps: record.steps.map(item => `${item.n}:${item.status}`),
      compensations: record.compensations,
      links,
      health: health.body,
      served,
      checks
    });
    for (const [name, passed] of Object.entries(checks)) console.info(`${passed ? '✅' : '❌'} 第 ${label} 步 ${name}`);
  }
  const result = { kind: 'failure-drill', at: new Date().toISOString(), online, drills };
  await mkdir(path.join(stateRoot, 'acceptance'), { recursive: true });
  const file = path.join(stateRoot, 'acceptance', `failure-drill-${result.at.replace(/[-:.]/g, '').slice(0, 15)}.json`);
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  console.info(`结果：${path.relative(process.cwd(), file)}`);
  if (!drills.every(drill => Object.values(drill.checks).every(Boolean))) process.exitCode = 1;
}

await main();
