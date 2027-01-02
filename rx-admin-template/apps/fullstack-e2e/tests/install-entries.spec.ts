import { findBypasses } from '@aiao/rx-collaboration/testing/source';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** 产品根（本文件 → tests → fullstack-e2e → apps → 产品根）。 */
const productRoot = fileURLToPath(new URL('../../../', import.meta.url));

describe('入口核对：没有任何入口绕过安装清单（ADMIN-US-281 AC#13）', () => {
  it('全栈用例、订单包（含它的集成用例）、商城服务、本地开发与部署脚本里的每个入口都经协作包的安装清单', () => {
    const scanned = [
      'apps/fullstack-e2e/e2e',
      'packages/orders/src',
      'packages/orders/tests',
      'packages/shop-server/src',
      'packages/shop-server/shop',
      'packages/shop-server/tests',
      'packages/shop-server/bench',
      'scripts',
      'deploy/scripts'
    ];
    expect(findBypasses(productRoot, scanned, new Set())).toEqual([]);
  });
});
