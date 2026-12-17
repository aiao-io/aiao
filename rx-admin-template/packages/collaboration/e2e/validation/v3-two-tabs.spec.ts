import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { saveEvidence } from './evidence.js';
import type { ValidationApi } from './page/main.js';

declare const validation: ValidationApi;

const ROUNDS = 200;

async function ready(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/');
  await page.waitForFunction(() => 'validation' in globalThis);
  return page;
}

/** 一组两个页面的运行：甲拉取与切换 `ROUNDS` 轮（每 20 轮存一次版本），乙同时持续保存，结束后甲逐条分支核对。 */
async function run(context: BrowserContext, coordinated: boolean) {
  const teamId = `v3-${coordinated ? 'coordinated' : 'baseline'}-${crypto.randomUUID()}`;
  const first = await ready(context);
  await first.evaluate(id => validation.v3Open({ teamId: id }), teamId);
  const { assets } = await first.evaluate(() => validation.v3Setup({ records: 2000 }));
  const second = await ready(context);
  await second.evaluate(id => validation.v3Open({ teamId: id }), teamId);
  const saving = second.evaluate(([list, flag]) => validation.v3Save({ assets: list, coordinated: flag, label: 'B' }), [
    assets,
    coordinated
  ] as const);
  const pulled = await first.evaluate(
    ([rounds, flag]) => validation.v3Pull({ rounds, coordinated: flag, pushEvery: 20 }),
    [ROUNDS, coordinated] as const
  );
  const saved = await saving;
  await second.evaluate(() => validation.v3Close());
  const verified = await first.evaluate(list => validation.v3Verify({ saves: list }), saved.saves);
  await first.evaluate(() => validation.v3Close());
  await first.close();
  await second.close();
  return {
    pulled,
    saved: { count: saved.saves.length, rereads: saved.rereads, rereadMismatches: saved.rereadMismatches },
    verified
  };
}

/**
 * V3（ADMIN-US-226 AC#3）：两个标签页共用主检出位。先测不加协调的现状（只记录），再测 Web Locks 互斥加广播后重读：
 * 零例写错分支（落在发起时所在分支以外，或既未落地也未被拒绝），乙不刷新即读到甲切换后的分支，甲的存版本成功或冲突后重试成功。
 * 数据写进 `v3-two-tabs.json`，含广播回执的往返耗时。
 */
test('V3：两个标签页共用主检出位，加上 Web Locks 互斥与广播后重读之后 200 轮零例写错分支（ADMIN-US-226 AC#3）', async ({
  context
}) => {
  test.setTimeout(1_200_000);
  const baseline = await run(context, false);
  const coordinated = await run(context, true);
  const summary = (result: Awaited<ReturnType<typeof run>>) => ({
    saves: result.saved.count,
    misplaced: result.verified.misplaced.length,
    missing: result.verified.missing.length,
    rejected: result.verified.rejected,
    rereads: result.saved.rereads,
    rereadMismatches: result.saved.rereadMismatches,
    pushes: result.pulled.pushes,
    pullErrors: result.pulled.errors.length,
    pullErrorSamples: result.pulled.errors.slice(0, 3),
    ackMs:
      result.pulled.ackMs.length ?
        {
          max: Math.max(...result.pulled.ackMs),
          median: [...result.pulled.ackMs].sort((a, b) => a - b)[Math.floor(result.pulled.ackMs.length / 2)]
        }
      : null
  });
  await saveEvidence('v3-two-tabs', {
    rounds: ROUNDS,
    baseline: { ...summary(baseline), samples: baseline.verified.misplaced.slice(0, 5) },
    coordinated: { ...summary(coordinated), samples: coordinated.verified.misplaced.slice(0, 5) }
  });
  expect(coordinated.verified.misplaced, 'misplaced').toEqual([]);
  expect(coordinated.verified.missing, 'missing').toEqual([]);
  expect(coordinated.saved.rereadMismatches).toBe(0);
  expect(coordinated.pulled.pushes.every(push => push.ok)).toBe(true);
  expect(coordinated.pulled.errors).toEqual([]);
});
