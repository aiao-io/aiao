/**
 * 应用与工作台的数据模式比对（ADMIN-US-246 步骤二）：判定方向、工作台布局里的常驻说明条与旧标签页的刷新提示。
 *
 * @remarks
 * 判定只比编号：应用内置的编号（三端 `entities/workbench-entities.ts` 的 `WORKBENCH_SCHEMA_VERSION`，挂载时经
 * `CollaborationOptions.schemaVersion` 交进来）与工作台登记的编号（团队页的 `schemaVersion`，离线时取上次在线读到的）。
 * 应用较新时停推送、工作台副本以只读打开（写入口停用）；应用较旧时停拉取、首次载入同样停下；更新的应用可写地打开过同一份副本时，旧应用也
 * 以只读打开（ADMIN-US-292 AC#8）。停用原因在停用原因表的
 * `schema-mismatch` 一行（`sync-reasons.ts`），这里只给方向与两处说明。
 */
import { alert, button, element } from './elements.js';
import { testLimit } from './test-points.js';

/**
 * 本页作数的应用内置编号：生产页面就是应用声明的编号。浏览器用例在页面加载之前挂上测试时限 `app-schema-version` 时取它——同一份构建
 * 里换不了内置编号，用例借它模拟「同一设备上先是旧应用、刷新后载入新应用」（ADMIN-US-246 AC#6、AC#7）。
 *
 * @param declared - 应用声明的编号（三端 `WORKBENCH_SCHEMA_VERSION`）
 * @returns 本页参与比对与广播的编号
 */
export function appSchemaVersion(declared: number): number {
  return testLimit('app-schema-version', declared);
}

/** 数据模式的比对结果：一致（或还不知道工作台的编号），应用比工作台新，应用比工作台旧。 */
export type SchemaDirection = 'ok' | 'app-newer' | 'app-older';

/**
 * 比较应用内置的编号与工作台登记的编号。
 *
 * @param app - 应用内置的编号；没交进来时为 null，不判定
 * @param workbench - 工作台登记的编号；还不知道（没进工作台、此设备从没在线读到过）时为 null，不判定
 * @returns 比对结果；任一边未知时为 `ok`
 */
export function schemaDirection(app: number | null, workbench: number | null): SchemaDirection {
  if (app === null || workbench === null || app === workbench) return 'ok';
  return app > workbench ? 'app-newer' : 'app-older';
}

/** 旧应用要导入新版本时的说明（中文原文）：拉取的停用原因、首次载入、打开分支、重新载入与导入都用它。 */
export const staleAppMessage = '应用有更新，刷新页面后可用';

/** 常驻说明条的文案（中文原文，经 `tx()` 翻译）。 */
const noticeTexts: Readonly<Record<Exclude<SchemaDirection, 'ok'>, string>> = {
  'app-newer': '工作台的数据模式待升级，暂时只能浏览：部署方升级完成后自动恢复，未推送的修改会保留',
  'app-older': '工作台的数据模式已升级，这个页面载入的还是旧版应用：刷新页面后可以拉取，未推送的修改会保留'
};

/**
 * 工作台布局里的常驻说明条（`workbench-schema-notice`，带 `data-direction`）：方向一致时没有。
 *
 * @param direction - 当前的比对结果
 * @returns 说明条；一致时为 null
 */
export function schemaNotice(direction: SchemaDirection): HTMLElement | null {
  if (direction === 'ok') return null;
  const node = alert(noticeTexts[direction], 'warning');
  node.dataset['testid'] = 'workbench-schema-notice';
  node.dataset['direction'] = direction;
  return node;
}

/** 「刷新页面」按钮。 */
const reloadButton = (reload: () => void): HTMLElement =>
  button('刷新页面', reload, false, { tone: 'primary', size: 'xs', testid: 'schema-reload' });

/** 一句说明加「刷新页面」按钮的提示条。 */
function reloadAlert(text: string, reload: () => void): HTMLElement {
  const content = element('div', '', 'flex flex-wrap items-center gap-3');
  content.append(element('p', text, 'min-w-0 flex-1'), reloadButton(reload));
  return alert(content, 'warning');
}

