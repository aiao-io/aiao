/**
 * dev-rx-p2p 验收夹具：一个浏览器上下文就是一台设备。
 *
 * @remarks
 * 信令 WebSocket 一开始就经 `routeWebSocket` 代理一层：`cutServer()` 才能断开已经建立的信令连接
 * （`route` 只拦新请求），并拒绝之后的重连；同时拦掉 Worker 的 `/api/**` 与 Supabase 的全部请求。
 */
import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type WebSocketRoute
} from '@playwright/test';

/** demo 服务的端口（wrangler dev，构建产物）。 */
export const DEMO_PORT = 4382;

const PASSWORD = 'p2p-e2e-password';

/** 普通测试账号统一的密码。 */
export const ACCOUNT_PASSWORD = PASSWORD;

/**
 * 管理员账号。Worker 的 `ADMIN_USER_IDS` 在启动时读入，所以账号由
 * `apps/dev-rx-p2p/scripts/e2e-admin-user.mjs` 在 Worker 启动前建好，并把 Supabase 分配的 id 交给 Worker
 * （邮箱与密码经 playwright.demo.config.ts 的 webServer.env 交给脚本）。用例需要管理员的 id 时，登录取得。
 */
export const ADMIN_ACCOUNT = {
  email: 'admin@example.com',
  password: 'p2p-e2e-admin-password'
} as const;

/** 一台设备。 */
export interface Device {
  readonly context: BrowserContext;
  readonly page: Page;
  /** 设备名（登记时生成）。 */
  readonly name: string;
  /** 中断这台设备到服务器（Worker 与 Supabase）的全部路由，包括已建立的信令连接。 */
  cutServer(): Promise<void>;
  /** 这台设备打开过几次信令连接：自动重连会让它增加。 */
  signalingConnections(): number;
}

/** 每个用例一个新账号。 */
export const newAccount = (label: string): string =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

/** 在登录页填好账号并提交。 */
export const submitLogin = async (
  page: Page,
  email: string,
  action: 'sign-up' | 'sign-in',
  password: string = PASSWORD
): Promise<void> => {
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId(`login-${action}`).click();
};

/** 开一台设备并登录（首台注册），等到信令在线。 */
export const openDevice = async (
  browser: Browser,
  email: string,
  action: 'sign-up' | 'sign-in',
  password: string = PASSWORD,
  options: { readonly waitOnline?: boolean } = {}
): Promise<Device> => {
  const context = await browser.newContext();
  const signaling: WebSocketRoute[] = [];
  let cut = false;
  let connections = 0;
  await context.routeWebSocket(/\/api\/signal$/, async socket => {
    if (cut) {
      await socket.close({ code: 4000, reason: 'server cut by the test' });
      return;
    }
    connections += 1;
    socket.connectToServer();
    signaling.push(socket);
  });
  const page = await context.newPage();
  await page.goto('/');
  await submitLogin(page, email, action, password);
  if (options.waitOnline !== false) {
    await expect(page.getByTestId('signaling-state')).toHaveAttribute('data-state', 'online');
    await expect(page.getByTestId('current-device')).not.toHaveText(/登记设备中/);
  }
  const name = ((await page.getByTestId('current-device').textContent()) ?? '').trim();
  const supabaseUrl = await page.evaluate(
    () => (globalThis as { __P2P_CONFIG__?: { supabaseUrl: string } }).__P2P_CONFIG__?.supabaseUrl ?? ''
  );
  const cutServer = async (): Promise<void> => {
    cut = true;
    await context.route('**/api/**', route => route.abort());
    await context.route(`${supabaseUrl}/**`, route => route.abort());
    for (const socket of signaling) await socket.close({ code: 4000, reason: 'server cut by the test' });
  };
  return { context, page, name, cutServer, signalingConnections: () => connections };
};

/** 本设备持有的文件行（有「移除本机副本」按钮）。 */
const ownRows = (device: Device): Locator =>
  device.page.getByTestId('file-row').filter({ has: device.page.getByTestId('file-revoke') });

/** 生成一个测试文件并共享，返回文件名与内容哈希。 */
export const generateFile = async (
  device: Device,
  sizeMiB: 1 | 16,
  options: { readonly upload?: boolean } = {}
): Promise<{ readonly fileName: string; readonly contentHash: string }> => {
  const shareOptions = device.page.getByTestId('share-options');
  if ((await shareOptions.getAttribute('open')) === null) await shareOptions.locator('summary').click();
  if (options.upload) await device.page.getByTestId('upload-toggle').check();
  const before = await ownRows(device).count();
  await device.page.getByTestId(`generate-${sizeMiB}`).click();
  await expect(ownRows(device)).toHaveCount(before + 1);
  const row = ownRows(device).first();
  return {
    fileName: (await row.getAttribute('data-file')) as string,
    contentHash: (await row.getAttribute('data-hash')) as string
  };
};

