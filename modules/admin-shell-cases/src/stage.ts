import {
  Store,
  createAdminShell,
  pickThemes,
  type AdminShell,
  type MenuNode,
  type PreferencesStore,
  type ReadableStore
} from '@aiao/rx-admin';
import { expect } from 'vitest';
import { page } from 'vitest/browser';

/** 桌面端视口，每条用例从它起步；与 `vitest-config.mjs` 里的相同。 */
const DESKTOP = { width: 1280, height: 720 };

/** 外壳存偏好的键：用例不改前缀，与 `createAdminShell` 的缺省前缀对应。 */
export const PREFERENCES_KEY = 'aiao.admin.preferences';

/** 交给某一端挂载的东西。 */
export interface AdminShellHost<TIcon> {
  /** 绑定真实窗口与文档的外壳。 */
  readonly shell: AdminShell<TIcon>;
  /** 导航菜单。 */
  readonly menu: readonly MenuNode<TIcon>[];
  /** 当前地址，外壳跳转时变化；绑定层把它传给布局的 `url`。 */
  readonly url: ReadableStore<string>;
  /** 挂载点，已在文档里、撑满视口。 */
  readonly container: HTMLElement;
}

/**
 * 用某一端的绑定把外壳挂到 `container` 上。
 * @returns 卸载函数。
 */
export type MountAdminShell<TIcon> = (host: AdminShellHost<TIcon>) => (() => void) | Promise<() => void>;

/** 用例能用的外壳。 */
export interface Stage {
  /** 偏好存储：核对「放下 / 松手才提交」。 */
  readonly preferences: PreferencesStore;
  /** 当前地址。 */
  readonly url: ReadableStore<string>;
  /** 选择主题并等过渡结束。 */
  setTheme(name: string): Promise<void>;
}

/** 挂载一次外壳；用例要在挂载之前准备页面时自己决定何时调用。 */
export type OpenStage = () => Promise<Stage>;

const menuOf = <TIcon>(): MenuNode<TIcon>[] => [
  { id: 'orders', label: '订单', route: '/orders' },
  { id: 'goods', label: '商品', route: '/goods' },
  { id: 'members', label: '会员', route: '/members' }
];

/** 正在播放、并且会自己播完的动画；切换动画的预览卡片一直循环，不算。 */
const finiteAnimations = (): Animation[] =>
  document
    .getAnimations()
    .filter(({ playState, effect }) => playState === 'running' && Number.isFinite(effect?.getComputedTiming().endTime));

/**
 * 等弹层与布局的动画结束。ui-sdk 的弹层先带着 `data-starting-style` 挂进页面，过一帧移除它才开始过渡，
 * 所以先等属性移除，再等连续两帧都没有动画。
 */
export async function settle(): Promise<void> {
  await expect.poll(() => document.querySelector('[data-starting-style]')).toBeNull();
  for (let quiet = 0; quiet < 2;) {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const running = finiteAnimations();
    quiet = running.length > 0 ? 0 : quiet + 1;
    await Promise.all(running.map(animation => animation.finished.catch(() => undefined)));
  }
}

/** 挂载与拆除，一端的全部用例共用。 */
export interface StageManager {
  /** 创建外壳并用这一端的绑定挂载，返回时入场动画已经结束。 */
  readonly open: OpenStage;
  /** 拆掉本条用例挂载的外壳，还原视口与本机存储。 */
  readonly close: () => Promise<void>;
}

/**
 * 每条用例挂一次真实的外壳，结束时拆干净。
 * @param mount - 这一端的挂载函数。
 * @returns 挂载与拆除。
 */
export function createStageManager<TIcon>(mount: MountAdminShell<TIcon>): StageManager {
  let teardown: (() => void)[] = [];

  const open: OpenStage = async () => {
    const url = new Store('/orders');
    const menu = menuOf<TIcon>();
    const shell = createAdminShell<TIcon>({
      brand: { title: '工作台' },
      menu,
      initialUrl: url.value,
      themes: pickThemes(['light', 'dark', 'dracula']),
      navigate: next => url.set(next)
    });
    const container = document.createElement('div');
    container.style.height = '100%';
    document.body.append(container);
    teardown.push(() => {
      shell.destroy();
      container.remove();
    });
    shell.attach();
    teardown.push(await mount({ shell, menu, url, container }));
    await expect.element(page.getByTestId('admin-shell')).toBeVisible();
    await settle();
    return {
      preferences: shell.preferences,
      url,
      setTheme: async name => {
        shell.theme.set(name);
        await expect.element(document.documentElement).toHaveAttribute('data-theme', name);
        await settle();
      }
    };
  };

  const close = async (): Promise<void> => {
    for (const run of teardown.reverse()) run();
    teardown = [];
    localStorage.clear();
    sessionStorage.clear();
    await page.viewport(DESKTOP.width, DESKTOP.height);
  };

  return { open, close };
}
