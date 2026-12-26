import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { fixtures, roleFixture } from '../../../../packages/rx-collaboration/src/e2e/fixtures.testing.js';
import { saveEvidence } from './evidence.js';
import type { ValidationApi } from './page/main.js';

declare const validation: ValidationApi;

async function validationSession(context: BrowserContext, request: APIRequestContext) {
  const fixture = await roleFixture(request);
  const space = fixture.workbench;
  const admin = fixture.accounts.admin;
  const scope = { teamId: space.teamId, appId: space.appId, userId: admin.id };
  const open = async (otp: string): Promise<Page> => {
    const page = await context.newPage();
    await page.goto('/');
    await page.waitForFunction(() => 'validation' in globalThis);
    await page.evaluate(options => validation.v10Open(options), {
      ...scope,
      email: admin.email,
      otp,
      supabaseUrl: fixture.supabaseUrl,
      supabaseKey: fixture.supabaseKey
    });
    return page;
  };
  const openAgain = async () => {
    const response = await request.get(`${fixtures}/__otp?email=${encodeURIComponent(admin.email)}`);
    const { otp } = (await response.json()) as { otp: string };
    return open(otp);
  };
  return { space, scope, initialPage: () => open(admin.otp), openAgain };
}

/**
 * 2026-12-01 结论：第三项通过（检出位里导出的版本被服务端接受）；第二项不通过——两个页面同时操作时，sqlite-wasm 主线程 +
 * IndexedDB 的两个连接争同一个库文件的写锁，主检出位 20 轮里 10 轮、可写检出位 20 轮里 17 轮以 `database is locked` 失败（成功的写入
 * 都留在各自的分支上，互不改动）。2026-12-07 复验通过，详见阶段 0 验证记录。
 *
 * V10（ADMIN-US-226 AC#10）的第二、三项：同一浏览器上下文的两个页面，一个挂主检出位、一个挂新开的可写检出位，各自写入、存版本、
 * 切分支，主检出位同时拉取，互不改动对方的数据与所在分支；在可写检出位里导出的版本以真实会话上传，被服务端接受。
 * 第一项（根 epic-006 的准入评审）是治理评审，结论另记在验证记录里。数据写进 `v10-worktree.json`。
 */
test('V10：主检出位与可写检出位两个页面互不改动对方，检出位里导出的版本被服务端接受（ADMIN-US-226 AC#10 第二、三项）', async ({
  context,
  request
}) => {
  test.setTimeout(600_000);
  const { space, initialPage, openAgain } = await validationSession(context, request);
  const main = await initialPage();
  await main.evaluate(() => validation.v10Setup());
  const worktree = await openAgain();
  const mounted = await worktree.evaluate(() => validation.v10Mount());
  const [mainResult, worktreeResult] =
    'error' in mounted ?
      [null, null]
    : await Promise.all([
        main.evaluate(() => validation.v10MainLoop({ rounds: 20 })),
        worktree.evaluate(() => validation.v10WorktreeLoop({ rounds: 20 }))
      ]);
  // 两边的循环都结束之后再逐条分支核对（核对本身不与对方争库）
  const mainSeen =
    mainResult ? await main.evaluate(() => validation.v10Seen({ branches: ['a1', 'a2'], back: 'a1' })) : null;
  const worktreeSeen =
    worktreeResult ? await worktree.evaluate(() => validation.v10Seen({ branches: ['wt', 'wt2'], back: 'wt' })) : null;
  const upload =
    'error' in mounted ? null : (
      await worktree.evaluate(options => validation.v10Upload(options), { teamId: space.teamId, appId: space.appId })
    );
  await saveEvidence('v10-worktree', {
    mounted,
    main: { ...mainResult, ...mainSeen },
    worktree: { ...worktreeResult, ...worktreeSeen },
    upload
  });
  await worktree.evaluate(() => validation.v10Close());
  await main.evaluate(() => validation.v10Close());
  expect('error' in mounted ? mounted.error : '').toBe('');
  for (const branch of ['a1', 'a2'] as const)
    expect(mainSeen!.seen[branch], branch).toEqual([...mainResult!.expected[branch]].sort());
  for (const branch of ['wt', 'wt2'] as const)
    expect(worktreeSeen!.seen[branch], branch).toEqual([...worktreeResult!.expected[branch]].sort());
  expect(mainResult!.errors, 'main checkout errors while the worktree tab writes').toEqual([]);
  expect(worktreeResult!.errors, 'worktree errors while the main checkout writes and pulls').toEqual([]);
  expect(upload!.upload, JSON.stringify(upload)).toBe(200);
});

