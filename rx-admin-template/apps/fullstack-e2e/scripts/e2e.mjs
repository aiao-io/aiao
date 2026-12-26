/**
 * 三端全栈用例入口（ADMIN-US-225）：外壳用例（e2e/shell/）与协作用例三端各跑一遍，跑完按 JSON 报告比对三端的用例文件、标题与结果
 * （framework-parity.mjs），某端缺用例、独有用例、按端跳过或结果不一致都算失败。起栈与删栈是协作包的 `e2e-own-stack.mjs`。
 *
 * 用法：pnpm nx run rx-admin-template-fullstack-e2e:e2e [-- <playwright 参数>]；Edge 命令入口：rx-admin-template-fullstack-e2e:e2e:edge。
 */
import { fileURLToPath } from 'node:url';

process.env['ADMIN_E2E_APP'] = fileURLToPath(new URL('../e2e-app.mjs', import.meta.url));
await import('../../../../packages/rx-collaboration/scripts/e2e-own-stack.mjs');
