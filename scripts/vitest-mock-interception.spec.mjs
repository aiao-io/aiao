/**
 * scripts/vitest-mock-interception.spec.mjs
 *
 * 看住 `patches/@vitest__browser-playwright@4.1.11.patch`：浏览器模式下，`vi.mock` 要等测试页真的换上
 * 拦截通道才算注册完。
 *
 * Chromium 应答 `Fetch.enable` 时，换加载通道的消息可能还没送到页面（两者走不同的队列）。原版 provider 一收到
 * 应答就放行 import，于是紧跟着的第一个请求偶尔漏过拦截，拿到真模块——用例里排在最前的多半是 `@aiao/*`，
 * 2026-12 的 CI 就这样红过三次（`rx-plugin-sync` 的 `sync-repository.boundaries` 两次、`pull-cycle-gate` 一次）。
 *
 * 升级 vitest 后补丁对不上版本，`pnpm install` 会报错：先看上游修了没有，没修就对着新版本重打。
 *
 * 这里不启动浏览器：用假的页面对象驱动真实的 provider，让页面「晚一点」才换上通道。
 */

import { playwright } from '@vitest/browser-playwright';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';

const SESSION = 'session';
const MOCKED = {
  type: 'manual',
  url: '/@fs/repo/packages/rx/dist/index.js',
  resolve: async () => ({ pull: null })
};

/** 假页面：`context.route` 立刻应答，但要等 `swap()` 之后，页面里发出的请求才会经过拦截 */
const createTester = () => {
  const routes = new Set();
  let swapped = false;
  let probes = 0;
  const intercept = async url => {
    const matched = [...routes].reverse().find(({ predicate }) => predicate(new URL(url)));
    if (!swapped || matched === undefined) return undefined;
    let fulfilled;
    await matched.handler({ request: () => ({ url: () => url }), fulfill: response => (fulfilled = response) });
    return fulfilled;
  };
  const frame = {
    url: () => 'http://localhost:63315/?sessionId=session',
    evaluate: async (_probe, url) => {
      probes++;
      await nextTurn();
      return (await intercept(url)) !== undefined;
    }
  };
  const context = {
    route: async (predicate, handler) => void routes.add({ predicate, handler }),
    unroute: async predicate => {
      for (const route of routes) if (route.predicate === predicate) routes.delete(route);
    }
  };
  return {
    page: { context: () => context, frame: () => frame },
    context,
    intercept,
    swap: () => (swapped = true),
    probes: () => probes,
    routes: () => routes.size
  };
};

const createMocker = tester => {
  const project = {
    config: { browser: { name: 'chromium' } },
    browser: { registerCommand: () => undefined, vite: { config: { server: { headers: {} } } } }
  };
  const provider = playwright().providerFactory(project);
  process.off('SIGTERM', provider.onSIGTERM);
  provider.pages.set(SESSION, tester.page);
  provider.contexts.set(SESSION, tester.context);
  return provider.mocker;
};

const settled = async promise => {
  let done = false;
  promise.then(() => (done = true));
  for (let turn = 0; turn < 20; turn++) await nextTurn();
  return done;
};

describe('vitest 浏览器模式的 vi.mock 注册', () => {
  it('页面还没换上拦截通道时不放行；换上之后，第一个 import 拿到的就是替身', async () => {
    const tester = createTester();
    const registered = createMocker(tester).register(SESSION, MOCKED);

    assert.equal(await settled(registered), false, '页面还没换上通道就放行了：紧跟着的 import 会拿到真模块');

    tester.swap();
    await registered;
    const response = await tester.intercept(`http://localhost:63315${MOCKED.url}`);
    assert.match(response.body, /export \{ __0 as "pull" \}/);
  });

  it('同一个文件里注册多个替身只确认一次', async () => {
    const tester = createTester();
    tester.swap();
    const mocker = createMocker(tester);

    await Promise.all([
      mocker.register(SESSION, MOCKED),
      mocker.register(SESSION, { ...MOCKED, url: '/src/pull-batch.ts' })
    ]);
    await mocker.register(SESSION, { ...MOCKED, url: '/src/pull-repository.ts' });

    assert.equal(tester.probes(), 1);
  });

  it('文件跑完清掉全部拦截；下一个文件重新确认', async () => {
    const tester = createTester();
    tester.swap();
    const mocker = createMocker(tester);

    await mocker.register(SESSION, MOCKED);
    await mocker.clear(SESSION);
    assert.equal(tester.routes(), 0, '留着拦截会让后面不用替身的文件变慢');

    await mocker.register(SESSION, MOCKED);
    assert.equal(tester.probes(), 2);
  });
});
