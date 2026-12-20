import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { testPointsKey } from '../../src/client/test-points.js';
import { fixtures } from '../fixtures.js';
import { t } from './i18n.js';
import { withServerToken } from './members.js';
import type { Account } from './types.js';
import { chooseItemByName } from './ui-sdk.js';
import { recordWebLocksIn } from './web-locks.js';

/**
 * 经全局登录页登录（全站都要登录），登录后回到 `target`（默认站点根：工作台的首页，ADMIN-US-237）；顶栏出现这个账号的
 * 账号菜单即登录完成（菜单只显示头像，可访问名称带邮箱）。用例按邀请时起的令牌名拼出的 `#join=…` 换成服务端令牌
 * （{@link withServerToken}，ADMIN-US-290 阶段 M），其余目标原样。
 */
export async function login(page: Page, account: Account, target = '/') {
  // 目标里的片段（邀请链接的 `#join=…`）原样放在登录页自己地址的片段里，不编码进 redirect（ADMIN-US-245，与应用的 loginUrl 同形）
  const [path, ...fragment] = withServerToken(target).split('#');
  await page.goto(`/login?redirect=${encodeURIComponent(path)}${fragment.length ? `#${fragment.join('#')}` : ''}`);
  await submitLogin(page, account);
  // 登录后整页载入目标地址，顶栏的账号菜单随外壳异步挂上：几个浏览器上下文同时登录时会超过默认的 5 秒
  await expect(accountMenu(page)).toContainText(account.email, { timeout: 15_000 });
}
/**
 * 在当前的登录页上填邮箱与验证码并点「登录」（不先打开登录页）：受邀人从邀请链接被带到登录页，或在落地卡片上点「换用其他账号」之后，
 * 登录页已经在眼前，只差这一步。
 */
export async function submitLogin(page: Page, account: Account) {
  const initializeTestPoints = (key: string) => {
    if (!Reflect.has(globalThis, key)) Reflect.set(globalThis, key, {});
  };
  await page.context().addInitScript(initializeTestPoints, testPointsKey);
  await page.evaluate(initializeTestPoints, testPointsKey);
  // 登录之后整页载入工作台、开库：开库撞锁时由 enterWorkbench 把这段锁请求附进报告（根 US-249 AC#6）
  await recordWebLocksIn(page);
  await page.getByLabel(t('邮箱'), { exact: true }).fill(account.email);
  await page.getByLabel(t('验证码'), { exact: true }).fill(account.otp);
  await page.getByRole('button', { name: t('登录'), exact: true }).click();
}
/**
 * 同一个账号再登录一次要用新的验证码（验证码用过即失效）：向夹具服务为它签出一个新的。
 */
export async function freshOtp<T extends Account>(request: APIRequestContext, account: T): Promise<T> {
  const response = await request.get(`${fixtures}/__otp?email=${encodeURIComponent(account.email)}`);
  const { otp } = (await response.json()) as { otp: string };
  return { ...account, otp };
}
/** 经偏好快捷键打开偏好抽屉（三端共享壳都支持，D-26 第 1 项：偏好部件默认不在顶栏）。 */
export async function showPreferences(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+,');
}

/**
 * 经偏好抽屉「通用」页签的语言选择切换界面语言（D-26：语言部件默认不在顶栏，ADMIN-US-227），等 `<html lang>` 跟上、抽屉关上。
 * 页签按位置取（第四个是「通用」），中英文界面下都能用；与 `e2e/app/app-support.ts` 的同名助手一致。
 */
export async function chooseLocale(page: Page, locale: 'zh-Hans' | 'en') {
  await showPreferences(page);
  const drawer = page.getByTestId('admin-preferences');
  await expect(drawer).toBeVisible();
  await drawer.getByRole('tab').nth(3).click();
  await chooseItemByName(drawer.getByTestId('pref-app.locale'), locale === 'en' ? 'English' : '简体中文');
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
}
/**
 * 当前 Playwright 项目对应应用的外壳偏好存储键：`<storagePrefix>.preferences`，前缀取该应用的 `app.config.json`
 * （三端各不相同；英文项目与中文项目是同一个应用）。
 */
export function preferencesKey(): string {
  const app = test.info().project.name.replace(/-en$/, '');
  const config = JSON.parse(
    readFileSync(fileURLToPath(new URL(`../../../../apps/${app}/app.config.json`, import.meta.url)), 'utf8')
  ) as { storagePrefix: string };
  return `${config.storagePrefix}.preferences`;
}
/**
 * 在页面每次载入之前预置外壳偏好（只写与默认值不同的部分，如布局模式、页脚），之后的载入都按它渲染。
 * @param values - 偏好差异，结构同外壳偏好（`{ app: { layout: 'header-nav' } }`）
 */
export async function presetPreferences(page: Page, values: Record<string, unknown>) {
  await page.addInitScript(
    ({ key, stored }) => window.localStorage.setItem(key, JSON.stringify({ version: 1, values: stored })),
    { key: preferencesKey(), stored: values }
  );
}
/** 本机记下的身份（平台会话层的离线身份记录）改为已过期：离线冷启动时全站登录门禁不再认它。 */
export async function expireIdentity(page: Page) {
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(
      item => item.startsWith('admin-collaboration-session:') && item.endsWith(':identity')
    );
    if (!key) throw new Error('Missing offline identity record');
    const record = JSON.parse(localStorage.getItem(key)!) as { expiresAt: number };
    localStorage.setItem(key, JSON.stringify({ ...record, expiresAt: 1 }));
  });
}
/** 外壳顶栏的全局账号菜单（展开它的开关）。 */
export const accountMenu = (page: Page) => page.getByTestId('account-menu').locator('summary');
/**
 * 经顶栏账号菜单退出账号，回到登录页。此设备还有未推送的修改时先弹清理确认（ADMIN-US-234），这里确认「清理并退出」；
 * 要断言确认框本身的用例自己点。
 */
