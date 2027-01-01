import { demand } from '../model.js';
import { roleLabel, type Role } from '../roles.js';
import { askTabs, browserAccountChannel, pageId, type AccountChannel } from './account-channel.js';
import { unpushedAppData } from './app-local-data.js';
import { siteHref } from './base-path.js';
import { dropWorkbenchCopy, registerWorkbenchDropper } from './device-copy.js';
import { registerDeviceDataLogout, registerDeviceDataOpener } from './device-data-entry.js';
import { alert, avatar, button, dropdown, element, plainClick, statusDot } from './elements.js';
import { icon } from './icons.js';
import { leaveWorkbenchItem, subscribeWorkbenchLeaver, workbenchLeaver } from './leave-workbench-entry.js';
import { loginUrl } from './login-url.js';
import { steadyPaint } from './press-hold.js';
import { authSession, type AuthSession } from './session.js';
import { shellLocation, type ShellLocationSignal } from './shell-location.js';
import { confirmSignOut, requestGotoPush, unpushedBranches } from './sign-out-confirm.js';
import { workbenchPath } from './space-directory.js';
import { whenSpaceClosed, type SpaceLocks } from './space-lock.js';
import { configureStaleDays, snooze, snoozedToday, staleReminder, staleUnpushed } from './stale-reminder.js';
import type { LedgerStorage } from './task-ledger.js';
import type { TeamDatabaseFactory } from './team-database.js';
import { tx, useTranslation, type Translate } from './translate.js';
import { subscribeUnpushedExporter } from './unpushed-exporter.js';

/** 使用方加在账号菜单里的一条链接。 */
export interface AccountMenuLink {
  /** 显示的文字，原样显示、不查词条表。 */
  readonly label: string;
  /** 应用内的路由路径，以 `/` 开头、不带子路径（同 `navigate`）。 */
  readonly url: string;
}

/** 挂载顶栏账号菜单时的选项；三端应用传入的内容对称。 */
export interface AccountMenuOptions {
  /** 顶栏使用圆形头像；侧栏显示当前账号，菜单向上展开。 */
  readonly placement?: 'header' | 'sidebar';
  /** 全局登录会话，默认 {@link authSession}。 */
  session?: AuthSession;
  /** 应用的翻译函数，约定同 `mountCollaboration`。 */
  translate?: Translate;
  /** 订阅应用的语言切换，收到通知后重绘；返回取消订阅函数。 */
  subscribeLanguage?: (listener: () => void) => () => void;
  /** 应用内跳转。 */
  navigate: (url: string) => void;
  /**
   * 当前账号的显示名，每次重绘都重新读：菜单里名字在前、邮箱在下，头像与可访问名称也带上它。
   * 不给、返回 null 或只有空白时只显示邮箱。
   */
  displayName?: () => string | null;
  /** 订阅显示名的变化，收到通知后重绘；返回取消订阅函数。 */
  subscribeDisplayName?: (listener: () => void) => () => void;
  /** 使用方自己的链接，排在「此设备上的数据」之上，经 `navigate` 打开；每次重绘都重新读，文字可以跟着语言变。 */
  links?: () => readonly AccountMenuLink[];
  /** 当前地址（路径 + 查询 + 片段）：未登录时点「登录」，登录后回到这里；片段只进登录页地址的片段（{@link loginUrl}）。 */
  currentUrl: () => string;
  /** 外壳的位置信号（ADMIN-US-227），默认是全应用共用的 {@link shellLocation}：「我的角色」读其中工作台的角色。 */
  location?: ShellLocationSignal;
  /**
   * 退出确认读写的本机存储（ADMIN-US-234），默认 `localStorage`（本机记录，读各分支的未推送记录数）与 `sessionStorage`
   * （「先去推送」要切到的分支）；单测替换。
   */
  storage?: { readonly ledger: LedgerStorage; readonly intents: Pick<Storage, 'setItem'> };
  /**
   * 「此设备上的数据」与账号退出清理所需的工作台库工厂（按需加载）。菜单与退出确认都会提供设备数据入口；无未推送修改时退出直接进入清理流程。
   * 本机工作台库已下线（ADMIN-US-267），对话框只列工作台副本
   */
  deviceData: {
    readonly teamDatabase: () => Promise<TeamDatabaseFactory>;
  };
  /** 按账号派生的标签页通道（ADMIN-US-234 AC#2），默认 BroadcastChannel；单测替换 */
  channel?: (userId: string) => AccountChannel | undefined;
  /** 等标签页回执询问的上限（毫秒）；单测调小 */
  askWait?: number;
  /** 长期未推送提醒的阈值天数（ADMIN-US-234 AC#8，应用配置 `staleUnpushedDays`），缺省 7 天；终端用户不能改 */
  staleDays?: number;
  /** 此刻（单测替换）；缺省 `Date.now` */
  now?: () => number;
}

