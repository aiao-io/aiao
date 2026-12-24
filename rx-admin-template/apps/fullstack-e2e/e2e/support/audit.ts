import { expect, type APIRequestContext, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { collaborationEnglish } from '../../../../../packages/rx-collaboration/src/messages.js';
import type { Audit } from '../../../../../packages/rx-collaboration/src/model.js';
import { fixtures } from '../fixtures.js';
import type { StackKeys, WorkspaceKey } from './types.js';
import { selectTrigger } from './ui-sdk.js';

/**
 * 审计页（ADMIN-US-259）的用例助手：条目、按动作找条目、绕过界面直接写审计表、按页面里的会话读审计投影（含按动作与操作者筛出的标识，
 * AC#4），筛选条，向审计的读取结果里插一条登记表里没有的事件（AC#3），以及脱敏邮箱与合并追溯（步骤三）。
 */

/** 审计页上的全部条目（新的在上）。 */
export const auditEntries = (page: Page): Locator => page.getByTestId('audit-entry');

/** 某种动作的条目（`data-action`）。 */
export const entryOf = (page: Page, action: string): Locator =>
  page.locator(`[data-testid="audit-entry"][data-action="${action}"]`);

/** 审计页上各条目的事件标识，按页面顺序（新的在上）。 */
export async function auditEventIds(page: Page): Promise<string[]> {
  return auditEntries(page).evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['eventId'] ?? ''));
}

/**
 * 故事写定的脱敏形式（ADMIN-US-259）：本地部分只留第一个字符、其余换成 `***`，域名保留，一律小写（`jane@example.com` 记为
 * `j***@example.com`）。按规则在用例里独立算出，不引服务端的实现，免得用例与实现一起错。
 */
export function maskedEmail(email: string): string {
  const [local, domain] = email.toLowerCase().split('@');
  return `${Array.from(local!)[0]}***@${domain}`;
}

/** 条目里的合并追溯展开区（ADMIN-US-259 AC#5）与它的一项（`audit-trace-*`）。 */
export const traceOf = (entry: Locator): Locator => entry.getByTestId('audit-entry-trace');
export const traceRow = (entry: Locator, part: string): Locator => traceOf(entry).getByTestId(`audit-trace-${part}`);

/** 短标识：UUID 取末 8 位（与界面的 `shortId()` 相同）。 */
export const shortIdOf = (id: string): string =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.slice(-8)
  : id.length > 12 ? `${id.slice(0, 12)}…`
  : id;

/**
 * 以页面里的会话直接对 PostgREST 发写请求（插入、修改、删除），绕过界面与命令入口；交回状态码与正文。审计表对客户端角色只有 SELECT，
 * 这些请求都应被拒（AC#8）。
 */