/** 某个文件的行。 */
export const fileRow = (device: Device, fileName: string): Locator =>
  device.page.locator(`[data-testid="file-row"][data-file="${fileName}"]`);

/** 某个文件的下载卡片。 */
export const transferOf = (device: Device, fileName: string): Locator =>
  device.page.getByTestId('transfer').filter({ hasText: fileName });

/** 与某台在线设备建立会话，等它就绪。 */
export const connectTo = async (device: Device, peer: Device): Promise<void> => {
  await device.page.locator(`[data-testid="peer-row"][data-peer="${peer.name}"]`).getByTestId('peer-connect').click();
  const connectionDetails = device.page.getByTestId('connection-details');
  if ((await connectionDetails.getAttribute('open')) === null) await connectionDetails.locator('summary').click();
  await expect(
    device.page.locator('[data-testid="session-row"][data-state="ready"]').filter({ hasText: peer.name })
  ).toBeVisible();
};

/**
 * 持有文件在 OPFS 里的位置：dev-rx-p2p 经 storage 插件落盘，插件根目录 `files` 下的 `held/<内容哈希>`
 * （见 dev-rx-p2p 的 `held-files.ts`）。下面的读盘助手都直接看 OPFS，不经应用代码。
 */
const HELD_PATH = ['files', 'held'] as const;
/**
 * 未完成的下载：`p2p-incoming/<用户 id>/<内容哈希>/<块号>`（见 dev-rx-p2p 的 `partial-downloads.ts`）。
 * 传完交给 storage 插件后删掉，用户取消时也删掉；失败时留着给下一次续传。
 */
const INCOMING_DIRECTORY = 'p2p-incoming';
/** 旧版本直接存放持有文件的 OPFS 目录，升级后一次性迁进 storage 插件。 */
export const LEGACY_DIRECTORY = 'p2p-files';