test('V10：刷新后按原 ID 挂回可写检出位，未提交数据保留且仍可写（ADMIN-US-260）', async ({ context, request }) => {
  const { scope, initialPage, openAgain } = await validationSession(context, request);
  const main = await initialPage();
  await main.evaluate(() => validation.v10Setup());
  const worktree = await openAgain();
  const mounted = await worktree.evaluate(() => validation.v10Mount());
  if ('error' in mounted) throw new Error(mounted.error);
  const { id } = mounted;
  expect(await main.evaluate(id => validation.v10MountExisting(id), id)).toBe('in_use');
  await main.evaluate(() => validation.v10WriteAssets('主检出位', 1));
  await worktree.evaluate(() => validation.v10WriteAssets('刷新前', 1));
  const before = { branchId: 'wt', entryCount: 2, assets: ['资产-刷新前-0'] };
  expect(await worktree.evaluate(() => validation.v10ReadCheckout())).toEqual(before);

  // 直接刷新，旧页面不调用 close() 或 release()。
  await worktree.reload();
  await worktree.waitForFunction(() => 'validation' in globalThis);
  await worktree.evaluate(scope => validation.v10OpenLocal(scope), scope);
  expect(await worktree.evaluate(id => validation.v10MountExisting(id), id)).toBe('mounted');
  expect(await worktree.evaluate(() => validation.v10ReadCheckout())).toEqual(before);

  await worktree.evaluate(() => validation.v10WriteAssets('刷新后', 1));
  expect(await worktree.evaluate(() => validation.v10ReadCheckout())).toEqual({
    branchId: 'wt',
    entryCount: 4,
    assets: ['资产-刷新前-0', '资产-刷新后-0']
  });
  expect(await main.evaluate(() => validation.v10ReadCheckout())).toEqual({
    branchId: 'a1',
    entryCount: 2,
    assets: ['资产-主检出位-0']
  });
  await worktree.evaluate(() => validation.v10Close());
  await main.evaluate(() => validation.v10Close());
});

test('US-241：两个页面共用主检出位同时保存，记录全部保留', async ({ context, request }) => {
  const { initialPage, openAgain } = await validationSession(context, request);
  const first = await initialPage();
  await first.evaluate(() => validation.v10Setup());
  const second = await openAgain();
  const rounds = 20;
  await Promise.all([
    first.evaluate(count => validation.v10WriteAssets('甲', count), rounds),
    second.evaluate(count => validation.v10WriteAssets('乙', count), rounds)
  ]);
  const expected = ['甲', '乙']
    .flatMap(prefix => Array.from({ length: rounds }, (_, index) => `资产-${prefix}-${index}`))
    .sort();
  expect(await first.evaluate(() => validation.v10SharedMainNames())).toEqual(expected);
  expect(await second.evaluate(() => validation.v10SharedMainNames())).toEqual(expected);
  await second.evaluate(() => validation.v10Close());
  await first.evaluate(() => validation.v10Close());
});

test('US-241：另一页持有写事务时有界超时，无半笔写入，释放后可重试', async ({ context, request }) => {
  const { initialPage, openAgain } = await validationSession(context, request);
  const first = await initialPage();
  await first.evaluate(() => validation.v10Setup());
  const second = await openAgain();
  const before = await first.evaluate(() => validation.v10WriteFootprint());
  await first.evaluate(() => validation.v10HoldWrite());
  try {
    const result = await second.evaluate(async () => {
      try {
        await validation.v10WriteAssets('等待超时', 1);
        return 'written';
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error) return error.code;
        return String(error);
      }
    });
    expect(result).toBe('lock_timeout');
  } finally {
    await first.evaluate(() => validation.v10ReleaseWrite());
  }
  expect(await second.evaluate(() => validation.v10SharedMainNames())).toEqual(['资产-持锁者']);
  expect(await second.evaluate(() => validation.v10WriteFootprint())).toEqual({
    entries: before.entries + 2,
    changes: before.changes + 2
  });
  await second.evaluate(() => validation.v10WriteAssets('重试', 1));
  expect(await first.evaluate(() => validation.v10SharedMainNames())).toEqual(['资产-持锁者', '资产-重试-0']);
  await second.evaluate(() => validation.v10Close());
  await first.evaluate(() => validation.v10Close());
});
