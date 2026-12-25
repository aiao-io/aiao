import { expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { rolePresets, type RoleId } from '../../../../../packages/rx-collaboration/src/roles.js';
import { act } from './api.js';
import { commandRoutes, isCollaborationWrite } from './commands.js';
import { t } from './i18n.js';
import { memberCommandOf, memberRpcRoute } from './members.js';
import { firstOpenOnNewDevice } from './session.js';

/**
 * 邀请用例的共享助手（ADMIN-US-245）：落地卡片、绕过界面签发邀请、令牌不进请求地址与本机存储的核对，以及让加入与拒绝的回执丢失。
 * 明文令牌只在邀请链接的片段、页面内存、签发邀请的响应与加入或拒绝的请求体里；这里的核对都以一个已知令牌为准。
 * 阶段 M 起（ADMIN-US-290）成员与邀请经平台的 `rx_team_*` RPC，令牌由服务端生成；「命令」同时指协作命令入口与这六个 RPC（`members.ts`）。
 */

/** 落地卡片（`invite-card`）：「还不是成员」页上，已是成员时在内容区上方。 */
export const inviteCard = (page: Page) => page.getByTestId('invite-card');
/** 落地卡片当前的状态（`data-state`）：`joinable`、`member`、`expired`、`declined`、`voided`、`invalid`、`offline`、`uncertain`。 */
export type InviteState =
  'loading' | 'joinable' | 'member' | 'expired' | 'declined' | 'voided' | 'invalid' | 'offline' | 'uncertain';
/** 等落地卡片进入某个状态；首次载入与登录后整页重载都可能让它晚一点出现，放宽等待上限。 */
export async function expectInviteState(page: Page, state: InviteState) {
  await expect(inviteCard(page)).toHaveAttribute('data-state', state, firstOpenOnNewDevice);
}
/**
 * 在「还不是成员」页的粘贴框里粘贴邀请链接，等落地卡片出现：登录之后页面可能还会重绘或整页重载一次，粘贴的内容随之清空，
 * 粘到卡片出现为止。
 */
export async function pasteInvitation(page: Page, link: string, state: InviteState = 'joinable') {
  await expect(page.getByTestId('space-unavailable')).toHaveAttribute(
    'data-reason',
    'not-member',
    firstOpenOnNewDevice
  );
  await expect(async () => {
    await page.getByTestId('invite-paste').fill(link);
    await expect(inviteCard(page)).toHaveAttribute('data-state', state, { timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}

/** 一份绕过界面签发的邀请：标识、明文令牌、受邀人要打开的链接，以及登录用的回跳目标（站点根加邀请片段）。 */
export interface IssuedInvitation {
  id: string;
  token: string;
  link: string;
  target: string;
}
/** 邀请链接：站点根加邀请片段（地址里没有工作台标识）。 */
export function linkOf(
  origin: string,
  workspace: { teamId: string; appId: string },
  id: string,
  token: string,
  path = '/'
): string {
  const link = new URL(path, origin);
  link.hash = `join=${encodeURIComponent(JSON.stringify({ teamId: workspace.teamId, appId: workspace.appId, id, token }))}`;
  return link.toString();
}
/**
 * 以管理员的会话绕过界面签发（或重发）一份邀请（平台的邀请 RPC，ADMIN-US-290 阶段 M），令牌是服务端返回的那一个，便于核对它没有出现在
 * 任何请求地址与本机存储里。默认编辑者、一小时有效；重发时传原邀请的标识与版本。
 */
export async function issueInvitation(
  admin: Page,
  workspace: { teamId: string; appId: string },
  email: string,
  options: {
    role?: RoleId;
    id?: string;
    expiresAt?: number;
    expectedVersion?: number;
    /** 以别的账号的页面签发（它须持有成员管理权）。 */
    as?: Page;
  } = {}
): Promise<IssuedInvitation> {
  const id = options.id ?? randomUUID();
  const issued = await act(options.as ?? admin, workspace, {
    type: 'invite',
    id,
    email,
    permissions: [...rolePresets[options.role ?? 'editor']],
    expiresAt: options.expiresAt ?? Date.now() + 3_600_000,
    expectedVersion: options.expectedVersion ?? 0
  });
  const token = issued['token'];
  if (typeof token !== 'string') throw new Error(`The invitation response has no token: ${JSON.stringify(issued)}`);
  const link = linkOf(new URL(admin.url()).origin, workspace, id, token);
  return { id, token, link, target: `/${new URL(link).hash}` };
}
/**
 * 在页面里用浏览器的 WebCrypto 求明文令牌的 SHA-256（十六进制小写）：邀请预览函数收的就是它，与应用里的 `tokenDigest()` 同一种写法。
 * 绕过界面直接调用预览时用。
 */
export async function digestOf(page: Page, token: string): Promise<string> {
  return page.evaluate(async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }, token);
}
/** 从邀请链接里取出明文令牌（结果框里创建出来的链接用）。 */
export function tokenOf(link: string): string {
  const ticket = new URLSearchParams(new URL(link).hash.slice(1)).get('join');
  return (JSON.parse(ticket!) as { token: string }).token;
}

/** 一个浏览器上下文发出的全部请求：地址（不含片段，片段不随请求发出）与带请求体的请求。 */
export interface Traffic {
  urls: string[];
  bodies: { url: string; body: string }[];
}
/**
 * 开始记录一个上下文的全部请求。Playwright 的主文档请求把地址片段也算进 `url()`，而片段从不进请求行，所以这里记下的地址去掉片段。
 */
export function watchTraffic(context: BrowserContext): Traffic {
  const traffic: Traffic = { urls: [], bodies: [] };
  context.on('request', request => {
    const url = request.url().split('#')[0];
    traffic.urls.push(url);
    const body = request.postData();
    if (body) traffic.bodies.push({ url, body });
  });
  return traffic;
}
/**
 * 协作命令入口的请求地址，只给下面的断言用。不用 `commandRoutes`：带令牌的命令都走成员与邀请的平台 RPC，改发平台团队路由的命令
 * 没有一条带令牌，令牌出现在那些请求体里就是泄漏。
 */
const commandUrl = /\/collaboration-api\/workspaces\/[^/]+\/[^/]+\/commands$/;
/**
 * 断言明文令牌没有出现在任何请求的地址里；请求体里只允许出现在这些命令里（加入、拒绝，或创建与重发）：协作命令入口按请求体的 `type`，
 * 成员与邀请的平台 RPC 按函数对应的命令（ADMIN-US-290 阶段 M）。
 */
export function expectTokenOnlyInCommands(traffic: Traffic, secret: string, commands: string[]) {
  expect(traffic.urls.filter(url => url.includes(secret))).toEqual([]);
  const carriers = traffic.bodies.filter(({ body }) => body.includes(secret));
  for (const { url, body } of carriers) {
    const member = memberCommandOf(url);
    if (!member) expect(url, '令牌只出现在命令的请求体里').toMatch(commandUrl);
    expect(commands).toContain(member ?? (JSON.parse(body) as { type: string }).type);
  }
}

/**
 * 本页 localStorage、sessionStorage 与 IndexedDB 的全部键值里含明文令牌的位置（空数组即没有）。IndexedDB 的值按文本、
 * 字节串与 JSON 三种形态各查一遍。
 */
export async function storageLeaks(page: Page, secret: string): Promise<string[]> {
  return page.evaluate(async needle => {
    const found: string[] = [];
    const scan = (where: string, text: string) => {
      if (text.includes(needle)) found.push(where);
    };
    for (const [name, storage] of [
      ['localStorage', localStorage],
      ['sessionStorage', sessionStorage]
    ] as const)
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index)!;
        scan(`${name}:${key}`, `${key}=${storage.getItem(key)}`);
      }
    const textOf = (value: unknown): string => {
      if (typeof value === 'string') return value;
      if (value instanceof ArrayBuffer) return new TextDecoder('latin1').decode(value);
      if (ArrayBuffer.isView(value))
        return new TextDecoder('latin1').decode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      try {
        return JSON.stringify(value) ?? '';
      } catch {
        return '';
      }
    };
    for (const { name } of (await indexedDB.databases?.()) ?? []) {
      if (!name) continue;
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of Array.from(database.objectStoreNames)) {
        const values = await new Promise<unknown[]>((resolve, reject) => {
          const request = database.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        for (const value of values) scan(`indexedDB:${name}/${store}`, textOf(value));
      }
      database.close();
    }
    return found;
  }, secret);
}

/**
 * 让接下来的 `count` 条命令「请求已到服务端、回执丢了」：请求照常转发并在服务端生效，浏览器却收不到响应（连接被重置）。
 * 浏览器会自动重发（最多四次；协作命令带同一个幂等键，成员与邀请的平台 RPC 带同样的参数，由版本、代次或状态守着不重复生效），默认让
 * 四次全部丢掉，卡片因此走到结果不确定的核对。成员与邀请的六个平台 RPC 同样算作命令、共用这个次数。次数用完自动撤销。
 */
export async function loseReceipts(context: BrowserContext, count = 4) {
  let remaining = count;
  const unroute = async () => {
    await Promise.all([context.unroute(commandRoutes, handler), context.unroute(memberRpcRoute, handler)]);
  };
  async function handler(route: Route) {
    if (route.request().method() !== 'POST' || remaining <= 0) return route.fallback();
    remaining -= 1;
    await route.fetch();
    await route.abort('connectionreset');
    if (remaining === 0) await unroute();
  }
  await context.route(commandRoutes, handler);
  await context.route(memberRpcRoute, handler);
}
/** 数发出的命令（不拦截、不改动）：协作命令入口与成员与邀请的六个平台 RPC 都算；证明某个操作没有发请求。 */
export function countCommands(context: BrowserContext): () => number {
  let count = 0;
  context.on('request', request => {
    if (isCollaborationWrite(request) || (request.method() === 'POST' && memberCommandOf(request.url()))) count += 1;
  });
  return () => count;
}

/**
 * 受邀人登录之后在卡片上点「加入」，等「邀请已接受」的提示。加入之后紧接着是此设备第一次进入工作台，提示在首次载入期间才画出来，
 * 与 `accept()` 同样按首次打开放宽等待上限（只放宽等它出现的时间，断言不变）。
 */
export async function joinFromCard(page: Page) {
  await page.getByTestId('invite-join').click();
  await expect(page.getByText(t('邀请已接受'), { exact: true })).toBeVisible(firstOpenOnNewDevice);
}