export async function restWrite(
  page: Page,
  fixture: StackKeys,
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
): Promise<{ status: number; text: string }> {
  return page.evaluate(
    async ({ url, key, method, path, body }) => {
      const storage = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
      if (!storage) throw new Error('Missing authenticated test session');
      const session = JSON.parse(localStorage.getItem(storage)!) as { access_token: string };
      const response = await fetch(`${url}/rest/v1/${path}`, {
        method,
        headers: {
          apikey: key,
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation'
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      return { status: response.status, text: await response.text() };
    },
    { url: fixture.supabaseUrl, key: fixture.supabaseKey, method, path, body }
  );
}

/**
 * 向审计页第一次读到的一窗里插一条登记表里没有的事件（AC#3：新服务端先于新前端上线时会出现）：拦下读取函数 `admin_audit_page` 的第一次
 * 响应，在第二条的位置放进一条同形状的事件。只改这一次，之后的读取原样放行。
 *
 * @returns 插入的事件
 */
export async function injectUnregisteredEvent(page: Page, action: string): Promise<Audit> {
  const injected: Audit = {
    id: `injected-${action}`,
    actorId: 'injected-actor',
    action,
    operationId: `injected-operation-${action}`,
    at: Date.now(),
    details: { taskId: 'injected-branch', note: 'from a newer server' }
  };
  let done = false;
  await page.route('**/rest/v1/rpc/admin_audit_page', async route => {
    if (done) return route.continue();
    done = true;
    const response = await route.fetch();
    const rows = (await response.json()) as { details: Audit }[];
    const [first] = rows;
    expect(first, '审计里至少有初始化一条').toBeDefined();
    rows.splice(1, 0, { ...first, details: { ...injected, actorId: first.details.actorId } });
    await route.fulfill({ response, json: rows });
  });
  return injected;
}

/** 经审计投影 `admin_audit_events` 读这个工作台的全部审计（按页面里的会话，RLS 裁决），按写入顺序。 */
export async function auditRows(
  page: Page,
  fixture: StackKeys,
  workspace: WorkspaceKey
): Promise<{ status: number; body: unknown }> {
  return page.evaluate(
    async ({ url, key, path }) => {
      const storage = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
      if (!storage) throw new Error('Missing authenticated test session');
      const session = JSON.parse(localStorage.getItem(storage)!) as { access_token: string };
      const response = await fetch(`${url}/rest/v1/${path}`, {
        headers: { apikey: key, Authorization: `Bearer ${session.access_token}` }
      });
      return { status: response.status, body: (await response.json()) as unknown };
    },
    {
      url: fixture.supabaseUrl,
      key: fixture.supabaseKey,
      path: `admin_audit_events?team_id=eq.${workspace.teamId}&app_id=eq.${workspace.appId}&select=id,actor_id,action,details&order=seq`
    }
  );
}

/**
 * 审计页的筛选（ADMIN-US-259 AC#4）：操作者在页头顶栏的 ui-sdk 下拉里，取值来自地址；返回的是下拉的根元素（取值与停用原因在它上面），
 * 聚焦、点开与停用状态经 {@link selectTrigger} 取触发按钮；类别的下拉只在窄屏的页头（大屏时类别在左侧栏的
 * 快捷切换里，页头不再重复）。`category` 定位器在桌面视口下匹配不到元素，改用 {@link auditTab}。
 */
export function auditFilters(page: Page): { category: Locator; actor: Locator } {
  return { category: page.getByTestId('audit-filter-category'), actor: page.getByTestId('audit-filter-actor') };
}

/**
 * 类别的快捷切换（照 GitHub 列表表头的 Open / Closed；窄屏在表头行里横向滚动，大屏是左侧吸顶的竖排菜单）：`data-category` 是类别键，
 * 空串是「全部」；当前的带 `aria-current`，点了与在类别下拉里选它是同一个跳转（窄屏时下拉在页头）。
 */
export const auditTab = (page: Page, category: string): Locator =>
  page.locator(`[data-testid="audit-category-tab"][data-category="${category}"]`);

/** 按天分组的组头（`audit-day`，二级标题）：今天与昨天写「今天」「昨天」，更早的写完整日期，新的在上。 */
export const auditDays = (page: Page): Locator => page.getByTestId('audit-day');

/**
 * 经审计投影按动作与操作者筛出的事件标识，新的在上（按页面里的会话读，RLS 裁决）：用来核对审计页在服务端筛选、逐页加载的结果不漏不重。
 * 投影本身不含升级前写下的订阅与标记通知已读。
 */
export async function filteredAuditIds(
  page: Page,
  fixture: StackKeys,
  workspace: WorkspaceKey,
  filter: { actions?: readonly string[]; actorId?: string }
): Promise<string[]> {
  const conditions = [
    `team_id=eq.${workspace.teamId}`,
    `app_id=eq.${workspace.appId}`,
    ...(filter.actions ? [`action=in.(${filter.actions.join(',')})`] : []),
    ...(filter.actorId ? [`actor_id=eq.${filter.actorId}`] : [])
  ];
  return page.evaluate(
    async ({ url, key, path }) => {
      const storage = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
      if (!storage) throw new Error('Missing authenticated test session');
      const session = JSON.parse(localStorage.getItem(storage)!) as { access_token: string };
      const response = await fetch(`${url}/rest/v1/${path}`, {
        headers: { apikey: key, Authorization: `Bearer ${session.access_token}` }
      });
      if (!response.ok) throw new Error(`audit ids: ${response.status} ${await response.text()}`);
      return ((await response.json()) as { id: string }[]).map(row => row.id);
    },
    {
      url: fixture.supabaseUrl,
      key: fixture.supabaseKey,
      path: `admin_audit_events?${conditions.join('&')}&select=id&order=seq.desc`
    }
  );
}

/** 断网、关掉全部标签页后重新打开 `path`；记下之后发往云端读取接口（PostgREST）与命令入口的请求（离线冷启动，AC#7）。 */
export async function reopenOffline(context: BrowserContext, path: string) {
  await context.setOffline(true);
  const cloud: string[] = [];
  context.on('request', request => {
    if (/\/rest\/v1\/|\/collaboration-api\//.test(request.url())) cloud.push(request.url());
  });
  for (const open of context.pages()) await open.close();
  const page = await context.newPage();
  await page.goto(path);
  return { page, cloud };
}

/**
 * 审计页上读得到的界面文字：可见文本节点（不含用户录入的内容 `data-user-content`、脚本与样式）、下拉的选项，以及
 * `aria-label`、`title`、`placeholder` 三种属性里的文字。
 */
async function interfaceTexts(page: Page, selector: string): Promise<string[]> {
  return page.evaluate(selector => {
    const root = document.querySelector(selector);
    if (!root) throw new Error(`Missing ${selector}`);
    const hidden = (element: Element) => {
      const style = getComputedStyle(element);
      return style.display === 'none' || style.visibility === 'hidden' || !!element.closest('[hidden], [inert]');
    };
    const texts: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      const text = node.textContent?.trim();
      if (!text || !parent || parent.closest('[data-user-content], script, style, template') || hidden(parent))
        continue;
      texts.push(text);
    }
    for (const element of root.querySelectorAll('[aria-label], [title], [placeholder]'))
      if (!element.closest('[data-user-content]') && !hidden(element))
        for (const name of ['aria-label', 'title', 'placeholder']) {
          const value = element.getAttribute(name);
          if (value) texts.push(value);
        }
    return texts;
  }, selector);
}

/** 中文字符与全角标点（英文界面里出现即是没翻译）。 */
const untranslatedInEnglish = /\p{Script=Han}|[\u3000-\u303f\uff00-\uffef]/u;

/** 协作词条的英文句子的固定开头（占位符之前的部分，至少 10 个字符）：中文界面里不应出现。 */
const englishPhrases = Object.entries(collaborationEnglish)
  .filter(([key]) => /\p{Script=Han}/u.test(key))
  .map(([, english]) => english.split('{')[0]!.trim())
  .filter(phrase => phrase.length >= 10);

/**
 * 整页没有未翻译的文字（ADMIN-US-259 AC#10）：英文界面里没有中文字符，中文界面里没有残留的占位符 `{v0}` 与协作词条的英文句子；
 * 用户录入的内容（`data-user-content`）不查。
 *
 * @param page - 当前页
 * @param language - 界面语言
 * @param options - 查哪一块（`root` 选择器，缺省审计页）与至少读到几段文字（`min`，缺省 10）
 */
export async function expectNoUntranslatedText(
  page: Page,
  language: 'zh' | 'en',
  { root = '[data-testid="audit-page"]', min = 10 }: { root?: string; min?: number } = {}
): Promise<void> {
  const texts = await interfaceTexts(page, root);
  expect(texts.length, '页面上读到了界面文字').toBeGreaterThan(min);
  const hits =
    language === 'en' ?
      texts.filter(text => untranslatedInEnglish.test(text))
    : texts.filter(text => /\{v\d+\}/.test(text) || englishPhrases.some(phrase => text.includes(phrase)));
  expect(hits, '页面上有未翻译的文字').toEqual([]);
}

/**
 * 只用键盘在 ui-sdk 下拉里选定一个取值：聚焦触发按钮、按空格展开（高亮落在当前选中的那一项），方向键在展开的选项里一项一项走到目标，
 * 回车选定；然后等地址里的筛选参数 `param`、下拉的取值跟上，焦点仍在触发按钮上（换了条件重绘之后由挂载方接回新的下拉，不掉到页面开头）。
 *
 * @param page - 当前页
 * @param control - 下拉的根元素（取值与收起时的选项在它上面）
 * @param param - 这个下拉写进地址的查询参数名
 * @param value - 目标取值（选项的 value，空串是「全部」）
 */
export async function chooseByKeys(page: Page, control: Locator, param: string, value: string): Promise<void> {
  const trigger = selectTrigger(control);
  await trigger.focus();
  const { values, current } = await control.evaluate(element => {
    const items = [...element.querySelectorAll('ui-select-item')].map(item => item.getAttribute('value') ?? '');
    return { values: items, current: items.indexOf((element as HTMLElement & { value: string }).value) };
  });
  const target = values.indexOf(value);
  expect(target, `下拉里有取值 ${value}`).toBeGreaterThanOrEqual(0);
  expect(current, '下拉有当前选中的一项').toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Space');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  for (let index = current; index !== target; index += Math.sign(target - current))
    await page.keyboard.press(target > current ? 'ArrowDown' : 'ArrowUp');
  await page.keyboard.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get(param) ?? '').toBe(value);
  await expect(control).toHaveJSProperty('value', value);
  await expect(trigger).toBeFocused();
}

/** 一条升级前写下的审计事件（整条事件是热表 `details`；时间是毫秒）。 */
export interface LegacyEvent {
  id: string;
  actorId: string;
  action: string;
  operationId: string;
  at: number;
  details: Record<string, unknown>;
}

/**
 * 以服务端身份向工作台的热表写入升级前形状的审计行（夹具服务 `/__legacy-audit`，只有本机隔离栈提供），并按升级后的库清除存量评论正文：
 * 命令入口只写新形状，全栈里造不出没有称呼快照的条目、升级前的订阅与标记通知已读、带评论正文的讨论事件（ADMIN-US-259 AC#1、AC#4、AC#9）。
 *
 * @param request - Playwright 的请求上下文
 * @param workspace - 写入的工作台
 * @param events - 事件，按给出的顺序写入（新的在后），排在夹具已写下的事件之上
 * @returns 夹具回报写入的行数（写入与清除在同一个事务里，失败即整体回滚、抛出）
 */
export async function insertLegacyEvents(
  request: APIRequestContext,
  workspace: WorkspaceKey,
  events: readonly LegacyEvent[]
): Promise<number> {
  const query = new URLSearchParams({
    teamId: workspace.teamId,
    appId: workspace.appId,
    events: JSON.stringify(events)
  });
  const response = await request.get(`${fixtures}/__legacy-audit?${query}`, { timeout: 60_000 });
  if (!response.ok()) throw new Error(`Legacy audit insert failed: ${response.status()}`);
  return ((await response.json()) as { inserted: number }).inserted;
}

/** 造一条升级前形状的事件：没有快照字段，详情只有命令加结果。 */
export function legacyEvent(
  action: string,
  actorId: string,
  details: Record<string, unknown>,
  offset: number
): LegacyEvent {
  const id = `legacy-${randomUUID()}`;
  return { id, actorId, action, operationId: `legacy-operation-${id}`, at: Date.now() + offset, details };
}
