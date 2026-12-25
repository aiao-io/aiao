import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';
import type { FullflowOptions } from './e2e/fullflow/support.js';

/**
 * 三端协作 E2E 的两种目标：
 * - 本机拓扑（默认）：协作包的 `scripts/browser-server.mjs` 托管三端产物（默认 8306～8308）、起命令入口（`ADMIN_E2E_COMMANDS` 选 Node 或 Edge）
 *   并提供夹具（8309），连本机隔离 Supabase 栈；`ADMIN_E2E_PORT_BASE` 另起一组端口、`ADMIN_E2E_OUTPUT_DIR` 另用一个输出目录，
 *   可以与另一次运行并行；
 * - 已部署目标（`ADMIN_E2E_TARGET=deployed`，ADMIN-US-217 AC#5）：三端都打部署出的前端地址（`ADMIN_E2E_WEB_URLS`，按 React、
 *   Angular、Vue 的顺序以逗号分隔），不起 browser-server.mjs，只起 `scripts/deployed-fixtures.mjs`（夹具经部署栈的管理接口准备，
 *   端口 `ADMIN_E2E_FIXTURES_PORT`）。另有几个只在这个目标下的项目：`rls`（PostgREST 层的 RLS 矩阵，不用浏览器）、`otp-<端>`
 *   （真实发信的验证码登录与过期，需要 `ADMIN_E2E_MAIL_URL` 与 `ADMIN_E2E_OTP_EXPIRY_SECONDS`）与 `smoke-<端>`（回滚后的冒烟，
 *   需要 `ADMIN_E2E_SMOKE_*`）。带 `@local-fixture` 的用例使用预演数据或专用前端构建，仅在本机拓扑运行。
 * 用例经 `ADMIN_E2E_FIXTURES` 找到夹具服务，这里按目标设好，worker 进程继承。
 */
/** 测试服务、夹具服务与三端比对的脚本在协作包里（相对本文件所在目录，Playwright 以它为 webServer 的工作目录）。 */
const scripts = '../../../packages/rx-collaboration/scripts';
const deployed = process.env['ADMIN_E2E_TARGET'] === 'deployed';
const frameworks = ['react', 'angular', 'vue'];
/** 只在已部署目标下运行的用例文件。 */
const deployedOnly = /deployed-(rls|otp|smoke)\.spec\.ts$/;
/** ADMIN-US-226 的验证用例（`e2e/validation/`）：只由验证入口运行。 */
const validationOnly = /validation\/.*\.spec\.ts$/;
const validation = process.env['ADMIN_E2E_VALIDATION'] === '1';
/** ADMIN-US-279 的误授权用例：对整个一次性栈做整库授权，只在单独的入口（`ADMIN_E2E_GUARD=1`）下出现，不与浏览器用例同栈并行。 */
const guardOnly = /projection-guard\.spec\.ts$/;
const guard = process.env['ADMIN_E2E_GUARD'] === '1';
/**
 * 用户端（ADMIN-US-283、285、286）的用例（`e2e/storefront/`）：只由 `storefront`（中文）与 `storefront-en`（英文，只跑带 @bilingual 的）
 * 两个项目运行，打用户端的端口；三端项目不跑它们，三端比对也不看这两个项目（用户端只有 Angular 一端）。
 */
const storefrontOnly = /storefront\/.*\.spec\.ts$/;
/**
 * 管理端配用户端的全流程（ADMIN-US-286 AC#18，`e2e/fullflow/`）：只由 `fullflow-react`、`fullflow-angular`、`fullflow-vue` 三个项目运行，
 * `baseURL` 是管理端那一端、`storefrontURL` 是同一个用户端；三端项目不跑它，三端比对把这三个项目另算一组（scripts/framework-parity.mjs）。
 * 只在本机拓扑：已部署目标没有用户端。
 */
const fullflowOnly = /fullflow\/.*\.spec\.ts$/;

/**
 * 本机拓扑的起始端口（`ADMIN_E2E_PORT_BASE`，默认 8306）：三端、夹具、命令入口、验证页、用户端与同源部署依次占用之后的八个，
 * 见 `browser-server.mjs`。
 */
const portBase = Number(process.env['ADMIN_E2E_PORT_BASE'] ?? '8306');
const local = (offset: number) => `http://127.0.0.1:${portBase + offset}`;