/**
 * 后台外壳顶栏右侧的账号菜单（全局认证的入口）：未登录时是「登录」，登录后只显示头像（D-26：可访问名称与悬停提示带邮箱），
 * 展开后有邮箱、登录状态与我的角色（ADMIN-US-241）、在工作台里时的「退出工作台」
 * （ADMIN-US-272，排在「我的角色」之下、「退出账号」之上，与退出账号分开写明）与「退出账号」。
 * 登录后直接进入工作台，没有空间清单（D-25）。使用方可以给出显示名与自己的链接（ADMIN-US-291）。
 *
 * @remarks
 * 「我的角色」只订阅轻量入口里的位置信号，不导入同步工作台内核（菜单首屏就加载）：信号里的角色来自工作台本机库的授权快照，
 * 快照变化时内核改写它，菜单随之重绘；授权未知（角色为空）时显示「角色未知」。
 * 此设备有未推送的修改时先弹退出确认（ADMIN-US-234，只读本机记录，不打开团队库）；确认清理后先检查未保存输入、移除当前账号的本机副本与记录，最后退出会话。
 * 没有未推送修改时直接进入清理。检查或移除失败会保留会话并显示失败步骤；退出成功之后由应用的路由把页面带到登录页。点在菜单外、按 Esc，或用 Tab、Shift+Tab 移出时收起菜单。
 * @param host 承载菜单的容器元素（外壳顶栏的扩展位）；卸载时清空。
 * @param options 会话、翻译、跳转与菜单入口。
 * @returns 卸载函数。
 */
