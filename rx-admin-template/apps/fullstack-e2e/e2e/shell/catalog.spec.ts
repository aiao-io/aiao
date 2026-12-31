import { exclusive, roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  accountContext,
  createTask,
  editor,
  enterWorkbench,
  field,
  fillField,
  listRecords,
  login,
  mainRecords,
  mergeToMain,
  openRecord,
  pushBranch,
  rows,
  t
} from '../support/index.js';
import { chooseItemByName } from '../support/ui-sdk.js';

/**
 * ADMIN-US-282：商品仅经变更请求进主干，公开商品随合并发布到只读的公开投影。
 * - AC#13（三端同一份用例）：在工作台的商品页新增商品、修改已有商品的可见范围（内部改公开、再改回内部）、推送、合并，每次合并之后
 *   核对公开投影；只读成员在工作台里读得到全部主干商品，含内部商品与成本价。用到栈上部署的那一个工作台（角色夹具 `deployed`），
 *   只在本机一次性栈上运行（`@local-fixture`）：已部署目标上不接管真实部署的工作台。
 * - AC#11、AC#12 的网关一侧：访客（只有公开密钥）与登录的非成员经 PostgREST 写不进公开投影，取不到成本价，读不到内部商品。
 */
const catalogLink = (page: Page) =>
  page.locator('[data-testid="space-entity-nav-link"][href$="/entities/catalog/CatalogItem"]');

async function openCatalog(page: Page) {
  await catalogLink(page).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/entities/catalog/CatalogItem');
  await expect(editor(page).locator('canvas').first()).toBeVisible();
}

/** 新增一条商品：名称、分类、售价、成本价，可见范围按需改成公开（缺省是内部）。 */
async function addProduct(
  page: Page,
  values: { name: string; category: string; price: string; cost: string },
  visibility?: 'public'
) {
  await editor(page)
    .getByRole('button', { name: t('+ 新增'), exact: true })
    .click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toBeVisible();
  await fillField(page, '名称', values.name);
  await fillField(page, '分类', values.category);
  await fillField(page, '售价', values.price);
  await fillField(page, '成本价', values.cost);
  if (visibility) await chooseItemByName(field(page, '可见范围').getByRole('combobox'), visibility);
  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
}

/** 打开商品页里一条已有商品的详情，把可见范围改成 `visibility` 并保存。 */
async function changeVisibility(page: Page, name: string, visibility: 'public' | 'internal') {
  await openRecord(page, '商品', ['name', name]);
  await chooseItemByName(field(page, '可见范围').getByRole('combobox'), visibility);
  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
}