function target(): Pick<PlaywrightTestConfig<FullflowOptions>, 'webServer' | 'projects'> {
  if (!deployed) {
    process.env['ADMIN_E2E_FIXTURES'] = local(3);
    // 用户端与管理端在同一个浏览器里的用例（e2e/storefront/two-apps.spec.ts）：跨源时管理端取 Angular 的端口、用户端取用户端的端口，
    // 同源时两边都在同源部署的端口上（管理端在站点根、用户端在 /shop/）
    process.env['ADMIN_E2E_ADMIN_ORIGIN'] = local(1);
    process.env['ADMIN_E2E_SAME_ORIGIN'] = local(7);
    return {
      webServer: {
        command: `node ${scripts}/browser-server.mjs`,
        // 测试服务只打印就绪行（含命令入口的运行模式与地址，见 ADMIN_E2E_COMMANDS）与错误，进测试日志便于核对跑的是哪个入口
        stdout: 'pipe',
        url: local(0),
        reuseExistingServer: false,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 15000 },
        timeout: 90000
      },
      projects: [
        ...frameworks.map((name, index) => ({
          name,
          testIgnore: [deployedOnly, validationOnly, guardOnly, storefrontOnly, fullflowOnly],
          use: { baseURL: local(index) }
        })),
        // 英文一遍（各故事 AC 的「界面语言中文与英文各一遍」）：浏览器语言 en-US，只跑带 @bilingual 标签的用例，
        // 三端比对按语言分组（scripts/framework-parity.mjs）
        ...frameworks.map((name, index) => ({
          name: `${name}-en`,
          grep: /@bilingual/,
          testIgnore: [deployedOnly, validationOnly, guardOnly, storefrontOnly, fullflowOnly],
          use: { baseURL: local(index), locale: 'en-US' }
        })),
        // 用户端：一端、中英文各一遍（ADMIN-US-283 AC#12、ADMIN-US-285 AC#16、ADMIN-US-286 AC#19）
        { name: 'storefront', testMatch: storefrontOnly, use: { baseURL: local(6) } },
        {
          name: 'storefront-en',
          testMatch: storefrontOnly,
          grep: /@bilingual/,
          use: { baseURL: local(6), locale: 'en-US' }
        },
        // 管理端每一端配同一个用户端跑全流程（ADMIN-US-286 AC#18）：三端各一遍，逐步的结果另成一组比对
        ...frameworks.map((name, index) => ({
          name: `fullflow-${name}`,
          testMatch: fullflowOnly,
          use: { baseURL: local(index), storefrontURL: local(6) }
        })),
        // ADMIN-US-226 的技术验证：只在验证入口（ADMIN_E2E_VALIDATION=1）下出现，打测试专用页，不计入三端比对
        ...(validation ? [{ name: 'validation', testMatch: validationOnly, use: { baseURL: local(5) } }] : []),
        // ADMIN-US-279 AC#1～AC#3：经 PostgREST 的误授权用例，只在它自己的入口（ADMIN_E2E_GUARD=1）下出现，不计入三端比对
        ...(guard ? [{ name: 'guard', testMatch: guardOnly, use: { baseURL: local(0) } }] : [])
      ]
    };
  }
  const urls = (process.env['ADMIN_E2E_WEB_URLS'] ?? '').split(',').filter(Boolean);
  const port = Number(process.env['ADMIN_E2E_FIXTURES_PORT']);
  if (urls.length !== frameworks.length || !Number.isInteger(port))
    throw new Error(
      'ADMIN_E2E_TARGET=deployed needs ADMIN_E2E_WEB_URLS (react,angular,vue) and ADMIN_E2E_FIXTURES_PORT'
    );
  process.env['ADMIN_E2E_FIXTURES'] = `http://127.0.0.1:${port}`;
  return {
    webServer: {
      command: `node ${scripts}/deployed-fixtures.mjs`,
      stdout: 'pipe',
      url: `http://127.0.0.1:${port}/__ready`,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 15000 },
      timeout: 60000
    },
    projects: [
      ...frameworks.map((name, index) => ({
        name,
        testIgnore: [deployedOnly, validationOnly, guardOnly, storefrontOnly, fullflowOnly],
        grepInvert: /@local-fixture\b/,
        use: { baseURL: urls[index] }
      })),
      { name: 'rls', testMatch: /deployed-rls\.spec\.ts$/, use: { baseURL: urls[0] } },
      ...frameworks.map((name, index) => ({
        name: `otp-${name}`,
        testMatch: /deployed-otp\.spec\.ts$/,
        use: { baseURL: urls[index] }
      })),
      ...frameworks.map((name, index) => ({
        name: `smoke-${name}`,
        testMatch: /deployed-smoke\.spec\.ts$/,
        use: { baseURL: urls[index] }
      }))
    ]
  };
}

const configuredWorkers = Number(process.env['ADMIN_E2E_WORKERS'] ?? '1');
if (!Number.isInteger(configuredWorkers) || configuredWorkers < 1) {
  throw new Error(`ADMIN_E2E_WORKERS 必须是大于 0 的整数，实际为「${process.env['ADMIN_E2E_WORKERS']}」`);
}
const report = process.env['ADMIN_E2E_REPORT'];
export default defineConfig<FullflowOptions>({
  testDir: './e2e',
  // 用例经 `@aiao/rx-plugin-working-tree/exchange` 形成平台交换记录（ADMIN-US-221）。这份 tsconfig 不带 tsconfig.base.json 的 paths：
  // 工作区包按包的 exports 解析到各自的 dist（与 Node 服务、Edge 产物一致），不把平台源码交给 Playwright 逐文件转译。
  tsconfig: './e2e/tsconfig.json',
  // 并行的另一次运行（另一组端口）用另一个输出目录，开跑时不清掉这次的失败现场
  outputDir: process.env['ADMIN_E2E_OUTPUT_DIR'] ?? 'test-results',
  fullyParallel: false,
  workers: configuredWorkers,
  // 几个 worker 同时跑，单条就慢下来（两个时实测 1.3～2 倍）：用例、断言与动作的默认时限按 worker 数放宽，一个 worker 时不变
  timeout: 90000 * configuredWorkers,
  expect: { timeout: 5000 * configuredWorkers },
  use: {
    headless: true,
    locale: 'zh-CN',
    actionTimeout: 10000 * configuredWorkers,
    navigationTimeout: 20000 * configuredWorkers,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  // 已部署目标另写 JSON 报告（`ADMIN_E2E_REPORT`），验收脚本据此把结果与发布 ID 一起记进证据
  reporter: report ? [['list'], ['json', { outputFile: report }]] : [['list']],
  ...target()
});