/**
 * 副本已由更新的应用打开过时的常驻说明条（ADMIN-US-292 AC#8）：接替 {@link schemaNotice} 与 {@link schemaReloadPrompt}，testid 与方向同
 * 前者，另带 `data-superseded`。
 *
 * @param reload - 「刷新页面」按钮的动作
 * @returns 说明条
 */
export function supersededNotice(reload: () => void): HTMLElement {
  const node = reloadAlert(
    '新版应用已打开过此设备上的工作台副本，这个页面还是旧版应用，只能浏览和推送：刷新页面后继续编辑，未推送的修改会保留',
    reload
  );
  node.dataset['testid'] = 'workbench-schema-notice';
  node.dataset['direction'] = 'app-older';
  node.dataset['superseded'] = 'true';
  return node;
}

/**
 * 旧标签页的刷新提示（`schema-reload-prompt`）：同一浏览器里另一个标签页载入了内置编号更高的应用。它可写地打开同一份副本之后，本页转为
 * 只读（{@link supersededNotice}）；在那之前只提示先刷新。
 *
 * @param reload - 「刷新页面」按钮的动作
 * @returns 提示条
 */
export function schemaReloadPrompt(reload: () => void): HTMLElement {
  const node = reloadAlert('另一个标签页已载入新版应用：请先刷新本页再继续编辑', reload);
  node.dataset['testid'] = 'schema-reload-prompt';
  return node;
}

/** 标签页之间广播内置编号的通道（浏览器里是 `BroadcastChannel`）。 */
export interface SchemaTabChannel {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  close(): void;
}

/** 通道名：同一个源下所有标签页共用。 */
export const schemaTabChannelName = 'rx-admin-schema-version';

/**
 * 标签页之间的内置编号广播：本页一挂上就广播自己的编号；听到更高的编号即记下（显示刷新提示），听到更低的就回一次自己的编号，让那个先开着的
 * 旧页也知道。
 */
export class SchemaTabs {
  readonly #version: number;
  readonly #channel: SchemaTabChannel;
  readonly #listeners = new Set<() => void>();
  #newer: number | null = null;

  /** 另一个标签页载入的更高编号；没听到过时为 null。 */
  get newer(): number | null {
    return this.#newer;
  }

  /**
   * @param version - 本页应用内置的编号
   * @param channel - 广播通道
   */
  constructor(version: number, channel: SchemaTabChannel) {
    this.#version = version;
    this.#channel = channel;
    channel.addEventListener('message', this.#receive);
    channel.postMessage({ type: 'schema-version', version });
  }

  /**
   * 订阅「听到了更高的编号」。
   *
   * @param listener - 变化时调用
   * @returns 取消订阅
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 关闭通道、清掉订阅。 */
  close(): void {
    this.#channel.removeEventListener('message', this.#receive);
    this.#channel.close();
    this.#listeners.clear();
  }

  readonly #receive = (event: MessageEvent): void => {
    const version = versionOf(event.data);
    if (version === null || version === this.#version) return;
    if (version < this.#version) {
      this.#channel.postMessage({ type: 'schema-version', version: this.#version });
      return;
    }
    if (this.#newer !== null && this.#newer >= version) return;
    this.#newer = version;
    for (const listener of [...this.#listeners]) listener();
  };
}

/** 通道消息里的编号；不是本通道的消息时为 null。 */
function versionOf(data: unknown): number | null {
  if (typeof data !== 'object' || data === null) return null;
  const message = data as { type?: unknown; version?: unknown };
  return message.type === 'schema-version' && typeof message.version === 'number' ? message.version : null;
}

/** 刷新提示的「刷新页面」：重新载入当前地址。 */
export const reloadPage = (): void => location.reload();

/**
 * 浏览器里的广播通道；运行时没有 `BroadcastChannel` 时为 undefined，不广播（旧标签页的刷新提示随之不出现）。
 *
 * @returns 通道
 */
export function browserSchemaTabChannel(): SchemaTabChannel | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  return new BroadcastChannel(schemaTabChannelName) as unknown as SchemaTabChannel;
}
