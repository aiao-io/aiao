import { registerSchema, roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import {
  addCategory,
  createBranch,
  enter,
  enterAs,
  mergeToMain,
  push,
  pushedNames,
  settled,
  syncAction,
  syncGroup
} from './support.js';

test('工作台登记了新的数据模式，主干又有新版本：还没刷新的旧应用拉取不了，未推送的修改照样推得上去', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await enter(page, fixture.accounts.editor);
  await createBranch(page, '升级之前的修改');
  await addCategory(page, '旧应用新增');
  const merger = await enterAs(browser, baseURL, fixture.accounts.merger);
  await createBranch(merger, '同事的修改');
  await addCategory(merger, '同事新增');
  await push(merger);
  await mergeToMain(merger);
  // 主干领先时按钮先是「拉取」：登记新数据模式之后才轮到它让位给推送
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull', settled);

  await registerSchema(page.request, fixture.workbench, 'newer');
  await expect(page.getByTestId('workbench-schema-notice')).toHaveAttribute('data-direction', 'app-older', settled);
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  await push(page);
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
  expect(await pushedNames(page, fixture, '升级之前的修改')).toEqual(['旧应用新增']);
  await merger.context().close();
});
