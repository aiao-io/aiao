/**
 * scripts/vitest-mock-interception.spec.mjs
 *
 * 看住 `patches/@vitest__browser-playwright@4.1.12.patch`：浏览器模式下，`vi.mock` 要等测试页真的换上
 * 拦截通道才算注册完。
 *
 * Chromium 应答 `Fetch.enable` 时，换加载通道的消息可能还没送到页面（两者走不同的队列）。原版 provider 一收到
 * 应答就放行 import，于是紧跟着的第一个请求偶尔漏过拦截，拿到真模块——用例里排在最前的多半是 `@aiao/*`，
 * 2026-12 的 CI 就这样红过三次（`rx-plugin-sync` 的 `sync-repository.boundaries` 两次、`pull-cycle-gate` 一次）。
 *
 * 确认时还要取对 iframe：换文件时旧 iframe 已经从页面删掉，Playwright 可能还没收到通知，按名字取到的仍是旧的，
 * 在里面 import 会报 `Frame was detached`。用例全过、整轮却判红，2026-12-27 发 0.0.32 时
 * `rx-adapter-wa-sqlite` 连着两次停在这里。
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
  const frames = [];
  let swapped = false;
  let closed = false;
  let probes = 0;
  const intercept = async url => {
    const matched = [...routes].reverse().find(({ predicate }) => predicate(new URL(url)));
    if (!swapped || matched === undefined) return undefined;
    let fulfilled;
    await matched.handler({ request: () => ({ url: () => url }), fulfill: response => (fulfilled = response) });
    return fulfilled;
  };
  const live = {
    name: () => 'vitest-iframe',
    url: () => 'http://localhost:63315/?sessionId=session',
    evaluate: async (_probe, url) => {
      probes++;
      await nextTurn();
      return (await intercept(url)) !== undefined;
    }
  };
  // 上一个文件的 iframe：页面里已经换掉了，Playwright 到有人用它时才发现
  const stale = {
    name: () => 'vitest-iframe',
    url: () => 'http://localhost:63315/?sessionId=session',
    evaluate: async () => {
      await nextTurn();
      frames.splice(0, frames.length, live);
      throw new Error('frame.evaluate: Frame was detached');
    }
  };
  frames.push(live);
  const context = {
    route: async (predicate, handler) => void routes.add({ predicate, handler }),
    unroute: async predicate => {
      for (const route of routes) if (route.predicate === predicate) routes.delete(route);
    }
  };
  return {
    page: { context: () => context, frame: () => frames[0], frames: () => [...frames], isClosed: () => closed },
    context,
    intercept,
    swap: () => (swapped = true),
    leaveStaleFrame: () => frames.splice(0, frames.length, stale),
    close: () => {
      closed = true;
      live.evaluate = async () => {
        throw new Error('Target page, context or browser has been closed');
      };
    },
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

  it('取到的是已经换掉的旧 iframe 时，改到新的 iframe 里确认，不报错', async () => {
    const tester = createTester();
    tester.swap();
    tester.leaveStaleFrame();

    await createMocker(tester).register(SESSION, MOCKED);

    assert.equal(tester.probes(), 1, '必须在新的 iframe 里确认过');
  });

  it('页面已经关了就马上报原来的错，不等满 10 秒', async () => {
    const tester = createTester();
    tester.close();

    await assert.rejects(createMocker(tester).register(SESSION, MOCKED), /has been closed/);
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