export async function logout(page: Page) {
  await accountMenu(page).click();
  await page
    .getByTestId('account-menu')
    .getByRole('button', { name: t('退出账号'), exact: true })
    .click();
  const confirm = page.getByTestId('sign-out-confirm');
  await expect(async () => {
    if (await confirm.isVisible()) await confirm.getByTestId('sign-out-anyway').click();
    await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 1000 });
  }).toPass();
}
/**
 * 新设备上第一次打开任务的时限：要先把服务端共享分支镜像进全新的团队库，再从任务起点建分支、导入任务已有的提交并切过去，
 * 是一串串行的下发与本地写入；Edge 模式下每个请求还可能碰上函数冷启动。单跑约 1～2 秒，整轮负载下偶尔超过默认的 5 秒，
 * 高负载分片（前一个用例刚失败、同栈多个新设备并发首开）实测可超过 20 秒。只放宽「等它打开」的时间，打开之后的断言一条不变。
 */
export const firstOpenOnNewDevice = { timeout: 45_000 };
/** 跟着登录会话走的本机键（登录会话、会话层的离线身份与公开配置）；协作的其余本机记录都属于这台设备。 */
const sessionKeys = ['admin-collaboration-auth:', 'admin-collaboration-session:', 'admin-collaboration-config:'];
/**
 * 另一台设备：带上同一个登录会话（Supabase 的会话在 localStorage），但不带这台设备的协作本机记录——分支账本、首次载入完成的标记、
 * 本机主干头、记住的工作台、需要处理与最近活动等，真实的另一台设备上都没有；团队库（IndexedDB）也不随 storageState 复制。
 * 带过去的话新设备会以为首次载入已经完成、本机主干已在某个版本上，跳过载入（ADMIN-US-237）。
 */
export async function anotherDevice(browser: Browser, page: Page, baseURL: string | undefined) {
  const state = await page.context().storageState();
  const deviceRecord = (name: string) =>
    name.startsWith('admin-collaboration-') && !sessionKeys.some(prefix => name.startsWith(prefix));
  const origins = state.origins.map(origin => ({
    ...origin,
    localStorage: origin.localStorage.filter(item => !deviceRecord(item.name))
  }));
  return browser.newContext({ baseURL, storageState: { ...state, origins } });
}

/**
 * 以一个账号新开浏览器上下文并登录（双账号：每个账号一个上下文，会话、本机库与离线状态互不相通），登录后停在 `target`。
 * 用完由调用方关闭返回的上下文。
 */
export async function accountContext(browser: Browser, baseURL: string | undefined, account: Account, target = '/') {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await login(page, account, target);
  return { context, page };
}
/** 同一账号在同一浏览器上下文里再开一个标签页（共用登录会话与本机库），直接打开 `target`（默认与原页面同一地址），不经登录页。 */
export async function secondTab(page: Page, target = page.url()) {
  const tab = await page.context().newPage();
  await tab.goto(target);
  return tab;
}
/**
 * 等离线外壳缓存好本页：外壳文档与本次页面加载取过的同源脚本都在缓存里。离线外壳只缓存打开过的页面代码，整页跳到别的地址
 * 之前要先等它，否则这一页的分包没进缓存，离线时打不开（ADMIN-US-237 AC#10）。
 */
export async function offlineShellCached(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          // 离线外壳的缓存按应用版本分代（ADMIN-US-239）：取最新的一代
          const name = (await caches.keys()).filter(key => key.startsWith('admin-collaboration-shell-v4:')).at(-1);
          if (!name) return ['离线外壳缓存还未建立'];
          const cache = await caches.open(name);
          const shell = new URL('/', location.origin).href;
          const scripts = performance
            .getEntriesByType('resource')
            .map(entry => new URL(entry.name))
            .filter(url => url.origin === location.origin && url.search === '' && url.pathname.endsWith('.js'));
          const urls = [...new Set([shell, ...scripts.map(url => url.href)])];
          const cached = await Promise.all(urls.map(url => cache.match(url)));
          return urls.filter((_, i) => !cached[i]);
        }),
      { timeout: 30_000 }
    )
    .toEqual([]);
}
/** 让页面所在的浏览器上下文断网，执行 `during` 之后恢复联网（`during` 抛错也恢复）。 */
export async function whileOffline<T>(page: Page, during: () => Promise<T>): Promise<T> {
  await page.context().setOffline(true);
  try {
    return await during();
  } finally {
    await page.context().setOffline(false);
  }
}
/** 页面里当前登录的账号：读全局会话（Supabase 会话存在 localStorage），没有会话时报错。 */
export async function currentAccount(page: Page): Promise<{ id: string; email: string }> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
    if (!key) throw new Error('Missing authenticated test session');
    const session = JSON.parse(localStorage.getItem(key)!) as { user: { id: string; email: string } };
    return { id: session.user.id, email: session.user.email };
  });
}
/** 把本机记录里有未推送修改的分支的「最早未推送时间」挪到 `days` 天前（模拟修改已停留多日）。 */
export async function ageUnpushed(page: Page, days: number) {
  await page.evaluate(days => {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)!;
      if (!key.startsWith('admin-collaboration-branch-v1:')) continue;
      const entry = JSON.parse(localStorage.getItem(key)!) as { unpushed: number; unpushedSince?: number };
      if (entry.unpushed > 0)
        localStorage.setItem(key, JSON.stringify({ ...entry, unpushedSince: Date.now() - days * 86_400_000 }));
    }
  }, days);
}
