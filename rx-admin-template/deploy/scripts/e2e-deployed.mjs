/**
 * 对本地预演栈的部署地址跑协作 E2E（ADMIN-US-217 AC#5 / AC#4，ADMIN-US-270 AC#5、AC#6、AC#10 的本地口径），Nx 目标 `rx-admin-template:e2e-local`：
 * 从 `.env.local` 读出测试侧需要的设置（service key 与迁移所有者连接只给夹具服务），以「已部署目标」模式运行
 * `rx-admin-template-fullstack-e2e:e2e-deployed`——三端打 4510～4512，夹具服务在 4520，不起 browser-server.mjs；其余参数交给 Playwright，
 * 其中 `--project <名>` 写成 `--project=<名>`，项目与用例文件可以按任意顺序给（例如 CI 第 5 步的
 * `-- --project react --project angular --project vue --project rls e2e/collaboration.spec.ts e2e/deployed-rls.spec.ts`，见 `lib/e2e-run.mjs`）。
 *
 * `--otp <秒>`：AC#4 预演。先把 Auth 的验证码有效期临时调成这个秒数（重建 auth 容器），只跑 `otp-*` 项目，跑完恢复为 1 小时；
 * 用例新建的 `otp-*@admin-template.test` 账号跑完即删（账号列表翻页取全、每个 DELETE 都检查响应，见 `lib/otp-accounts.mjs`）；
 * 清理失败的账号写进记录的 `cleanup.failures` 并让退出码为 1。
 *
 * 运行前后各核对一次在线的发布：`current` 与函数链接、函数健康检查报告的发布 ID、三端送出的首页与经改写访问的函数报告的发布 ID
 * 必须是同一个发布（运行前不一致就不开跑）；两次是同一个发布才算这次结果属于它（`releaseVerified`）。
 *
 * 结果与发布追加到 `.state/acceptance.jsonl`（通过、失败、跳过的个数与用例名，`releaseBefore` / `releaseAfter` / `releaseVerified`，
 * 三端都跑时的三端比对 `parity`，以及判定 `passed` / `problems`），JSON 报告留在 `.state/acceptance/`。Nx 有时吞掉 Playwright 的退出码，
 * 这里以 JSON 报告为准决定退出码：有失败、有跳过（缺环境变量时自行跳过的用例不算通过）、一例都没通过、发布没核对过、三端不一致或
 * 清理失败，退出码都为 1。
 */
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  agreedRelease,
  frameworkParity,
  parseRunArgs,
  releaseAssociation,
  runProblems,
  summarizeReport
} from './lib/e2e-run.mjs';
import { deployedTarget, loadEnv } from './lib/env.mjs';
import { removeOtpAccounts } from './lib/otp-accounts.mjs';
import { frameworks, local, ports, releasesRoot, siteRoot, stateRoot } from './lib/paths.mjs';
import { compose, nx, request, run, waitFor } from './lib/process.mjs';
import { appendRecord, linkedRelease } from './lib/releases.mjs';
import { functionHealth, servesRelease } from './lib/stack.mjs';

const { otpSeconds, args: playwrightArgs, projects, kind } = parseRunArgs(process.argv.slice(2));

/** 调整 Auth 的验证码有效期（重建 auth 容器），等 Auth 恢复可用。 */
async function setOtpExpiry(secrets, release, seconds) {
  await compose(['up', '-d', '--no-deps', '--force-recreate', '--wait', 'auth'], {
    secrets,
    release,
    env: { AUTH_MAILER_OTP_EXP: String(seconds) }
  });
  await waitFor(
    'Auth 可用',
    async () => (await request(`${local.supabaseUrl}/auth/v1/health`, { headers: { apikey: secrets.ANON_KEY } })).ok
  );
}

/** 函数经网关的健康检查报告的发布 ID（503 的应答里同样带着）；请求失败时记下原因。 */
async function functionRelease() {
  try {
    const { status, body } = await functionHealth();
    return { status, release: body?.release ?? null };
  } catch (error) {
    return { status: null, release: null, error: error.message };
  }
}

/**
 * 一端当前版本（4510～4512）的读数：送出的首页是不是 `current` 指向的发布里的那一份，经改写访问的函数报告的发布 ID（与发布流水线
 * 第 7 步 `healthChecks` 同样读 `/collaboration-api/health`）；请求失败或应答不是 JSON 时记下原因。
 */
async function siteRelease(name, current) {
  const base = local.web[name];
  try {
    const index = await servesRelease(base, path.join(releasesRoot, current, 'web', name, 'index.html'));
    const health = await (await request(`${base}/collaboration-api/health`)).json();
    return { index, release: health?.release ?? null };
  } catch (error) {
    return { index: false, release: null, error: error.message };
  }
}