/** 本设备 OPFS 里某个路径上的文件：字节数与 SHA-256；没有这个文件（或它所在的目录）时为 null。 */
const readOpfsFile = (device: Device, path: readonly string[]): Promise<{ size: number; digest: string } | null> =>
  device.page.evaluate(async segments => {
    let directory = await navigator.storage.getDirectory();
    try {
      for (const name of segments.slice(0, -1)) directory = await directory.getDirectoryHandle(name);
      const file = await (await directory.getFileHandle(segments[segments.length - 1] as string)).getFile();
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      return { size: file.size, digest: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return null;
      throw error;
    }
  }, path);

/** 本设备经 storage 插件落盘的某个内容的 SHA-256；没有落盘时报错。 */
export const storedDigest = async (device: Device, contentHash: string): Promise<string> => {
  const file = await readOpfsFile(device, [...HELD_PATH, contentHash]);
  if (!file) throw new Error(`${contentHash} is not stored on ${device.name}`);
  return file.digest;
};

/** 本设备的 storage 插件目录里有没有这个内容的文件。 */
export const isStored = async (device: Device, contentHash: string): Promise<boolean> =>
  (await readOpfsFile(device, [...HELD_PATH, contentHash])) !== null;

/** 旧版本目录里这个内容的 SHA-256；没有时为 null。 */
export const legacyDigest = async (device: Device, contentHash: string): Promise<string | null> =>
  (await readOpfsFile(device, [LEGACY_DIRECTORY, contentHash]))?.digest ?? null;

/** 本设备 OPFS 根目录下有没有某个条目（文件或目录）。 */
export const hasOpfsEntry = (device: Device, name: string): Promise<boolean> =>
  device.page.evaluate(async entry => {
    const root = await navigator.storage.getDirectory();
    for await (const key of root.keys()) if (key === entry) return true;
    return false;
  }, name);

/** 未完成的下载留下的全部文件，相对 `p2p-incoming` 的路径；目录不存在时为空。 */
export const incomingFiles = (device: Device): Promise<string[]> =>
  device.page.evaluate(async name => {
    const filesIn = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<string[]> => {
      const paths: string[] = [];
      for await (const [key, handle] of directory.entries()) {
        if (handle.kind === 'file') paths.push(prefix + key);
        else paths.push(...(await filesIn(handle as FileSystemDirectoryHandle, `${prefix}${key}/`)));
      }
      return paths;
    };
    const root = await navigator.storage.getDirectory();
    try {
      return (await filesIn(await root.getDirectoryHandle(name), '')).sort();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return [];
      throw error;
    }
  }, INCOMING_DIRECTORY);

/** 一个内容在本机留着的块号，从小到大；不分是哪个用户留下的。 */
export const keptChunks = async (device: Device, contentHash: string): Promise<number[]> =>
  (await incomingFiles(device))
    .map(path => new RegExp(`^[^/]+/${contentHash}/(\\d+)$`).exec(path)?.[1])
    .filter(index => index !== undefined)
    .map(Number)
    .sort((left, right) => left - right);

/** 改坏本机留着的一块：长度不变，首字节取反。 */
export const corruptKeptChunk = async (device: Device, contentHash: string, index: number): Promise<void> => {
  const path = (await incomingFiles(device)).find(file => file.endsWith(`/${contentHash}/${index}`));
  if (!path) throw new Error(`chunk ${index} of ${contentHash} is not kept on ${device.name}`);
  await device.page.evaluate(
    async segments => {
      let directory = await navigator.storage.getDirectory();
      for (const name of segments.slice(0, -1)) directory = await directory.getDirectoryHandle(name);
      const handle = await directory.getFileHandle(segments[segments.length - 1] as string);
      const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
      bytes[0] = (bytes[0] as number) ^ 0xff;
      const writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
    },
    [INCOMING_DIRECTORY, ...path.split('/')]
  );
};

/** 只删本机落盘的字节，不动 storage 插件的记录，也不撤回持有声明。 */
export const removeStoredBytes = (device: Device, contentHash: string): Promise<void> =>
  device.page.evaluate(
    async ([path, hash]) => {
      let directory = await navigator.storage.getDirectory();
      for (const name of path) directory = await directory.getDirectoryHandle(name);
      await directory.removeEntry(hash);
    },
    [HELD_PATH, contentHash] as const
  );

/**
 * 把这台设备退回旧版本留下的盘面：本机持有的字节只在 OPFS 的 `p2p-files/<内容哈希>`，没有 storage 插件的文件与记录。
 *
 * @remarks
 * 先离开应用页，本地库所在的 Worker 随之结束、放开 OPFS 句柄；再把已落盘的字节抄进旧目录，清掉 OPFS 里其余的一切
 * （本地库、storage 插件目录）。旧版本的本地库里有本机的持有记录：这里整库删掉，重开后由同步从远端拉回同一条记录，
 * 迁移面对的盘面与真实升级相同。登录会话与设备身份在 localStorage，不受影响。
 */
export const downgradeToLegacyLayout = async (device: Device, contentHash: string): Promise<void> => {
  await device.page.goto('/app-config.js');
  await device.page.evaluate(
    async ([heldPath, legacy, hash]) => {
      const root = await navigator.storage.getDirectory();
      let held = root;
      for (const name of heldPath) held = await held.getDirectoryHandle(name);
      const bytes = await (await held.getFileHandle(hash)).getFile();
      const target = await (
        await root.getDirectoryHandle(legacy, { create: true })
      ).getFileHandle(hash, {
        create: true
      });
      const writable = await target.createWritable();
      await writable.write(bytes);
      await writable.close();
    },
    [HELD_PATH, LEGACY_DIRECTORY, contentHash] as const
  );
  // Worker 结束到句柄放开之间可能还差一点：删不掉的下一轮再删
  await expect
    .poll(() =>
      device.page.evaluate(async legacy => {
        const root = await navigator.storage.getDirectory();
        const others: string[] = [];
        for await (const name of root.keys()) if (name !== legacy) others.push(name);
        for (const name of others) await root.removeEntry(name, { recursive: true }).catch(() => undefined);
        const left: string[] = [];
        for await (const name of root.keys()) if (name !== legacy) left.push(name);
        return left;
      }, LEGACY_DIRECTORY)
    )
    .toEqual([]);
};

/** 重新打开应用（登录会话还在），等到信令在线。 */
export const reopenDevice = async (device: Device): Promise<void> => {
  await device.page.goto('/');
  await expect(device.page.getByTestId('signaling-state')).toHaveAttribute('data-state', 'online');
  await expect(device.page.getByTestId('current-device')).toHaveText(device.name);
};