/** 以访客（只有公开密钥）或某个账号的令牌直接请求网关的 PostgREST。 */
async function gateway(
  request: APIRequestContext,
  fixture: RoleFixture,
  path: string,
  init: { method?: string; data?: unknown; token?: string } = {}
) {
  const response = await request.fetch(`${fixture.supabaseUrl}/rest/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: {
      apikey: fixture.supabaseKey,
      authorization: `Bearer ${init.token ?? fixture.supabaseKey}`,
      'content-type': 'application/json',
      prefer: 'return=representation'
    },
    data: init.data
  });
  return { status: response.status(), body: (await response.json().catch(() => null)) as unknown };
}

test(
  '管理员在商品页新增一条公开、一条内部商品，推送并合并：公开投影只多出公开的那一条（名称、分类、售价）；再把内部的那一条改成公开、合并之后进入投影，改回内部、合并之后移出投影；只读成员在工作台里看得到两条与成本价（ADMIN-US-282 AC#1、AC#13）',
  { tag: ['@local-fixture', exclusive] },
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    // 商品只发布部署的那一个工作台的（三端各跑一遍，品名各不相同）
    const fixture = await roleFixture(page.request, 0, 'none', 'current', true);
    const tag = fixture.workbench.name.slice(-8);
    const [lamp, sample] = [`台灯-${tag}`, `样品-${tag}`];
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await createTask(page, '上架');
    await openCatalog(page);
    await addProduct(page, { name: lamp, category: '家居', price: '99', cost: '40' }, 'public');
    await addProduct(page, { name: sample, category: '家居', price: '10', cost: '3' });
    await pushBranch(page);
    const beforeMerge = await gateway(page.request, fixture, 'published_catalog_items?select=name');
    expect((beforeMerge.body as { name: string }[]).map(row => row.name)).not.toContain(lamp);
    await mergeToMain(page);
    const main = await mainRecords(page, fixture, fixture.workbench);
    expect(main).toContain(lamp);
    expect(main).toContain(sample);
    const published = await gateway(
      page.request,
      fixture,
      `published_catalog_items?select=*&name=in.(${lamp},${sample})`
    );
    expect(published.status).toBe(200);
    expect((published.body as Record<string, unknown>[]).map(row => row['name'])).toEqual([lamp]);
    expect(Object.keys((published.body as Record<string, unknown>[])[0]).sort()).toEqual(
      ['category', 'createdAt', 'createdBy', 'id', 'name', 'price', 'rx_bucket', 'updatedAt', 'updatedBy'].sort()
    );

    // 修改已有商品的可见范围（AC#13）：样品从内部改为公开，合并之后进入公开投影；再改回内部，合并之后从投影移除。每轮一条新分支
    const publishedNames = async () =>
      (
        (await gateway(page.request, fixture, `published_catalog_items?select=name&name=in.(${lamp},${sample})`))
          .body as { name: string }[]
      )
        .map(row => row.name)
        .sort();
    for (const [visibility, expected] of [
      ['public', [lamp, sample]],
      ['internal', [lamp]]
    ] as const) {
      await createTask(page, `可见范围-${visibility}`);
      await changeVisibility(page, sample, visibility);
      await pushBranch(page);
      expect(await publishedNames(), `${visibility}：合并之前投影不变`).toEqual(
        visibility === 'public' ? [lamp] : [lamp, sample].sort()
      );
      await mergeToMain(page);
      await expect.poll(publishedNames, { timeout: 15_000 }).toEqual([...expected].sort());
    }

    const viewer = await accountContext(browser, baseURL, fixture.accounts.viewer);
    await enterWorkbench(viewer.page);
    await openCatalog(viewer.page);
    await expect
      .poll(
        async () =>
          ((await listRecords(viewer.page, ['name', 'cost'])) ?? []).map(row => `${row['name']}:${row['cost']}`).sort(),
        {
          timeout: 15_000
        }
      )
      .toEqual([`${lamp}:40`, `${sample}:3`]);
    await expect(editor(viewer.page).getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(0);
    await viewer.context.close();
  }
);

test('访客与登录的非成员经网关写不进公开投影，取不到成本价，读不到工作台的主干记录（ADMIN-US-282 AC#11、AC#12 的网关一侧）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 1, 'none');
  const outsider = fixture.extra[0];
  await login(page, outsider);
  const token = await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.includes('auth-token'))
        return (JSON.parse(localStorage.getItem(key) ?? '{}') as { access_token?: string }).access_token;
    return undefined;
  });
  for (const who of [undefined, token]) {
    const insert = await gateway(page.request, fixture, 'published_catalog_items', {
      method: 'POST',
      data: { id: '00000000-0000-4000-8000-000000000001', name: 'x', category: 'y', price: 1 },
      token: who
    });
    expect(insert.status, `insert ${who ? 'member' : 'visitor'}`).toBeGreaterThanOrEqual(400);
    for (const method of ['PATCH', 'DELETE']) {
      const write = await gateway(page.request, fixture, 'published_catalog_items?id=not.is.null', {
        method,
        data: method === 'PATCH' ? { price: 0 } : undefined,
        token: who
      });
      expect(write.status === 200 ? write.body : [], `${method} ${who ? 'member' : 'visitor'}`).toEqual([]);
    }
    const cost = await gateway(page.request, fixture, 'published_catalog_items?select=cost', { token: who });
    expect(cost.status).toBe(400);
    const shared = await gateway(page.request, fixture, 'rx_team_refs?select=ref,head', { token: who });
    expect(shared.status === 200 ? shared.body : []).toEqual([]);
  }
  expect(await rows(page, fixture, 'rx_team_refs?select=ref,head')).toEqual([]);
});