export function mountAccount(host: HTMLElement, options: AccountMenuOptions): () => void {
  useTranslation(options.translate);
  const session = options.session ?? authSession();
  const where = options.location ?? shellLocation;
  const now = options.now ?? Date.now;
  configureStaleDays(options.staleDays);
  let failure = '';
  /** 界面上还没有动静的等待（询问其他标签页、加载对话框的代码）：这时再点不重复开始；对话框打开之后它自己挡住下面的页面 */
  let waiting = false;
  let disposed = false;
  /** 打开应用时的长期未推送提醒条（每次打开应用至多一次）；没弹或已收起时为 undefined */
  let reminder: { readonly node: HTMLElement; readonly dispose: () => void } | undefined;
  let reminded = false;
  /** 画出来的是哪个账号的菜单（未登录时为 undefined）。 */
  let drawnUser: string | undefined;
  const paint = steadyPaint(draw, host);
  /** 换了账号马上重画：按着的菜单项是上一个账号的，不能落到新账号上；其余变化等指针松开。 */
  const refresh = () => {
    if (session.user?.id === drawnUser) paint.follow();
    else paint.now();
  };
  function draw() {
    if (disposed) return;
    drawnUser = session.user?.id;
    const open = host.querySelector<HTMLDetailsElement>('details')?.open ?? false;
    const focused = host.contains(document.activeElement);
    host.replaceChildren(session.user ? menu(open) : signIn());
    // 重绘换掉了有焦点的那一项：焦点回到开关，不掉到 body
    if (focused) host.querySelector('summary')?.focus();
    remind();
  }
  /**
   * 打开应用时的长期未推送提醒（ADMIN-US-234 AC#8）：有修改保存后超过阈值天数还没推送时，页面顶部提示一次，写明项数与已停留的天数，
   * 可去推送、导出或稍后；选「稍后」之后同一本机日期内不再弹出。只读本机记录，不联网。
   */
  function remind(): void {
    const user = session.user;
    if (reminded || !user) return;
    const storage = options.storage ?? { ledger: localStorage, intents: sessionStorage };
    const at = now();
    const stale = staleUnpushed(storage.ledger, user.id, at);
    if (!stale || snoozedToday(storage.ledger, user.id, at)) return;
    reminded = true;
    const close = () => {
      reminder?.dispose();
      reminder = undefined;
    };
    const build = () =>
      staleReminder(stale, {
        push: () => {
          close();
          requestGotoPush(storage.intents, user.id, stale.taskId);
          options.navigate(workbenchPath('my-changes'));
        },
        later: () => {
          close();
          snooze(storage.ledger, user.id, now());
        },
        failed: message => reminder?.node.append(alert(message, 'error'))
      });
    const holder = element('div', '', 'fixed inset-x-4 top-16 z-50 mx-auto max-w-3xl shadow-lg');
    holder.dataset['placement'] = 'banner';
    const banner = steadyPaint(() => holder.replaceChildren(build()), holder);
    banner.now();
    // 内核登记导出函数之后换上可用的导出按钮
    const unsubscribe = subscribeUnpushedExporter(banner.follow);
    document.body.append(holder);
    reminder = {
      node: holder,
      dispose: () => {
        unsubscribe();
        banner.dispose();
        holder.remove();
      }
    };
  }
  function signIn(): HTMLElement {
    return button('登录', () => options.navigate(loginUrl(options.currentUrl())), false, {
      tone: 'ghost',
      icon: 'log-in'
    });
  }
  function menu(open: boolean): HTMLElement {
    const email = session.user!.email;
    const name = options.displayName?.()?.trim() || null;
    /** 头像与账号那一行用的称呼 */
    const known = name ?? email;
    const sidebar = options.placement === 'sidebar';
    const { details, summary, panel } = dropdown(
      sidebar ? 'btn btn-ghost btn-sm w-full min-w-0 justify-start gap-2' : 'btn btn-ghost btn-sm btn-circle',
      'div',
      'z-50 w-72 space-y-2 rounded-box border border-base-300 bg-base-100 p-2 text-base-content shadow-lg',
      sidebar ? 'start' : 'end'
    );
    if (sidebar) {
      details.classList.add('block');
      panel.classList.remove('top-full', 'mt-2');
      panel.classList.add('bottom-full', 'mb-2', 'max-w-[calc(100vw-1rem)]');
    }
    details.setAttribute('data-testid', 'account-menu');
    details.open = open;
    // 顶栏只显示头像（D-26 第 2 项）：可访问名称由内容给出（「账号：」+ 邮箱，后者只给读屏），不用 aria-label，
    // 免得与头像首字母这样的可见文字对不上；悬停提示是邮箱。有显示名时两处都是「名字 · 邮箱」，侧栏里看得见的是名字
    summary.title = name === null ? email : `${name} · ${email}`;
    summary.append(
      element('span', tx('账号：{v0}', { v0: '' }), 'sr-only', true),
      avatar(known, 'xs'),
      element('span', known, sidebar ? 'workbench-account-name min-w-0 truncate' : 'sr-only', true)
    );
    if (name !== null) summary.append(element('span', ` · ${email}`, 'sr-only', true));
    const identity = element('div', '', 'flex items-center gap-3 px-2 py-2');
    const text = element('div', '', 'min-w-0');
    const status = element('p', '', 'flex items-center gap-1.5 text-xs text-base-content/70');
    status.append(
      statusDot(session.online ? 'success' : 'warning'),
      element('span', session.online ? '已登录' : '离线 · 使用上次验证过的身份')
    );
    if (name !== null) text.append(element('p', name, 'truncate text-sm font-medium', true));
    text.append(
      element(
        'p',
        email,
        name === null ? 'truncate text-sm font-medium' : 'truncate text-xs text-base-content/70',
        true
      ),
      status
    );
    const here = where.value;
    if (here.kind === 'space') text.append(roleRow(here.role));
    identity.append(avatar(known, 'md'), text);
    const list = element('ul', '', 'menu w-full p-0');
    list.append(...(options.links?.() ?? []).map(linkItem), deviceDataItem());
    // 退出工作台（ADMIN-US-272）：在工作台里、内核登记了退出流程时出现；离线时保留、停用并写明需要联网
    const leaver = workbenchLeaver();
    if (here.kind === 'space' && leaver) list.append(leaveWorkbenchItem(online(), () => void leave(leaver)));
    const logout = element('li');
    const out = element('button', '');
    out.type = 'button';
    out.append(icon('log-out'), element('span', '退出账号'));
    out.addEventListener('click', () => void signOut());
    logout.append(out);
    list.append(logout);
    panel.append(identity, element('div', '', 'h-px bg-base-300'), list);
    if (failure) panel.append(alert(failure, 'warning'));
    return details;
  }
  /**
   * 「退出账号」（ADMIN-US-234 AC#1、AC#2）：此设备有未推送修改时先弹退出确认——取消时会话与数据不变，菜单收起、焦点回到开关；先去推送记下第一条有未推送修改的
   * 分支、收起菜单并到「我的修改」页（内核进入工作台之后切过去），账号不退出；「清理并退出」会先清除此账号在本机的工作台副本与记录，再退出会话。
   */
  async function signOut(): Promise<void> {
    if (waiting) return;
    failure = '';
    const user = session.user;
    const storage = options.storage ?? { ledger: localStorage, intents: sessionStorage };
    const asked = await askSignOut(user?.id, storage.ledger);
    if (!asked) return;
    const { choice, branches, appData } = asked;
    if (choice === 'device-data') return openDeviceData();
    if (choice === 'anyway') return openDeviceData(true);
    if (choice === 'push') {
      const details = host.querySelector('details');
      if (details) details.open = false;
      // 先去推送：有分支的未推送修改时到「我的修改」页，只有应用数据的操作时到应用的页面
      if (!branches.length) return options.navigate(appData[0].data.page);
      requestGotoPush(storage.intents, user!.id, branches[0].taskId);
      options.navigate(workbenchPath('my-changes'));
      return;
    }
  }
  /** 询问要不要退出：用户的选择与有未推送修改的分支；别的标签页拦下时为 null。 */
  async function askSignOut(userId: string | undefined, ledger: LedgerStorage) {
    if (userId && (await otherTabUnsaved(userId))) return null;
    const branches = userId ? unpushedBranches(ledger, userId) : [];
    // 应用自己的本机数据里未推送的操作同样只在此设备（ADMIN-US-284 AC#12）：只读本机记录，不打开应用的库
    const appData = userId ? unpushedAppData(ledger, userId) : [];
    // 从邀请卡片换用账号、或等待时已经走开的，菜单是收起的：焦点由确认框交还原处
    const fromMenu = host.querySelector('details')?.open ?? false;
    const choice =
      branches.length || appData.length ? await confirmSignOut(branches, online(), true, appData) : 'anyway';
    if (choice === 'cancel' && fromMenu) {
      // 菜单随确认框收起，焦点交回开关：留在收起的菜单里会掉到 body，键盘用户得从页头重来
      const details = host.querySelector('details');
      if (details) details.open = false;
      details?.querySelector('summary')?.focus();
    }
    return { choice, branches, appData };
  }
  /** 在菜单里写明为什么没做成；等待期间菜单可能已经收起，重新展开才看得到。 */
  function report(reason: string): void {
    failure = reason;
    paint.now();
    const details = host.querySelector('details');
    if (details) details.open = true;
  }
  /**
   * 退出前询问其他标签页（ADMIN-US-234 AC#2）：另一个标签页的表单有未保存的输入时拦下退出并指出是哪个页面，那个标签页的输入不丢；
   * 本页的未保存输入由全局会话的退出前检查拦。没有应答的标签页（被浏览器挂起的）不当作没有未保存输入，退出确认里写明。
   */
  async function otherTabUnsaved(userId: string): Promise<boolean> {
    const channel = (options.channel ?? browserAccountChannel)(userId);
    if (!channel) return false;
    waiting = true;
    const answers = await askTabs(channel, options.askWait).finally(() => {
      waiting = false;
      channel.close();
    });
    const blocking = answers.find(answer => answer.unsaved && answer.from !== pageId);
    if (!blocking) return false;
    report(tx('标签页「{v0}」有未保存的输入：先在那里保存或取消，再退出', { v0: blocking.path || '/' }));
    return true;
  }
  /**
   * 「退出工作台」（ADMIN-US-272）：交给内核登记的退出流程。被拦下（未保存的输入、待确认的请求核对不出结果）时原因显示在菜单里、
   * 菜单保持展开；打开了确认框时收起菜单。
   */
  async function leave(leaver: NonNullable<ReturnType<typeof workbenchLeaver>>): Promise<void> {
    failure = '';
    const blocked = await leaver({ navigate: options.navigate }).catch((error: unknown) =>
      error instanceof Error ? error.message : '操作失败'
    );
    if (blocked !== null) return report(blocked);
    const details = host.querySelector('details');
    if (details) details.open = false;
  }
  /** 使用方的链接：点它收起菜单并应用内跳转，按着修饰键时照浏览器的做法。 */
  function linkItem({ label, url }: AccountMenuLink): HTMLLIElement {
    const item = element('li');
    const link = element('a', label, '', true);
    link.href = siteHref(url);
    link.dataset['testid'] = 'account-link';
    link.addEventListener('click', event => {
      if (!plainClick(event)) return;
      const details = host.querySelector('details');
      if (details) details.open = false;
      options.navigate(url);
    });
    item.append(link);
    return item;
  }
  /** 「此设备上的数据」：收起菜单，按需加载对话框（ADMIN-US-234 AC#5～AC#7）。 */
  function deviceDataItem(): HTMLLIElement {
    const item = element('li');
    const link = element('button', '');
    link.type = 'button';
    link.dataset['testid'] = 'account-device-data';
    link.append(icon('hard-drive'), element('span', '此设备上的数据'));
    link.addEventListener('click', () => {
      const details = host.querySelector('details');
      if (details) details.open = false;
      void openDeviceData();
    });
    item.append(link);
    return item;
  }
  /**
   * 此刻是否在线：全局会话的快照只在会话事件时更新，断网之后可能还停在「在线」，所以再看浏览器的联网状态（确认框里的离线说明按
   * 此刻判定）。
   */
  function online(): boolean {
    return globalThis.navigator?.onLine !== false && session.online;
  }
  async function openDeviceData(removeAllOnOpen = false): Promise<void> {
    const user = session.user;
    const removal = options.deviceData;
    if (!user || waiting) return;
    waiting = true;
    const loaded = await import('./device-data.js').catch(() => null);
    waiting = false;
    if (!loaded) {
      // 对话框的代码还没进离线缓存而此刻离线（或加载失败）：在菜单里写明，不静默
      return report(tx('「此设备上的数据」没有打开：联网后再试'));
    }
    const { openDeviceData: open } = loaded;
    const storage = options.storage?.ledger ?? localStorage;
    await open(
      {
        userId: user.id,
        identity: () => session.databaseIdentityFor(user.id),
        storage,
        session: sessionStorage,
        teamDatabase: removal.teamDatabase,
        channel: () => (options.channel ?? browserAccountChannel)(user.id),
        online,
        assertCanLogout: () => session.assertCanLogout(),
        logout: () => session.logoutAfterCheck(),
        askWait: options.askWait
      },
      removeAllOnOpen
    );
  }
  /** 「我的角色」：读位置信号里工作台的角色（授权快照），授权未知时写明角色未知（ADMIN-US-241）。 */
  function roleRow(role: Role | null): HTMLElement {
    const row = element(
      'p',
      role ? tx('我的角色：{v0}', { v0: tx(roleLabel(role)) }) : tx('角色未知'),
      'text-xs text-base-content/70',
      true
    );
    row.dataset['testid'] = 'account-role';
    row.dataset['role'] = role ?? 'unknown';
    return row;
  }
  /** 点在菜单外收起。按事件经过的路径判断：点菜单项时菜单可能当场重绘（写明为什么没退出），被点的那一项已经不在新的菜单里。 */
  const close = (event: Event) => {
    const details = host.querySelector('details');
    if (details?.open && !event.composedPath().includes(host)) details.open = false;
  };
  /** Esc 收起：挂在 document 上，焦点 Tab 出菜单或重绘后落到 body 上也能收起；焦点原本在菜单里时才交回开关。 */
  const escape = (event: KeyboardEvent) => {
    const details = host.querySelector('details');
    if (event.key !== 'Escape' || !details?.open) return;
    const inside = event.target instanceof Node && details.contains(event.target);
    details.open = false;
    if (inside) details.querySelector<HTMLElement>('summary')?.focus();
  };
  /** 焦点在菜单里时按着 Tab 键 */
  let tabbing = false;
  const trackTab = (event: KeyboardEvent) => {
    tabbing = event.type === 'keydown' && event.key === 'Tab';
  };
  /**
   * Tab 或 Shift+Tab 把焦点带出菜单时收起（ADMIN-US-291 AC#18），走出页面也算。只认 Tab：确认框拿走焦点、重绘、切换窗口都不算离开；
   * Safari 里按下菜单项时焦点落到外层容器上，这时收起会丢掉这次点击。
   */
  const leaveByTab = (event: FocusEvent) => {
    const details = host.querySelector('details');
    if (!tabbing || (event.relatedTarget instanceof Node && details?.contains(event.relatedTarget))) return;
    // 松开按键时焦点已在菜单外，这里收不到 keyup
    tabbing = false;
    if (details) details.open = false;
  };
  host.className = 'contents';
  host.addEventListener('keydown', trackTab);
  host.addEventListener('keyup', trackTab);
  host.addEventListener('focusout', leaveByTab);
  session.addEventListener('change', refresh);
  const unsubscribeLocation = where.subscribe(refresh);
  document.addEventListener('click', close);
  document.addEventListener('keydown', escape);
  const unsubscribeLanguage = options.subscribeLanguage?.(refresh);
  const unsubscribeDisplayName = options.subscribeDisplayName?.(refresh);
  // 内核登记或撤销退出流程时重绘：菜单早于内核挂载（ADMIN-US-272）
  const unsubscribeLeaver = subscribeWorkbenchLeaver(refresh);
  // 无权访问页上的「此设备上的数据」入口经这里打开同一个对话框（ADMIN-US-233 AC#4）
  const unregisterOpener = registerDeviceDataOpener(() => void openDeviceData());
  const unregisterLogout = registerDeviceDataLogout(signOut);
  // 重新载入本机副本（ADMIN-US-236）经这里删库：工厂与本机库身份在菜单这里，删库的顺序与「此设备上的数据」的移除相同
  const removal = options.deviceData;
  const unregisterDropper = registerWorkbenchDropper(async scope => {
    demand(session.user?.id === scope.userId, 'locked', '账号不匹配');
    const locks = (globalThis.navigator as { locks?: SpaceLocks } | undefined)?.locks;
    demand(locks, 'configuration', '此设备的存储不支持移除工作台副本');
    const factory = await removal.teamDatabase();
    await whenSpaceClosed(locks, scope, 3000, () =>
      dropWorkbenchCopy(factory, scope, session.databaseIdentityFor(scope.userId))
    );
  });
  // 首屏之后预取对话框的代码，让它进离线外壳的缓存：离线时也能打开「此设备上的数据」并移除副本（AC#6）。预取失败不影响什么，
  // 点开时会再加载一次并写明结果
  const preload = setTimeout(() => void import('./device-data.js').catch(() => undefined), 0);
  paint.now();
  return () => {
    disposed = true;
    paint.dispose();
    clearTimeout(preload);
    unregisterOpener();
    unregisterLogout();
    unregisterDropper();
    reminder?.dispose();
    host.removeEventListener('keydown', trackTab);
    host.removeEventListener('keyup', trackTab);
    host.removeEventListener('focusout', leaveByTab);
    session.removeEventListener('change', refresh);
    unsubscribeLocation();
    document.removeEventListener('click', close);
    document.removeEventListener('keydown', escape);
    unsubscribeLanguage?.();
    unsubscribeDisplayName?.();
    unsubscribeLeaver();
    host.replaceChildren();
  };
}