/** 此刻在线的发布：各处读数交给 {@link agreedRelease} 判定是不是同一个发布。 */
async function observeRelease() {
  const current = await linkedRelease(siteRoot, 'current');
  const functions = await linkedRelease(siteRoot, 'functions');
  const health = await functionRelease();
  const sites = {};
  if (current) for (const name of frameworks) sites[name] = await siteRelease(name, current);
  return agreedRelease({ current, functions, health, sites });
}

async function main() {
  const secrets = await loadEnv();
  const target = deployedTarget(secrets);
  const release = await linkedRelease(siteRoot, 'current');
  const functions = await linkedRelease(siteRoot, 'functions');
  if (!release) throw new Error('还没有在线的发布：先运行 pnpm nx run rx-admin-template:deploy-local');
  const listener = await run('lsof', ['-nP', `-iTCP:${ports.fixtures}`, '-sTCP:LISTEN'], {
    capture: true,
    quiet: true
  }).catch(() => '');
  if (listener.trim()) throw new Error(`夹具端口 ${ports.fixtures} 已被占用`);
  // 运行前核对：在线的发布不一致时跑出来的结果说不清属于哪个发布，不开跑
  const before = await observeRelease();
  if (!before.release) throw new Error(`在线的发布不一致，不开跑：${before.problems.join('；')}`);
  const started = new Date();
  const directory = path.join(stateRoot, 'acceptance');
  await mkdir(directory, { recursive: true });
  const report = path.join(
    directory,
    `e2e-${release}-${started.toISOString().replace(/[-:.]/g, '').slice(0, 15)}.json`
  );
  console.info(
    `对部署地址跑协作 E2E：发布 ${release}（函数 ${functions}），三端 ${Object.values(local.web).join('、')}`
  );
  /** AC#4 预演结束后的账号清理结果（没跑 `--otp` 时为 null）。 */
  let cleanup = null;
  try {
    // 放在 try 内：auth 容器已按短有效期重建、但健康等待超时时，finally 仍会恢复为 1 小时
    if (otpSeconds) await setOtpExpiry(secrets, functions ?? 'none', otpSeconds);
    await nx(
      ['run', 'rx-admin-template-fullstack-e2e:e2e-deployed', '--output-style=stream', '--', ...playwrightArgs],
      {
        ADMIN_E2E_SUPABASE_URL: target.supabaseUrl,
        ADMIN_E2E_ANON_KEY: target.anonKey,
        ADMIN_E2E_SERVICE_KEY: target.serviceKey,
        ADMIN_E2E_OWNER_DATABASE_URL: target.ownerDatabaseUrl,
        ADMIN_E2E_FIXTURES_PORT: String(ports.fixtures),
        ADMIN_E2E_WEB_URLS: frameworks.map(name => local.web[name]).join(','),
        ADMIN_E2E_MAIL_URL: otpSeconds ? local.mailUrl : '',
        ADMIN_E2E_OTP_EXPIRY_SECONDS: otpSeconds ? String(otpSeconds) : '',
        ADMIN_E2E_REPORT: report
      }
    ).catch(error => console.error(error.message));
  } finally {
    if (otpSeconds) {
      await setOtpExpiry(secrets, functions ?? 'none', 3600);
      cleanup = await removeOtpAccounts(request, {
        supabaseUrl: local.supabaseUrl,
        serviceKey: secrets.SERVICE_ROLE_KEY
      });
      console.info(`验证码有效期已恢复为 3600 秒；删除 AC#4 用例账号 ${cleanup.removed} 个`);
    }
  }
  // 运行后再核对一次（--otp 时在验证码有效期恢复之后）：与运行前是同一个发布，结果才属于它
  const after = await observeRelease();
  const parsed = JSON.parse(await readFile(report, 'utf8'));
  const summary = summarizeReport(parsed);
  const outcome = {
    ...summary,
    ...releaseAssociation(before, after),
    parity: frameworkParity(parsed, projects),
    cleanup
  };
  const problems = runProblems(outcome);
  const record = {
    kind,
    release,
    functions,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    args: playwrightArgs,
    otpExpirySeconds: otpSeconds,
    report: path.relative(stateRoot, report),
    ...outcome,
    passed: problems.length === 0,
    problems
  };
  await appendRecord(path.join(stateRoot, 'acceptance.jsonl'), record);
  console.info(
    `结果（发布 ${release}）：通过 ${summary.expected}，失败 ${summary.unexpected}，不稳定 ${summary.flaky}，跳过 ${summary.skipped}`
  );
  for (const failure of summary.failures) console.error(`  ✖ ${failure}`);
  for (const skipped of summary.skippedTests) console.error(`  ✖ 跳过：${skipped}`);
  for (const difference of outcome.parity ?? []) console.error(`  ✖ 三端比对：${difference}`);
  for (const problem of outcome.releaseProblems) console.error(`  ✖ 发布核对：${problem}`);
  for (const failure of cleanup?.failures ?? []) console.error(`  ✖ 清理 AC#4 用例账号：${failure}`);
  if (problems.length) {
    console.error(`不算通过：${problems.join('；')}`);
    process.exitCode = 1;
  }
}

await main();
